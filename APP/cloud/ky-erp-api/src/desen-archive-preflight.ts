import { normalizeFileHubFolder, selectCloudModelBinding, classifyDesignSourcePath } from "./file-hub-cloud-model-binding.ts";

const roles = ["MODEL_IMAGE", "MODEL_SOURCE", "PLACEMENT", "OUTGOING_DESIGN"] as const;
type Role = typeof roles[number];
const maxAssets = 20;
const maxEvidenceRows = 80;
const id = (v: unknown, max = 160): v is string => typeof v === "string" && v.length <= max && /^[A-Za-z0-9_-]{8,}$/.test(v);
const safeKey = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(v);
const sha = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/i.test(v);
const revision = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v) && Number.isFinite(Date.parse(v));
type Proposal = { role: Role; storageConnectionId?: string; providerFileId?: string; providerModifiedAt?: string; sha256?: string };
type Canonical = { tenant: string; modelId: string; companyId: string; active: boolean };
type Root = {
  tenant: string; storageConnectionId: string; role: Role; rootPath: string; verified: boolean;
};
type FileIndex = {
  tenant: string; storageConnectionId: string; providerFileId: string;
  providerModifiedAt: string; providerSha256: string; relativePath: string; fileName: string;
  provider: "GOOGLE_DRIVE" | string; activeCloudConnection: boolean; activeIndexedLocation: boolean;
  // Independently read confirmed MODEL relations (including conflicts), never from names or caller input.
  associations: readonly { modelId: string; companyId: string; role: string; confirmed: boolean }[];
};
export type ArchivePreflightEvidence = {
  // Populated by a trusted adapter after existing DESEN view + accounting tenant scope.
  // Exact bounded queries must detect duplicate rows; never consume truncated results.
  tenant: string;
  authorized: boolean;
  canonical: Canonical | null;
  roots: readonly Root[];
  index: readonly FileIndex[];
};
type Status = "READY" | "MISSING" | "AMBIGUOUS" | "UNVERIFIED";
type Item = { ordinal: number; role: Role; status: Status; code: string };
const rooted = (path: unknown) => typeof path === "string" && path.length <= 2048 && path !== "" &&
  !/[\u0000-\u001f\u007f]/.test(path) && !path.replace(/\\/g, "/").split("/").some(part => !part || part === "." || part === "..");
const review = (code: string, items: Item[] = []) => ({ status: "REVIEW_REQUIRED" as const, code, items });
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));

/** Pure index-only gate. No name matching, index sync, relations, provider fetch, or persistence. */
export function planDesenArchivePreflight(request: unknown, evidence: ArchivePreflightEvidence) {
  if (!evidence.authorized || !safeKey(evidence.tenant)) return review("DESEN_FORBIDDEN");
  if (!record(request)) return review("INVALID_REQUEST");
  const { companyId, modelId, assets } = request;
  if (!safeKey(companyId) || !id(modelId, 80) || !Array.isArray(assets) || !assets.length || assets.length > maxAssets) return review("INVALID_REQUEST");
  if (assets.some(a => !record(a) || !roles.includes(a.role as Role))) return review("INVALID_ASSET_ROLE");
  const model = evidence.canonical;
  if (!model || !model.active || model.tenant !== evidence.tenant || model.modelId !== modelId || model.companyId !== companyId) return review("CANONICAL_MODEL_UNVERIFIED");

  if (evidence.roots.length > maxEvidenceRows || evidence.index.length > maxEvidenceRows ||
      evidence.index.some(row => row.associations.length > maxEvidenceRows)) return review("EVIDENCE_LIMIT_EXCEEDED");

  const proposed = assets as Proposal[];
  const duplicates = new Map<string, number>();
  const tuple = (asset: Proposal) => JSON.stringify([asset.storageConnectionId, asset.providerFileId]);
  for (const asset of proposed) {
    if (id(asset.storageConnectionId) && id(asset.providerFileId)) duplicates.set(tuple(asset), (duplicates.get(tuple(asset)) || 0) + 1);
  }

  const items = proposed.map((asset, ordinal): Item => {
    const result = (status: Status, code: string): Item => ({ ordinal, role: asset.role, status, code });
    if (!id(asset.storageConnectionId) || !id(asset.providerFileId)) return result("MISSING", "EXACT_DRIVE_ID_REQUIRED");
    if ((duplicates.get(tuple(asset)) || 0) > 1) return result("AMBIGUOUS", "DUPLICATE_PROPOSAL");
    const locations = evidence.index.filter(f => f.tenant === evidence.tenant && f.storageConnectionId === asset.storageConnectionId && f.providerFileId === asset.providerFileId);
    if (!locations.length) return result("MISSING", "DRIVE_ID_NOT_INDEXED");
    if (locations.length !== 1) return result("AMBIGUOUS", "INDEX_ID_AMBIGUOUS");
    const file = locations[0];
    if (file.provider !== "GOOGLE_DRIVE" || !file.activeCloudConnection || !file.activeIndexedLocation) return result("UNVERIFIED", "ACTIVE_DRIVE_LOCATION_REQUIRED");
    if (!revision(asset.providerModifiedAt) || !revision(file.providerModifiedAt) || asset.providerModifiedAt !== file.providerModifiedAt || !sha(asset.sha256) || !sha(file.providerSha256) || asset.sha256.toLowerCase() !== file.providerSha256.toLowerCase()) return result("UNVERIFIED", "INDEXED_REVISION_OR_SHA_UNVERIFIED");
    if (!rooted(file.relativePath) || file.relativePath.replace(/\\/g, "/").split("/").at(-1) !== file.fileName || !file.fileName.includes(".")) return result("UNVERIFIED", "INDEXED_PATH_UNVERIFIED");

    const roots = evidence.roots.filter(root => root.tenant === evidence.tenant &&
      root.storageConnectionId === asset.storageConnectionId && rooted(root.rootPath) &&
      normalizeFileHubFolder(file.relativePath).startsWith(normalizeFileHubFolder(root.rootPath) + "/"));
    const longest = Math.max(0, ...roots.map(root => normalizeFileHubFolder(root.rootPath).length));
    const nearest = roots.filter(root => normalizeFileHubFolder(root.rootPath).length === longest);
    if (nearest.length > 1) return result("AMBIGUOUS", "SOURCE_ROOT_AMBIGUOUS");
    const root = nearest[0];
    const binding = root && { module_code: "DESEN", purpose_code: root.role, root_path: root.rootPath };
    if (!root?.verified || !binding || !selectCloudModelBinding([binding], file.relativePath, file.fileName) ||
      classifyDesignSourcePath(binding, file.relativePath).purposeCode !== asset.role) return result("UNVERIFIED", "SOURCE_PURPOSE_UNVERIFIED");

    // Explicit IDs identify which model to test. They do not prove the file belongs to it.
    // Until an exact independent ownership adapter exists, only existing, confirmed links qualify.
    const linked = file.associations.filter(link => link.confirmed);
    if (linked.some(link => link.companyId !== companyId || link.modelId !== modelId)) return result("AMBIGUOUS", "EXISTING_MODEL_ASSOCIATION_CONFLICT");
    if (!linked.some(link => link.companyId === companyId && link.modelId === modelId && link.role === asset.role) ||
      file.associations.some(link => !link.confirmed)) return result("UNVERIFIED", "MODEL_ASSET_ASSOCIATION_UNVERIFIED");
    return result("READY", "EXACT_INDEX_EVIDENCE");
  });
  return items.every(item => item.status === "READY") ? { status: "READY" as const, code: "EXISTING_ASSIGNMENT_INDEX_ONLY", items } : review("ARCHIVE_ASSETS_REQUIRE_REVIEW", items);
}

import {registerDesenPrintJobRoutes,readPrintJobTypes} from "./desen-print-jobs.ts";
import {model360PublicIdentity} from "./model-360-identity-core.ts";
import {hasDtfImageSuffix,dtfImageNameCandidate,assertLegacyDesignImageAllowed} from "./desen-dtf-image-hint.ts";
import {compactDesenModel} from "./desen-list-summary.ts";
import {selectDesignCover,isDesignCover,latestDesignFile,technicalPreviewName,modelSourceCreation} from "./desen-cover-policy.ts";
import {projectRevisionFiles,readRevisionRelations} from "./desen-model-file-revisions";
import {matchesDesenIssue} from "./desen-issue-filter.ts";
import {AREAS} from "./desen-placement-engine.ts";
import {verifiedDesignImageSignature} from "./desen-source-health-core.ts";
import {placementPlanRows,isClosedLegacyPlacement} from "./desen-placement-engine.ts";
import {getAuthenticatedUser} from "./auth-cloud";
import {accountingTenantCandidates,accountingTenantReadAllowed} from "./accounting-access-policy";
import {modelTechnicalEvidence,placementEvidenceState} from "./desen-source-health-core.ts";
import type { Context, Hono } from "hono";
import { analyzeDesignWithAi, needsAiAnalysis, designAnalysisFingerprint } from "./desen-ai";
import { ensureCanonicalModel } from "./canonical-model-identity.ts";

type Bindings = Cloudflare.Env;
type Variables = { requestId: string };
type AppEnv = { Bindings: Bindings; Variables: Variables };
type Row = Record<string, any>;

const MODEL_SCOPE = "DESEN_WORKFLOW_MODEL";
const INBOX_SCOPE = "DESEN_INBOX_FILE";
const BOYAHANE_JOB_SCOPE = "BOYAHANE_JOB";
const BOYAHANE_COLOR_SCOPE = "BOYAHANE_JOB_COLOR";
const REGISTERED_COLOR_SCOPE = "BOYAHANE_REGISTERED_COLOR";

const text = (value: unknown) =>
  value === undefined || value === null ? "" : String(value).trim();
const upper = (value: unknown) => text(value).toLocaleUpperCase("tr-TR");
const num = (value: unknown) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};
const nowIso = () => new Date().toISOString();
const normalize = (value: unknown) =>
  upper(value)
    .replace(/İ/g, "I")
    .replace(/[^A-Z0-9ÇĞÖŞÜ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

function objectOf(value: unknown): Row {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Row;
  }
  if (typeof value !== "string" || !value.trim()) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Row)
      : {};
  } catch {
    return {};
  }
}

function errorBody(code: string, message: string, details?: unknown) {
  return {
    ok: false,
    success: false,
    error: { code, message, ...(details === undefined ? {} : { details }) },
  };
}

async function bodyOf(c: Context<AppEnv>): Promise<Row> {
  try {
    const payload = await c.req.json();
    return payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Row)
      : {};
  } catch {
    return {};
  }
}

function slugOf(c: Context<AppEnv>, body: Row = {}) {
  return text(
    body.mainCompanySlug ||
      body.main_company_slug ||
      c.req.query("mainCompanySlug") ||
      c.req.header("X-KYERP-Tenant-Slug") ||
      "",
  ).toLowerCase();
}

function stableId(value: string) {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash) ^ value.charCodeAt(index);
  }
  return `dsg-${(hash >>> 0).toString(36)}`;
}

function safeName(value: unknown) {
  return text(value)
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

async function storeList(
  c: Context<AppEnv>,
  scope: string,
  slug: string,
): Promise<Row[]> {
  const result = await c.env.DB.prepare(
    `SELECT id, file_name, data, created_at, updated_at
       FROM json_store
      WHERE scope = ?
        AND main_company_slug = ?
      ORDER BY updated_at DESC, id DESC`,
  )
    .bind(scope, slug)
    .all<Row>();
  return (result.results || []).map((row) => ({
    ...objectOf(row.data),
    storeId: text(row.id),
    fileName: text(row.file_name),
    createdAt: text(objectOf(row.data).createdAt || row.created_at),
    updatedAt: text(objectOf(row.data).updatedAt || row.updated_at),
  }));
}

async function storeGet(
  c: Context<AppEnv>,
  scope: string,
  fileName: string,
  slug: string,
): Promise<Row | null> {
  const row = await c.env.DB.prepare(
    `SELECT id, file_name, data, created_at, updated_at
       FROM json_store
      WHERE scope = ?
        AND file_name = ?
        AND main_company_slug = ?
      ORDER BY updated_at DESC
      LIMIT 1`,
  )
    .bind(scope, fileName, slug)
    .first<Row>();
  if (!row) return null;
  return {
    ...objectOf(row.data),
    storeId: text(row.id),
    fileName: text(row.file_name),
    createdAt: text(objectOf(row.data).createdAt || row.created_at),
    updatedAt: text(objectOf(row.data).updatedAt || row.updated_at),
  };
}

async function storePut(
  c: Context<AppEnv>,
  scope: string,
  fileName: string,
  data: Row,
  slug: string,
): Promise<Row> {
  const existing = await storeGet(c, scope, fileName, slug);
  const timestamp = nowIso();
  const payload = { ...data, updatedAt: timestamp };
  if (existing?.storeId) {
    await c.env.DB.prepare(
      `UPDATE json_store
          SET data = ?, updated_at = ?
        WHERE id = ?
          AND main_company_slug = ?`,
    )
      .bind(JSON.stringify(payload), timestamp, existing.storeId, slug)
      .run();
    return { ...payload, storeId: existing.storeId, fileName };
  }
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO json_store
      (id, scope, main_company_slug, file_name, data, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      scope,
      slug || null,
      fileName,
      JSON.stringify(payload),
      timestamp,
      timestamp,
    )
    .run();
  return { ...payload, storeId: id, fileName };
}

async function storeDelete(
  c: Context<AppEnv>,
  scope: string,
  fileName: string,
  slug: string,
) {
  await c.env.DB.prepare(
    `DELETE FROM json_store
      WHERE scope = ?
        AND file_name = ?
        AND main_company_slug = ?`,
  )
    .bind(scope, fileName, slug)
    .run();
}

function quoteIdentifier(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}

function databaseValue(value: unknown) {
  if (value === undefined) return null;
  if (value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "object") return JSON.stringify(value);
  return value;
}

async function modelRecordColumns(c: Context<AppEnv>) {
  const result = await c.env.DB.prepare('PRAGMA table_info("model_records")').all<Row>();
  return new Set((result.results || []).map((row) => text(row.name)).filter(Boolean));
}

function canonicalModelPayload(id: string, data: Row, slug: string): Row {
  const view = modelView({ ...data, id });
  const imageUrl = text(view.mainImage?.thumbnailUrl || view.mainImage?.previewUrl || view.mainImage?.storageKey);
  const printRegions = (view.operations || [])
    .map((operation: Row) => text(operation.printAreaName))
    .filter(Boolean);
  const raw = {
    ...objectOf(data.raw),
    ...(view.metadata?.model360CoverManaged===true?{model360CoverManaged:true,model360ApprovedCoverId:text(view.metadata.model360ApprovedCoverId),mainImage:view.mainImage||null}:{}),
    workflowModelId: id,
    modelName: view.modelName,
    modelCode: view.modelCode,
    companyId: view.companyId,
    companyName: view.companyName,
    orderNo: text(data.orderNo),
    groundColor: text(data.groundColor || data.zeminRenk || data.zemin),
    imageUrl,
    printRegions,
    sourceType: view.sourceType,
    workflowStatus: view.status,
    plannedQuantity: num(data.plannedQuantity),
    updatedAt: nowIso(),
  };
  return {
    id,
    main_company_slug: slug || null,
    model_name: view.modelName,
    model_code: view.modelCode,
    company_id: view.companyId || null,
    customer_id: view.companyId || null,
    customer_name: view.companyName || null,
    order_no: text(data.orderNo) || null,
    ground_color: raw.groundColor || null,
    image_url: imageUrl || null,
    status: view.status || "ACTIVE",
    raw,
    created_at: text(data.createdAt) || nowIso(),
    updated_at: nowIso(),
  };
}

async function canonicalModelRow(c: Context<AppEnv>, id: string, slug: string): Promise<Row | null> {
  const row = await c.env.DB.prepare(
    `SELECT * FROM model_records
      WHERE id = ?
        AND main_company_slug = ?
      LIMIT 1`,
  ).bind(id, slug).first<Row>();
  if (!row || text(row.deleted_at)) return null;
  return row;
}

async function canonicalModelRows(c: Context<AppEnv>, slug: string): Promise<Row[]> {
  const result = await c.env.DB.prepare(
    `SELECT * FROM model_records
      WHERE main_company_slug = ?
      ORDER BY updated_at DESC, created_at DESC, id DESC`,
  ).bind(slug).all<Row>();
  return (result.results || []).filter((row) => !text(row.deleted_at));
}

function canonicalRecordView(row: Row): Row {
  const raw = objectOf(row.raw);
  const imageUrl = text(row.image_url || raw.imageUrl || raw.thumbnailUrl);
  return modelView({
    ...raw,
    id: text(row.id),
    modelName: text(row.model_name || raw.modelName),
    modelCode: text(row.model_code || raw.modelCode || row.model_name),
    companyId: text(row.company_id || row.customer_id || raw.companyId),
    companyName: text(row.customer_name || raw.companyName),
    orderNo: text(row.order_no || raw.orderNo),
    groundColor: text(row.ground_color || raw.groundColor),
    status: text(row.status || raw.workflowStatus || "ACTIVE"),
    imageUrl,
    mainImage:
      raw.mainImage ||
      (imageUrl ? { role: "MODEL_IMAGE", previewUrl: imageUrl, thumbnailUrl: imageUrl } : null),
    createdAt: text(row.created_at || raw.createdAt),
    updatedAt: text(row.updated_at || raw.updatedAt),
  });
}

async function upsertCanonicalModel(c: Context<AppEnv>, id: string, data: Row, slug: string) {
  const columns = await modelRecordColumns(c);
  if (!columns.size || !columns.has("id") || !columns.has("model_name")) {
    throw new Error("Canonical model_records tablosu hazır değil.");
  }
  const payload = canonicalModelPayload(id, data, slug);
  const existing = await canonicalModelRow(c, id, slug);
  if (existing) {
    const entries = Object.entries(payload).filter(
      ([key, value]) => key !== "id" && key !== "created_at" && columns.has(key) && value !== undefined,
    );
    if (entries.length) {
      await c.env.DB.prepare(
        `UPDATE model_records SET ${entries.map(([key]) => key === "image_url" ? "image_url=CASE WHEN json_extract(CASE WHEN json_valid(raw) THEN raw ELSE '{}' END,'$.model360CoverManaged')=1 THEN image_url ELSE ? END" : key === "raw" ? "raw=CASE WHEN json_extract(CASE WHEN json_valid(raw) THEN raw ELSE '{}' END,'$.model360CoverManaged')=1 THEN json_set(?,'$.model360CoverManaged',1,'$.model360ApprovedCoverId',json_extract(raw,'$.model360ApprovedCoverId'),'$.mainImage',json_extract(raw,'$.mainImage'),'$.imageUrl',COALESCE(image_url,''),'$.thumbnailUrl',COALESCE(image_url,'')) ELSE ? END" : `${quoteIdentifier(key)} = ?`).join(", ")}
          WHERE id = ? AND main_company_slug = ?`,
      ).bind(...entries.flatMap(([key,value])=>key==="raw"?[databaseValue(value),databaseValue(value)]:[databaseValue(value)]), id, slug).run();
    }
    return canonicalModelRow(c, id, slug);
  }
  const entries = Object.entries(payload).filter(
    ([key, value]) => columns.has(key) && value !== undefined,
  );
  await c.env.DB.prepare(
    `INSERT INTO model_records (${entries.map(([key]) => quoteIdentifier(key)).join(", ")})
     VALUES (${entries.map(() => "?").join(", ")})`,
  ).bind(...entries.map(([, value]) => databaseValue(value))).run();
  return canonicalModelRow(c, id, slug);
}

async function listWorkflowModels(c: Context<AppEnv>, slug: string): Promise<Row[]> {
  // List reads never create, restore or update canonical models, even on a transient D1 failure.
  const [workflowData,canonicalRows,revisionRows]=await Promise.all([storeList(c,MODEL_SCOPE,slug),canonicalModelRows(c,slug),readRevisionRelations(c,slug)]);
  const revisionsById=new Map<string,Row[]>();for(const r of revisionRows){const key=text(r.entity_id);if(!revisionsById.has(key))revisionsById.set(key,[]);revisionsById.get(key)!.push(r);}
  const workflowModels=workflowData.map(modelView);
  const workflowById = new Map(workflowModels.map((row) => [text(row.id), row]));
  const rows = canonicalRows.map((row) => {
    const canonical = canonicalRecordView(row);
    const workflow = workflowById.get(text(canonical.id));
    if (!workflow) return modelView(projectRevisionFiles(canonical,revisionsById.get(text(canonical.id))||[]));
    return modelView(projectRevisionFiles({
      ...workflow,
      ...canonical,
      operations: workflow.operations,
      files: workflow.files,
      metadata: workflow.metadata,
      mainImage: workflow.mainImage || canonical.mainImage,
      status: workflow.status || canonical.status,
      sourceType: workflow.sourceType || canonical.sourceType,
    },revisionsById.get(text(canonical.id))||[]));
  });
  // One tenant-scoped aggregate, not one provider call per model. Never mutate source dates.
  const facts=await c.env.DB.prepare(`SELECT r.entity_id,
    MIN(CASE WHEN r.relation_type IN ('MODEL_SOURCE','MODEL_IMAGE') THEN json_extract(a.metadata,'$.providerCreatedAt') END) originalCreatedAt,
    MIN(json_extract(a.metadata,'$.providerCreatedAt')) anySourceCreatedAt
    FROM file_hub_relations r JOIN file_hub_assets a ON a.id=r.file_asset_id AND a.main_company_slug=r.main_company_slug AND a.status='AVAILABLE'
    WHERE r.main_company_slug=? AND r.entity_type='MODEL' AND r.relation_type IN ('MODEL_SOURCE','MODEL_IMAGE','PLACEMENT','OUTGOING_DESIGN')
    AND json_valid(a.metadata) AND julianday(json_extract(a.metadata,'$.providerCreatedAt')) IS NOT NULL
    GROUP BY r.entity_id`).bind(slug).all<Row>();
  const byId=new Map((facts.results||[]).map(f=>[text(f.entity_id),modelSourceCreation(f)]));
  const types=await readPrintJobTypes(c,slug);
  return rows.map(row=>({...row,printJobTypes:[...(types.get(text(row.id))||[])],modelSourceCreatedAt:byId.get(text(row.id))||""}));
}
function inferArea(fileName: string) {
  const value = normalize(fileName);
  if (/ARKA|BACK/.test(value)) return ["BACK", "Arka"];
  if (/ENSE ETIKET|NECK LABEL/.test(value)) return ["NECK_LABEL", "Ense Etiket"];
  if (/ENSE|NECK/.test(value)) return ["NECK", "Ense"];
  if (/SOL KOL|LEFT SLEEVE/.test(value)) return ["LEFT_SLEEVE", "Sol Kol"];
  if (/SAG KOL|RIGHT SLEEVE/.test(value)) return ["RIGHT_SLEEVE", "Sağ Kol"];
  if (/SOL PACA|LEFT LEG/.test(value)) return ["LEFT_LEG", "Sol Paça"];
  if (/SAG PACA|RIGHT LEG/.test(value)) return ["RIGHT_LEG", "Sağ Paça"];
  if (/CEP|POCKET/.test(value)) return ["POCKET", "Cep"];
  return ["FRONT", "Ön"];
}

function inferRole(fileName: string) {
  const value = normalize(fileName);
  if (/KANAL|CHANNEL|SEPARATION/.test(value)) return "CHANNEL_IMAGE";
  if (/KALIP|MOLD|LAYOUT|YERLESIM/.test(value)) return "PLACEMENT_FILE";
  return "MODEL_IMAGE";
}

function modelRoot(fileName: string) {
  const base = safeName(fileName.replace(/\.[^.]+$/, ""));
  return base
    .replace(/\b(ON|ÖN|ARKA|BACK|KANAL|CHANNEL|KALIP|MOLD|SOL KOL|SAG KOL|SAĞ KOL|ENSE|PACA|PAÇA)\b.*$/i, "")
    .replace(/[-_]+$/g, "")
    .trim() || base;
}

function normalizeChannel(channel: Row, index: number): Row {
  const rawName = text(channel.rawName || channel.name || `Kanal ${index + 1}`);
  const normalizedName = text(channel.normalizedName || rawName);
  return {
    ...channel,
    id: text(channel.id || crypto.randomUUID()),
    sequence: num(channel.sequence || index + 1),
    rawName,
    normalizedName,
    channelType: text(channel.channelType || inferChannelType(rawName)),
    colorCode: text(channel.colorCode),
    included: channel.included !== false,
    groupKey: text(channel.groupKey),
    colorGroupId: text(channel.colorGroupId),
    registeredColorId: text(channel.registeredColorId),
  };
}

function inferChannelType(value: unknown) {
  const name = normalize(value);
  if (/SEFFAF|ŞEFFAF|TRANSPARENT/.test(name)) return "TRANSPARENT";
  if (/BEYAZ FON|WHITE BASE/.test(name)) return "WHITE_BASE";
  if (/BEYAZ|WHITE/.test(name)) return "WHITE";
  if (/SIYAH|SİYAH|BLACK/.test(name)) return "BLACK";
  if (/SIM|SİM|GLITTER/.test(name)) return "GLITTER";
  if (/KABARAN|PUFF/.test(name)) return "PUFF";
  if (/VARAK|FOIL/.test(name)) return "FOIL_BASE";
  if (/FLOCK/.test(name)) return "FLOCK_BASE";
  if (/PANTONE|\b\d{2}-\d{4}\b/.test(name)) return "PANTONE";
  return "OTHER";
}

function normalizeOperation(operation: Row, index: number): Row {
  const channels = (Array.isArray(operation.channels) ? operation.channels : []).map(
    normalizeChannel,
  );
  const groups = Array.isArray(operation.colorGroups)
    ? operation.colorGroups.map((group: Row) => ({
        ...group,
        id: text(group.id || crypto.randomUUID()),
        groupKey: text(group.groupKey || group.displayName || group.colorCode),
        displayName: text(group.displayName || group.groupKey || group.colorCode),
        colorCode: text(group.colorCode),
        moldCount: num(group.moldCount || 1),
        registeredColorId: text(group.registeredColorId),
      }))
    : [];
  return {
    ...operation,
    id: text(operation.id || crypto.randomUUID()),
    printAreaCode: text(operation.printAreaCode || "FRONT"),
    printAreaName: text(operation.printAreaName || "Ön"),
    sequence: num(operation.sequence || index + 1),
    moldType: text(operation.moldType || "UNDEFINED"),
    placementStatus: text(operation.placementStatus || "WAITING"),
    dyehouseStatus: text(operation.dyehouseStatus || "WAITING"),
    productionReady: operation.productionReady === true,
    channels,
    colorGroups: groups,
  };
}

function calculateTotals(operations: Row[]) {
  const channels = operations.flatMap((operation) =>
    (operation.channels || []).filter((channel: Row) => channel.included !== false),
  );
  const groups = operations.flatMap((operation) => operation.colorGroups || []);
  const groupKeys = new Set(
    channels
      .map((channel: Row) => text(channel.colorGroupId || channel.groupKey))
      .filter(Boolean),
  );
  groups.forEach((group: Row) => {
    if (group.id || group.groupKey) groupKeys.add(text(group.id || group.groupKey));
  });
  const registeredIds = new Set(
    [
      ...groups.map((group: Row) => text(group.registeredColorId)),
      ...channels.map((channel: Row) => text(channel.registeredColorId)),
    ].filter(Boolean),
  );
  return {
    operationCount: operations.length,
    activeChannelCount: channels.length,
    totalMoldCount: channels.reduce(
      (sum: number, channel: Row) => sum + Math.max(1, num(channel.moldCount || 1)),
      0,
    ),
    uniqueColorCount: groupKeys.size,
    registeredColorCount: registeredIds.size,
    unresolvedColorCount: Math.max(0, groupKeys.size - registeredIds.size),
  };
}

function fileView(file: Row): Row {
  const id = text(file.id || file.fileName || stableId(text(file.storageKey)));
  return {
    ...file,
    id,
    previewUrl:
      text(file.previewUrl) || `/api/desen/workflow/files/${encodeURIComponent(id)}/preview`,
  };
}

function modelView(model: Row): Row {
  const operations = (Array.isArray(model.operations) ? model.operations : [])
    .map(normalizeOperation)
    .map((operation) => ({
      ...operation,
      totals: calculateTotals([operation]),
    }));
  const files = (Array.isArray(model.files) ? model.files : []).map(fileView);
  const mainImage = selectDesignCover({...model,files});
  const dtfImages=files.filter(file=>file.role==="DTF_IMAGE"&&file.isDtf===true&&file.previewUrl&&!["DETACHED","HISTORY"].includes(text(file.revisionState)));
  const dtfImage=dtfImages[0]||null;
  const lastFile=latestDesignFile(model,files);
  const analysisFiles=files.filter(file=>file.role!=="MODEL_IMAGE"||isDesignCover(file));
  const technicalEvidence=modelTechnicalEvidence(operations,files);
  const operationsWithEvidence=operations.map((operation,index)=>({...operation,placementEvidence:technicalEvidence.operationStates[index]}));
  const sourceModifiedAt = text(
    model.sourceModifiedAt ||
      mainImage?.sourceModifiedAt ||
      mainImage?.metadata?.sourceModifiedAt ||
      "",
  );
  return {
    ...model,
    id: text(model.id || model.fileName),
    modelCode: text(model.modelCode || model.modelName),
    modelName: text(model.modelName || model.modelCode || "Adsız Model"),
    companyId: text(model.companyId),
    companyName: text(model.companyName),
    status: text(model.status || "NEW_ARRIVAL"),
    sourceType: text(model.sourceType || "MANUAL_UPLOAD"),
    operations:operationsWithEvidence,
    files,
    mainImage,
    dtfImage,
    lastFileAddedAt:lastFile.addedAt,lastFileName:lastFile.fileName,lastFileRole:lastFile.role,lastFileSourceModifiedAt:lastFile.sourceModifiedAt,
    technicalEvidence,
    sourceModifiedAt,
    totals: calculateTotals(operations),
    metadata: objectOf(model.metadata),
    aiReviewStatus: !designAnalysisFingerprint({...model,files:analysisFiles,mainImage}) ? "MISSING" :
      needsAiAnalysis({...model,files:analysisFiles,mainImage}) ? (["FAILED","WAITING_PREVIEW"].includes(model.metadata?.analysis?.visionStatus)||(model.metadata?.aiAutoAttemptFingerprint===designAnalysisFingerprint({...model,files:analysisFiles,mainImage})&&Number(model.metadata?.aiAutoAttemptVersion||0)>=5) ? "REVIEW" : "PENDING") :
      model.metadata?.analysis?.sourceQuality==="DRIVE_PREVIEW" ? "PREVIEW_ANALYZED" : "ANALYZED",
  };
}

async function getModel(
  c: Context<AppEnv>,
  id: string,
  slug: string,
): Promise<Row | null> {
  const [workflowRow,canonicalRow,revisions]=await Promise.all([storeGet(c,MODEL_SCOPE,id,slug),canonicalModelRow(c,id,slug),readRevisionRelations(c,slug,id)]);
  if (!workflowRow && !canonicalRow) return null;
  if (!workflowRow && canonicalRow) return modelView(projectRevisionFiles(canonicalRecordView(canonicalRow),revisions));
  const workflow = modelView(workflowRow || {});
  if (!canonicalRow) return null;
  const canonical = canonicalRecordView(canonicalRow);
  return modelView(projectRevisionFiles({
    ...workflow,
    ...canonical,
    operations: workflow.operations,
    files: workflow.files,
    metadata: workflow.metadata,
    mainImage: workflow.mainImage || canonical.mainImage,
    status: workflow.status || canonical.status,
    sourceType: workflow.sourceType || canonical.sourceType,
  },revisions));
}

async function saveModel(
  c: Context<AppEnv>,
  id: string,
  data: Row,
  slug: string,
): Promise<Row> {
  const [current,revisions]=await Promise.all([storeGet(c,MODEL_SCOPE,id,slug),readRevisionRelations(c,slug,id)]);
  const operations = (
    Array.isArray(data.operations)
      ? data.operations
      : Array.isArray(current?.operations)
        ? current.operations
        : []
  ).map(normalizeOperation);
  const saved = await storePut(
    c,
    MODEL_SCOPE,
    id,
    projectRevisionFiles({
      ...current,
      ...data,
      id,
      operations,
      files: Array.isArray(data.files) ? data.files.map(fileView) : current?.files || [],
      createdAt: current?.createdAt || data.createdAt || nowIso(),
    },revisions),
    slug,
  );
  const view = modelView(saved);
  await upsertCanonicalModel(c, id, view, slug);
  return view;
}

function parseChannelsText(value: unknown) {
  return text(value)
    .split(/\r?\n|,|;/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) =>
      normalizeChannel(
        {
          rawName: line,
          normalizedName: line,
          colorCode: line.match(/\b\d{2}-\d{4}\b/)?.[0] || "",
        },
        index,
      ),
    );
}

async function updateOperationInModel(
  c: Context<AppEnv>,
  operationId: string,
  slug: string,
  updater: (operation: Row, model: Row) => Row | null,
  modelId = "",
): Promise<Row | null> {
  const direct=modelId?await storeGet(c,MODEL_SCOPE,modelId,slug):null;
  const models = modelId?(direct?[direct]:[]):await storeList(c, MODEL_SCOPE, slug);
  for (const raw of models) {
    const model = modelView(raw);
    const index = model.operations.findIndex((operation: Row) => operation.id === operationId);
    if (index < 0) continue;
    const next = updater(model.operations[index], model);
    const operations = [...model.operations];
    if (next === null) operations.splice(index, 1);
    else operations[index] = normalizeOperation(next, index);
    return saveModel(c, model.id, { ...model, operations }, slug);
  }
  return null;
}

async function findChannel(
  c: Context<AppEnv>,
  channelId: string,
  slug: string,
) {
  const models = await storeList(c, MODEL_SCOPE, slug);
  for (const raw of models) {
    const model = modelView(raw);
    for (const operation of model.operations) {
      const index = operation.channels.findIndex((row: Row) => row.id === channelId);
      if (index >= 0) return { model, operation, index };
    }
  }
  return null;
}

async function findGroup(c: Context<AppEnv>, groupId: string, slug: string) {
  const models = await storeList(c, MODEL_SCOPE, slug);
  for (const raw of models) {
    const model = modelView(raw);
    for (const operation of model.operations) {
      const index = operation.colorGroups.findIndex((row: Row) => row.id === groupId);
      if (index >= 0) return { model, operation, index };
    }
  }
  return null;
}

async function scanInbox(c: Context<AppEnv>, slug: string) {
  const prefix = `desen/inbox/${slug}/`;
  const listed = await c.env.FILES.list({ prefix, limit: 1000 });
  const current = await storeList(c, INBOX_SCOPE, slug);
  const byKey = new Map(current.map((row) => [text(row.storageKey), row]));
  const rows: Row[] = [];
  for (const object of listed.objects) {
    const fileName = object.key.slice(prefix.length);
    if (!fileName || fileName.endsWith("/")) continue;
    const previous = byKey.get(object.key);
    const id = text(previous?.id || stableId(object.key));
    const area = inferArea(fileName);
    const row = await storePut(
      c,
      INBOX_SCOPE,
      id,
      {
        ...previous,
        id,
        storageKey: object.key,
        fileName,
        fileSize: object.size,
        etag: object.etag,
        uploadedAt: object.uploaded?.toISOString?.() || previous?.uploadedAt || nowIso(),
        suggestedRole: inferRole(fileName),
        suggestedPrintAreaCode: area[0],
        suggestedPrintAreaName: area[1],
        modelName: dtfImageNameCandidate(fileName) || modelRoot(fileName),
        printTypeHint: hasDtfImageSuffix(fileName) ? "DTF" : "UNKNOWN",
        status: previous?.status && previous.status !== "MISSING" ? previous.status : "READY",
        metadata: {
          ...(object.customMetadata || {}),
          imagePreview: /\.(png|jpe?g|webp|gif)$/i.test(fileName),
        },
        previewUrl: `/api/desen/workflow/inbox/${encodeURIComponent(id)}/preview`,
      },
      slug,
    );
    rows.push(row);
  }
  for (const previous of current) {
    if (!rows.some((row) => row.storageKey === previous.storageKey) && previous.status === "READY") {
      await storePut(c, INBOX_SCOPE, text(previous.id), { ...previous, status: "MISSING" }, slug);
    }
  }
  return inboxPayload(rows.filter((row) => !["IGNORED", "PROCESSED"].includes(row.status)), prefix);
}

function inboxPayload(rows: Row[], folderPath: string) {
  const groupsMap = new Map<string, Row[]>();
  rows.forEach((row) => {
    const nameKey = normalize(row.modelName) || text(row.id);
    const key = hasDtfImageSuffix(row.fileName) ? `DTF_REVIEW:${nameKey}` : nameKey;
    const current = groupsMap.get(key) || [];
    current.push(row);
    groupsMap.set(key, current);
  });
  const groups = [...groupsMap.entries()].map(([key, files]) => {
    const roles = new Set(files.map((file) => file.suggestedRole));
    const statuses = new Set(files.map((file) => file.status));
    const status = files.some(file=>hasDtfImageSuffix(file.fileName))
      ? "INCOMPLETE"
      : statuses.has("ERROR")
      ? "ERROR"
      : roles.has("MODEL_IMAGE") && roles.has("CHANNEL_IMAGE")
        ? "READY"
        : "INCOMPLETE";
    return {
      id: stableId(`group:${key}`),
      modelName: files[0]?.modelName || key,
      fileCount: files.length,
      hasModelImage: roles.has("MODEL_IMAGE"),
      hasChannelImage: roles.has("CHANNEL_IMAGE"),
      status,
      files,
    };
  });
  return {
    items: rows,
    groups,
    summary: {
      readyFiles: rows.filter((row) => row.status === "READY").length,
      suggestedGroups: groups.length,
      missingModelImage: groups.filter((group) => !group.hasModelImage).length,
      missingChannelImage: groups.filter((group) => !group.hasChannelImage).length,
      duplicates: rows.filter((row) => row.status === "DUPLICATE").length,
      errors: rows.filter((row) => ["ERROR", "UNSUPPORTED"].includes(row.status)).length,
    },
    folderPath,
    lastScanAt: nowIso(),
    storageMode: "R2",
  };
}

async function moveObject(
  c: Context<AppEnv>,
  sourceKey: string,
  targetKey: string,
) {
  const source = await c.env.FILES.get(sourceKey);
  if (!source) return false;
  await c.env.FILES.put(targetKey, source.body, {
    httpMetadata: source.httpMetadata,
    customMetadata: source.customMetadata,
  });
  await c.env.FILES.delete(sourceKey);
  return true;
}

async function resolveInboxModelId(c: Context<AppEnv>, body: Row, slug: string) {
  const requestedId = text(body.id || body.modelId);
  if (requestedId) return requestedId;
  const modelName = text(body.modelName || body.modelCode);
  const companyId = text(body.companyId);
  const orderNo = text(body.orderNo || body.siparisNo);
  const matches = (await listWorkflowModels(c, slug)).filter((row) => {
    if (["ARCHIVE", "PASSIVE", "INACTIVE"].includes(upper(row.status))) return false;
    if (normalize(row.modelName) !== normalize(modelName)) return false;
    if (companyId && text(row.companyId) !== companyId) return false;
    if (orderNo && normalize(row.orderNo) !== normalize(orderNo)) return false;
    return true;
  });
  if (matches.length === 1) return text(matches[0].id);
  if (matches.length > 1) {
    throw new Error(`${modelName} için birden fazla aktif model bulundu. Yeni kayıt açılmadı; önce model kartlarını birleştirin.`);
  }
  return crypto.randomUUID();
}

function mergeModelFiles(currentFiles: Row[], incomingFiles: Row[]) {
  const map = new Map<string, Row>();
  for (const file of [...currentFiles, ...incomingFiles]) {
    const key = text(file.fileHash || file.hash || file.storageKey || `${file.fileName}:${file.role}:${file.printAreaCode}`);
    if (!key) continue;
    map.set(key, file);
  }
  return [...map.values()];
}
async function processInboxModel(c: Context<AppEnv>, body: Row, slug: string) {
  const modelName = text(body.modelName || body.modelCode);
  if (!modelName) throw new Error("Model adı zorunludur.");
  const queueIds = Array.isArray(body.queueIds) ? body.queueIds.map(text) : [];
  const inboxRows = await storeList(c, INBOX_SCOPE, slug);
  const selected = inboxRows.filter((row) => queueIds.includes(text(row.id)));
  // Validate the actual stored names before resolving a model or moving any object.
  for(const item of selected) assertLegacyDesignImageAllowed(item.fileName);
  const id = await resolveInboxModelId(c, body, slug);
  const files: Row[] = [];
  for (const item of selected) {
    const targetKey = `desen/models/${slug}/${id}/${safeName(item.fileName)}`;
    await moveObject(c, text(item.storageKey), targetKey);
    const fileId = crypto.randomUUID();
    files.push(
      fileView({
        id: fileId,
        fileName: item.fileName,
        storageKey: targetKey,
        role:
          body.files?.find?.((file: Row) => text(file.queueId) === text(item.id))?.role ||
          item.suggestedRole,
        printAreaCode:
          body.files?.find?.((file: Row) => text(file.queueId) === text(item.id))?.printAreaCode ||
          item.suggestedPrintAreaCode,
        contentType: item.metadata?.contentType || "",
        fileHash: text(item.fileHash || item.hash),
        createdAt: nowIso(),
      }),
    );
    await storePut(c, INBOX_SCOPE, text(item.id), { ...item, status: "PROCESSED", modelId: id }, slug);
  }
  const existingModel = await getModel(c, id, slug);
  const saved = await saveModel(
    c,
    id,
    {
      ...body,
      operations: existingModel?.operations?.length ? existingModel.operations : body.operations,
      id,
      modelName,
      modelCode: text(body.modelCode || modelName),
      status: text(body.status || "CHANNEL_REVIEW_PENDING"),
      sourceType: text(body.sourceType || "FOLDER_SCAN"),
      files: mergeModelFiles(existingModel?.files || [], files),
      createdAt: nowIso(),
    },
    slug,
  );
  return analyzeAndSave(c, saved, slug);
}

function analysisFromModel(model: Row) {
  const source = normalize(
    `${model.modelName} ${model.modelCode} ${model.designName} ${model.groundColor} ${model.notes} ${model.operations
      .flatMap((operation: Row) => operation.channels || [])
      .map((channel: Row) => `${channel.rawName} ${channel.colorCode}`)
      .join(" ")}`,
  );
  const pantoneCodes = [...new Set(source.match(/\b\d{2}-\d{4}\b/g) || [])];
  const characters = [...new Set(source.match(/\b[A-Z]{2,}\b/g) || [])].slice(0, 20);
  return {
    pantoneCodes,
    characters,
    themes: [],
    shapes: [],
    analyzedAt: nowIso(),
    analysisMode: "METADATA_INDEX",
    note: "Görsel OCR yapılmadı; model, kanal ve açıklama metinleri indekslendi.",
  };
}

export async function analyzeAndSave(c: Context<AppEnv>, model: Row, slug: string, force=false) {
  const view=modelView(model);
  const deferred=(reason:string)=>({...view,metadata:{...view.metadata,analysis:{visionStatus:"FAILED",analysisMode:"REVIEW_REQUIRED",note:reason}}});
  // Strict tenant read; never analyze a legacy unscoped JSON record.
  const read=()=>c.env.DB.prepare("SELECT id,data FROM json_store WHERE scope=? AND main_company_slug=? AND file_name=? LIMIT 1")
    .bind(MODEL_SCOPE,slug,view.id).first<Row>();
  try{
    const before=await read();
    if(!before)return deferred("Modelin firma kapsamlı Desen kaydı bulunamadı.");
    const source=modelView(objectOf(before.data));
    const fingerprint=designAnalysisFingerprint(source);
    if(!fingerprint||(!force&&!needsAiAnalysis(source)))return source;
    const analysis=await analyzeDesignWithAi(c,source,slug);
    const current=await read();
    if(!current)return deferred("Model artık mevcut değil.");
    const currentData=objectOf(current.data);
    if(designAnalysisFingerprint(modelView(currentData))!==fingerprint)return deferred("Görsel değişti; yeniden kontrol gerekli.");
    // AI writes only its own metadata. No model status, customer, files,
    // production plan, canonical model or business date is overwritten.
    const previousAnalysis=objectOf(currentData.metadata?.analysis);
    // A failed re-analysis must not erase a usable index of the same image.
    if(analysis.visionStatus!=="COMPLETED" && previousAnalysis.visionStatus==="COMPLETED" && previousAnalysis.sourceFingerprint===fingerprint)return deferred("Yeni görsel analizi tamamlanamadı; önceki indeks korundu.");
    const payload={...currentData,metadata:{...objectOf(currentData.metadata),analysis}};
    const result=await c.env.DB.prepare("UPDATE json_store SET data=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?")
      .bind(JSON.stringify(payload),current.id,MODEL_SCOPE,slug,current.data).run();
    if(Number(result.meta?.changes||0)!==1)return deferred("Model eşzamanlı değişti; yeniden kontrol gerekli.");
    return modelView(payload);
  }catch{return deferred("Yapay zekâ kontrolü tamamlanamadı.");}
}

// Called only after a verified primary File Hub relation. CAS prevents the
// scheduled lane and the immediate upload lane from claiming the same image.
export async function runFreshDesignAiForModel(c:Context<AppEnv>,slug:string,modelId:string){
  const row=await c.env.DB.prepare("SELECT id,data FROM json_store WHERE scope=? AND main_company_slug=? AND file_name=? LIMIT 1").bind(MODEL_SCOPE,slug,modelId).first<Row>();
  if(!row)return;
  const raw=objectOf(row.data),model=modelView(raw),fingerprint=designAnalysisFingerprint(model);
  if(!fingerprint||!needsAiAnalysis(model)||(model.metadata?.aiAutoAttemptFingerprint===fingerprint&&Number(model.metadata?.aiAutoAttemptVersion||0)>=5))return;
  const next={...raw,metadata:{...objectOf(raw.metadata),aiAutoAttemptFingerprint:fingerprint,aiAutoAttemptVersion:5,aiAutoAttemptAt:nowIso()}};
  const claimed=await c.env.DB.prepare("UPDATE json_store SET data=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?").bind(JSON.stringify(next),row.id,MODEL_SCOPE,slug,row.data).run();
  if(Number(claimed.meta?.changes||0)===1)await analyzeAndSave(c,model,slug);
}

// Existing maintenance cron, no new scanner or GitHub workflow. Fresh primary
// Google Drive changes get a bounded, automatic lane on every five-minute tick.
// Historical archive review retains the old one-attempt/hour policy.
export async function runScheduledDesignAiReview(env:Cloudflare.Env,scheduledTime:number){
  const at=new Date(scheduledTime);
  if(!Number.isFinite(at.getTime())||!env.AI||Date.now()-at.getTime()>3600000)return;
  const c={env} as Context<AppEnv>;
  const prioritySince=new Date(at.getTime()-86400000).toISOString();
  const baseQuery="SELECT DISTINCT j.id,j.main_company_slug,j.file_name,j.data FROM json_store j JOIN model_records m ON m.id=j.file_name AND m.main_company_slug=j.main_company_slug AND m.deleted_at IS NULL JOIN main_companies mc ON mc.slug=j.main_company_slug AND COALESCE(mc.is_active,1)=1 JOIN json_each(CASE WHEN json_valid(j.data) THEN j.data ELSE '{}' END,'$.files') f ON json_extract(f.value,'$.role')='MODEL_IMAGE' JOIN file_hub_assets a ON a.id=json_extract(f.value,'$.fileHubAssetId') AND a.main_company_slug=j.main_company_slug AND a.status='AVAILABLE' WHERE j.scope=? AND j.main_company_slug IS NOT NULL AND UPPER(COALESCE(m.status,'')) NOT IN ('ARCHIVE','ARCHIVED','CANCELLED','IPTAL') AND (COALESCE(CAST(json_extract(j.data,'$.metadata.aiAutoAttemptVersion') AS INTEGER),0)<5 OR COALESCE(json_extract(j.data,'$.metadata.aiAutoAttemptFingerprint'),'')<>(a.id||':'||COALESCE(NULLIF(json_extract(f.value,'$.sourceSha256'),''),NULLIF(json_extract(f.value,'$.fileHash'),''),NULLIF(json_extract(f.value,'$.sourceModifiedAt'),''),NULLIF(json_extract(f.value,'$.storageKey'),''),''))) AND (COALESCE(CAST(json_extract(j.data,'$.metadata.analysis.analysisVersion') AS INTEGER),0)<5 OR COALESCE(json_extract(j.data,'$.metadata.analysis.visionStatus'),'')<>'COMPLETED' OR COALESCE(json_extract(j.data,'$.metadata.analysis.sourceFingerprint'),'')<>(a.id||':'||COALESCE(NULLIF(json_extract(f.value,'$.sourceSha256'),''),NULLIF(json_extract(f.value,'$.fileHash'),''),NULLIF(json_extract(f.value,'$.sourceModifiedAt'),''),NULLIF(json_extract(f.value,'$.storageKey'),''),'')))";
  const queryCandidates=async(fresh:boolean)=>{
    const priority=fresh?" AND json_extract(f.value,'$.autoAnalysisPriorityAt')>=?":"";
    const order=fresh?" ORDER BY j.updated_at ASC LIMIT 32":" ORDER BY j.updated_at ASC LIMIT 32";
    const args=fresh?[MODEL_SCOPE,prioritySince]:[MODEL_SCOPE];
    const result=await env.DB.prepare(baseQuery+priority+order).bind(...args).all<Row>();
    return (result.results||[]).map(row=>({row,model:modelView(objectOf(row.data))})).filter(({model})=>{
      const fingerprint=designAnalysisFingerprint(model);
      return Boolean(fingerprint)&&needsAiAnalysis(model)&&(model.metadata?.aiAutoAttemptFingerprint!==fingerprint||Number(model.metadata?.aiAutoAttemptVersion||0)<5);
    });
  };
  const attempt=async(candidate:{row:Row,model:Row},windowKey:string)=>{
    const {row,model}=candidate,slug=text(row.main_company_slug),fingerprint=designAnalysisFingerprint(model);
    const lease=await env.DB.prepare("INSERT OR IGNORE INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
      .bind(windowKey,"DESEN_AI_AUTO_WINDOW",slug,windowKey,JSON.stringify({scheduledAt:at.toISOString()}),nowIso(),nowIso()).run();
    if(Number(lease.meta?.changes||0)!==1)return;
    const raw=objectOf(row.data),next={...raw,metadata:{...objectOf(raw.metadata),aiAutoAttemptFingerprint:fingerprint,aiAutoAttemptVersion:5,aiAutoAttemptAt:nowIso()}};
    const claimed=await env.DB.prepare("UPDATE json_store SET data=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?")
      .bind(JSON.stringify(next),row.id,MODEL_SCOPE,slug,row.data).run();
    if(Number(claimed.meta?.changes||0)!==1)return;
    await analyzeAndSave(c,model,slug);
  };
  const fresh=await queryCandidates(true);
  // Conservative global cap: protect the existing accounting/mail maintenance
  // and honor the existing per-company AI allowance inside analyzeDesignWithAi.
  if(fresh.length){
    for(const [index,candidate] of fresh.slice(0,3).entries()){
      await attempt(candidate,"desen-ai-tick-"+at.toISOString().slice(0,16)+"-"+index);
    }
  }
  if(at.getUTCMinutes()!==10||fresh.length)return;
  const historical=await queryCandidates(false);
  if(historical.length)await attempt(historical[0],"desen-ai-hour-"+at.toISOString().slice(0,13));
}

async function syncDyehouse(c: Context<AppEnv>, model: Row, slug: string) {
  const jobId = `design-${model.id}`;
  const operations = model.operations || [];
  const colorSources: Row[] = [];
  for (const operation of operations) {
    const groups = operation.colorGroups?.length
      ? operation.colorGroups
      : (operation.channels || [])
          .filter((channel: Row) => channel.included !== false)
          .map((channel: Row) => ({
            id: channel.id,
            groupKey: channel.groupKey || channel.id,
            displayName: channel.normalizedName || channel.rawName,
            colorCode: channel.colorCode,
            registeredColorId: channel.registeredColorId,
            moldCount: channel.moldCount || 1,
          }));
    groups.forEach((group: Row) =>
      colorSources.push({ ...group, printRegion: operation.printAreaName }),
    );
  }
  const priorJob=await storeGet(c,BOYAHANE_JOB_SCOPE,jobId,slug);
  const priorColors=(await storeList(c,BOYAHANE_COLOR_SCOPE,slug)).filter(row=>text(row.jobId||row.dyehouseModelId)===jobId);
  // Never rewrite a dyehouse job once preparation or stock consumption may have started.
  if(priorJob&&(!["WAITING",""].includes(upper(priorJob.status))||priorColors.some(row=>!["WAITING","DRAFT",""].includes(upper(row.status))))){
    return {job:priorJob,jobId,colorCount:priorColors.length,reviewRequired:true,reason:"DYEHOUSE_JOB_ALREADY_STARTED"};
  }
  const job = await storePut(
    c,
    BOYAHANE_JOB_SCOPE,
    jobId,
    {
      ...priorJob,
      id: jobId,
      designId: model.id,
      modelCardId: model.id,
      modelName: model.modelName,
      companyId: model.companyId,
      companyName: model.companyName,
      orderNo: model.orderNo || "",
      printRegion: operations.map((row: Row) => row.printAreaName).filter(Boolean).join(", "),
      plannedQuantity: num(model.plannedQuantity),
      channelCount: model.totals.activeChannelCount,
      uniqueColorCount: model.totals.uniqueColorCount,
      moldCount: model.totals.totalMoldCount,
      imageUrl: model.mainImage?.thumbnailUrl || model.mainImage?.previewUrl || "",
      status: priorJob?.status||"WAITING",
      priority: priorJob?.priority||"NORMAL",
      source: "DESEN_WORKFLOW",
      createdAt: priorJob?.createdAt||nowIso(),
    },
    slug,
  );
  const existingColors=priorColors;
  const activeKeys = new Set<string>();
  for (const source of colorSources) {
    const key = text(source.id || source.groupKey || stableId(JSON.stringify(source)));
    activeKeys.add(key);
    const id = `design-color-${stableId(`${model.id}:${key}`).slice(4)}`;
    const current = existingColors.find(
      (row) => text(row.sourceChannelKey) === `design:${key}` || text(row.id) === id,
    );
    await storePut(
      c,
      BOYAHANE_COLOR_SCOPE,
      id,
      {
        ...current,
        id,
        jobId,
        dyehouseModelId: jobId,
        registeredColorId: text(source.registeredColorId) || null,
        sourceChannelKey: `design:${key}`,
        colorName: text(source.displayName || source.colorCode || "Tanımsız Renk"),
        pantone: text(source.colorCode),
        paintType: text(current?.paintType || "SUBAZLI"),
        recipeId: current?.recipeId || null,
        printRegion: text(source.printRegion),
        plannedKg: num(current?.plannedKg),
        status: current?.status || "WAITING",
        moldCount: num(source.moldCount || 1),
        createdAt: current?.createdAt || nowIso(),
      },
      slug,
    );
  }
  for (const old of existingColors) {
    const key = text(old.sourceChannelKey).replace(/^design:/, "");
    if (key && !activeKeys.has(key) && !["COMPLETED", "CANCELLED"].includes(upper(old.status))) {
      await storePut(c, BOYAHANE_COLOR_SCOPE, text(old.id), { ...old, status: "CANCELLED" }, slug);
    }
  }
  const updatedOperations = operations.map((operation: Row) => ({
    ...operation,
    dyehouseStatus: model.totals.unresolvedColorCount === 0 ? "READY" : "WAITING",
  }));
  await saveModel(
    c,
    model.id,
    {
      ...model,
      operations: updatedOperations,
      status:
        model.totals.unresolvedColorCount === 0
          ? "DYEHOUSE_READY"
          : "COLOR_MATCH_MISSING",
      dyehouseJobId: jobId,
      dyehouseSyncedAt: nowIso(),
    },
    slug,
  );
  return { job, jobId, colorCount: colorSources.length };
}


function isoDateKey(value: unknown) {
  const raw = text(value);
  if (!raw) return "";
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

function filterModelRows(c: Context<AppEnv>, rows: Row[]) {
  const q = normalize(c.req.query("q"));
  const companyId = text(c.req.query("companyId"));
  const status = text(c.req.query("status"));
  const printAreaCode = text(c.req.query("printAreaCode"));
  const printType=text(c.req.query("printType"));
  const placementStatus = text(c.req.query("placementStatus"));
  const dyehouseStatus = text(c.req.query("dyehouseStatus"));
  const dateField = text(c.req.query("dateField") || "modelSourceCreatedAt");
  const dateFrom = text(c.req.query("dateFrom"));
  const dateTo = text(c.req.query("dateTo"));
  const sort = text(c.req.query("sort") || "model_date_desc");

  const filtered = rows
    .filter((row) => row.status !== "ARCHIVE" || status === "ARCHIVE")
    .filter(
      (row) =>
        !q ||
        normalize(
          `${row.modelName} ${row.modelCode} ${row.companyName} ${JSON.stringify(row.metadata)}`,
        ).includes(q),
    )
    .filter((row) => !companyId || row.companyId === companyId)
    .filter(row=>!printType||(printType==="UNKNOWN"?!row.printJobTypes?.length:["EMP","DTF"].includes(printType)&&row.printJobTypes?.includes(printType)))
    .filter(row=>matchesDesenIssue(row,text(c.req.query("issue"))))
    .filter((row) => !status || row.status === status)
    .filter(
      (row) =>
        !printAreaCode ||
        row.operations.some((operation: Row) => operation.printAreaCode === printAreaCode),
    )
    .filter(
      (row) =>
        !placementStatus ||
        row.operations.some(
          (operation: Row) => operation.placementEvidence === placementStatus,
        ),
    )
    .filter(
      (row) =>
        !dyehouseStatus ||
        row.operations.some(
          (operation: Row) => operation.dyehouseStatus === dyehouseStatus,
        ),
    )
    .filter((row) => {
      if (!dateFrom && !dateTo) return true;
      const value =
        dateField === "modelSourceCreatedAt" ? row.modelSourceCreatedAt : dateField === "lastFileAddedAt" ? row.lastFileAddedAt : dateField === "sourceModifiedAt"
          ? row.sourceModifiedAt
          : dateField === "updatedAt"
            ? row.updatedAt
            : row.createdAt;
      const key = isoDateKey(value);
      if (!key) return false;
      if (dateFrom && key < dateFrom) return false;
      if (dateTo && key > dateTo) return false;
      return true;
    });

  const byTime = (value: unknown) => {
    const ms = Date.parse(text(value));
    return Number.isFinite(ms) ? ms : 0;
  };
  filtered.sort((a, b) => {
    if (sort === "name_asc")
      return text(a.modelName).localeCompare(text(b.modelName), "tr");
    if (sort === "model_date_desc" || sort === "model_date_asc") {
      const at=byTime(a.modelSourceCreatedAt),bt=byTime(b.modelSourceCreatedAt);
      return (!at||!bt?Number(!at)-Number(!bt):sort==="model_date_asc"?at-bt:bt-at)||text(a.modelName).localeCompare(text(b.modelName),"tr")||text(a.id).localeCompare(text(b.id));
    }
    if (sort === "file_added_desc" || sort === "file_added_asc")
      return (sort==="file_added_asc"?byTime(a.lastFileAddedAt)-byTime(b.lastFileAddedAt):byTime(b.lastFileAddedAt)-byTime(a.lastFileAddedAt))||text(a.id).localeCompare(text(b.id));
    if (sort === "source_desc" || sort === "source_asc")
      return (sort==="source_asc"?byTime(a.sourceModifiedAt)-byTime(b.sourceModifiedAt):byTime(b.sourceModifiedAt)-byTime(a.sourceModifiedAt))||text(a.id).localeCompare(text(b.id));
    if (sort === "updated_desc")
      return byTime(b.updatedAt) - byTime(a.updatedAt);
    return (sort==="created_asc"?byTime(a.createdAt)-byTime(b.createdAt):byTime(b.createdAt)-byTime(a.createdAt))||text(a.id).localeCompare(text(b.id));
  });
  return filtered;
}

function designSummary(rows: Row[]) {
  const newArrival = rows.filter((row) => row.status === "NEW_ARRIVAL").length;
  const channelImageMissing = rows.filter(
    (row) => row.status === "CHANNEL_IMAGE_MISSING",
  ).length;
  const channelReviewPending = rows.filter(
    (row) => row.status === "CHANNEL_REVIEW_PENDING",
  ).length;
  const colorMatchMissing = rows.filter(
    (row) => row.status === "COLOR_MATCH_MISSING",
  ).length;
  const placementWaiting=rows.filter(row=>row.technicalEvidence?.placement==="WAITING").length;
  const technicalReview=rows.filter(row=>row.technicalEvidence?.placement==="REVIEW").length;
  const placementReady=rows.filter(row=>row.technicalEvidence?.placement==="READY").length;
  const placementArchiveClosed=rows.filter(row=>row.technicalEvidence?.placement==="ARCHIVE_CLOSED").length;
  const revisionPending=rows.filter(row=>row.technicalEvidence?.placement==="REVISION_PENDING").length;
  const dyehouseReady=rows.filter(row=>row.technicalEvidence?.dyehouseReady===true).length;
  const productionReady=rows.filter(row=>row.technicalEvidence?.productionPrepared===true).length;
  const noImage=rows.filter(row=>!row.mainImage).length;
  const noChannels=rows.filter(row=>matchesDesenIssue(row,"NO_CHANNELS")).length;
  const aiPending=rows.filter(row=>matchesDesenIssue(row,"AI_PENDING")).length;
  const aiReview=rows.filter(row=>matchesDesenIssue(row,"AI_REVIEW")).length;
  const missingCompany=rows.filter(row=>!row.companyId).length;
  const unresolvedColorCount = rows.reduce(
    (sum, row) => sum + num(row.totals.unresolvedColorCount),
    0,
  );
  return {
    totalModels: rows.length,
    modelCount: rows.length,
    newArrival,
    channelImageMissing,
    channelReviewPending,
    colorMatchMissing,
    placementWaiting,technicalReview,placementReady,placementArchiveClosed,revisionPending,noImage,noChannels,aiPending,aiReview,missingCompany,
    dyehouseReady,
    readyForDyehouse: dyehouseReady,
    productionReady,
    unresolvedColorCount,
  };
}

export function registerDesenWorkflowRoutes(app: Hono<AppEnv>) {
  registerDesenPrintJobRoutes(app);
  // Lightweight receipt feed: only newly linked JPEGs from the existing Drive
  // delta/STD02 flow. No write, new model, public link or archive scan here.
  app.get("/api/desen/workflow/image-arrivals", async(c)=>{
    const user=await getAuthenticatedUser(c) as Row|null;
    const tenants=accountingTenantCandidates(text(c.req.query("mainCompanySlug")),text(c.req.header("X-KYERP-Tenant-Slug")),{});
    const permission=(Array.isArray(user?.permissions)?user.permissions:[]).find((p:Row)=>upper(p.moduleKey||p.module_key)==="DESEN");
    if(!user||tenants.length!==1||!accountingTenantReadAllowed(user,tenants[0])||(!["SUPER_ADMIN","ADMIN","COMPANY_ADMIN"].includes(upper(user.role))&&permission?.canView!==true&&Number(permission?.can_view||0)!==1))
      return c.json(errorBody("DESEN_FORBIDDEN","Desen görüntüleme yetkisi gerekli."),403);
    const slug=tenants[0],after=text(c.req.query("after")),afterId=text(c.req.query("afterId"));
    c.header("Cache-Control","private, no-store");
    if(!after)return c.json({ok:true,data:{rows:[],cursor:{at:nowIso(),id:""}}});
    if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(after)||!Number.isFinite(Date.parse(after))||afterId.length>100)
      return c.json(errorBody("ARRIVAL_CURSOR_INVALID","Gelen görsel imleci geçersiz."),400);
    const rows=(await c.env.DB.prepare(`
      SELECT m.id,m.model_name,m.model_code,m.company_id,m.customer_id,m.customer_name,m.status,m.raw,m.image_url,
      r.id arrival_id,r.created_at arrival_at,a.id asset_id,a.file_name,r.relation_type
      FROM file_hub_relations r
      JOIN file_hub_assets a ON a.id=r.file_asset_id AND a.main_company_slug=r.main_company_slug AND a.status='AVAILABLE'
      JOIN model_records m ON m.id=r.entity_id AND m.main_company_slug=r.main_company_slug AND m.deleted_at IS NULL
      WHERE r.main_company_slug=? AND r.entity_type='MODEL'
      AND (r.created_at>? OR (r.created_at=? AND r.id>?))
      AND r.relation_type IN ('MODEL_IMAGE','REVISION_IMAGE','DTF_IMAGE') AND UPPER(a.extension) IN ('JPG','JPEG')
      AND a.source_type='CLOUD_API' AND a.mime_type='image/jpeg'
      AND json_extract(CASE WHEN json_valid(r.metadata) THEN r.metadata ELSE '{}' END,'$.imageArrival')=1
      AND COALESCE(json_extract(CASE WHEN json_valid(r.metadata) THEN r.metadata ELSE '{}' END,'$.designRevision.state'),'') NOT IN ('DETACHED','HISTORY')
      AND UPPER(COALESCE(m.status,'')) NOT IN ('ARCHIVE','ARCHIVED','CANCELLED','IPTAL')
      AND EXISTS(SELECT 1 FROM file_hub_locations l JOIN file_hub_connections sc ON sc.id=l.storage_connection_id AND sc.main_company_slug=l.main_company_slug
        WHERE l.main_company_slug=r.main_company_slug AND l.file_asset_id=a.id AND l.is_available=1 AND sc.is_active=1 AND sc.provider_type='GOOGLE_DRIVE')
      AND EXISTS(SELECT 1 FROM json_store j,json_each(CASE WHEN json_valid(j.data) THEN j.data ELSE '{}' END,'$.files') f
        WHERE j.main_company_slug=r.main_company_slug AND j.scope='DESEN_WORKFLOW_MODEL' AND j.file_name=m.id
        AND COALESCE(json_extract(f.value,'$.fileHubAssetId'),json_extract(f.value,'$.id'))=a.id
        AND json_extract(f.value,'$.role')=r.relation_type)
      ORDER BY r.created_at ASC,r.id ASC LIMIT 50
    `).bind(slug,after,after,afterId).all<Row>()).results||[];
    const last=rows[rows.length-1];
    return c.json({ok:true,data:{rows:rows.map(row=>({id:row.arrival_id,at:row.arrival_at,fileName:row.file_name,assetId:row.asset_id,role:row.relation_type,identity:model360PublicIdentity(row)})),cursor:last?{at:last.arrival_at,id:last.arrival_id}:{at:after,id:afterId}}});
  });

  app.get("/api/desen/workflow/inbox", async (c) => {
    const slug = slugOf(c);
    const rows = (await storeList(c, INBOX_SCOPE, slug)).filter(
      (row) => !["IGNORED", "PROCESSED", "MISSING"].includes(row.status),
    );
    return c.json({
      ok: true,
      success: true,
      data: inboxPayload(rows, `R2/desen/inbox/${slug}`),
    });
  });

  app.post("/api/desen/workflow/inbox/scan", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    const data = await scanInbox(c, slug);
    return c.json({ ok: true, success: true, data });
  });

  app.get("/api/desen/workflow/inbox/:id/preview", async (c) => {
    const slug = slugOf(c);
    const row = await storeGet(c, INBOX_SCOPE, c.req.param("id"), slug);
    if (!row?.storageKey) return c.json(errorBody("NOT_FOUND", "Desen dosyası bulunamadı."), 404);
    const object = await c.env.FILES.get(text(row.storageKey));
    if (!object) return c.json(errorBody("NOT_FOUND", "R2 desen dosyası bulunamadı."), 404);
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("etag", object.httpEtag);
    headers.set("cache-control", "private, max-age=60");
    return new Response(object.body, { headers });
  });

  app.post("/api/desen/workflow/inbox/process", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    try {
      const data = await processInboxModel(c, body, slug);
      return c.json({ ok: true, success: true, data }, 201);
    } catch (error) {
      return c.json(
        errorBody("INBOX_PROCESS_FAILED", error instanceof Error ? error.message : "Desen kaydedilemedi."),
        400,
      );
    }
  });

  app.post("/api/desen/workflow/inbox/process-bulk", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    const groups = Array.isArray(body.groups) ? body.groups : [];
    const saved: Row[] = [];
    const errors: Row[] = [];
    for (const group of groups) {
      try {
        saved.push(
          await processInboxModel(
            c,
            {
              ...group,
              companyId: body.companyId,
              companyName: body.companyName,
            },
            slug,
          ),
        );
      } catch (error) {
        errors.push({
          modelName: group.modelName,
          message: error instanceof Error ? error.message : "Kayıt başarısız.",
        });
      }
    }
    return c.json({
      ok: errors.length === 0,
      success: errors.length === 0,
      data: { saved: saved.length, failed: errors.length, rows: saved, errors },
    });
  });

  app.post("/api/desen/workflow/inbox/ignore", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    const ids = Array.isArray(body.ids) ? body.ids.map(text) : [];
    for (const id of ids) {
      const row = await storeGet(c, INBOX_SCOPE, id, slug);
      if (row) await storePut(c, INBOX_SCOPE, id, { ...row, status: "IGNORED" }, slug);
    }
    return c.json({ ok: true, success: true, data: { updated: ids.length } });
  });

  app.post("/api/desen/workflow/inbox/move-to-error", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    const ids = Array.isArray(body.ids) ? body.ids.map(text) : [];
    for (const id of ids) {
      const row = await storeGet(c, INBOX_SCOPE, id, slug);
      if (!row) continue;
      const target = `desen/error/${slug}/${safeName(row.fileName)}`;
      await moveObject(c, text(row.storageKey), target);
      await storePut(
        c,
        INBOX_SCOPE,
        id,
        { ...row, storageKey: target, status: "ERROR", errorReason: text(body.reason) },
        slug,
      );
    }
    return c.json({ ok: true, success: true, data: { updated: ids.length } });
  });

  app.get("/api/desen/workflow/models", async (c) => {
    const slug = slugOf(c);
    const limit = Math.min(
      2000,
      Math.max(1, num(c.req.query("limit") || 1000)),
    );
    const allRows = filterModelRows(
      c,
      await listWorkflowModels(c, slug),
    );
    const selected = allRows.slice(0, limit);
    const rows = c.req.query("view")==="compact" ? selected.map(compactDesenModel) : selected;
    return c.json({
      ok: true,
      success: true,
      data: { rows, total: allRows.length, returned: rows.length },
    });
  });

  app.get("/api/desen/workflow/models/:id", async (c) => {
    const row = await getModel(c, c.req.param("id"), slugOf(c));
    if (!row) return c.json(errorBody("NOT_FOUND", "Desen modeli bulunamadı."), 404);
    return c.json({ ok: true, success: true, data: row });
  });

  app.post("/api/desen/workflow/models", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    const modelName = text(body.modelName || body.modelCode);
    if (!modelName) return c.json(errorBody("MODEL_NAME_REQUIRED", "Model adı zorunludur."), 400);
    let identity;
    try {
      identity = await ensureCanonicalModel(c, slug, {
        modelName, modelCode: text(body.modelCode || modelName),
        companyId: text(body.companyId), companyName: text(body.companyName),
        sourceModule: "DESEN", requestedId: text(body.id),
      });
    } catch (error) {
      return c.json(errorBody("MODEL_IDENTITY_REVIEW", error instanceof Error ? error.message : String(error)), 409);
    }
    if (!identity.created) {
      const existing = await getModel(c, identity.id, slug);
      if (!existing) return c.json(errorBody("MODEL_IDENTITY_NOT_FOUND", "Kayıt bulundu ancak model kartı okunamadı."), 409);
      return c.json({ ok: true, success: true, data: { ...existing, duplicate: true } }, 200);
    }
    const id = identity.id;
    const row = await saveModel(
      c,
      id,
      {
        ...body,
        id,
        modelName,
        modelCode: text(body.modelCode || modelName),
        status: text(body.status || "NEW_ARRIVAL"),
        sourceType: text(body.sourceType || "MANUAL_UPLOAD"),
        createdAt: nowIso(),
      },
      slug,
    );
    return c.json({ ok: true, success: true, data: row }, 201);
  });

  app.put("/api/desen/workflow/models/:id", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    const current = await getModel(c, c.req.param("id"), slug);
    if (!current) return c.json(errorBody("NOT_FOUND", "Desen modeli bulunamadı."), 404);
    const row = await saveModel(c, current.id, { ...current, ...body, id: current.id }, slug);
    return c.json({ ok: true, success: true, data: row });
  });

  app.post("/api/desen/workflow/models/:id/archive", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    const current = await getModel(c, c.req.param("id"), slug);
    if (!current) return c.json(errorBody("NOT_FOUND", "Desen modeli bulunamadı."), 404);
    const row = await saveModel(
      c,
      current.id,
      { ...current, status: "ARCHIVE", archivedAt: nowIso() },
      slug,
    );
    return c.json({ ok: true, success: true, data: row });
  });

  app.post("/api/desen/workflow/models/:id/files", async (c) => {
    const slug = slugOf(c);
    const model = await getModel(c, c.req.param("id"), slug);
    if (!model) return c.json(errorBody("NOT_FOUND", "Desen modeli bulunamadı."), 404);
    const form = await c.req.parseBody();
    const file = form.file;
    if (!(file instanceof File)) {
      return c.json(errorBody("FILE_REQUIRED", "Yüklenecek dosya zorunludur."), 400);
    }
    if(text(form.fileRole)==="REGION_IMAGE"){
      const user=await getAuthenticatedUser(c) as Row|null;
      const tenants=accountingTenantCandidates(text(c.req.query("mainCompanySlug")),text(c.req.header("X-KYERP-Tenant-Slug")),{mainCompanySlug:text(form.mainCompanySlug)});
      const perm=(Array.isArray(user?.permissions)?user.permissions:[]).find((p:Row)=>text(p.moduleKey||p.module_key).toUpperCase()==="DESEN");
      if(!user||tenants.length!==1||tenants[0]!==slug||!accountingTenantReadAllowed(user,slug)||(!["SUPER_ADMIN","ADMIN"].includes(text(user.role).toUpperCase())&&perm?.canUpdate!==true&&Number(perm?.can_update||0)!==1))return c.json(errorBody("DESEN_FORBIDDEN","Desen düzenleme yetkisi gerekli."),403);
      if(!model.operations.some((op:Row)=>op.id===text(form.operationId))||!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>12*1024*1024||!verifiedDesignImageSignature(new Uint8Array(await file.slice(0,32).arrayBuffer()),file.type))return c.json(errorBody("REGION_IMAGE_INVALID","Baskı bölgesi ve geçerli görsel (en fazla 12 MB) gerekli."),422);
    }
    if(text(form.fileRole)==="MODEL_IMAGE"&&(hasDtfImageSuffix(file.name)||technicalPreviewName(file.name)||!/\.(jpe?g|png|webp)$/i.test(file.name)||!verifiedDesignImageSignature(new Uint8Array(await file.slice(0,32).arrayBuffer()),file.type)))return c.json(errorBody("MODEL_IMAGE_INVALID","Model kapağı için gerçek JPG, PNG veya WebP görseli gerekli; teknik kalıp önizlemesi kabul edilmez."),422);
    const fileId = crypto.randomUUID();
    const storageKey = `desen/models/${slug}/${model.id}/${fileId}-${safeName(file.name)}`;
    await c.env.FILES.put(storageKey, file.stream(), {
      httpMetadata: { contentType: file.type || "application/octet-stream" },
      customMetadata: {
        modelId: model.id,
        operationId: text(form.operationId),
        fileRole: text(form.fileRole || "OTHER"),
      },
    });
    const row = fileView({
      id: fileId,
      fileName: file.name,
      ...(text(form.fileRole)==="REGION_IMAGE"?{previewUrl:`/api/desen/workflow/files/${encodeURIComponent(fileId)}/preview?modelId=${encodeURIComponent(model.id)}`} : {}),
      storageKey,
      role: text(form.fileRole || "OTHER"),
      operationId: text(form.operationId),
      contentType: file.type,
      size: file.size,
      createdAt: nowIso(),
    });
    const isModelPreview = row.role === "MODEL_IMAGE";
    const saved = await saveModel(c, model.id, {
      ...model,
      // Son seçilen MODEL_IMAGE ana görsel olur; eski dosya silinmez, sürüm olarak saklanır.
      files: isModelPreview ? [row, ...model.files] : [...model.files, row],
      status: isModelPreview && model.status === "MODEL_INFO_MISSING" ? "NEW_ARRIVAL" : model.status,
      metadata: {
        ...objectOf(model.metadata),
        previewStatus: isModelPreview ? "READY" : objectOf(model.metadata).previewStatus,
      },
    }, slug);
    const analyzed = isModelPreview?await analyzeAndSave(c, saved, slug):saved;
    return c.json({ ok: true, success: true, data: { file: row, model: analyzed } }, 201);
  });

  app.get("/api/desen/workflow/files/:id/preview", async (c) => {
    const slug = slugOf(c);
    const modelId=text(c.req.query("modelId"));
    const direct=modelId?await storeGet(c,MODEL_SCOPE,modelId,slug):null;
    const models = modelId?(direct?[direct]:[]):await storeList(c, MODEL_SCOPE, slug);
    let file: Row | null = null;
    for (const model of models.map(modelView)) {
      file = model.files.find((row: Row) => row.id === c.req.param("id")) || null;
      if (file) break;
    }
    if (!file?.storageKey) return c.json(errorBody("NOT_FOUND", "Desen görseli bulunamadı."), 404);
    const object = await c.env.FILES.get(text(file.storageKey));
    if (!object) return c.json(errorBody("NOT_FOUND", "R2 görseli bulunamadı."), 404);
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("etag", object.httpEtag);
    headers.set("cache-control", "private, max-age=300");
    return new Response(object.body, { headers });
  });

  app.post("/api/desen/workflow/models/:id/operations", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    // A new operation is never historical approval or automatically production-ready.
    const user=await getAuthenticatedUser(c) as Row|null;
    const tenants=accountingTenantCandidates(text(c.req.query("mainCompanySlug")),text(c.req.header("X-KYERP-Tenant-Slug")),body);
    const perm=(Array.isArray(user?.permissions)?user.permissions:[]).find((p:Row)=>text(p.moduleKey||p.module_key).toUpperCase()==="DESEN");
    if(!user||tenants.length!==1||tenants[0]!==slug||!accountingTenantReadAllowed(user,slug)||(!["SUPER_ADMIN","ADMIN"].includes(text(user.role).toUpperCase())&&perm?.canUpdate!==true&&Number(perm?.can_update||0)!==1&&perm?.canCreate!==true&&Number(perm?.can_create||0)!==1))return c.json(errorBody("DESEN_FORBIDDEN","Desen düzenleme yetkisi gerekli."),403);
    const model = await getModel(c, c.req.param("id"), slug);
    if (!model) return c.json(errorBody("NOT_FOUND", "Desen modeli bulunamadı."), 404);
    if(!(AREAS as readonly string[]).includes(text(body.printAreaCode)))return c.json(errorBody("PLACEMENT_AREA_INVALID","Baskı bölgesi geçersiz."),422);
    const operation = normalizeOperation({...body,placementStatus:"WAITING",placementArchive:undefined,placementApproval:undefined,productionReady:false}, model.operations.length);
    if (model.operations.some((row: Row) => row.printAreaCode === operation.printAreaCode)) {
      return c.json(errorBody("OPERATION_EXISTS", "Bu baskı bölgesi modelde zaten var."), 409);
    }
    const saved = await saveModel(
      c,
      model.id,
      { ...model, operations: [...model.operations, operation] },
      slug,
    );
    return c.json({ ok: true, success: true, data: saved }, 201);
  });

  app.put("/api/desen/workflow/operations/:operationId", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    const operationId=c.req.param("operationId");
    const user=await getAuthenticatedUser(c) as Row|null;
    const tenants=accountingTenantCandidates(text(c.req.query("mainCompanySlug")),text(c.req.header("X-KYERP-Tenant-Slug")),body);
    const perm=(Array.isArray(user?.permissions)?user.permissions:[]).find((p:Row)=>text(p.moduleKey||p.module_key).toUpperCase()==="DESEN");
    if(!user||tenants.length!==1||tenants[0]!==slug||!accountingTenantReadAllowed(user,slug)||(!["SUPER_ADMIN","ADMIN"].includes(text(user.role).toUpperCase())&&perm?.canUpdate!==true&&Number(perm?.can_update||0)!==1))return c.json(errorBody("DESEN_FORBIDDEN","Desen düzenleme yetkisi gerekli."),403);
    const model = await updateOperationInModel(c, operationId, slug, (operation,parent) => {
      const next:Row={...operation,...body,id:operation.id,channels:body.channels===undefined?operation.channels:body.channels,colorGroups:body.colorGroups===undefined?operation.colorGroups:body.colorGroups};
      // The client cannot mint an archive decision or manual approval by sending arbitrary JSON.
      next.placementArchive=operation.placementArchive;
      next.placementApproval=operation.placementApproval;
      if(body.placementStatus==="ARCHIVE_CLOSED"&&!isClosedLegacyPlacement(operation))throw Error("PLACEMENT_ARCHIVE_FORBIDDEN");
      if(next.placementStatus!=="ARCHIVE_CLOSED")next.placementArchive=undefined;
      if(body.placementPlan!==undefined){next.placementPlan=placementPlanRows(body.placementPlan,body.placementStatus==="READY"&&body.manualPlacementConfirmed===true);if(JSON.stringify(next.placementPlan)!==JSON.stringify(placementPlanRows(operation.placementPlan||[])))next.placementApproval=undefined;}
      if(body.placementStatus==="READY"&&body.manualPlacementConfirmed===true){
        next.placementPlan=placementPlanRows(next.placementPlan,true);
        if(next.placementPlan.some((row:Row)=>row.area!==next.printAreaCode))throw Error("PLACEMENT_AREA_MISMATCH");
        next.placementApproval={kind:"MANUAL_PLAN",confirmedAt:nowIso(),actorId:text(user.id)};
      }
      delete next.manualPlacementConfirmed;
      delete next.modelId;
      if(body.regionImageFileId&&!parent.files.some((f:Row)=>f.id===body.regionImageFileId&&f.role==="REGION_IMAGE"&&f.operationId===operation.id))throw Error("PLACEMENT_REGION_IMAGE_INVALID");
      if(next.placementStatus==="ARCHIVE_CLOSED")next.productionReady=false;
      if((body.placementStatus==="READY"||body.productionReady===true)&&placementEvidenceState(next,parent.files||[])!=="READY")throw Object.assign(Error("PLACEMENT_EVIDENCE_REQUIRED"),{status:409});
      if(body.productionReady===true&&!(Array.isArray(next.channels)&&next.channels.some((channel:Row)=>channel.included!==false)))throw Object.assign(Error("PRODUCTION_CHANNELS_REQUIRED"),{status:409});
      return next;
    },text(body.modelId)).catch((e:unknown)=>{if(e instanceof Error&&(e.message.startsWith("PLACEMENT_")||e.message==="PRODUCTION_CHANNELS_REQUIRED"))return {technicalApprovalError:e.message};throw e;});
    if(model?.technicalApprovalError)return c.json(errorBody(model.technicalApprovalError,"Yerleşim için gerçek dosya ve ölçü veya eksiksiz, açıkça onaylanmış beden/konum tablosu gerekir."),409);
    if (!model) return c.json(errorBody("NOT_FOUND", "Baskı bölgesi bulunamadı."), 404);
    return c.json({ ok: true, success: true, data: model });
  });

  app.delete("/api/desen/workflow/operations/:operationId", async (c) => {
    const slug = slugOf(c);
    const operationId = c.req.param("operationId");
    const model = await updateOperationInModel(c, operationId, slug, (_operation, parent) => {
      if (parent.operations.length <= 1) throw new Error("Modelde en az bir baskı bölgesi kalmalıdır.");
      return null;
    }).catch((error) => ({ error }));
    if (!model) return c.json(errorBody("NOT_FOUND", "Baskı bölgesi bulunamadı."), 404);
    if ((model as Row).error) {
      return c.json(errorBody("LAST_OPERATION", (model as Row).error.message), 409);
    }
    return c.json({ ok: true, success: true, data: model });
  });

  app.post("/api/desen/workflow/operations/:operationId/channels/parse", async (c) => {
    const body = await bodyOf(c);
    return c.json({
      ok: true,
      success: true,
      data: {
        operationId: c.req.param("operationId"),
        channels: parseChannelsText(body.text),
      },
    });
  });

  app.post("/api/desen/workflow/operations/:operationId/channels", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    const channels = (Array.isArray(body.channels) ? body.channels : []).map(
      normalizeChannel,
    );
    const model = await updateOperationInModel(c, c.req.param("operationId"), slug, (operation) => ({
      ...operation,
      channels,
    }));
    if (!model) return c.json(errorBody("NOT_FOUND", "Baskı bölgesi bulunamadı."), 404);
    return c.json({ ok: true, success: true, data: model });
  });

  app.put("/api/desen/workflow/channels/:channelId", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    const found = await findChannel(c, c.req.param("channelId"), slug);
    if (!found) return c.json(errorBody("NOT_FOUND", "Kanal bulunamadı."), 404);
    const channels = [...found.operation.channels];
    channels[found.index] = normalizeChannel(
      { ...channels[found.index], ...body, id: channels[found.index].id },
      found.index,
    );
    const model = await updateOperationInModel(c, found.operation.id, slug, (operation) => ({
      ...operation,
      channels,
    }));
    return c.json({ ok: true, success: true, data: model });
  });

  app.post("/api/desen/workflow/operations/:operationId/color-groups", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    const id = text(body.id || crypto.randomUUID());
    const model = await updateOperationInModel(c, c.req.param("operationId"), slug, (operation) => {
      const groups = [...(operation.colorGroups || [])];
      const index = groups.findIndex((row: Row) => row.id === id || row.groupKey === body.groupKey);
      const group = {
        ...body,
        id,
        groupKey: text(body.groupKey || body.displayName || body.colorCode || id),
        displayName: text(body.displayName || body.groupKey || body.colorCode || "Renk"),
        moldCount: num(body.moldCount || 1),
      };
      if (index >= 0) groups[index] = { ...groups[index], ...group };
      else groups.push(group);
      return { ...operation, colorGroups: groups };
    });
    if (!model) return c.json(errorBody("NOT_FOUND", "Baskı bölgesi bulunamadı."), 404);
    return c.json({ ok: true, success: true, data: model });
  });

  app.post("/api/desen/workflow/color-groups/:groupId/link-registered-color", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    const found = await findGroup(c, c.req.param("groupId"), slug);
    if (!found) return c.json(errorBody("NOT_FOUND", "Renk grubu bulunamadı."), 404);
    const color = body.registeredColorId
      ? await storeGet(c, REGISTERED_COLOR_SCOPE, text(body.registeredColorId), slug)
      : null;
    if (body.registeredColorId && !color) {
      return c.json(errorBody("COLOR_NOT_FOUND", "Kayıtlı Boyahane rengi bulunamadı."), 404);
    }
    const groups = [...found.operation.colorGroups];
    groups[found.index] = {
      ...groups[found.index],
      registeredColorId: color?.id || "",
      registeredColorName: color?.colorName || "",
      colorCode: groups[found.index].colorCode || color?.pantone || "",
    };
    const model = await updateOperationInModel(c, found.operation.id, slug, (operation) => ({
      ...operation,
      colorGroups: groups,
    }));
    return c.json({ ok: true, success: true, data: model });
  });

  app.get("/api/desen/workflow/registered-colors", async (c) => {
    const slug = slugOf(c);
    const q = normalize(c.req.query("q"));
    const rows = (await storeList(c, REGISTERED_COLOR_SCOPE, slug)).filter(
      (row) => !q || normalize(`${row.colorName} ${row.pantone} ${row.dyeType}`).includes(q),
    );
    return c.json({ ok: true, success: true, data: rows });
  });

  app.get("/api/desen/workflow/analysis/status", async (c) => {
    const slug = slugOf(c);
    const rows = (await storeList(c, MODEL_SCOPE, slug)).map(modelView);
    return c.json({
      ok: true,
      success: true,
      data: {
        total: rows.length,
        analyzed: rows.filter((row) => !needsAiAnalysis(row) && row.metadata?.analysis?.visionStatus === "COMPLETED").length,
        pending: rows.filter((row) => needsAiAnalysis(row)).length,
        failed: rows.filter((row) => row.metadata?.analysis?.visionStatus === "FAILED").length,
        mode: "CLOUDFLARE_AI_VISION_OCR",
      },
    });
  });

  app.post("/api/desen/workflow/analyze", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    const ids = Array.isArray(body.ids) ? body.ids.map(text) : [];
    const models = (await storeList(c, MODEL_SCOPE, slug)).map(modelView);
    if(!ids.length||ids.length>24)return c.json(errorBody("ANALYSIS_BATCH_LIMIT","Bir kontrolde en fazla 24 model seçin."),400);
    const selected=models.filter((row)=>ids.includes(row.id));
    const targets=selected.filter((row)=>Boolean(designAnalysisFingerprint(row))&&(body.force===true||needsAiAnalysis(row)));
    const notReady=selected.filter((row)=>!designAnalysisFingerprint(row)).length;
    const skipped=selected.length-targets.length-notReady;
    let analyzed = 0;
    let errors = 0;
    for (let index = 0; index < targets.length; index += 4) {
      const batch = targets.slice(index, index + 4);
      const results = await Promise.all(
        batch.map(async (model) => {
          try {
            const saved = await analyzeAndSave(c, model, slug,body.force===true);
            return saved.metadata?.analysis?.visionStatus === "COMPLETED";
          } catch {
            return false;
          }
        }),
      );
      analyzed += results.filter(Boolean).length;
      errors += results.filter((value) => !value).length;
    }
    return c.json({
      ok: true,
      success: true,
      data: { analyzed, errors, skipped, notReady, mode: "CLOUDFLARE_AI_VISION_OCR" },
    });
  });

  app.post("/api/desen/workflow/models/:id/analyze", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    const model = await getModel(c, c.req.param("id"), slug);
    if (!model) return c.json(errorBody("NOT_FOUND", "Desen modeli bulunamadı."), 404);
    const saved = await analyzeAndSave(c, model, slug,body.force===true);
    return c.json({ ok: true, success: true, data: saved });
  });

  app.post("/api/desen/workflow/models/:id/sync-dyehouse", async (c) => {
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    const model = await getModel(c, c.req.param("id"), slug);
    if (!model) return c.json(errorBody("NOT_FOUND", "Desen modeli bulunamadı."), 404);
    const data = await syncDyehouse(c, model, slug);
    if(data.reviewRequired)return c.json(errorBody("DYEHOUSE_JOB_ALREADY_STARTED","Boyahane işi başlamış veya tamamlanmış; renkleri ve iş durumunu değiştirmeden kontrol edin."),409);
    return c.json({ ok: true, success: true, data });
  });

  app.get("/api/desen/workflow/models/:id/production-summary", async (c) => {
    const slug = slugOf(c);
    const model = await getModel(c, c.req.param("id"), slug);
    if (!model) return c.json(errorBody("NOT_FOUND", "Desen modeli bulunamadı."), 404);
    const jobs = (await storeList(c, BOYAHANE_JOB_SCOPE, slug)).filter(
      (row) => text(row.designId || row.modelCardId) === model.id,
    );
    return c.json({
      ok: true,
      success: true,
      data: {
        modelId: model.id,
        dyehouseJobs: jobs,
        dyehouseReady: model.operations.every(
          (operation: Row) => operation.dyehouseStatus === "READY",
        ),
      },
    });
  });

  app.get("/api/desen/workflow/reports", async (c) => {
    const slug = slugOf(c);
    const rows = filterModelRows(
      c,
      await listWorkflowModels(c, slug),
    );
    return c.json({
      ok: true,
      success: true,
      data: { summary: designSummary(rows), rows },
    });
  });

  app.get("/api/desen/workflow/reports/export", async (c) => {
    const slug = slugOf(c);
    const rows = filterModelRows(
      c,
      await listWorkflowModels(c, slug),
    );
    const escape = (value: unknown) => `"${text(value).replace(/"/g, '""')}"`;
    const lines = [
      [
        "Model",
        "Firma",
        "Durum",
        "Baskı Bölgeleri",
        "Kanal",
        "Kalıp",
        "Benzersiz Renk",
        "Eksik Renk",
        "Ana Görsel Kaydı",
        "Yerleşim Dosyası",
        "Teknik Yerleşim Kanıtı",
        "Görsel Analizi",
        "Üretim Hazırlığı (aktif üretim değil)",
        "Model Tarihi",
        "ERP Eklenme",
        "Dosya Tarihi",
        "Son Güncelleme",
      ].map(escape).join(";"),
      ...rows.map((row) =>
        [
          row.modelName,
          row.companyName,
          row.status,
          row.operations.map((operation: Row) => operation.printAreaName).join(", "),
          row.totals.activeChannelCount,
          row.totals.totalMoldCount,
          row.totals.uniqueColorCount,
          row.totals.unresolvedColorCount,
          row.mainImage?"Kayıtlı":"Yok",
          Array.isArray(row.files)?(row.files.some((f:Row)=>["PLACEMENT","PLACEMENT_PDF","PLACEMENT_IMAGE","PLACEMENT_FILE"].includes(f.role))?"Var":"Yok"):"—",
          ({READY:"Hazır",WAITING:"Teknik iş bekliyor",REVIEW:"Teknik kanıt eksik",REVISION_PENDING:"Revize bekliyor",ARCHIVE_CLOSED:"—"} as Row)[row.technicalEvidence?.placement]||"Doğrulanmadı",
          row.aiReviewStatus,
          row.technicalEvidence?.productionPrepared?"Hazırlık tamam":"Doğrulanmadı",
          row.modelSourceCreatedAt,
          row.createdAt,
          row.sourceModifiedAt,
          row.updatedAt,
        ]
          .map(escape)
          .join(";"),
      ),
    ];
    return new Response(`\uFEFF${lines.join("\r\n")}`, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="desen-raporu-${nowIso().slice(0, 10)}.csv"`,
      },
    });
  });
}

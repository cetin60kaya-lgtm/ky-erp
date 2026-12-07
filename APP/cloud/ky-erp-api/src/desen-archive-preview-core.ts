import { classifyDesignSourcePath, normalizeFileHubFolder, selectCloudModelBinding, normalizeDesignModelKey, matchExistingDesignModelNames } from "./file-hub-cloud-model-binding.ts";

export const archiveRoles = ["MODEL_SOURCE","MODEL_IMAGE","PLACEMENT","OUTGOING_DESIGN"] as const;
export type ArchiveRole = typeof archiveRoles[number];
export type Row = Record<string, any>;
const text = (v: unknown) => v == null ? "" : String(v).trim();
export const archiveSha = (v: unknown) => /^[a-f0-9]{64}$/.test(text(v).toLowerCase());
export const archiveId = (v: unknown) => /^[A-Za-z0-9_-]{1,160}$/.test(text(v));
const day = (v: unknown) => {
  const s = text(v);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s ? s : "";
};
export function archiveWindow(from: unknown, to: unknown) {
  const a = day(from), b = day(to);
  if (!a || !b || a > b || Date.parse(b)-Date.parse(a)>366*86400000) return null;
  return {from: a+"T00:00:00+03:00", to: new Date(Date.parse(b+"T00:00:00+03:00")+86400000).toISOString()};
}
export function archiveRoleForPath(bindings: Row[], path: string, name: string): ArchiveRole | null {
  if (!path || path.split(/[\\/]/).some(p=>!p || p==="." || p==="..") || path.split(/[\\/]/).at(-1)!==name) return null;
  const valid = bindings.filter(b=>b.module_code==="DESEN" && archiveRoles.includes(b.purpose_code) && normalizeFileHubFolder(b.root_path) &&
    normalizeFileHubFolder(path).startsWith(normalizeFileHubFolder(b.root_path)+"/"));
  const longest = Math.max(0,...valid.map(b=>normalizeFileHubFolder(b.root_path).length));
  const nearest = valid.filter(b=>normalizeFileHubFolder(b.root_path).length===longest);
  if(nearest.length!==1) return null;
  const root = nearest[0];
  if (!selectCloudModelBinding([root as any],path,name)) return null;
  const classified=classifyDesignSourcePath(root as any,path);
  if(classified.isDtf || classified.purposeCode!==root.purpose_code) return null;
  if(root.purpose_code==="MODEL_SOURCE" && !classified.folderModelName) return null;
  if(root.purpose_code==="PLACEMENT" && !/\.pdf$/i.test(name)) return null; // Historical operator review remains PDF-only; direct placement image upload is a distinct verified path.
  if(root.purpose_code==="OUTGOING_DESIGN" && !/\.psd$/i.test(name)) return null;
  return root.purpose_code;
}
export function archiveModelActive(row: Row | null | undefined, companyId: string) {
  return !!row && !row.deleted_at && text(row.company_id||row.customer_id)===companyId &&
    !(row.company_id && row.customer_id && text(row.company_id)!==text(row.customer_id)) &&
    !["ARCHIVE","ARCHIVED","CANCELLED","IPTAL"].includes(text(row.status).toUpperCase());
}
export function archivePlacementCorrection(links: Row[], modelId: string, role: ArchiveRole) {
  if (role!=="PLACEMENT" || links.length!==1) return null;
  const link=links[0];
  if (link.entity_type!=="MODEL" || text(link.entity_id)!==modelId || !["MODEL_PDF","MODEL_SOURCE"].includes(text(link.relation_type)) ||
    !archiveId(link.id) || !text(link.updated_at) || link.is_primary!==0) return null;
  let metadata;
  try { metadata=JSON.parse(link.metadata ?? "{}"); } catch { return null; }
  if (!metadata || typeof metadata!=="object" || Array.isArray(metadata) || metadata.viewerPublished) return null;
  return {id:text(link.id),role:text(link.relation_type),updatedAt:text(link.updated_at)};
}
export function archiveCandidate(row: Row, role: ArchiveRole, model: Row, bindings: Row[], links: Row[], sameNamedImages: Row[], knownNames: string[], allLinks: Row[]=links) {
  const path=text(row.relative_path), name=text(row.file_name), hash=text(row.provider_sha256).toLowerCase();
  const review=(reason:string)=>({status:"REVIEW_REQUIRED",reason});
  if(archiveRoleForPath(bindings,path,name)!==role) return review("ROOT_OR_ROLE_UNVERIFIED");
  if(!archiveId(row.provider_file_id)||!archiveId(row.storage_connection_id)||!archiveSha(hash)||!Number.isFinite(Date.parse(text(row.provider_modified_at)))) return review("REVISION_OR_HASH_UNVERIFIED");
  if(sameNamedImages.some(r=>!archiveSha(r.provider_sha256)||text(r.provider_sha256).toLowerCase()!==hash)) return review("SAME_NAME_DIFFERENT_HASH");
  if(archivePlacementCorrection(allLinks,text(model.id),role)) return review("PLACEMENT_ROLE_CORRECTION");
  if(links.some(l=>text(l.entity_id)!==text(model.id)||text(l.relation_type)!==role)) return review("EXISTING_RELATION_CONFLICT");
  if(role==="OUTGOING_DESIGN" && matchExistingDesignModelNames(knownNames,name,{multi:true}).length>1) return review("MULTI_MODEL_OUTGOING");
  if(links.length!==0) return links.length===1 ? {status:"ALREADY_LINKED",reason:"EXISTING_RELATION_INDEX_ONLY"} : review("DUPLICATE_RELATIONS");
  return review("MODEL_PART_REVISION_PROOF_REQUIRED");
}
export function archiveNameCandidate(row: Row, model: Row, role: ArchiveRole, bindings: Row[]) {
  const folder=role==="MODEL_SOURCE"?classifyDesignSourcePath(bindings.find(b=>archiveRoleForPath([b],text(row.relative_path),text(row.file_name))===role) as any || {purpose_code:"",root_path:"",module_code:""},text(row.relative_path)).folderModelName:"";
  const target=folder||text(row.file_name).replace(/\.[^.]+$/,"");
  const keys=[model.model_name,model.model_code].map(normalizeDesignModelKey).filter(Boolean);
  const normalized=normalizeDesignModelKey(target);
  return keys.some(k=>k===normalized || (k.length>=4 && (" "+normalized+" ").includes(" "+k+" ")));
}

// An explicit manual file search uses literal indexed names/paths, not LIKE wildcards.
// It may disregard name similarity, never role, tenant, revision or relation safety.
export function archiveSearchOptions(body:Row){
  const mode=text(body.mode||"SUGGESTED");
  if(!["SUGGESTED","MANUAL","LINKED"].includes(mode))return null;
  const role=text(body.role);
  if(role&&!archiveRoles.includes(role as ArchiveRole))return null;
  const query=text(body.query);
  if(query.length>160||(mode==="MANUAL"&&query.length<2))return null;
  return {mode,role,query:query.toLocaleLowerCase("tr-TR"),allDates:mode!=="SUGGESTED"&&body.allDates===true};
}
export function archiveSelectionNameAllowed(nameMatches:boolean,manualSelected:boolean,status:string,correction:boolean){
 return nameMatches||status==="ALREADY_LINKED"||(manualSelected===true&&!correction);
}

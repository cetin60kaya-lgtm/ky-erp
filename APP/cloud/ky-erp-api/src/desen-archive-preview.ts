import type { Context } from "hono";
import { archiveCandidate, archiveId, archiveModelActive, archiveNameCandidate, archiveRoleForPath, archiveSearchOptions, archiveWindow, type Row } from "./desen-archive-preview-core.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
const pageSize=20;
const text=(v:unknown)=>v==null?"":String(v).trim();
const providerHash="CASE WHEN json_valid(a.metadata) THEN json_extract(a.metadata,'$.providerSha256') END";
// This endpoint deliberately reads the existing File Hub index, never runs a sync or creates a model.
export async function readDesenArchivePreview(c:Context<Env>,slug:string,model:Row,body:Row){
  const options=archiveSearchOptions(body);
  const window=archiveWindow(body.from,body.to);
  const offset=Number(body.offset??0);
  if(!options||(!options.allDates&&!window)||!Number.isSafeInteger(offset)||offset<0||offset>100000||!archiveId(body.companyId)||!archiveModelActive(model,text(body.companyId)))throw Error("ARCHIVE_PREVIEW_INPUT_INVALID");
  const customer=await c.env.DB.prepare("SELECT id FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL AND COALESCE(is_active,1)=1").bind(slug,body.companyId).first<Row>();
  if(!customer)throw Error("ARCHIVE_COMPANY_UNVERIFIED");
  const bindings=await c.env.DB.prepare("SELECT b.storage_connection_id,b.module_code,b.purpose_code,b.root_path FROM file_hub_bindings b JOIN file_hub_connections s ON s.id=b.storage_connection_id AND s.main_company_slug=b.main_company_slug JOIN file_hub_cloud_connection_accounts x ON x.connection_id=s.id AND x.main_company_slug=s.main_company_slug WHERE b.main_company_slug=? AND b.module_code='DESEN' AND b.purpose_code IN ('MODEL_SOURCE','MODEL_IMAGE','PLACEMENT','OUTGOING_DESIGN') AND b.read_enabled=1 AND b.sync_enabled=1 AND s.provider_type='GOOGLE_DRIVE' AND s.sync_mode='CLOUD_API' AND s.is_active=1 LIMIT 101").bind(slug).all<Row>();
  const roots=bindings.results||[];
  if(!roots.length||roots.length>100)throw Error("ARCHIVE_ROOTS_UNVERIFIED");
  const names=await c.env.DB.prepare("SELECT model_name,model_code FROM model_records WHERE main_company_slug=? AND deleted_at IS NULL LIMIT 10001").bind(slug).all<Row>();
  if((names.results||[]).length>10000)throw Error("ARCHIVE_MODEL_DICTIONARY_LIMIT");
  const knownNames=[...new Set((names.results||[]).flatMap(m=>[text(m.model_name),text(m.model_code)]).filter(Boolean))];
  // Page the index, including non-matching rows so the client can explicitly continue the scan.
  const query=await c.env.DB.prepare(`SELECT a.id asset_id,a.file_name,l.id location_id,l.relative_path,l.storage_connection_id,l.provider_file_id,l.provider_modified_at,${providerHash} provider_sha256
    FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug
    JOIN file_hub_connections s ON s.id=l.storage_connection_id AND s.main_company_slug=l.main_company_slug
    WHERE l.main_company_slug=? AND l.is_available=1 AND a.status='AVAILABLE' AND s.provider_type='GOOGLE_DRIVE' AND s.sync_mode='CLOUD_API' AND s.is_active=1
      AND (?=1 OR (julianday(l.provider_modified_at)>=julianday(?) AND julianday(l.provider_modified_at)<julianday(?)))
      AND (?<>'MANUAL' OR instr(lower(a.file_name),lower(?))>0 OR instr(lower(l.relative_path),lower(?))>0)
      AND (?<>'LINKED' OR EXISTS(SELECT 1 FROM file_hub_relations rel WHERE rel.main_company_slug=l.main_company_slug AND rel.file_asset_id=l.file_asset_id AND rel.entity_type='MODEL' AND rel.entity_id=?))
      AND EXISTS(SELECT 1 FROM file_hub_bindings b WHERE b.main_company_slug=l.main_company_slug AND b.storage_connection_id=l.storage_connection_id AND b.module_code='DESEN' AND b.purpose_code IN ('MODEL_SOURCE','MODEL_IMAGE','PLACEMENT','OUTGOING_DESIGN') AND b.read_enabled=1 AND b.sync_enabled=1 AND (?='' OR b.purpose_code=?) AND length(trim(b.root_path,'/'))>0 AND substr(lower(replace(l.relative_path,char(92),'/')),1,length(trim(replace(b.root_path,char(92),'/'),'/'))+1)=lower(trim(replace(b.root_path,char(92),'/'),'/'))||'/')
    ORDER BY l.provider_modified_at DESC,l.id LIMIT ? OFFSET ?`).bind(slug,options.allDates?1:0,window?.from||"",window?.to||"",options.mode,text(body.query),text(body.query),options.mode,text(model.id),options.role,options.role,pageSize+1,offset).all<Row>();
  const scanned=query.results||[],items=[];
  for(const row of scanned.slice(0,pageSize)){
    const ownRoots=roots.filter(b=>b.storage_connection_id===row.storage_connection_id);
    const role=archiveRoleForPath(ownRoots,text(row.relative_path),text(row.file_name));
    if(!role||(options.role&&role!==options.role))continue;
    const links=(await c.env.DB.prepare("SELECT id,entity_type,entity_id,relation_type,is_primary,metadata,updated_at FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? LIMIT 101").bind(slug,row.asset_id).all<Row>()).results||[];
    if(links.length>100)throw Error("ARCHIVE_RELATION_LIMIT");
    const matchesName=archiveNameCandidate(row,model,role,ownRoots);
    if(options.mode==="SUGGESTED"&&!links.some(l=>l.entity_type==="MODEL"&&text(l.entity_id)===text(model.id))&&!matchesName)continue;
    const twins=role==="MODEL_IMAGE"?(await c.env.DB.prepare(`SELECT l.relative_path,l.storage_connection_id,a.file_name,${providerHash} provider_sha256 FROM file_hub_assets a JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug WHERE a.main_company_slug=? AND lower(a.file_name)=lower(?) AND a.status='AVAILABLE' AND l.is_available=1 AND a.id<>? LIMIT 101`).bind(slug,row.file_name,row.asset_id).all<Row>()).results||[]:[];
    if(twins.length>100)throw Error("ARCHIVE_IMAGE_COLLISION_LIMIT");
    const imageTwins=twins.filter(t=>archiveRoleForPath(roots.filter(b=>b.storage_connection_id===t.storage_connection_id),text(t.relative_path),text(t.file_name))==="MODEL_IMAGE");
    const result=archiveCandidate(row,role,model,ownRoots,links.filter(l=>l.entity_type==="MODEL"),imageTwins,knownNames,links);
    items.push({assetId:row.asset_id,locationId:row.location_id,fileName:row.file_name,relativePath:row.relative_path,role,providerFileId:row.provider_file_id,providerModifiedAt:row.provider_modified_at,sha256:row.provider_sha256,manualSelected:options.mode==="MANUAL"&&!matchesName,...result});
  }
  return {modelId:model.id,companyId:body.companyId,items,scanBasis:"FILE_HUB_INDEX_ONLY",scanned:Math.min(pageSize,scanned.length),nextOffset:scanned.length>pageSize?offset+pageSize:null,canBind:false,mode:options.mode};
}

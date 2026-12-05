import type {Context} from "hono";
import {archiveRoles,archiveRoleForPath,archiveId,archiveSha,type Row} from "./desen-archive-preview-core.ts";
import {sourceModelFolder} from "./desen-source-health-core.ts";
import {readDesenArchiveDriveProof} from "./file-hub-cloud-oauth";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
const text=(v:unknown)=>v==null?"":String(v).trim();
const prefix="substr(replace(l.relative_path,char(92),'/'),1,length(trim(replace(b.root_path,char(92),'/'),'/'))+1)=trim(replace(b.root_path,char(92),'/'),'/')||'/' COLLATE NOCASE";
const roles="'MODEL_SOURCE','MODEL_IMAGE','PLACEMENT','OUTGOING_DESIGN'";
const baseSql=`FROM file_hub_bindings b JOIN file_hub_connections s ON s.id=b.storage_connection_id AND s.main_company_slug=b.main_company_slug
 LEFT JOIN file_hub_locations l ON l.main_company_slug=b.main_company_slug AND l.storage_connection_id=b.storage_connection_id AND ${prefix}
 LEFT JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug
 WHERE b.main_company_slug=? AND b.module_code='DESEN' AND b.purpose_code IN (${roles})`;
// Bounded index projection, independent per role. No provider traversal or writes.
export async function readDesenSourceOverview(c:Context<Env>,slug:string,offsetValue:unknown=0){
 const offset=Number(offsetValue??0);if(!Number.isSafeInteger(offset)||offset<0||offset>100000)throw Error("SOURCE_PAGE_INVALID");
 const bindings=(await c.env.DB.prepare("SELECT b.id,b.purpose_code,b.root_path,b.storage_connection_id,b.read_enabled,b.sync_enabled,s.provider_type,s.sync_mode,s.is_active,s.connection_status,s.last_sync_at, CASE WHEN json_valid(s.metadata) THEN json_extract(s.metadata,'$.cloudSyncProgress.state') END sync_state, CASE WHEN json_valid(s.metadata) THEN json_extract(s.metadata,'$.cloudDeltaCheckedAt') END delta_checked_at, CASE WHEN json_valid(s.metadata) THEN json_extract(s.metadata,'$.cloudSyncProgress.pendingFolders') END pending_folders, CASE WHEN json_valid(s.metadata) THEN json_extract(s.metadata,'$.cloudSyncProgress.updatedAt') END progress_at FROM file_hub_bindings b JOIN file_hub_connections s ON s.id=b.storage_connection_id AND s.main_company_slug=b.main_company_slug WHERE b.main_company_slug=? AND b.module_code='DESEN' AND b.purpose_code IN ('MODEL_SOURCE','MODEL_IMAGE','PLACEMENT','OUTGOING_DESIGN') LIMIT 20").bind(slug).all<Row>()).results||[];
 const bounds=(root:unknown)=>{const path=text(root).replace(/\\/g,"/").replace(/^\/+|\/+$/g,"");return [path+"/",path+"0"];};
 const active=(b:Row)=>Number(b.is_active)===1&&Number(b.read_enabled)===1&&Number(b.sync_enabled)===1;
 const roots=await Promise.all(archiveRoles.map(async role=>{
  const rows=bindings.filter(b=>b.purpose_code===role);
  const b=rows[0];const blank={role,active:false,indexed:null,linked:null,unlinked:null,previewPending:null,sampleLimited:false,readStatus:"UNBOUND"};
  if(!b||rows.length!==1)return {...blank,readStatus:rows.length>1?"AMBIGUOUS":"UNBOUND"};
  const base={...blank,rootPath:b.root_path,provider:b.provider_type,mode:b.sync_mode,active:active(b),connectionStatus:b.connection_status,lastSyncAt:b.last_sync_at,syncState:b.sync_state,deltaCheckedAt:b.delta_checked_at,pendingFolders:b.pending_folders,progressAt:b.progress_at};
  if(!active(b))return {...base,readStatus:"INACTIVE"};
  const [lo,hi]=bounds(b.root_path);if(lo==="/")return {...base,readStatus:"REVIEW"};
  try{
   const data=await c.env.DB.prepare("WITH sample AS (SELECT l.file_asset_id FROM file_hub_locations l WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.relative_path>=? AND l.relative_path<? AND l.is_available=1 ORDER BY l.relative_path LIMIT 501), assets AS (SELECT DISTINCT a.id,a.preview_status FROM sample JOIN file_hub_assets a ON a.id=sample.file_asset_id AND a.main_company_slug=? AND a.status='AVAILABLE') SELECT COUNT(*) indexed,SUM(CASE WHEN EXISTS(SELECT 1 FROM file_hub_relations r JOIN model_records m ON m.id=r.entity_id AND m.main_company_slug=r.main_company_slug AND m.deleted_at IS NULL WHERE r.main_company_slug=? AND r.file_asset_id=assets.id AND r.entity_type='MODEL' AND (r.relation_type=? OR (?='MODEL_IMAGE' AND r.relation_type='REVISION_IMAGE'))) THEN 1 ELSE 0 END) linked,SUM(CASE WHEN coalesce(preview_status,'')<>'READY' THEN 1 ELSE 0 END) preview_pending,(SELECT COUNT(*) FROM sample) sampled FROM assets").bind(slug,b.storage_connection_id,lo,hi,slug,slug,role,role).first<Row>();
   const indexed=Number(data?.indexed||0),linked=Number(data?.linked||0);
   return {...base,readStatus:"OK",indexed,linked,unlinked:indexed-linked,previewPending:role==="MODEL_IMAGE"?Number(data?.preview_pending||0):null,sampleLimited:Number(data?.sampled||0)>=501};
  }catch{return {...base,readStatus:"READ_ERROR"};}
 }));
 let candidates:Row[]=[];let nextOffset:number|null=null;let candidateStatus="OK";
 const b=bindings.filter(x=>x.purpose_code==="MODEL_SOURCE"&&active(x)&&x.provider_type==="GOOGLE_DRIVE"&&x.sync_mode==="CLOUD_API");
 if(b.length===1){
  const [lo,hi]=bounds(b[0].root_path);
  try{
   if(lo==="/")throw Error("SOURCE_ROOT_REQUIRED");
   const rows=(await c.env.DB.prepare("WITH page AS (SELECT l.* FROM file_hub_locations l WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.relative_path>=? AND l.relative_path<? AND l.is_available=1 ORDER BY l.relative_path,l.id LIMIT 31 OFFSET ?) SELECT page.id location_id,page.relative_path,page.provider_file_id,page.provider_modified_at,a.id asset_id,a.file_name,CASE WHEN json_valid(a.metadata) THEN json_extract(a.metadata,'$.providerSha256') END provider_sha256,a.status,EXISTS(SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=a.main_company_slug AND r.file_asset_id=a.id AND r.entity_type IN ('MODEL','DOCUMENT')) linked FROM page LEFT JOIN file_hub_assets a ON a.id=page.file_asset_id AND a.main_company_slug=page.main_company_slug ORDER BY page.relative_path,page.id").bind(slug,b[0].storage_connection_id,lo,hi,offset).all<Row>()).results||[];
   nextOffset=rows.length>30?offset+30:null;
   candidates=rows.slice(0,30).filter(r=>r.status==="AVAILABLE"&&!Number(r.linked)).map(r=>({assetId:r.asset_id,locationId:r.location_id,fileName:r.file_name,relativePath:r.relative_path,modelName:sourceModelFolder(text(r.relative_path),text(b[0].root_path)),providerFileId:r.provider_file_id,providerModifiedAt:r.provider_modified_at,sha256:r.provider_sha256,canReview:!!sourceModelFolder(text(r.relative_path),text(b[0].root_path))&&archiveSha(r.provider_sha256)&&archiveRoleForPath([{module_code:"DESEN",purpose_code:"MODEL_SOURCE",root_path:b[0].root_path}],text(r.relative_path),text(r.file_name))==="MODEL_SOURCE"}));
  }catch{candidateStatus="READ_ERROR";}
 }else candidateStatus="UNBOUND";
 return {basis:"FILE_HUB_INDEX_ONLY",roles:roots,candidates,nextOffset,candidateStatus};
}
export async function verifyDesenFolderCardSource(c:Context<Env>,slug:string,input:Row){
 if(input.confirmedContent!==true||!archiveId(input.assetId)||!archiveId(input.locationId)||!archiveSha(input.sha256))throw Error("SOURCE_REVIEW_REQUIRED");
 const rows=(await c.env.DB.prepare(`SELECT a.id asset_id,a.file_name,a.size_bytes,l.id location_id,l.relative_path,l.storage_connection_id,l.provider_file_id,l.provider_modified_at,
 CASE WHEN json_valid(a.metadata) THEN json_extract(a.metadata,'$.providerSha256') END provider_sha256,b.root_path
 ${baseSql} AND b.purpose_code='MODEL_SOURCE' AND b.read_enabled=1 AND b.sync_enabled=1 AND s.is_active=1 AND s.provider_type='GOOGLE_DRIVE' AND s.sync_mode='CLOUD_API'
 AND a.status='AVAILABLE' AND l.is_available=1 AND a.id=? AND l.id=? AND NOT EXISTS(SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=a.main_company_slug AND r.file_asset_id=a.id AND r.entity_type='DOCUMENT') LIMIT 2`).bind(slug,input.assetId,input.locationId).all<Row>()).results||[];
 if(rows.length!==1)throw Error("SOURCE_INDEX_CHANGED");
 const row=rows[0],name=sourceModelFolder(text(row.relative_path),text(row.root_path));
 if(!name||name!==text(input.modelName)||text(row.provider_file_id)!==text(input.providerFileId)||text(row.provider_modified_at)!==text(input.providerModifiedAt)||text(row.provider_sha256).toLowerCase()!==text(input.sha256).toLowerCase())throw Error("SOURCE_PREVIEW_CHANGED");
 const proof=await readDesenArchiveDriveProof(c,slug,row,"MODEL_SOURCE");
 return {name,proof,assetId:row.asset_id,storageConnectionId:row.storage_connection_id,fileName:row.file_name};
}

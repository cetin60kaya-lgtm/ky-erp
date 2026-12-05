import type {Context} from "hono";
import {archiveRoles,archiveRoleForPath,archiveId,archiveSha,type Row} from "./desen-archive-preview-core.ts";
import {sourceModelFolder} from "./desen-source-health-core.ts";
import {readDesenArchiveDriveProof} from "./file-hub-cloud-oauth";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
const text=(v:unknown)=>v==null?"":String(v).trim();
const prefix="substr(replace(l.relative_path,char(92),'/'),1,length(trim(replace(b.root_path,char(92),'/'),'/'))+1)=trim(replace(b.root_path,char(92),'/'),'/')||'/' COLLATE NOCASE";
const roles="'MODEL_SOURCE','MODEL_IMAGE','PLACEMENT','OUTGOING_DESIGN'";
const modelLink="EXISTS(SELECT 1 FROM file_hub_relations r JOIN model_records m ON m.id=r.entity_id AND m.main_company_slug=r.main_company_slug AND m.deleted_at IS NULL WHERE r.main_company_slug=a.main_company_slug AND r.file_asset_id=a.id AND r.entity_type='MODEL' AND r.relation_type=b.purpose_code)";
const baseSql=`FROM file_hub_bindings b JOIN file_hub_connections s ON s.id=b.storage_connection_id AND s.main_company_slug=b.main_company_slug
 LEFT JOIN file_hub_locations l ON l.main_company_slug=b.main_company_slug AND l.storage_connection_id=b.storage_connection_id AND ${prefix}
 LEFT JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug
 WHERE b.main_company_slug=? AND b.module_code='DESEN' AND b.purpose_code IN (${roles})`;
export async function readDesenSourceOverview(c:Context<Env>,slug:string,offsetValue:unknown=0){
 const offset=Number(offsetValue??0);if(!Number.isSafeInteger(offset)||offset<0||offset>100000)throw Error("SOURCE_PAGE_INVALID");
 const stats=await c.env.DB.prepare(`SELECT b.purpose_code role,b.id binding_id,b.root_path,b.read_enabled,b.sync_enabled,s.provider_type,s.sync_mode,s.is_active,s.connection_status,s.last_sync_at,
 COUNT(DISTINCT CASE WHEN a.status='AVAILABLE' AND l.is_available=1 THEN a.id END) indexed,
 COUNT(DISTINCT CASE WHEN a.status='AVAILABLE' AND l.is_available=1 AND ${modelLink} THEN a.id END) linked,
 COUNT(DISTINCT CASE WHEN a.status='AVAILABLE' AND l.is_available=1 AND NOT ${modelLink} THEN a.id END) unlinked,
 COUNT(DISTINCT CASE WHEN a.status='AVAILABLE' AND l.is_available=1 AND b.purpose_code='MODEL_IMAGE' AND COALESCE(a.preview_status,'')<>'READY' THEN a.id END) preview_pending
 ${baseSql} GROUP BY b.id`).bind(slug).all<Row>();
 const roots=(stats.results||[]).map(r=>({role:r.role,rootPath:r.root_path,provider:r.provider_type,mode:r.sync_mode,active:Number(r.is_active)===1&&Number(r.read_enabled)===1&&Number(r.sync_enabled)===1,connectionStatus:r.connection_status,lastSyncAt:r.last_sync_at,indexed:Number(r.indexed||0),linked:Number(r.linked||0),unlinked:Number(r.unlinked||0),previewPending:Number(r.preview_pending||0)}));
 const rows=(await c.env.DB.prepare(`SELECT a.id asset_id,a.file_name,a.size_bytes,l.id location_id,l.relative_path,l.storage_connection_id,l.provider_file_id,l.provider_modified_at,
 CASE WHEN json_valid(a.metadata) THEN json_extract(a.metadata,'$.providerSha256') END provider_sha256,b.root_path,b.purpose_code role
 ${baseSql} AND b.purpose_code='MODEL_SOURCE' AND b.read_enabled=1 AND b.sync_enabled=1 AND s.is_active=1 AND s.provider_type='GOOGLE_DRIVE' AND s.sync_mode='CLOUD_API'
 AND a.status='AVAILABLE' AND l.is_available=1 AND NOT EXISTS(SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=a.main_company_slug AND r.file_asset_id=a.id AND r.entity_type IN ('MODEL','DOCUMENT'))
 ORDER BY l.provider_modified_at DESC,l.id LIMIT 31 OFFSET ?`).bind(slug,offset).all<Row>()).results||[];
 const candidates=rows.slice(0,30).map(r=>({assetId:r.asset_id,locationId:r.location_id,fileName:r.file_name,relativePath:r.relative_path,modelName:sourceModelFolder(text(r.relative_path),text(r.root_path)),providerFileId:r.provider_file_id,providerModifiedAt:r.provider_modified_at,sha256:r.provider_sha256,canReview:!!sourceModelFolder(text(r.relative_path),text(r.root_path))&&archiveSha(r.provider_sha256)&&archiveRoleForPath([{module_code:"DESEN",purpose_code:"MODEL_SOURCE",root_path:r.root_path}],text(r.relative_path),text(r.file_name))==="MODEL_SOURCE"}));
 return {basis:"FILE_HUB_INDEX_ONLY",roles:archiveRoles.map(role=>roots.find(r=>r.role===role)||{role,active:false,indexed:null,linked:null,unlinked:null,previewPending:null}),candidates,nextOffset:rows.length>30?offset+30:null};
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
 return {name,proof,assetId:row.asset_id};
}

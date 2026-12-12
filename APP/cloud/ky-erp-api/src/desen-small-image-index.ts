import {hasDtfImageSuffix} from "./desen-dtf-image-hint.ts";
import {verifiedDesignImageSignature} from "./desen-source-health-core.ts";
import {selectCloudModelBinding} from "./file-hub-cloud-model-binding.ts";
import {viewerCoverFileSql} from "./desen-viewer-catalog-scope.ts";
export const SMALL_IMAGE_SCOPE="DESEN_SMALL_IMAGE_V1";
export const SMALL_IMAGE_LIMIT=160000;
const text=(x:unknown)=>String(x??"");
const json=(x:unknown)=>{try{return JSON.parse(text(x)||"{}")}catch{return {}}};
export function smallImageVersion(r:any){return JSON.stringify([text(r.provider_file_id),text(r.provider_modified_at),text(r.source_sha),text(r.storage_connection_id)]);}
export function smallImageData(data:any,version:string){
 if(data?.version!==version||!["image/jpeg","image/png","image/webp"].includes(data.mime)||typeof data.base64!=="string"||data.base64.length>Math.ceil(SMALL_IMAGE_LIMIT/3)*4)return null;
 try{const bytes=Uint8Array.from(atob(data.base64),ch=>ch.charCodeAt(0));if(bytes.length>SMALL_IMAGE_LIMIT||!verifiedDesignImageSignature(bytes,data.mime))return null;return {bytes,mime:data.mime,base64:data.base64};}catch{return null;}
}
export function smallImageEncode(bytes:Uint8Array,mime:string,version:string){
 if(bytes.length>SMALL_IMAGE_LIMIT||!verifiedDesignImageSignature(bytes,mime))return null;
 let raw="";for(const b of bytes)raw+=String.fromCharCode(b);
 return {version,mime,base64:btoa(raw)};
}
const sourceFrom=` FROM file_hub_assets a JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1
 JOIN file_hub_connections s ON s.id=l.storage_connection_id AND s.main_company_slug=l.main_company_slug AND s.is_active=1 AND s.provider_type='GOOGLE_DRIVE'`;
const sourceWhere=` WHERE a.main_company_slug=? AND a.status='AVAILABLE' AND a.source_type='CLOUD_API'
 AND UPPER(a.extension) IN ('JPG','JPEG','PNG','WEBP')
 AND EXISTS(SELECT 1 FROM file_hub_relations r JOIN model_records m ON m.id=r.entity_id AND m.main_company_slug=r.main_company_slug AND m.deleted_at IS NULL
 WHERE r.main_company_slug=a.main_company_slug AND r.file_asset_id=a.id AND r.entity_type='MODEL'
 AND UPPER(COALESCE(m.status,'')) NOT IN ('ARCHIVE','ARCHIVED','CANCELLED','IPTAL')
 AND COALESCE(json_extract(CASE WHEN json_valid(r.metadata) THEN r.metadata ELSE '{}' END,'$.designRevision.state'),'') NOT IN ('HISTORY','DETACHED')
 AND ((r.relation_type='MODEL_IMAGE' AND m.image_url='/api/file-hub/files/'||a.id||'/preview' AND ${viewerCoverFileSql("a.file_name")})
 OR (r.relation_type='DTF_IMAGE' AND json_extract(CASE WHEN json_valid(r.metadata) THEN r.metadata ELSE '{}' END,'$.isDtf')=1 AND COALESCE(NULLIF(m.company_id,''),m.customer_id,'')<>'' AND (COALESCE(m.company_id,'')='' OR COALESCE(m.customer_id,'')='' OR m.company_id=m.customer_id))))
 AND (SELECT COUNT(*) FROM file_hub_relations rr WHERE rr.main_company_slug=a.main_company_slug AND rr.file_asset_id=a.id AND rr.entity_type='MODEL')=1
 AND NOT EXISTS(SELECT 1 FROM file_hub_locations v WHERE v.main_company_slug=a.main_company_slug AND v.file_asset_id=a.id AND v.is_available=1 AND v.id<>l.id)`;
const fields="a.id,a.file_name,a.extension,l.provider_file_id,l.provider_modified_at,l.storage_connection_id,l.relative_path,json_extract(CASE WHEN json_valid(a.metadata) THEN a.metadata ELSE '{}' END,'$.providerSha256') source_sha,CASE WHEN EXISTS(SELECT 1 FROM file_hub_relations rr WHERE rr.main_company_slug=a.main_company_slug AND rr.file_asset_id=a.id AND rr.entity_type='MODEL' AND rr.relation_type='DTF_IMAGE') THEN 1 ELSE 0 END is_dtf";
async function allowedSmallImageSources(db:any,slug:string,rows:any[]){
 const ids=[...new Set(rows.map(r=>r.storage_connection_id).filter(Boolean))];if(!ids.length)return [];
 const bindings=(await db.prepare("SELECT storage_connection_id,module_code,purpose_code,root_path FROM file_hub_bindings WHERE main_company_slug=? AND module_code='DESEN' AND read_enabled=1 AND sync_enabled=1 AND storage_connection_id IN ("+ids.map(()=>"?").join(",")+")").bind(slug,...ids).all()).results||[];
 return rows.filter(r=>(hasDtfImageSuffix(r.file_name)===(Number(r.is_dtf)===1))&&selectCloudModelBinding(bindings.filter((b:any)=>b.storage_connection_id===r.storage_connection_id),r.relative_path,r.file_name)?.purpose_code==="MODEL_IMAGE");
}
export async function currentSmallImageSource(db:any,slug:string,id:string){
 const rows=(await db.prepare("SELECT "+fields+sourceFrom+sourceWhere+" AND a.id=? LIMIT 2").bind(slug,id).all()).results||[];const r=rows[0];
 if(rows.length!==1||!r||!r.provider_file_id||!r.provider_modified_at||!/^[a-f0-9]{64}$/.test(r.source_sha)||!(await allowedSmallImageSources(db,slug,rows)).length)return null;
 return r;
}
export async function readSmallImages(db:any,slug:string,ids:string[]){
 const unique=[...new Set(ids.filter(Boolean))].slice(0,32),out=new Map<string,any>();if(!unique.length)return out;
 const sql="SELECT "+fields+",j.data"+sourceFrom+" JOIN json_store j ON j.scope=? AND j.main_company_slug=a.main_company_slug AND j.file_name=a.id"+sourceWhere+" AND a.id IN ("+unique.map(()=>"?").join(",")+")";
 const rows=(await db.prepare(sql).bind(SMALL_IMAGE_SCOPE,slug,...unique).all()).results||[];
 for(const r of await allowedSmallImageSources(db,slug,rows)){const small=smallImageData(json(r.data),smallImageVersion(r));if(small&&/^[a-f0-9]{64}$/.test(r.source_sha))out.set(r.id,small);}
 return out;
}
export async function readSmallImage(db:any,slug:string,id:string){return (await readSmallImages(db,slug,[id])).get(id)||null;}
export async function writeSmallImage(db:any,slug:string,id:string,source:any,bytes:Uint8Array,mime:string){
 const version=smallImageVersion(source),data=smallImageEncode(bytes,mime,version);if(!data)return null;
 const current=await currentSmallImageSource(db,slug,id);if(!current||smallImageVersion(current)!==version)return null;
 const stamp=new Date().toISOString();
 await db.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at WHERE json_store.scope=excluded.scope AND json_store.main_company_slug=excluded.main_company_slug AND json_store.file_name=excluded.file_name").bind("desen-small-v1:"+slug+":"+id,SMALL_IMAGE_SCOPE,slug,id,JSON.stringify(data),stamp,stamp).run();
 return readSmallImage(db,slug,id);
}
export async function markSmallImageRetry(db:any,slug:string,id:string,source:any){
 const current=await currentSmallImageSource(db,slug,id);if(!current||smallImageVersion(current)!==smallImageVersion(source))return;
 const stamp=new Date().toISOString(),data=JSON.stringify({version:smallImageVersion(source),retryAfter:new Date(Date.now()+3600000).toISOString()});
 await db.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at WHERE json_store.scope=excluded.scope AND json_store.main_company_slug=excluded.main_company_slug AND json_store.file_name=excluded.file_name AND (json_extract(json_store.data,'$.base64') IS NULL OR json_extract(json_store.data,'$.version')<>json_extract(excluded.data,'$.version'))").bind("desen-small-v1:"+slug+":"+id,SMALL_IMAGE_SCOPE,slug,id,data,stamp,stamp).run();
}

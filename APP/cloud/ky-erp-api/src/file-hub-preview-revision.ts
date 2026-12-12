// Revision proof for the existing File Hub preview pointer, not a second index.
type Row=Record<string,any>;
const text=(v:unknown)=>String(v??"").trim();
const hash=(v:unknown)=>/^[a-f0-9]{64}$/i.test(text(v))?text(v).toLowerCase():"";
export const CLOUD_RGB_PREVIEW_SOURCE_SQL="SELECT a.id asset_id,a.main_company_slug,a.extension,a.mime_type,a.status,a.preview_status,a.preview_storage_key,a.size_bytes,json_extract(CASE WHEN json_valid(a.metadata) THEN a.metadata ELSE '{}' END,'$.providerSha256') source_sha,l.id location_id,l.provider_file_id,l.provider_modified_at,l.storage_connection_id FROM file_hub_assets a JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1 JOIN file_hub_connections sc ON sc.id=l.storage_connection_id AND sc.main_company_slug=l.main_company_slug AND sc.is_active=1 AND sc.provider_type='GOOGLE_DRIVE' WHERE a.main_company_slug=? AND a.id=? AND a.status='AVAILABLE' AND a.source_type='CLOUD_API' AND UPPER(a.extension) IN ('JPG','JPEG','PNG','WEBP') AND NOT EXISTS(SELECT 1 FROM file_hub_locations other WHERE other.main_company_slug=l.main_company_slug AND other.file_asset_id=l.file_asset_id AND other.is_available=1 AND other.id<>l.id) LIMIT 1";
export function cloudRgbPreviewSource(row:Row|null|undefined){
 if(!row||!hash(row.source_sha)||!text(row.provider_modified_at)||!text(row.provider_file_id)||!text(row.location_id)||!text(row.storage_connection_id)||!text(row.asset_id)||!text(row.main_company_slug)||!Number.isSafeInteger(Number(row.size_bytes))||Number(row.size_bytes)<=0)return null;
 return {tenant:text(row.main_company_slug),assetId:text(row.asset_id),locationId:text(row.location_id),connectionId:text(row.storage_connection_id),providerId:text(row.provider_file_id),modifiedAt:text(row.provider_modified_at),sourceSha256:hash(row.source_sha),size:Number(row.size_bytes),extension:text(row.extension).toUpperCase(),mime:text(row.mime_type)};
}
export type CloudRgbPreviewSource=NonNullable<ReturnType<typeof cloudRgbPreviewSource>>;
export function providerMatchesRgbSource(s:CloudRgbPreviewSource,meta:Row){
 return meta.trashed===false&&text(meta.id)===s.providerId&&text(meta.modifiedTime)===s.modifiedAt&&hash(meta.sha256Checksum)===s.sourceSha256&&Number(meta.size)===s.size&&text(meta.mimeType)===s.mime;
}
export async function previewDigest(bytes:Uint8Array){
 return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new Uint8Array(bytes))),n=>n.toString(16).padStart(2,"0")).join("");
}
export async function cloudRgbPreviewProof(s:CloudRgbPreviewSource,bytes:Uint8Array){
 const sourceVersion=await previewDigest(new TextEncoder().encode(JSON.stringify(s)));
 const previewSha256=await previewDigest(bytes);
 return {key:"file-hub/previews/cloud/"+encodeURIComponent(s.tenant)+"/"+encodeURIComponent(s.assetId)+"/"+sourceVersion+"/"+previewSha256,sourceVersion,previewSha256};
}
export async function verifyCloudRgbPreview(s:CloudRgbPreviewSource,key:string,metadata:Record<string,string>|undefined,bytes:Uint8Array){
 const p=await cloudRgbPreviewProof(s,bytes);
 return key===p.key&&metadata?.sourceVersion===p.sourceVersion&&metadata?.previewSha256===p.previewSha256;
}
export const CLOUD_RGB_PREVIEW_PUBLISH_SQL="UPDATE file_hub_assets SET preview_storage_key=?,preview_status='READY',updated_at=? WHERE main_company_slug=? AND id=? AND source_type='CLOUD_API' AND status='AVAILABLE' AND UPPER(extension)=? AND mime_type=? AND size_bytes=? AND json_extract(CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,'$.providerSha256')=? AND EXISTS(SELECT 1 FROM file_hub_locations l JOIN file_hub_connections sc ON sc.id=l.storage_connection_id AND sc.main_company_slug=l.main_company_slug AND sc.is_active=1 AND sc.provider_type='GOOGLE_DRIVE' WHERE l.main_company_slug=file_hub_assets.main_company_slug AND l.file_asset_id=file_hub_assets.id AND l.id=? AND l.storage_connection_id=? AND l.provider_file_id=? AND l.provider_modified_at=? AND l.is_available=1 AND NOT EXISTS(SELECT 1 FROM file_hub_locations other WHERE other.main_company_slug=l.main_company_slug AND other.file_asset_id=l.file_asset_id AND other.is_available=1 AND other.id<>l.id))";
export function cloudRgbPreviewPublishArgs(s:CloudRgbPreviewSource,key:string,at:string){
 return [key,at,s.tenant,s.assetId,s.extension,s.mime,s.size,s.sourceSha256,s.locationId,s.connectionId,s.providerId,s.modifiedAt];
}

// Placement reads are scoped to the selected model and the exact current provider revision.
type Row=Record<string,any>;
const text=(v:unknown)=>String(v??"").trim();
export const PLACEMENT_READ_ROLES=["PLACEMENT","PLACEMENT_PDF","PLACEMENT_IMAGE","PLACEMENT_FILE"];
export const PLACEMENT_READ_SQL=`SELECT a.id asset_id,a.extension,a.mime_type,a.size_bytes,a.metadata asset_metadata,r.id relation_id,r.relation_type,r.metadata relation_metadata,l.id location_id,l.provider_file_id,l.provider_modified_at,l.storage_connection_id
 FROM file_hub_assets a JOIN file_hub_relations r ON r.main_company_slug=a.main_company_slug AND r.file_asset_id=a.id AND r.entity_type='MODEL'
 JOIN model_records m ON m.main_company_slug=r.main_company_slug AND m.id=r.entity_id AND m.deleted_at IS NULL
 JOIN file_hub_locations l ON l.main_company_slug=a.main_company_slug AND l.file_asset_id=a.id AND l.is_available=1
 JOIN file_hub_connections sc ON sc.main_company_slug=l.main_company_slug AND sc.id=l.storage_connection_id AND sc.is_active=1
 WHERE a.main_company_slug=? AND m.id=? AND a.id=? AND a.status='AVAILABLE' AND a.source_type='CLOUD_API' AND r.relation_type IN ('PLACEMENT','PLACEMENT_PDF','PLACEMENT_IMAGE','PLACEMENT_FILE')
 AND (SELECT COUNT(*) FROM file_hub_locations x WHERE x.main_company_slug=a.main_company_slug AND x.file_asset_id=a.id AND x.is_available=1)=1 LIMIT 2`;
const mimes:Record<string,string>={PDF:"application/pdf",JPG:"image/jpeg",JPEG:"image/jpeg",PNG:"image/png",WEBP:"image/webp"};
export function placementReadProof(rows:Row[]){
 if(rows.length!==1)return null;
 const r=rows[0];let a:Row,b:Row;try{a=JSON.parse(r.asset_metadata||"{}");b=JSON.parse(r.relation_metadata||"{}");}catch{return null;}
 if(!a||!b||b.designRevision?.state==="DETACHED")return null;
 const sha256=text(a.providerSha256).toLowerCase(),mime=mimes[text(r.extension).toUpperCase()],size=Number(r.size_bytes);
 if(!mime||mime!==text(r.mime_type).toLowerCase()||!Number.isSafeInteger(size)||size<5||size>25*1024*1024||!/^[a-f0-9]{64}$/.test(sha256)||!text(r.provider_file_id)||text(a.providerFileId)!==text(r.provider_file_id)||!text(r.provider_modified_at)||!text(r.storage_connection_id)||!text(r.location_id)||!text(r.relation_id))return null;
 return {assetId:r.asset_id,relationId:r.relation_id,role:r.relation_type,locationId:r.location_id,providerId:r.provider_file_id,modifiedAt:r.provider_modified_at,connectionId:r.storage_connection_id,sha256,mime,size};
}
export async function verifyPlacementRead(before:ReturnType<typeof placementReadProof>,after:ReturnType<typeof placementReadProof>,bytes:Uint8Array,mime:unknown){
 if(!before||!after||JSON.stringify(before)!==JSON.stringify(after)||text(mime).split(";")[0].toLowerCase()!==before.mime||bytes.length!==before.size)return false;
 const signature=before.mime==="application/pdf"?String.fromCharCode(...bytes.slice(0,5))==="%PDF-":before.mime==="image/jpeg"?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:before.mime==="image/png"?[137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n):String.fromCharCode(...bytes.slice(0,4))==="RIFF"&&String.fromCharCode(...bytes.slice(8,12))==="WEBP";
 if(!signature)return false;
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new Uint8Array(bytes))),n=>n.toString(16).padStart(2,"0")).join("");
 return digest===before.sha256;
}

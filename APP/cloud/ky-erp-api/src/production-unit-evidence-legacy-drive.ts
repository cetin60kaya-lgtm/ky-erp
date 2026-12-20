const isProofSha=(v:unknown)=>typeof v==="string"&&/^[0-9a-f]{64}$/.test(v);
type Row=Record<string,any>;
const txt=(v:unknown)=>typeof v==="string"?v.trim():"";
const safeOpaque=(v:unknown)=>/^[A-Za-z0-9_-]{1,200}$/.test(txt(v));
const maxBytes=8*1024*1024;
export const legacyProviderSql=(d:string)=>`(${d}.provider_type='ISNET' OR (${d}.provider_type='MANUAL' AND ${d}.source_type='FILE_HUB_XML'))`;
/** Schema key and location are independently checked both when gathering the
 * pin and atomically on confirm/read.  A second primary, another document
 * relationship, shortcut alias or renamed source fails closed. */
function sourceJoin(){return `file_hub_assets a JOIN file_hub_locations fl ON fl.main_company_slug=a.main_company_slug AND fl.file_asset_id=a.id
 JOIN file_hub_connections fc ON fc.main_company_slug=a.main_company_slug AND fc.id=fl.storage_connection_id AND fc.is_active=1 AND fc.provider_type='GOOGLE_DRIVE'
 JOIN file_hub_cloud_connection_accounts fa ON fa.main_company_slug=a.main_company_slug AND fa.connection_id=fc.id
 JOIN file_hub_relations fr ON fr.main_company_slug=a.main_company_slug AND fr.file_asset_id=a.id`;}
function sourceWhere(d:string,asset:string,kind:"XML"|"PDF"){
 const tn=`${d}.main_company_slug`,id=`${d}.id`,expected=kind.toLowerCase();
 return `a.main_company_slug=${tn} AND a.id=${asset} AND a.extension='${kind}' AND a.status='AVAILABLE'
  AND a.source_type='CLOUD_API' AND a.file_name=${d}.document_no||'.${expected}'
  AND a.logical_key='GOOGLE_DRIVE:'||fl.storage_connection_id||':'||fl.provider_file_id
  AND a.size_bytes BETWEEN 1 AND ${maxBytes} AND length(a.updated_at)>0
  AND fl.is_available=1 AND fl.location_role='PRIMARY' AND length(fl.provider_modified_at)>0
  AND length(fl.updated_at)>0 AND length(fl.provider_file_id)>0 AND length(fl.relative_path)>0
  AND length(fa.oauth_account_id)>0 AND fr.entity_type='DOCUMENT' AND fr.entity_id=${id} AND fr.relation_type='${kind}'
  AND NOT EXISTS(SELECT 1 FROM file_hub_locations f2 WHERE f2.main_company_slug=a.main_company_slug AND f2.file_asset_id=a.id AND f2.location_role='PRIMARY' AND f2.id<>fl.id)
  AND NOT EXISTS(SELECT 1 FROM file_hub_relations r2 WHERE r2.main_company_slug=a.main_company_slug AND r2.file_asset_id=a.id AND r2.entity_type='DOCUMENT' AND r2.id<>fr.id)
  AND NOT EXISTS(SELECT 1 FROM file_hub_cloud_connection_accounts a2 WHERE a2.main_company_slug=a.main_company_slug AND a2.connection_id=fc.id AND a2.oauth_account_id<>fa.oauth_account_id)`;
}
export function legacySourceCandidateSql(kind:"XML"|"PDF"){
 const field=kind==="XML"?"xml_file_asset_id":"pdf_file_asset_id";
 return `SELECT a.id assetId,a.file_name fileName,a.logical_key logicalKey,a.size_bytes size,a.updated_at assetVersion,a.sha256 indexedSha,
   fl.id locationId,fl.updated_at locationVersion,fl.provider_file_id providerId,fl.provider_modified_at modifiedAt,
   fl.storage_connection_id connectionId,fl.relative_path path,fa.oauth_account_id accountId,fr.id relationId
 FROM ${sourceJoin()} JOIN accounting_documents d ON d.main_company_slug=a.main_company_slug AND d.${field}=a.id
 WHERE d.main_company_slug=? AND d.id=? AND ${sourceWhere("d","d."+field,kind)} LIMIT 2`;
}
export function legacySourceFingerprintSql(d:string,kind:"XML"|"PDF",value:(key:string)=>string){
 const field=kind==="XML"?"xml":"pdf",j=(k:string)=>value(field+"Pin."+k), sha=value(field+"Sha"),asset=d+"."+field+"_file_asset_id";
 const current=["a.id","a.file_name","a.logical_key","a.size_bytes","a.updated_at","fl.id","fl.updated_at","fl.provider_file_id","fl.provider_modified_at","fl.storage_connection_id","fl.relative_path","fa.oauth_account_id","fr.id"];
 const expected=["assetId","fileName","logicalKey","size","assetVersion","locationId","locationVersion","providerId","modifiedAt","connectionId","path","accountId","relationId"].map(j);
 // Keep the guard equivalent without a left-deep AND tree (D1 max depth 100).
 return `EXISTS(SELECT 1 FROM ${sourceJoin()} WHERE (${sourceWhere(d,asset,kind)})
  AND (json_array(${current.join(",")})=json_array(${expected.join(",")})
  AND length(${j("revision")}) BETWEEN 1 AND 200 AND length(${sha})=64 AND ${sha} NOT GLOB '*[^0-9a-f]*'
  AND (a.sha256 IS NULL OR lower(a.sha256)=${sha})))`;
}
export function buildLegacyDrivePin(row:Row,kind:"XML"|"PDF",sha:string){
 if(!row||!isProofSha(sha)||!safeOpaque(row.providerId)||!safeOpaque(row.connectionId)||
 !Number.isSafeInteger(row.size)||row.size<1||row.size>maxBytes||!Number.isFinite(Date.parse(row.modifiedAt))||
 (row.indexedSha!==null&&String(row.indexedSha).toLowerCase()!==sha))throw Error("LEGACY_ORIGINAL_PIN_INVALID");
 return {assetId:row.assetId,fileName:row.fileName,logicalKey:row.logicalKey,size:row.size,assetVersion:row.assetVersion,
  locationId:row.locationId,locationVersion:row.locationVersion,providerId:row.providerId,modifiedAt:row.modifiedAt,
  connectionId:row.connectionId,path:row.path,accountId:row.accountId,relationId:row.relationId,sha,
  mime:kind==="XML"?"application/xml":"application/pdf"};
}
export function requireLegacyRevision(expected:unknown,actual:unknown){
 if(!safeOpaque(actual)||expected!==undefined&&expected!==actual)throw Error("LEGACY_ORIGINAL_REVISION_CHANGED");
 return actual as string;
}

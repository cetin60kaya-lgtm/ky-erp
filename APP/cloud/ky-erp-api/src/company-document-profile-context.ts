/** Read existing scoped records only. No external provider check, no writes or secrets. */
type Row=Record<string,unknown>;
const txt=(v:unknown)=>typeof v==='string'?v.trim():'';
const n=(v:unknown)=>Number.isSafeInteger(Number(v))&&Number(v)>=0?Number(v):0;
export const PROFILE_DOCUMENT_CONTEXT_SQL=`SELECT d.provider_type,COUNT(*) document_count,
 SUM(CASE WHEN x.status='AVAILABLE' AND length(x.sha256)=64 AND lower(x.sha256) NOT GLOB '*[^0-9a-f]*' AND x.size_bytes>0 THEN 1 ELSE 0 END) xml_indexed,
 SUM(CASE WHEN p.status='AVAILABLE' AND length(p.sha256)=64 AND lower(p.sha256) NOT GLOB '*[^0-9a-f]*' AND p.size_bytes>0 THEN 1 ELSE 0 END) pdf_indexed
 FROM accounting_documents d JOIN companies c ON c.main_company_slug=d.main_company_slug AND c.id=d.party_company_id AND c.deleted_at IS NULL
 LEFT JOIN file_hub_assets x ON x.main_company_slug=d.main_company_slug AND x.id=d.xml_file_asset_id
 LEFT JOIN file_hub_assets p ON p.main_company_slug=d.main_company_slug AND p.id=d.pdf_file_asset_id
 WHERE d.main_company_slug=? AND d.party_company_id=? AND d.deleted_at IS NULL AND COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL'
 AND length(REPLACE(REPLACE(TRIM(c.tax_no),' ',''),'-','')) IN (10,11)
 AND REPLACE(REPLACE(TRIM(c.tax_no),' ',''),'-','') NOT GLOB '*[^0-9]*'
 AND REPLACE(REPLACE(TRIM(c.tax_no),' ',''),'-','')=REPLACE(REPLACE(TRIM(d.party_tax_no),' ',''),'-','')
 GROUP BY d.provider_type ORDER BY d.provider_type`;
export const PROFILE_STORAGE_CONTEXT_SQL=`SELECT b.module_code,b.purpose_code,c.provider_type,c.connection_status,c.is_active,b.read_enabled,b.write_enabled,c.last_sync_at
 FROM file_hub_bindings b JOIN file_hub_connections c ON c.id=b.storage_connection_id AND c.main_company_slug=b.main_company_slug
 WHERE b.main_company_slug=? AND ((b.module_code IN ('E_BELGE','EBELGE') AND b.purpose_code='E_DOCUMENT') OR (b.module_code='MUHASEBE' AND b.purpose_code IN ('INVOICE','DELIVERY_NOTE')))
 ORDER BY b.module_code,b.purpose_code`;
export const PROFILE_AUDIT_CONTEXT_SQL=`SELECT created_at,action_type FROM activity_logs WHERE main_company_slug=? AND module='MUHASEBE' AND entity_type='ACCOUNTING_OPERATION'
 AND action_type='ACCOUNTING_PATCH' AND json_extract(CASE WHEN json_valid(after_data) THEN after_data ELSE '{}' END,'$.path') IN (?,?)
 AND CAST(json_extract(CASE WHEN json_valid(after_data) THEN after_data ELSE '{}' END,'$.status') AS INTEGER) BETWEEN 200 AND 299
 ORDER BY created_at DESC,id DESC LIMIT 20`;
export function profileAuditPaths(id:string){return ['/api/muhasebe/firma-profilleri/'+id,'/api/muhasebe/firma-profilleri/'+encodeURIComponent(id)];}
export function profileContextView(tenant:string,companyId:string,documents:Row[]|null,storage:Row[]|null,audit:Row[]|null){
 if(!tenant||!companyId)throw Error('INVALID_PROFILE_CONTEXT');
 return {tenant,companyId,
  documents:documents===null?null:documents.map(r=>({provider:txt(r.provider_type)||'UNKNOWN',count:n(r.document_count),xmlIndexed:n(r.xml_indexed),pdfIndexed:n(r.pdf_indexed)})),
  storage:storage===null?null:storage.map(r=>({module:txt(r.module_code),purpose:txt(r.purpose_code),provider:txt(r.provider_type),recordedStatus:txt(r.connection_status)||'UNKNOWN',active:Number(r.is_active)===1,readEnabled:Number(r.read_enabled)===1,writeEnabled:Number(r.write_enabled)===1,lastSyncAt:txt(r.last_sync_at)})),
  audit:audit===null?null:audit.map(r=>({at:txt(r.created_at),action:'Firma profili güncellendi'}))};
}

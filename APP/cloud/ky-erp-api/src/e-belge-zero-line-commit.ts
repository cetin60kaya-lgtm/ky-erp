
import {repairSql} from "./e-belge-zero-line-evidence-repair.ts";
import type {confirmAdminZeroLinePreview} from "./e-belge-zero-line-admin-preview.ts";
type Row=Record<string,any>;
type Approved=Awaited<ReturnType<typeof confirmAdminZeroLinePreview>>;
const scope="E_BELGE_OFFICIAL_ZERO_LINE_REPAIR";
const lower=(v:unknown)=>String(v??"").trim().toLowerCase();
const storedMetadataHash=(t:string)=>"lower(trim(coalesce(json_extract(CASE WHEN json_valid("+t+".metadata) THEN "+t+".metadata ELSE '{}' END,'$.providerSha256'),'')))";
const storedAssetHash=(t:string)=>"lower(trim(coalesce("+t+".sha256,'')))";
const hashGate=(t:string)=>`(${storedAssetHash(t)} IN ('',?) AND ${storedMetadataHash(t)} IN ('',?) AND
 (${storedAssetHash(t)}=? OR ${storedMetadataHash(t)}=? OR ?='UNCHANGED_INDEXED_DRIVE_REVISION'))`;
const lock=(t:string,kind:string)=>` AND EXISTS (SELECT 1 FROM file_hub_relations r
 JOIN file_hub_locations l ON l.file_asset_id=r.file_asset_id AND l.main_company_slug=r.main_company_slug
 JOIN file_hub_connections c ON c.id=l.storage_connection_id AND c.main_company_slug=l.main_company_slug
 JOIN file_hub_bindings b ON b.main_company_slug=c.main_company_slug AND b.storage_connection_id=c.id
 WHERE r.id=? AND r.main_company_slug=d.main_company_slug AND r.file_asset_id=${t}.id
   AND r.entity_type='DOCUMENT' AND r.entity_id=d.id AND r.relation_type='${kind}'
   AND l.id=? AND l.storage_connection_id=? AND l.relative_path=? AND l.provider_file_id=? AND l.provider_modified_at=? AND l.is_available=1
   AND ${t}.logical_key=('GOOGLE_DRIVE:'||c.id||':'||l.provider_file_id)
   AND c.is_active=1 AND c.provider_type='GOOGLE_DRIVE' AND c.sync_mode='CLOUD_API'
   AND b.read_enabled=1 AND b.module_code IN ('E_BELGE','EBELGE') AND b.purpose_code='E_DOCUMENT'
   AND trim(b.root_path,'/')<>'' AND instr(l.relative_path,trim(b.root_path,'/')||'/')=1)`;
export const lockedRepairSql=repairSql
 .replace("x.id=? AND lower(x.sha256)=?", "x.id=? AND "+hashGate("x"))
 .replace("p.id=? AND lower(p.sha256)=?", "p.id=? AND "+hashGate("p"))
 .replace("AND NOT EXISTS (SELECT 1 FROM accounting_document_lines",lock("x","XML")+lock("p","PDF")+" AND NOT EXISTS (SELECT 1 FROM accounting_document_lines");
const receiptId=(tenant:string,documentId:string)=>scope+":"+tenant+":"+documentId;

export async function readWrittenRepair(db:D1Database,tenant:string,documentId:string,actorId:string,digest:string){
 const key=receiptId(tenant,documentId);
 const j=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=? AND file_name=?").bind(key,scope,tenant,documentId).first<Row>();
 if(!j?.data)return null;
 const data=JSON.parse(j.data);
 if(data.digest!==digest||data.actorId!==actorId||!Array.isArray(data.lines)||!data.lines.length)return null;
 const rows=(await db.prepare("SELECT id,line_no,quantity,unit_code,raw_metadata FROM accounting_document_lines WHERE main_company_slug=? AND document_id=? ORDER BY line_no").bind(tenant,documentId).all<Row>()).results;
 if(rows.length!==data.lines.length||rows.some((line,i)=>{
   const observed=JSON.parse(line.raw_metadata||"{}"), expected=data.lines[i];
   return line.id!==expected.id||line.line_no!==expected.lineNo||line.quantity!==expected.quantity||line.unit_code!==expected.unitCode||
     observed.sourceRepair!=="OFFICIAL_ZERO_LINE_XML_V1"||lower(observed.sourceXmlSha256)!==data.xmlSha256||lower(observed.sourcePdfSha256)!==data.pdfSha256;
 }))throw Error("OFFICIAL_REPAIR_READBACK_CONFLICT");
 return data;
}

export function lockedRepairBindings(approved:Approved){
 const {preview:p,plan} = approved, b=plan.bindings;
 const hashes=(file:typeof p.xml)=>[file.sha,file.sha,file.sha,file.sha,file.proofSource];
 const source=(file:typeof p.xml)=>[file.relationId,file.locationId,file.storageId,file.relativePath,file.providerId,file.providerModifiedAt];
 if([...source(p.xml),...source(p.pdf)].some(v=>typeof v!=="string"||!v))throw Error("SOURCE_ORIGINAL_RELATION_UNVERIFIED");
 return [...b.slice(0,17),...hashes(p.xml),b[18],b[19],...hashes(p.pdf),b[21],...source(p.xml),...source(p.pdf),...b.slice(-2)];
}

export function guardedRepairReceipt(db:D1Database,tenant:string,actorId:string,approved:Approved,ts:string){
 const p=approved.preview;
 const data={id:receiptId(tenant,p.documentId),documentId:p.documentId,documentNo:p.documentNo,uuid:p.uuid,digest:p.digest,actorId,
   lines:p.rows,xmlSha256:p.xml.sha,pdfSha256:p.pdf.sha,xmlRevision:p.xml.revisionId,pdfRevision:p.pdf.revisionId,createdAt:ts};
 const prepare=db.prepare(lockedRepairSql).bind(...lockedRepairBindings(approved));
 // Throw on partial or stale insert, rolling back every statement in D1 batch.
 // Do not catch this within a batch or change to a silent INSERT OR IGNORE.
 const receipt=db.prepare(`INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at)
   VALUES (CASE WHEN changes()=? THEN ? ELSE json_extract('invalid-repair-receipt','$') END,?,?,?,?,?,?)`)
   .bind(p.rows.length,data.id,scope,tenant,p.documentId,JSON.stringify(data),ts,ts);
 return {prepare,receipt,expected:p.rows.length};
}

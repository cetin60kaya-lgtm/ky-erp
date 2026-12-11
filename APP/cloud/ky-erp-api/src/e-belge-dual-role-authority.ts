// Only an explicit document review can permit internal DISPATCH DRAFT reservation.
 // This module never changes the company card or grants CHECKED/provider send.
type Row=Record<string,any>;
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
const snapshotToken=async(tenant:string,src:Row)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([tenant,src.document_id,src.party_company_id,src.document_version,src.xml_asset_id,src.xml_sha256,src.party_tax_no,src.lines_json])))),b=>b.toString(16).padStart(2,"0")).join("");
const linesSnapshot=`(SELECT json_group_array(json_array(z.id,z.line_no,z.description,z.unit_code,z.quantity,z.updated_at)) FROM (SELECT l.id,l.line_no,l.description,l.unit_code,l.quantity,l.updated_at FROM accounting_document_lines l WHERE l.main_company_slug=d.main_company_slug AND l.document_id=d.id ORDER BY l.line_no,l.id) z)`;
// Fail closed on malformed active linked reservations before any new dual-role capacity is granted.
const ledgerHealthy=`NOT EXISTS(SELECT 1 FROM accounting_document_drafts a WHERE a.main_company_slug=d.main_company_slug AND a.kind='DISPATCH' AND a.state IN ('DRAFT','CHECKED') AND CASE
 WHEN NOT json_valid(a.payload) THEN 1
 WHEN COALESCE(json_type(a.payload,'$.lines'),'')<>'array' OR json_array_length(a.payload,'$.lines')=0 THEN 1
 ELSE EXISTS(SELECT 1 FROM json_each(a.payload,'$.lines') j WHERE CASE
  WHEN j.type<>'object' THEN 1
  WHEN COALESCE(json_type(j.value,'$.sourceDocumentId'),'text')<>'text' OR COALESCE(json_type(j.value,'$.sourceLineId'),'text')<>'text' THEN 1
  WHEN (TRIM(COALESCE(json_extract(j.value,'$.sourceDocumentId'),''))='')<>(TRIM(COALESCE(json_extract(j.value,'$.sourceLineId'),''))='') THEN 1
  WHEN COALESCE(json_extract(j.value,'$.sourceDocumentId'),'')<>TRIM(COALESCE(json_extract(j.value,'$.sourceDocumentId'),''))
    OR COALESCE(json_extract(j.value,'$.sourceLineId'),'')<>TRIM(COALESCE(json_extract(j.value,'$.sourceLineId'),'')) THEN 1
  WHEN COALESCE(json_extract(j.value,'$.sourceDocumentId'),'')<>'' THEN CASE
   WHEN COALESCE(json_type(j.value,'$.quantity'),'') NOT IN ('integer','real','text') THEN 1
   WHEN COALESCE(CAST(json_extract(j.value,'$.quantity') AS TEXT),'')='' OR CAST(json_extract(j.value,'$.quantity') AS TEXT) GLOB '*[^0-9.]*' THEN 1
   WHEN CAST(json_extract(j.value,'$.quantity') AS TEXT) LIKE '.%' OR CAST(json_extract(j.value,'$.quantity') AS TEXT) LIKE '%.' OR CAST(json_extract(j.value,'$.quantity') AS TEXT) LIKE '%.%.%' THEN 1
   WHEN CAST(json_extract(j.value,'$.quantity') AS REAL)<=0 OR CAST(json_extract(j.value,'$.quantity') AS REAL)>9999999.999 OR ABS(CAST(json_extract(j.value,'$.quantity') AS REAL)*1000-ROUND(CAST(json_extract(j.value,'$.quantity') AS REAL)*1000))>=0.00001 THEN 1
   ELSE 0 END
  ELSE 0 END) END)`;
const base=`d.direction='INCOMING' AND d.document_type='GELEN_IRSALIYE' AND d.deleted_at IS NULL
 AND d.record_scope='OFFICIAL' AND COALESCE(TRIM(d.duplicate_of_id),'')=''
 AND UPPER(COALESCE(d.status,'')) NOT IN ('','DRAFT','PENDING','FAILED','UNKNOWN_REVIEW_REQUIRED','CANCELLED','CANCELED','REJECTED','IPTAL','REDDEDILDI')
 AND COALESCE(d.updated_at,'')<>'' AND CASE WHEN json_valid(d.raw_metadata) THEN json_extract(d.raw_metadata,'$.ublVerified') ELSE 0 END=1
 AND c.deleted_at IS NULL AND c.is_active=1 AND UPPER(COALESCE(NULLIF(c.company_type,''),c.type,''))='BOTH'
 AND TRIM(COALESCE(c.tax_no,''))=TRIM(COALESCE(d.party_tax_no,'')) AND length(TRIM(COALESCE(c.tax_no,''))) IN (10,11) AND TRIM(c.tax_no) NOT GLOB '*[^0-9]*'
 AND f.status='AVAILABLE' AND length(f.sha256)=64 AND lower(f.sha256) NOT GLOB '*[^a-f0-9]*'
 AND (SELECT count(*) FROM accounting_document_lines l WHERE l.main_company_slug=d.main_company_slug AND l.document_id=d.id) BETWEEN 1 AND 200
 AND NOT EXISTS(SELECT 1 FROM accounting_document_lines l WHERE l.main_company_slug=d.main_company_slug AND l.document_id=d.id AND
 (COALESCE(TRIM(l.id),'')='' OR COALESCE(TRIM(l.description),'')='' OR COALESCE(TRIM(l.unit_code),'')='' OR COALESCE(l.updated_at,'')='' OR l.quantity IS NULL OR l.quantity<=0 OR l.quantity>9999999.999 OR ABS(l.quantity*1000-ROUND(l.quantity*1000))>=0.00001))
 AND ${ledgerHealthy}
 AND NOT EXISTS(SELECT 1 FROM accounting_document_relations r WHERE r.main_company_slug=d.main_company_slug AND (r.document_id=d.id OR r.related_document_id=d.id) AND r.relation_type IN ('INVOICE_OF','DESPATCH_OF','DISPATCH_OF'))`;
const join=`JOIN companies c ON c.main_company_slug=d.main_company_slug AND c.id=d.party_company_id JOIN file_hub_assets f ON f.main_company_slug=d.main_company_slug AND f.id=d.xml_file_asset_id`;
export const roleCandidateSql=`SELECT d.id AS document_id,d.party_company_id,d.updated_at AS document_version,d.xml_file_asset_id AS xml_asset_id,lower(f.sha256) AS xml_sha256,TRIM(d.party_tax_no) AS party_tax_no,${linesSnapshot} AS lines_json FROM accounting_documents d ${join} WHERE d.main_company_slug=? AND d.id=? AND d.party_company_id=? AND ${base}`;
const match=`r.document_version=d.updated_at AND r.xml_asset_id=d.xml_file_asset_id AND r.xml_sha256=lower(f.sha256) AND r.party_tax_no=TRIM(d.party_tax_no) AND r.lines_json=${linesSnapshot}`;
export const approvedDualRolePredicate=`EXISTS(SELECT 1 FROM ebelge_document_role_reviews r JOIN companies c ON c.main_company_slug=d.main_company_slug AND c.id=d.party_company_id JOIN file_hub_assets f ON f.main_company_slug=d.main_company_slug AND f.id=d.xml_file_asset_id WHERE r.main_company_slug=d.main_company_slug AND r.document_id=d.id AND r.party_company_id=d.party_company_id AND r.role='CUSTOMER_WORK' AND ${match} AND ${base})`;
export async function roleSchemaReady(db:Pick<D1Database,"prepare">){return Boolean(await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ebelge_document_role_reviews'").first())}
export async function readDocumentRole(db:Pick<D1Database,"prepare"|"batch">,tenant:string,documentId:string,partyId:string){
 if(!await roleSchemaReady(db))return {schemaReady:false,state:"SCHEMA_REQUIRED",canReview:false,canPrepare:false};
 const [c,r]=await db.batch([db.prepare(roleCandidateSql).bind(tenant,documentId,partyId),db.prepare("SELECT * FROM ebelge_document_role_reviews WHERE main_company_slug=? AND document_id=?").bind(tenant,documentId)]);
 if(!c.success||!r.success||!Array.isArray(c.results)||!Array.isArray(r.results)||c.results.length>1||r.results.length>1)throw Error("ROLE_REVIEW_UNAVAILABLE");
 const src=c.results[0] as Row|undefined,review=r.results[0] as Row|undefined;
 const same=Boolean(src&&review&&["document_id","party_company_id","document_version","xml_asset_id","xml_sha256","party_tax_no","lines_json"].every(k=>src[k]===review[k]));
 return {schemaReady:true,state:review?same?review.role:"STALE_REVIEW":src?"REVIEW_REQUIRED":"SOURCE_BLOCKED",canReview:Boolean(src&&!review),reviewToken:src&&!review?await snapshotToken(tenant,src):null,canPrepare:Boolean(same&&review?.role==="CUSTOMER_WORK")};
}
export async function approveDocumentRole(db:D1Database,tenant:string,documentId:string,partyId:string,actor:string,role:string,note:string,expectedToken:string){
 if(!["CUSTOMER_WORK","SUPPLIER_PURCHASE"].includes(role)||!text(actor)||note.length<10||note.length>1000||!await roleSchemaReady(db))return false;
 const src=await db.prepare(roleCandidateSql).bind(tenant,documentId,partyId).first<Row>();
 if(!src||!(/^[a-f0-9]{64}$/).test(expectedToken)||await snapshotToken(tenant,src)!==expectedToken)return false;
 const now=new Date().toISOString();
 const sql=`INSERT INTO ebelge_document_role_reviews(main_company_slug,document_id,party_company_id,role,document_version,xml_asset_id,xml_sha256,party_tax_no,lines_json,reviewed_by,reviewed_at,source_note)
 SELECT ?,x.document_id,x.party_company_id,?,x.document_version,x.xml_asset_id,x.xml_sha256,x.party_tax_no,x.lines_json,?,?,? FROM (${roleCandidateSql}) x
 WHERE x.document_version=? AND x.xml_asset_id=? AND x.xml_sha256=? AND x.party_tax_no=? AND x.lines_json=? ON CONFLICT(main_company_slug,document_id) DO NOTHING`;
 await db.prepare(sql).bind(tenant,role,actor,now,note,tenant,documentId,partyId,src.document_version,src.xml_asset_id,src.xml_sha256,src.party_tax_no,src.lines_json).run();
 const r=await db.prepare("SELECT * FROM ebelge_document_role_reviews WHERE main_company_slug=? AND document_id=?").bind(tenant,documentId).first<Row>();
 return Boolean(r&&r.role===role&&r.reviewed_by===actor&&r.source_note===note&&["party_company_id","document_version","xml_asset_id","xml_sha256","party_tax_no","lines_json"].every(k=>r[k]===src[k]));
}

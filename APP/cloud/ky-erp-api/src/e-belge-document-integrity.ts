// Belge kimliği ve ana dosya ilişkisi tek kaynaktan doğrulanır.
type Row=Record<string,any>;
type DB=Cloudflare.Env["DB"];
const txt=(v:unknown)=>String(v??"").trim();
const tax=(v:unknown)=>txt(v).replace(/\D/g,"");
const uuid=(v:unknown)=>txt(v).toLowerCase();
const kind=(v:unknown)=>/IRSALIYE|İRSALİYE|DISPATCH|DESPATCH/i.test(txt(v))?"DISPATCH":/FATURA|INVOICE|ARSIV|ARŞIV|IADE/i.test(txt(v))?"INVOICE":"";
const fail=(code:string,message:string)=>Object.assign(Error(message),{code});
export function assertSameDocument(doc:Row,p:Row){
 const pairs=[[txt(doc.document_no),txt(p.documentNo)],[tax(doc.party_tax_no),tax(p.partyTaxNo)],[txt(doc.issue_date).slice(0,10),txt(p.issueDate).slice(0,10)],[txt(doc.direction).toUpperCase(),txt(p.direction).toUpperCase()],[kind(doc.document_type),kind(p.documentType)]];
 if(pairs.some(([a,b])=>!a||!b||a!==b)|| (uuid(doc.uuid)&&uuid(p.uuid)&&uuid(doc.uuid)!==uuid(p.uuid)))throw fail("DOCUMENT_SOURCE_IDENTITY_CONFLICT","Mevcut belge ile yeni kaynağın kimliği uyuşmuyor; dosya bağlanmadı.");
 if(kind(doc.document_type)==="INVOICE"){
  const a=Number(doc.payable_total),b=Number(p.payableTotal);
  if(!txt(doc.currency)||!txt(p.currency)||txt(doc.currency).toUpperCase()!==txt(p.currency).toUpperCase()||!Number.isFinite(a)||!Number.isFinite(b)||Math.abs(a-b)>0.005)throw fail("DOCUMENT_SOURCE_AMOUNT_CONFLICT","Belgenin toplamı veya dövizi uyuşmuyor; dosya bağlanmadı.");
 }
}
export async function findExistingDocument(db:DB,tenant:string,p:Row){
 const candidates=new Map<string,Row>();
 const read=async(where:string,args:unknown[])=>{
  const rows=(await db.prepare("SELECT * FROM accounting_documents WHERE main_company_slug=? AND deleted_at IS NULL AND "+where+" LIMIT 3").bind(tenant,...args).all<Row>()).results;
  for(const row of rows)candidates.set(String(row.id),row);
 };
 if(txt(p.providerType)&&txt(p.providerDocumentId))await read("provider_type=? AND provider_document_id=?",[txt(p.providerType).toUpperCase(),txt(p.providerDocumentId)]);
 if(uuid(p.uuid))await read("LOWER(TRIM(uuid))=?",[uuid(p.uuid)]);
 if(txt(p.documentNo)&&tax(p.partyTaxNo)&&txt(p.issueDate))await read("document_no=? AND COALESCE(party_tax_no,'')=? AND COALESCE(issue_date,'')=?",[txt(p.documentNo),tax(p.partyTaxNo),txt(p.issueDate)]);
 if(candidates.size>1)throw fail("DOCUMENT_SOURCE_IDENTITY_AMBIGUOUS","Kaynak birden fazla belgeye karşılık geliyor; inceleme gerekli.");
 const doc=[...candidates.values()][0];if(doc)assertSameDocument(doc,p);return doc??null;
}
export function originalPresentSql(kind:"XML"|"PDF",alias="d",allowPdfReview=false){
 const field=kind==="XML"?"xml_file_asset_id":"pdf_file_asset_id";
 const review=kind==="PDF"&&!allowPdfReview?" AND COALESCE(json_extract(CASE WHEN json_valid("+alias+".raw_metadata) THEN "+alias+".raw_metadata ELSE '{}' END,'$.officePdfReviewCode'),'')=''":"";
 return "(EXISTS(SELECT 1 FROM file_hub_relations r JOIN file_hub_assets a ON a.id=r.file_asset_id AND a.main_company_slug=r.main_company_slug WHERE r.main_company_slug="+alias+".main_company_slug AND r.entity_type='DOCUMENT' AND r.entity_id="+alias+".id AND r.relation_type='"+kind+"' AND r.file_asset_id="+alias+"."+field+" AND UPPER(a.extension)='"+kind+"' AND a.status='AVAILABLE')"+review+")";
}
export async function attachCanonicalOriginal(db:DB,tenant:string,documentId:string,assetId:string,ext:"PDF"|"XML"){
 if(!tenant||!documentId||!assetId||!["PDF","XML"].includes(ext))throw fail("DOCUMENT_SOURCE_INVALID","Dosya kimliği eksik.");
 const field=ext==="XML"?"xml_file_asset_id":"pdf_file_asset_id",ts=new Date().toISOString();
 // One transaction checks current source and document, then writes both slots.
 // SQLite raises on the explicit guard failure; the entire D1 batch rolls back.
 const guard="EXISTS(SELECT 1 FROM accounting_documents d WHERE d.id=? AND d.main_company_slug=? AND d.deleted_at IS NULL AND (COALESCE(d."+field+",'')='' OR d."+field+"=?)) AND EXISTS(SELECT 1 FROM file_hub_assets a WHERE a.id=? AND a.main_company_slug=? AND UPPER(a.extension)=? AND a.status='AVAILABLE') AND NOT EXISTS(SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=? AND r.file_asset_id=? AND r.entity_type='DOCUMENT' AND r.entity_id<>? AND r.relation_type IN ('PDF','XML')) AND NOT EXISTS(SELECT 1 FROM accounting_documents d WHERE d.main_company_slug=? AND d.deleted_at IS NULL AND d.id<>? AND (d.xml_file_asset_id=? OR d.pdf_file_asset_id=?))";
 try{await db.batch([
  db.prepare("SELECT CASE WHEN "+guard+" THEN 1 ELSE abs(-9223372036854775808) END AS ok").bind(documentId,tenant,assetId,assetId,tenant,ext,tenant,assetId,documentId,tenant,documentId,assetId,assetId),
  db.prepare("UPDATE accounting_documents SET "+field+"=?,file_asset_id=COALESCE(file_asset_id,?),updated_at=? WHERE id=? AND main_company_slug=? AND COALESCE("+field+",'')=''").bind(assetId,assetId,ts,documentId,tenant),
  db.prepare("INSERT OR IGNORE INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,is_primary,confidence,source,metadata,created_at,updated_at) VALUES(?,?,?,'DOCUMENT',?,?,1,1,'E_BELGE','{}',?,?)").bind(crypto.randomUUID(),tenant,assetId,documentId,ext,ts,ts)
 ])}catch{throw fail("DOCUMENT_ORIGINAL_LINK_REVIEW","Orijinal dosya bağlantısı doğrulanamadı; mevcut kayıt korundu.")}
 const read=await db.prepare("SELECT 1 ok FROM accounting_documents d WHERE d.id=? AND d.main_company_slug=? AND d."+field+"=? AND "+originalPresentSql(ext,"d",true)).bind(documentId,tenant,assetId).first<Row>();
 if(!read?.ok)throw fail("DOCUMENT_ORIGINAL_LINK_REVIEW","Dosya bağlantısı yeniden okunamadı; inceleme gerekli.");
}
// Eksik model kartı bir üretim takip konusudur. Belge/cari/LOT/ürün
// kimliği çelişkileri veya kritik kontroller bu istisnaya girmez.
export function modelFollowupSql(issue="i",document="d"){
 return "("+document+".direction='OUTGOING' AND COALESCE("+issue+".issue_code,'')='MODEL_NOT_FOUND' AND COALESCE("+issue+".field_name,'')='model' AND UPPER(COALESCE("+issue+".severity,'')) IN ('WARNING','ERROR'))";
}
export function isModelFollowup(issue:Record<string,unknown>,direction:unknown){
 return direction==="OUTGOING"&&issue.issue_code==="MODEL_NOT_FOUND"&&issue.field_name==="model"&&["WARNING","ERROR"].includes(String(issue.severity).toUpperCase());
}

// This is an advisory readiness projection, not permission to post. Only
// expense invoices with complete verified originals and no open issues enter
// automatically. Physical invoices retain explicit physical acceptance.
function expenseReadinessSql(recovery=false){return `d.posted_at IS NULL AND ${recovery?"d.status='FINALIZE_RETRY'":"d.status IN ('INGESTED','REVIEW_REQUIRED','READY_FOR_APPROVAL')"}  AND d.direction IN ('INCOMING','OUTGOING')
 AND (d.document_type LIKE '%FATURA%' OR d.document_type LIKE '%INVOICE%' OR d.document_type LIKE '%ARSIV%')
 AND COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL'
 AND json_extract(CASE WHEN json_valid(d.raw_metadata) THEN d.raw_metadata ELSE '{}' END,'$.ublVerified')=1
 AND json_extract(CASE WHEN json_valid(d.raw_metadata) THEN d.raw_metadata ELSE '{}' END,'$.reconciliation.status') IN ('NOT_REQUIRED','MATCHED')
 AND COALESCE(d.document_no,'')<>'' AND date(d.issue_date) IS NOT NULL AND length(d.currency)=3 AND d.payable_total>0
 AND length(d.party_tax_no) IN (10,11) AND EXISTS(SELECT 1 FROM companies c WHERE c.id=d.party_company_id AND c.main_company_slug=d.main_company_slug AND c.deleted_at IS NULL AND REPLACE(REPLACE(COALESCE(c.tax_no,''),' ',''),'-','')=d.party_tax_no)
 AND ${originalPresentSql("XML")} AND ${originalPresentSql("PDF")}
 AND EXISTS(SELECT 1 FROM accounting_document_lines l WHERE l.main_company_slug=d.main_company_slug AND l.document_id=d.id)
 AND NOT EXISTS(SELECT 1 FROM accounting_document_lines l WHERE l.main_company_slug=d.main_company_slug AND l.document_id=d.id AND (COALESCE(json_extract(CASE WHEN json_valid(l.raw_metadata) THEN l.raw_metadata ELSE '{}' END,'$.routingType'),'')<>'EXPENSE' OR COALESCE(json_extract(CASE WHEN json_valid(l.raw_metadata) THEN l.raw_metadata ELSE '{}' END,'$.lotRequired'),0)=1 OR COALESCE(json_extract(CASE WHEN json_valid(l.raw_metadata) THEN l.raw_metadata ELSE '{}' END,'$.productIdentityNeedsReview'),0)=1))
 AND NOT EXISTS(SELECT 1 FROM accounting_document_issues i WHERE i.main_company_slug=d.main_company_slug AND i.document_id=d.id AND i.is_resolved=0 AND UPPER(COALESCE(i.severity,'')) IN ('WARNING','ERROR','CRITICAL') AND NOT ${modelFollowupSql()} ${recovery?"AND COALESCE(i.issue_code,'')<>'FINANCIAL_FINALIZE_REVIEW'":""})`;}
export const expenseApprovalSql=expenseReadinessSql();
export const expenseRecoverySql=expenseReadinessSql(true);


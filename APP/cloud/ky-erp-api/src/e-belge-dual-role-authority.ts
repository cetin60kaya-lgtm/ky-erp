// Only an explicit document review can permit internal DISPATCH DRAFT reservation.
 // This module never changes the company card or grants CHECKED/provider send.
type Row=Record<string,any>;
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
const snapshotToken=async(tenant:string,src:Row)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([tenant,src.document_id,src.party_company_id,src.document_version,src.xml_asset_id,src.xml_sha256,src.party_tax_no,src.lines_json])))),b=>b.toString(16).padStart(2,"0")).join("");
// The canonical snapshot predicate lives in migration 0071's read-only view.
// Every atomic draft reservation re-reads the view, not a previously returned approval flag.
export const roleCandidateSql="SELECT document_id,party_company_id,document_version,xml_asset_id,xml_sha256,party_tax_no,lines_json FROM ebelge_document_role_candidates WHERE main_company_slug=? AND document_id=? AND party_company_id=?";
export const approvedDualRolePredicate=`EXISTS(SELECT 1 FROM ebelge_document_role_candidates v JOIN ebelge_document_role_reviews r ON r.main_company_slug=v.main_company_slug AND r.document_id=v.document_id AND r.party_company_id=v.party_company_id AND r.document_version=v.document_version AND r.xml_asset_id=v.xml_asset_id AND r.xml_sha256=v.xml_sha256 AND r.party_tax_no=v.party_tax_no AND r.lines_json=v.lines_json WHERE v.main_company_slug=d.main_company_slug AND v.document_id=d.id AND v.party_company_id=d.party_company_id AND r.role='CUSTOMER_WORK')`;
export async function roleSchemaReady(db:Pick<D1Database,"prepare">){const r=await db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE (type='table' AND name='ebelge_document_role_reviews') OR (type='view' AND name='ebelge_document_role_candidates')").first<{n:number}>();return r?.n===2}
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

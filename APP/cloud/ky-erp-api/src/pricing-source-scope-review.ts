// The token binds current canonical source and reviewed customer price, not a browser claim.
import type {PriceScope} from "./pricing-domain.ts";
const sha=async (value:unknown)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)))),x=>x.toString(16).padStart(2,"0")).join("");
export type ScopeSource={tenant:string;documentId:string;lineId:string;partyId:string;modelId:string;documentVersion:string;lineVersion:string;xmlAssetId:string;xmlSha256:string;quantity:number;unit:string;currency:string;issueDate:string};
export type ScopeCandidate={caseId:string;workKey:string;scope:PriceScope;price:string;evidenceId:string;approvedAt:string};
export async function sourceScopeKeys(source:ScopeSource,candidate:ScopeCandidate){
 const sourceKey=await sha([source.tenant,source.documentId,source.lineId,source.partyId,source.modelId,source.documentVersion,source.lineVersion,source.xmlAssetId,source.xmlSha256,source.quantity,source.unit,source.issueDate]);
 const s=candidate.scope;
 const scopeKey=await sha([candidate.caseId,candidate.workKey,s.tenant,s.customer,s.model,s.variant,s.technique,s.specification,s.season,s.productionYear,s.unit,s.currency,s.tax,s.minQty,s.maxQty]);
 const token=await sha([sourceKey,scopeKey,candidate.evidenceId,candidate.price,candidate.approvedAt]);
 return {sourceKey,scopeKey,token};
}
type RecordRow={token:unknown;scope_key:unknown;reviewed_at:unknown};
export function reviewedSourceCandidate<T extends {token:string;scopeKey:string}>(candidates:readonly T[],rows:readonly RecordRow[],complete:boolean){
 if(!complete||rows.length>100||new Set(rows.map(r=>r.scope_key)).size>1||rows.some(r=>typeof r.token!=="string"||typeof r.scope_key!=="string"||typeof r.reviewed_at!=="string"))return null;
 const matches=candidates.filter(c=>rows.some(r=>r.token===c.token&&r.scope_key===c.scopeKey));
 return matches.length===1?matches[0]:null;
}
export const insertScopeReviewSql=`INSERT INTO ebelge_source_price_scope_reviews(main_company_slug,token,source_key,scope_key,document_id,line_id,case_id,evidence_id,reviewed_by,reviewed_at,source_note,snapshot_json)
 SELECT ?,?,?,?,?,?,?,?,?,?,?,?
 WHERE EXISTS(SELECT 1 FROM accounting_documents d JOIN accounting_document_lines l ON l.main_company_slug=d.main_company_slug AND l.document_id=d.id
 JOIN file_hub_assets f ON f.main_company_slug=d.main_company_slug AND f.id=d.xml_file_asset_id
 JOIN accounting_document_model_links x ON x.main_company_slug=d.main_company_slug AND x.document_id=d.id AND x.document_line_id=l.id
 JOIN model_records m ON m.main_company_slug=x.main_company_slug AND m.id=x.model_id
 JOIN companies c ON c.main_company_slug=d.main_company_slug AND c.id=d.party_company_id
 WHERE d.main_company_slug=? AND d.id=? AND l.id=? AND d.party_company_id=? AND x.model_id=? AND d.updated_at=? AND l.updated_at=?
 AND d.xml_file_asset_id=? AND LOWER(f.sha256)=? AND l.quantity=? AND l.unit_code=? AND substr(d.issue_date,1,10)=?
 AND d.direction='OUTGOING' AND d.document_type='GIDEN_IRSALIYE' AND d.deleted_at IS NULL AND COALESCE(TRIM(d.duplicate_of_id),'')='' AND COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL'
 AND UPPER(COALESCE(d.status,'')) NOT IN ('','DRAFT','PENDING','FAILED','UNKNOWN_REVIEW_REQUIRED','CANCELLED','CANCELED','REJECTED','IPTAL','REDDEDILDI')
 AND CASE WHEN json_valid(d.raw_metadata) THEN json_extract(d.raw_metadata,'$.ublVerified') ELSE 0 END=1 AND UPPER(f.status)='AVAILABLE'
 AND c.is_active=1 AND c.deleted_at IS NULL AND m.deleted_at IS NULL AND COALESCE(NULLIF(TRIM(m.company_id),''),NULLIF(TRIM(m.customer_id),''))=d.party_company_id
 AND (NULLIF(TRIM(m.company_id),'') IS NULL OR NULLIF(TRIM(m.customer_id),'') IS NULL OR m.company_id=m.customer_id)
 AND NOT EXISTS(SELECT 1 FROM accounting_document_model_links y WHERE y.main_company_slug=x.main_company_slug AND y.document_id=x.document_id AND y.document_line_id=x.document_line_id AND (y.model_id IS NULL OR y.model_id<>x.model_id)))
 AND NOT EXISTS(SELECT 1 FROM ebelge_source_price_scope_reviews r WHERE r.main_company_slug=? AND r.source_key=? AND r.scope_key<>?)
 ON CONFLICT(main_company_slug,token) DO NOTHING`;

// Price transfer and SAVE/CHECK share the same current scope/evidence decision.
export function selectControlledSourcePrice<T extends ScopeCandidate & {token:string;scopeKey:string}>(source:ScopeSource|null,candidates:readonly T[],rows:readonly RecordRow[],token:string,day:string,scenario:string,today:string){
 if(!source||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day+"T00:00:00Z"))||new Date(day+"T00:00:00Z").toISOString().slice(0,10)!==day||day>today||!["TEMELFATURA","TICARIFATURA"].includes(scenario)||source.issueDate>day)return null;
 const candidate=reviewedSourceCandidate(candidates,rows,rows.length<=100);
 if(!candidate||candidate.token!==token||!Number.isFinite(Date.parse(candidate.approvedAt))||new Date(candidate.approvedAt).toLocaleDateString("sv-SE",{timeZone:"Europe/Istanbul"})>day||!/^(?:0|[1-9]\d{0,6})\.\d{4}$/.test(candidate.price)||Number(candidate.price)<=0)return null;
 return {source,candidate};
}

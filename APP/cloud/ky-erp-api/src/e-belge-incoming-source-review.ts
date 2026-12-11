import {incomingSourceEligible} from "./e-belge-source-reservation.ts";
import {invalidActiveInvoiceSql} from "./e-belge-invoice-reservation-view.ts";
type Row=Record<string,unknown>;
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
const upper=(v:unknown)=>text(v).toUpperCase();
const milli=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)&&v>0&&v<=9999999.999&&Math.abs(v*1000-Math.round(v*1000))<0.00001?Math.round(v*1000):null;
const sourceSql=`SELECT d.id,d.party_company_id,d.xml_file_asset_id,d.raw_metadata,d.status,d.record_scope,d.duplicate_of_id,c.id AS company_id,c.is_active,c.company_type,c.type AS legacy_type,f.status AS xml_status,f.sha256,
 CASE WHEN ${incomingSourceEligible} THEN 1 ELSE 0 END AS eligible
 FROM accounting_documents d LEFT JOIN companies c ON c.main_company_slug=d.main_company_slug AND c.id=d.party_company_id AND c.deleted_at IS NULL
 LEFT JOIN file_hub_assets f ON f.main_company_slug=d.main_company_slug AND f.id=d.xml_file_asset_id
 WHERE d.main_company_slug=? AND d.id=? AND d.party_company_id=? AND d.direction='INCOMING' AND d.document_type='GELEN_IRSALIYE' AND d.deleted_at IS NULL`;
const lineSql="SELECT id,description,unit_code,quantity FROM accounting_document_lines WHERE main_company_slug=? AND document_id=? ORDER BY line_no,id LIMIT 201";
const relationSql=`SELECT DISTINCT p.id,p.direction,p.document_type,r.relation_type,p.status FROM accounting_document_relations r
 JOIN accounting_documents p ON p.main_company_slug=r.main_company_slug AND p.id=CASE WHEN r.document_id=? THEN r.related_document_id ELSE r.document_id END AND p.deleted_at IS NULL
 WHERE r.main_company_slug=? AND (r.document_id=? OR r.related_document_id=?) AND r.relation_type IN ('INVOICE_OF','DESPATCH_OF','DISPATCH_OF') LIMIT 201`;
const reservationSql=`SELECT a.id AS draft_id,a.state,a.version,a.party_company_id,CASE WHEN j.type='object' THEN json_extract(j.value,'$.sourceLineId') END AS line_id,
 CASE WHEN j.type='object' THEN json_extract(j.value,'$.quantity') END AS quantity
 FROM accounting_document_drafts a JOIN json_each(CASE WHEN json_valid(a.payload) THEN a.payload ELSE '{}' END,'$.lines') j
 WHERE a.main_company_slug=? AND a.kind='DISPATCH' AND a.state IN ('DRAFT','CHECKED') AND CASE WHEN j.type='object' THEN json_extract(j.value,'$.sourceDocumentId') END=? LIMIT 1001`;
const invalidDispatchSql=invalidActiveInvoiceSql.replace("kind='INVOICE'","kind='DISPATCH'");
export function incomingSourceReviewProjection(source:Row,lines:Row[],relations:Row[],reserved:Row[],invalid:boolean){
 const reasons=new Set<string>(),role=upper(source.company_type||source.legacy_type);
 if(!source.company_id||Number(source.is_active)!==1)reasons.add("PARTY_INACTIVE_OR_MISSING");
 if(role!=="CUSTOMER")reasons.add("DOCUMENT_ROLE_APPROVAL_REQUIRED");
 let verified=false;try{verified=JSON.parse(text(source.raw_metadata)).ublVerified===true;}catch{}
 if(!source.xml_file_asset_id||upper(source.xml_status)!=="AVAILABLE"||!/^[a-f0-9]{64}$/i.test(text(source.sha256))||!verified)reasons.add("XML_PROOF_REQUIRED");
 if(source.duplicate_of_id||upper(source.record_scope)!=="OFFICIAL"||!upper(source.status)||["DRAFT","PENDING","FAILED","UNKNOWN_REVIEW_REQUIRED","CANCELLED","CANCELED","REJECTED","IPTAL","REDDEDILDI"].includes(upper(source.status)))reasons.add("OFFICIAL_STATUS_REVIEW");
 const lineMap=new Map<string,{unit:string;qty:number;reserved:number}>(),owners=new Map<string,{id:string;state:string;version:number}>();
 if(!lines.length||lines.length>200)reasons.add("SOURCE_LINES_REVIEW");
 else for(const l of lines){const id=text(l.id),qty=milli(l.quantity),unit=text(l.unit_code);if(!id||!text(l.description)||!unit||qty===null||lineMap.has(id)){reasons.add("SOURCE_LINES_REVIEW");continue;}lineMap.set(id,{unit,qty,reserved:0})}
 if(relations.length>200)reasons.add("RELATION_LIMIT");
 if(relations.length&&Number(source.eligible)!==1)reasons.add("OFFICIAL_RELATION_REVIEW");
 if(invalid||reserved.length>1000)reasons.add("RESERVATION_LEDGER_REVIEW");
 else for(const r of reserved){const id=text(r.draft_id),line=lineMap.get(text(r.line_id)),raw=r.quantity,qty=typeof raw==="string"&&/^\d{1,7}(?:\.\d{1,3})?$/.test(raw)?milli(Number(raw)):milli(raw);
  if(!id||!line||qty===null||r.party_company_id!==source.party_company_id||!["DRAFT","CHECKED"].includes(text(r.state))||!Number.isSafeInteger(r.version)||Number(r.version)<1){reasons.add("RESERVATION_LEDGER_REVIEW");continue}
  line.reserved+=qty;owners.set(id,{id,state:text(r.state),version:Number(r.version)});
  if(line.reserved>line.qty)reasons.add("RESERVATION_LEDGER_REVIEW");
 }
 if(owners.size)reasons.add("ACTIVE_DRAFT_EXISTS");
 if(Number(source.eligible)!==1)reasons.add("EXISTING_SOURCE_GUARD_BLOCKED");
 const totals=new Map<string,{unit:string;sourceQuantity:number;reservedQuantity:number;internalRemaining:number}>();
 if(!reasons.has("SOURCE_LINES_REVIEW")&&!reasons.has("RESERVATION_LEDGER_REVIEW"))for(const l of lineMap.values()){const u=totals.get(l.unit)||{unit:l.unit,sourceQuantity:0,reservedQuantity:0,internalRemaining:0};u.sourceQuantity+=l.qty;u.reservedQuantity+=l.reserved;u.internalRemaining+=Math.max(0,l.qty-l.reserved);totals.set(l.unit,u)}
 return {documentId:text(source.id),partyId:text(source.party_company_id),companyCardRole:role,reasons:[...reasons],relatedDocumentCount:Math.min(relations.length,200),existingDrafts:[...owners.values()],units:[...totals.values()].map(v=>({...v,sourceQuantity:v.sourceQuantity/1000,reservedQuantity:v.reservedQuantity/1000,internalRemaining:v.internalRemaining/1000})),readOnly:true,officialRemainingVerified:false,sendAllowed:false};
}
export async function readIncomingSourceReview(db:Pick<D1Database,"prepare"|"batch">,tenant:string,partyId:string,documentId:string){
 const results=await db.batch([db.prepare(sourceSql).bind(tenant,documentId,partyId),db.prepare(lineSql).bind(tenant,documentId),db.prepare(relationSql).bind(documentId,tenant,documentId,documentId),db.prepare(reservationSql).bind(tenant,documentId),db.prepare(invalidDispatchSql).bind(tenant)]);
 if(results.length!==5||results.some(r=>!r.success||!Array.isArray(r.results)))throw Error("SOURCE_REVIEW_UNAVAILABLE");
 const [docs,lines,relations,reserved,invalid]=results.map(r=>r.results as Row[]);
 if(docs.length!==1)return null;
 return incomingSourceReviewProjection(docs[0],lines,relations,reserved,invalid.length>0);
}

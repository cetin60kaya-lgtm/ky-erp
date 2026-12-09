// Resolve source lines against the actual original UBL, not model similarity.
// This is a read-only prerequisite, not an authorization to send.
import {parseSoapXml} from "./isnet-soap-read.ts";
import {normalizeDraft,type DraftKind} from "./e-belge-draft-core.ts";
import {sourceReservationGuard} from "./e-belge-source-reservation.ts";
type DB=Cloudflare.Env["DB"];
type Row=Record<string,any>;
type Node={uri:string;local:string;text:string;attrs:Record<string,string>;children:Node[]};
const U="urn:oasis:names:specification:ubl:schema:xsd:",B=U+"CommonBasicComponents-2",A=U+"CommonAggregateComponents-2";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const clean=(x:unknown)=>String(x??"").trim();
const ensure=(v:unknown,code:string)=>{if(!v)throw Error(code)};
function one(n:Node,uri:string,local:string){const a=n.children.filter(x=>x.uri===uri&&x.local===local);if(a.length!==1)throw Error("LIVE_SOURCE_XML_FIELD");return a[0]!}
function scalar(n:Node,uri:string,local:string){const a=one(n,uri,local);ensure(!a.children.length&&a.text.trim(),"LIVE_SOURCE_XML_FIELD");return a.text.trim()}
function milli(x:unknown){const s=clean(x);ensure(/^\d{1,7}(?:\.\d{1,3})?$/.test(s),"LIVE_SOURCE_QUANTITY");const [i,f=""]=s.split(".");const v=Number(i)*1000+Number(f.padEnd(3,"0"));ensure(v>0&&Number.isSafeInteger(v),"LIVE_SOURCE_QUANTITY");return v}
function partyTax(n:Node,local:string){
 const party=one(one(n,A,local),A,"Party");
 const ids=party.children.filter(x=>x.uri===A&&x.local==="PartyIdentification").flatMap(x=>x.children.filter(v=>v.uri===B&&v.local==="ID"&&["VKN","TCKN"].includes(v.attrs.schemeID||"")));
 ensure(ids.length===1&&/^\d{10,11}$/.test(ids[0]!.text.trim()),"LIVE_SOURCE_PARTY");
 return ids[0]!.text.trim();
}
export function verifySourceOriginal(row:Row,xml:string,dbLines:Row[],direction:"INCOMING"|"OUTGOING",senderTax:string,receiverTax:string){
 const n:Node=parseSoapXml(xml);
 ensure(n.uri===U+"DespatchAdvice-2"&&n.local==="DespatchAdvice","LIVE_SOURCE_XML_KIND");
 const ettn=scalar(n,B,"UUID"),documentNo=scalar(n,B,"ID"),issueDate=scalar(n,B,"IssueDate");
 ensure(uuid.test(ettn)&&ettn.toLowerCase()===clean(row.uuid).toLowerCase()&&documentNo===row.document_no&&issueDate===clean(row.issue_date).slice(0,10),"LIVE_SOURCE_XML_IDENTITY");
 ensure(partyTax(n,"DespatchSupplierParty")===(direction==="INCOMING"?receiverTax:senderTax)&&partyTax(n,"DeliveryCustomerParty")===(direction==="INCOMING"?senderTax:receiverTax),"LIVE_SOURCE_PARTY");
 const original=n.children.filter(x=>x.uri===A&&x.local==="DespatchLine");
 ensure(original.length>0&&original.length===dbLines.length,"LIVE_SOURCE_LINE_COUNT");
 const result=new Map<string,{ublLineId:string;unit:string;description:string;quantityMilli:number}>(),ublIds=new Set<string>();
 for(let i=0;i<original.length;i++){
  const l=original[i]!,d=dbLines[i]!,ublLineId=scalar(l,B,"ID"),q=one(l,B,"DeliveredQuantity"),unit=clean(q.attrs.unitCode),item=one(l,A,"Item");
  const name=item.children.find(x=>x.uri===B&&x.local==="Name")||item.children.find(x=>x.uri===B&&x.local==="Description"),description=clean(name?.text);
  const quantityMilli=milli(q.text);
  ensure(!q.children.length&&!!unit&&!!description&&Number(d.line_no)===i+1&&clean(d.id)&&!result.has(d.id)&&!ublIds.has(ublLineId)&&unit===d.unit_code&&description===d.description&&quantityMilli===milli(d.quantity),"LIVE_SOURCE_LINE_CHANGED");
  ublIds.add(ublLineId);result.set(d.id,{ublLineId,unit,description,quantityMilli});
 }
 return {ettn,documentNo,issueDate,lines:result};
}
export async function resolveOfficialSourceAllocations(db:DB,tenant:string,draftId:string,kind:DraftKind,storedPayload:string,senderTax:string,receiverTax:string,readOriginal:(assetId:string)=>Promise<string|Uint8Array>){
 const d=normalizeDraft(JSON.parse(storedPayload),kind);
 if(!d.sourceReconciliationRequired)return [];
 // First supported scenario: one source document, every child line allocated.
 // No free unrelated line or multi-source ambiguity is silently accepted.
 const sourceIds=[...new Set(d.lines.map(l=>l.sourceDocumentId).filter(Boolean))];
 ensure(sourceIds.length===1&&d.lines.every(l=>l.sourceDocumentId&&l.sourceLineId),"LIVE_SOURCE_ALLOCATION_REVIEW");
 const sourceId=sourceIds[0]!,direction=kind==="DISPATCH"?"INCOMING":"OUTGOING";
 const guard=sourceReservationGuard(tenant,draftId,d.partyId,storedPayload,kind);
 const eligible=await db.prepare("SELECT 1 AS ok WHERE 1=1"+guard.sql).bind(...guard.args).first();
 ensure(eligible,"LIVE_SOURCE_RESERVATION_CHANGED");
 const row=await db.prepare("SELECT id,uuid,document_no,issue_date,direction,document_type,party_company_id,xml_file_asset_id FROM accounting_documents WHERE main_company_slug=? AND id=? AND deleted_at IS NULL AND direction=? AND party_company_id=? AND COALESCE(record_scope,'OFFICIAL')='OFFICIAL'").bind(tenant,sourceId,direction,d.partyId).first<Row>();
 ensure(row&&row.document_type===(direction==="INCOMING"?"GELEN_IRSALIYE":"GIDEN_IRSALIYE")&&row.xml_file_asset_id,"LIVE_SOURCE_DOCUMENT_REQUIRED");
 const lines=(await db.prepare("SELECT id,line_no,description,unit_code,quantity FROM accounting_document_lines WHERE main_company_slug=? AND document_id=? ORDER BY line_no,id LIMIT 201").bind(tenant,sourceId).all<Row>()).results;
 ensure(lines.length<=200,"LIVE_SOURCE_LINE_LIMIT");
 const originalBytes=await readOriginal(row!.xml_file_asset_id);
 const xml=typeof originalBytes==="string"?originalBytes:new TextDecoder("utf-8",{fatal:true}).decode(originalBytes);
 const checked=verifySourceOriginal(row!,xml,lines,direction,senderTax,receiverTax);
 ensure(checked.issueDate<=d.issueDate,"LIVE_SOURCE_DATE");
 const seen=new Set<string>(),allocations=d.lines.map((l,index)=>{
  const sourceLineId=l.sourceLineId!,original=checked.lines.get(sourceLineId),q=milli(l.quantity);
  ensure(original&&!seen.has(sourceLineId)&&original.unit===l.unit&&original.description===l.description&&q<=original.quantityMilli,"LIVE_SOURCE_ALLOCATION_CHANGED");
  if(kind==="INVOICE")ensure(q===original!.quantityMilli,"LIVE_SOURCE_INVOICE_FULL_QUANTITY_REQUIRED");
  seen.add(sourceLineId);return {lineIndex:index,sourceDocumentId:sourceId,sourceLineId,sourceUblLineId:original!.ublLineId,unit:l.unit,quantity:l.quantity};
 });
 if(kind==="INVOICE")ensure(seen.size===checked.lines.size,"LIVE_SOURCE_INVOICE_ALL_LINES_REQUIRED");
 const xmlSha256=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",typeof originalBytes==="string"?new TextEncoder().encode(originalBytes):new Uint8Array(originalBytes))),x=>x.toString(16).padStart(2,"0")).join("");
 return [{sourceDocumentId:sourceId,documentNo:checked.documentNo,issueDate:checked.issueDate,ettn:checked.ettn,xmlSha256,allocations}];
}

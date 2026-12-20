// Read-only customer work lifecycle. Relation existence is not quantity proof.
// All amounts are integer thousandths, never mixed across units.
export type WorkLine={key:string;unit:string;quantity:number};
export type WorkDocument={id:string;party:string;tax:string;verified:boolean;lines:WorkLine[];kind:"INCOMING"|"DISPATCH"|"INVOICE";valid:boolean};
export type WorkEdge={a:string;b:string;type:string};
const milli=(v:number)=>Number.isFinite(v)&&v>0&&v<=9999999.999&&Math.abs(v*1000-Math.round(v*1000))<0.00001?Math.round(v*1000):null;
function quantities(d:WorkDocument){
 const m=new Map<string,{unit:string;qty:number}>();
 for(const l of d.lines){const q=milli(l.quantity),k=JSON.stringify([l.key,l.unit]);if(!l.key||!l.unit||q===null||m.has(k))return null;m.set(k,{unit:l.unit,qty:q})}
 return m.size?m:null;
}
const sameParty=(a:WorkDocument,b:WorkDocument)=>Boolean(a.party&&a.party===b.party&&(!a.tax||!b.tax||a.tax===b.tax));
export function customerWorkLifecycle(source:WorkDocument,docs:Map<string,WorkDocument>,edges:WorkEdge[],complete=true){
 const initial=quantities(source),issues=new Set<string>(),shipped=new Map<string,number>(),billed=new Map<string,number>();
 const peers=(id:string)=>[...new Set(edges.filter(e=>e.a===id||e.b===id).map(e=>e.a===id?e.b:e.a))];
 const linked=(a:string,b:string,types:string[])=>edges.some(e=>((e.a===a&&e.b===b)||(e.a===b&&e.b===a))&&types.includes(e.type));
 const sevkTypes=["DISPATCH_OF","DESPATCH_OF"],invoiceTypes=["INVOICE_OF","DISPATCH_OF","DESPATCH_OF"];
 if(!initial||!source.verified||!source.valid||source.kind!=="INCOMING"||!source.party||!complete)issues.add("SOURCE_REVIEW");
 const dispatches=peers(source.id).map(id=>docs.get(id)).filter((d):d is WorkDocument=>d?.kind==="DISPATCH");
 const matchedInvoices=new Set<string>(),invoiceCandidates=new Set<string>();
 if(initial&&source.verified&&source.valid&&complete)for(const d of dispatches){
  const sources=peers(d.id).filter(id=>docs.get(id)?.kind==="INCOMING");
  const q=quantities(d);
  if(!sameParty(source,d)||!d.verified||!d.valid||sources.length!==1||sources[0]!==source.id||!linked(source.id,d.id,sevkTypes)||!q||[...q.keys()].some(k=>!initial.has(k))){issues.add("DISPATCH_ALLOCATION_REVIEW");continue}
  for(const [k,v] of q)shipped.set(k,(shipped.get(k)||0)+v.qty);
  if(peers(d.id).some(id=>!docs.has(id)))issues.add("UNRESOLVED_RELATION");
  const invoices=peers(d.id).map(id=>docs.get(id)).filter((p):p is WorkDocument=>p?.kind==="INVOICE");
  if(!invoices.length){invoiceCandidates.add(d.id);continue;}
  if(invoices.length!==1){issues.add("MULTIPLE_INVOICES_REVIEW");continue}
  const i=invoices[0]!,parents=peers(i.id).filter(id=>docs.get(id)?.kind==="DISPATCH"),otherSources=peers(i.id).filter(id=>docs.get(id)?.kind==="INCOMING"&&id!==source.id),iq=quantities(i);
  if(peers(i.id).some(id=>!docs.has(id))||!sameParty(source,i)||!i.verified||!i.valid||parents.length!==1||parents[0]!==d.id||otherSources.length||!linked(d.id,i.id,invoiceTypes)||matchedInvoices.has(i.id)||!iq||iq.size!==q.size||[...q].some(([k,v])=>iq.get(k)?.qty!==v.qty)){issues.add("INVOICE_ALLOCATION_REVIEW");continue}
  matchedInvoices.add(i.id);for(const [k,v] of q)billed.set(k,(billed.get(k)||0)+v.qty);
 }
 for(const id of peers(source.id))if(!docs.has(id)||docs.get(id)?.kind==="INVOICE"&&!matchedInvoices.has(id)||docs.get(id)?.kind==="INCOMING")issues.add("UNRESOLVED_RELATION");
 const units=new Map<string,{unit:string;incoming:number;shipped:number;billed:number;remaining:number;unshipped:number;awaitingInvoice:number}>();
 if(initial)for(const [k,v] of initial){
  const s=shipped.get(k)||0,b=billed.get(k)||0;
  if(s>v.qty||b>s)issues.add("QUANTITY_CONFLICT");
  const u=units.get(v.unit)||{unit:v.unit,incoming:0,shipped:0,billed:0,remaining:0,unshipped:0,awaitingInvoice:0};
  u.incoming+=v.qty;u.shipped+=s;u.billed+=b;u.remaining+=Math.max(0,v.qty-b);u.unshipped+=Math.max(0,v.qty-s);u.awaitingInvoice+=Math.max(0,s-b);units.set(v.unit,u);
 }
 const values=[...units.values()],review=issues.size>0;
 const closed=!review&&values.length>0&&values.every(u=>u.remaining===0&&u.incoming===u.shipped);
 const state=review?"REVIEW_REQUIRED":closed?"BILLED":values.some(u=>u.billed>0)?"PARTIAL":values.some(u=>u.awaitingInvoice>0)?"AWAITING_INVOICE":"OPEN";
 return {state,active:!closed,awaitingInvoice:!review&&!closed&&values.some(u=>u.awaitingInvoice>0),review,verifiedInvoiceIds:review?[]:[...matchedInvoices].sort(),invoiceCandidateIds:review||closed?[]:[...invoiceCandidates].sort(),issues:[...issues],units:values.map(u=>({...u,incoming:u.incoming/1000,shipped:u.shipped/1000,billed:u.billed/1000,remaining:u.remaining/1000,unshipped:u.unshipped/1000,awaitingInvoice:u.awaitingInvoice/1000}))};
}

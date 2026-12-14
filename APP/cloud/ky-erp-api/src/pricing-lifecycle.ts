// Read-only commercial lifecycle reconciliation. Does not write invoices or send mail.
import {readPriceAmount} from "./pricing-domain.ts";
export type Work = {tenant:string; customer:string; model:string; variant:string; order:string; operation:string; unit:string; currency:string; tax:string; quantity:number};
export type Assignment = {work:Work; id:string; amount:string; validFrom:string; approved:boolean};
export type Delivery = {work:Work; id:string; supplier:string; quantity:number; verified:boolean};
export type InvoiceLine = {work:Work; id:string; deliveryId:string; quantity:number; amount:string; state:"ISSUED"|"CANCEL_REQUESTED"|"CANCELLED"; verified:boolean; assignedId:string; issuedAt:string};
const fields = ["tenant","customer","model","variant","order","operation","unit","currency","tax"] as const;
const validQty=(n:number)=>Number.isSafeInteger(n)&&n>0;
function sameWork(a:Work,b:Work){return fields.every(k=>typeof a[k]==="string"&&a[k].trim()!==""&&a[k]===b[k]);}
export function repeatLink(previous:Work,next:Work){
  if(!validQty(previous.quantity)||!validQty(next.quantity)||!previous.order||!next.order||previous.order===next.order||
    !(["tenant","customer","model","variant"] as const).every(k=>previous[k]?.trim()&&previous[k]===next[k]))throw new Error("REPEAT_LINK_UNCONFIRMED");
  return {previousOrder:previous.order,newOrder:next.order,requiresPriceConfirmation:true as const};
}
export function reconcileWork(work:Work,supplier:string,assignments:readonly Assignment[],deliveries:readonly Delivery[],invoices:readonly InvoiceLine[]){
  if(!validQty(work.quantity)||!sameWork(work,work)||!supplier.trim())throw new Error("WORK_SCOPE_INCOMPLETE");
  const issues=new Set<string>(), ds=new Map<string,Delivery>(), as=new Map<string,Assignment>(), consumed=new Map<string,number>(), seen=new Set<string>();
  let shipped=0, invoiced=0, delta=0n;
  for(const a of assignments){
    if(!sameWork(work,a.work)||!a.approved||!a.id||!Number.isFinite(Date.parse(a.validFrom))){issues.add("ASSIGNMENT_UNCONFIRMED");continue;}
    if(as.has(a.id)){issues.add("ASSIGNMENT_DUPLICATE");continue;}
    readPriceAmount(a.amount); as.set(a.id,a);
  }
  for(const d of deliveries){
    if(!sameWork(work,d.work)||d.supplier!==supplier||!d.verified||!validQty(d.quantity)||!d.id){issues.add("DELIVERY_UNCONFIRMED");continue;}
    if(ds.has(d.id)){issues.add("DELIVERY_DUPLICATE");continue;}
    ds.set(d.id,d); shipped+=d.quantity;
  }
  for(const i of invoices){
    if(!sameWork(work,i.work)||!i.verified||!validQty(i.quantity)||!i.id){issues.add("INVOICE_UNCONFIRMED");continue;}
    if(seen.has(i.id)){issues.add("INVOICE_DUPLICATE");continue;} seen.add(i.id);
    if(i.state==="CANCELLED")continue;
    if(i.state==="CANCEL_REQUESTED")issues.add("CANCELLATION_PENDING");
    if(i.state!=="ISSUED"&&i.state!=="CANCEL_REQUESTED"){issues.add("INVOICE_STATE_UNCONFIRMED");continue;}
    const d=ds.get(i.deliveryId),a=as.get(i.assignedId);
    if(!d||!a||!Number.isFinite(Date.parse(i.issuedAt))||Date.parse(i.issuedAt)<Date.parse(a.validFrom)){issues.add("INVOICE_LINK_UNCONFIRMED");continue;}
    const used=(consumed.get(d.id)||0)+i.quantity;
    consumed.set(d.id,used);
    if(used>d.quantity)issues.add("DELIVERY_OVERINVOICED");
    invoiced+=i.quantity; const lineDelta=(readPriceAmount(i.amount)-readPriceAmount(a.amount))*BigInt(i.quantity);
    if(lineDelta!==0n)issues.add("PRICE_DIFFERENCE");
    delta+=lineDelta;
  }
  if(shipped>work.quantity)issues.add("SHIPMENT_OVER_ORDER");
  if(invoiced>work.quantity)issues.add("INVOICE_OVER_ORDER");
  if(!Number.isSafeInteger(shipped)||!Number.isSafeInteger(invoiced))throw new Error("QUANTITY_OVERFLOW");
  return {shipped,invoiced,remainingToShip:work.quantity-shipped,remainingToInvoice:work.quantity-invoiced,priceDifference:delta.toString(),issues:[...issues],complete:issues.size===0&&invoiced===work.quantity&&shipped===work.quantity};
}

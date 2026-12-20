// Read-only upper bound from production, not authorization to invoice.
type Line={documentId?:string;documentNo?:string;dispatchNo?:string;orderNo?:string};
export type BillingProof={state:string;review:boolean;verifiedInvoiceIds:string[];units:{unit:string;incoming:number;billed:number;remaining:number}[]};
export function productionBillingDisplay(input:{canonical:boolean;received:number;net:number;billed:number;receipts:Line[];invoices:Line[];production:Line[];proof?:BillingProof}){
 const {canonical,received,net,billed,receipts,invoices,production}=input;
 const blank={dispatchBalanceQty:null,netInvoiceCeilingQty:null,verifiedBilledQty:null,billingState:"REVIEW_REQUIRED"};
 if(!canonical||![received,net,billed].every(n=>Number.isSafeInteger(n)&&n>=0)||received<=0||billed>received||receipts.length!==1||(billed>0&&!invoices.length))return blank;
 const same=(a?:string,b?:string)=>Boolean(a?.trim()&&b?.trim()&&a.trim()===b.trim());
 const source=receipts[0]!,proof=input.proof;
 if(!proof||proof.review||proof.units.length!==1)return blank;
 const [unit]=proof.units;
 const ids=new Set(invoices.map(line=>line.documentId));
 if(!["OPEN","AWAITING_INVOICE","PARTIAL","BILLED"].includes(proof.state)||!unit||unit.unit!=="AD"||unit.incoming!==received||unit.billed!==billed||unit.remaining!==received-billed||ids.has(undefined)||ids.has("")||ids.size!==proof.verifiedInvoiceIds.length||!proof.verifiedInvoiceIds.every(id=>ids.has(id)))return blank;
 if(!source.documentNo?.trim()||!source.orderNo?.trim())return blank;
 const dispatchBalanceQty=unit.remaining;
 const shared={dispatchBalanceQty,verifiedBilledQty:unit.billed,billingState:proof.state};
 if(!production.length||!production.every(line=>same(line.orderNo,source.orderNo)&&same(line.dispatchNo,source.documentNo))||billed>net)return {...shared,netInvoiceCeilingQty:null};
 return {...shared,netInvoiceCeilingQty:Math.min(received,net)-billed};
}

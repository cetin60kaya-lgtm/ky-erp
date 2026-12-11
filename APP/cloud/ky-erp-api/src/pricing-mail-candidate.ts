import {extractPricingMailTables} from "./pricing-mail-tables.ts";
import {stagePricingTable} from "./pricing-table-intake.ts";
type Row=Record<string,unknown>;
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
const key=(v:unknown)=>text(v).normalize("NFC").toLocaleUpperCase("tr-TR").replace(/\s+/g," ");
export function selectPricingMailCell(html:unknown,table:number,row:number,column:number){
 if(![table,row,column].every(Number.isSafeInteger)||table<1||row<1||column<0)throw Error("PRICING_MAIL_CELL_INVALID");
 const parsed=extractPricingMailTables(html),t=parsed.tables.find(x=>x.index===table);
 if(!t)throw Error("PRICING_MAIL_CELL_NOT_FOUND");
 const r=stagePricingTable(t.header,t.rows,"UNKNOWN").rows.find(x=>x.sourceRow===row),cell=r?.cells.find(x=>x.column===column);
 if(!r||!cell||!r.variant||!r.quantity||cell.operation==="UNSPECIFIED")throw Error("PRICING_MAIL_SCOPE_UNRESOLVED");
 return {table,row,column,header:t.header,rawRow:t.rows[row-1],model:r.model,plm:r.plm,variant:r.variant,quantity:r.quantity,detail:r.detail,technique:r.technique,cell,authoritative:false as const};
}
export function matchPricingMailCases(candidate:Pick<ReturnType<typeof selectPricingMailCell>,"model"|"plm"|"variant"|"cell">,jobs:readonly Row[],customerIds:readonly string[]){
 const customers=[...new Set(customerIds.filter(Boolean))];
 if(customers.length!==1)return [];
 return jobs.filter(j=>j.customer_id===customers[0]&&key(j.model_name)===key(candidate.model)&&(!candidate.plm||key(j.model_code)===key(candidate.plm))&&key(j.variant_key)===key(candidate.variant)&&j.operation_key===candidate.cell.operation);
}
export async function pricingMailCandidateDigest(tenant:string,accountId:string,messageId:string,candidate:ReturnType<typeof selectPricingMailCell>){
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([tenant,accountId,messageId,candidate])));
 return [...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,"0")).join("");
}

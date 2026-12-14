// Explicit customer-facing projection. Rendering/sending and approval persistence
// are separate gates. Never serialize the original commercial record.
import {readPriceAmount} from "./pricing-domain.ts";
export type CustomerQuoteLineInput = {
  model: string; plm?: string; variant?: string; specification: string;
  quantity: number; unit: "PIECE"|"SET"|"POSITION"|"JOB"|"PANEL";
  amount: string; currency: string; tax: "INCLUDED"|"EXCLUDED";
  publicNote?: string;
};
function requireText(value:string){
  if(typeof value!=="string"||!value.trim())throw new Error("QUOTE_FIELD_REQUIRED");
  return value.trim();
}
export function customerQuoteLine(line:CustomerQuoteLineInput){
  if(!Number.isSafeInteger(line.quantity)||line.quantity<=0||
    !["PIECE","SET","POSITION","JOB","PANEL"].includes(line.unit)||
    !/^[A-Z]{3}$/.test(line.currency)||
    !["INCLUDED","EXCLUDED"].includes(line.tax))throw new Error("QUOTE_SCOPE_UNCONFIRMED");
  const price=readPriceAmount(line.amount);
  if(price<=0n)throw new Error("QUOTE_PRICE_UNCONFIRMED");
  return {model:requireText(line.model),plm:line.plm?.trim()||null,
    variant:line.variant?.trim()||null,specification:requireText(line.specification),
    quantity:line.quantity,unit:line.unit,amount:price.toString(),
    currency:line.currency,tax:line.tax,publicNote:line.publicNote?.trim()||null};
}
// Excel writers must write string cells as literal text, not formula cells.
export function safeSpreadsheetText(value:string):string{
  return /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/u.test(value)?"'"+value:value;
}

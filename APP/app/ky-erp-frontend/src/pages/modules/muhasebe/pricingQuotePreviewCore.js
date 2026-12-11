import {displayPrice} from "./pricingWorkspaceCore.js";
const unit={PIECE:"Adet",SET:"Takım",POSITION:"Pozisyon",JOB:"İş",PANEL:"Panel"};
export function quoteCells(line){
 return [[line.model,line.plm].filter(Boolean).join(" / "),line.variant||"",line.specification,String(line.quantity)+" "+(unit[line.unit]||line.unit),displayPrice(line.amount)+" "+line.currency,line.tax==="INCLUDED"?"Dahil":"Hariç"];
}
export const quoteHeaders=["Model / PLM","Renk","Baskı / teknik","Adet","Birim fiyat","KDV"];
export function quoteTsv(lines){
 const literal=value=>{const s=String(value??"").replace(/[\t\r\n]/g," ").trim();return /^[=+\-@]/.test(s)?"'"+s:s;};
 return [quoteHeaders,...lines.map(quoteCells)].map(row=>row.map(literal).join("\t")).join("\n");
}

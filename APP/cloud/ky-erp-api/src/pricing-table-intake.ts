// Staging only: caller must provide actual table cells from the NEW message
// segment (not quoted history, signatures, or a flattened preview).
// Never creates a price event, model, or mail action.
import {parseTurkishPrice} from "./pricing-domain.ts";
export type StagedPriceCell = {
  column: number; round: number | null; operation: "PRINT"|"EMBROIDERY"|"STONE"|"UNSPECIFIED";
  role: "TARGET"|"CUSTOMER_REPORTED"|"UNVERIFIED_OUTGOING"|"REQUEST_SLOT";
  raw: string; amount: string | null;
};
export type StagedPricingRow = {
  sourceRow:number; model:string; plm:string|null; variant:string|null;
  quantity:number|null; detail:string|null; technique:string|null;
  cells:StagedPriceCell[]; issues:string[];
};
const norm=(s:string)=>s.normalize("NFKD").replace(/\p{M}/gu,"").replace(/ı/g,"i").toUpperCase().replace(/[.]/g," ").replace(/\s+/g," ").trim();
const qty=(raw:string):number|null=>{
  const value=raw.trim();
  if(!/^(?:[0-9]+|[0-9]{1,3}(?:\.[0-9]{3})+)$/.test(value))return null;
  const n=Number(value.replace(/\./g,""));
  return Number.isSafeInteger(n)&&n>0?n:null;
};
function priceColumn(label:string){
  const n=norm(label);
  const roundMatch=n.match(/(?:^|\s)([1-9][0-9]?)\s*(?:BASKI\s+)?TUR(?:U|LAMA)?(?:\s|$)/);
  const target=/\bHEDEF\b/.test(n);
  if(!target&&!roundMatch&&!/\bFIYAT\b/.test(n))return null;
  const operation:StagedPriceCell["operation"]=/\bNAKIS\b/.test(n)?"EMBROIDERY":/\bTAS\b/.test(n)?"STONE":/\bBASKI\b/.test(n)?"PRINT":"UNSPECIFIED";
  return {round:roundMatch?Number(roundMatch[1]):null,target,operation};
}
export function stagePricingTable(header:readonly string[], rows:readonly (readonly string[])[], direction:"INCOMING"|"OUTGOING"|"UNKNOWN"):{
  rows:StagedPricingRow[]; issues:string[];
}{
  const h=header.map(norm);
  const find=(names:string[])=>h.findIndex(x=>names.includes(x));
  const model=find(["MODEL","MODEL ADI"]),plm=find(["PLM","PLM NO","PLM KOD","PLM KODU"]),
    variant=find(["RENK","VARYANT","RENK VARYANT"]),detail=find(["DETAY","DOSYA TESLIM NOTLARI","ACIKLAMA"]),
    technique=find(["TUR","TEKNIK","BASKI TEKNIGI"]);
  // "BASKI" alone can be an operation or an amount, never assume quantity.
  const quantity=find(["ADET","ADT","TOPLAM ADET","MIKTAR"]);
  const columns=h.map((x,i)=>({index:i,meta:priceColumn(x)})).filter(x=>x.meta!==null);
  if(model<0||!columns.length)return {rows:[],issues:["TABLE_HEADER_UNRECOGNIZED"]};
  if(h.filter(x=>["MODEL","MODEL ADI"].includes(x)).length!==1)return {rows:[],issues:["TABLE_MODEL_COLUMN_AMBIGUOUS"]};
  const out:StagedPricingRow[]=[];
  const issues:string[]=[];
  for(let i=0;i<rows.length;i++){
    const r=rows[i];
    if(r.length!==header.length){issues.push("ROW_WIDTH_MISMATCH:"+(i+1));continue;}
    const value=(j:number)=>j<0?null:r[j].trim()||null;
    const modelName=value(model);
    if(!modelName){issues.push("MODEL_MISSING:"+(i+1));continue;}
    const row:StagedPricingRow={sourceRow:i+1,model:modelName,plm:value(plm),variant:value(variant),quantity:quantity<0?null:qty(r[quantity]),detail:value(detail),technique:value(technique),cells:[],issues:[]};
    if(row.quantity===null)row.issues.push("QUANTITY_UNCONFIRMED");
    for(const {index,meta} of columns){
      if(!meta)continue;
      const raw=r[index].trim();
      let amount:string|null=null;
      if(raw){
        try{amount=parseTurkishPrice(raw.replace(/\s*(?:TL|TRY|₺)\s*$/i,""));}
        catch{row.issues.push("PRICE_UNCONFIRMED:"+index);}
      }
      // Even a nonempty outgoing cell is not a sent offer without message,
      // recipient, original/new-segment and row/round evidence.
      row.cells.push({column:index,round:meta.round,operation:meta.operation,
        role:meta.target?"TARGET":!raw?"REQUEST_SLOT":direction==="INCOMING"?"CUSTOMER_REPORTED":"UNVERIFIED_OUTGOING",
        raw,amount});
    }
    if(direction==="UNKNOWN")row.issues.push("DIRECTION_UNCONFIRMED");
    out.push(row);
  }
  return {rows:out,issues};
}

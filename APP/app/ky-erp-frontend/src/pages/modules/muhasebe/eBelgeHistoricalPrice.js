// Explicit historical price transfer only; never auto-fill taxes, exchange rates or quantities.
export const catalogUnit=v=>({ADET:"C62",AD:"C62",PCS:"C62",PCE:"C62",KG:"KGM",METRE:"MTR","M²":"MTK"}[String(v??"").trim().toUpperCase()]||String(v??"").trim().toUpperCase());
export function historicalPricePatch(item,{currency,issueDate,line,invoice=true}={},requireSameUnit=true){
 if(!invoice||!line||line.freeKind||!item||!currency||item.currency!==currency)return null;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(item.issueDate||"")||!/^\d{4}-\d{2}-\d{2}$/.test(issueDate||"")||item.issueDate>issueDate)return null;
 const u=catalogUnit(item.unit);if(!u||(requireSameUnit&&u!==catalogUnit(line.unit)))return null;
 const price=String(item.unitPrice??"").trim(),vatRate=String(item.taxRate??"").trim();
 if(!/^\d{1,7}(?:\.\d{1,4})?$/.test(price)||Number(price)<=0||!/^\d{1,3}(?:\.\d{1,2})?$/.test(vatRate)||Number(vatRate)>100)return null;
 return {price,vatRate};
}

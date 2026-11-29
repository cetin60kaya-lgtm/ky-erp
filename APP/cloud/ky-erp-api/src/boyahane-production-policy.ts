type Row=Record<string,any>;
export function exactPositiveNumber(value:unknown):number|null{
 if(typeof value==="boolean"||value==null||String(value).trim()==="")return null;
 const n=Number(value);return Number.isFinite(n)&&n>0?n:null;
}
export function aggregateLotUsage(lines:Row[],multiplier:number):{ok:true;lots:Map<string,{productId:string;kg:number}>}|{ok:false;error:string}{
 const lots=new Map<string,{productId:string;kg:number}>();
 if(exactPositiveNumber(multiplier)===null)return {ok:false,error:"Çarpan geçersiz."};
 for(const line of lines){
  const lotId=String(line.lotId||"").trim(),productId=String(line.productId||"").trim(),grams=exactPositiveNumber(line.referenceGram);
  if(!lotId||!productId||grams===null)return {ok:false,error:"LOT, ürün ve gram zorunludur."};
  const kg=grams*multiplier/1000;
  if(!Number.isFinite(kg)||kg<=0)return {ok:false,error:"Sarf miktarı geçersiz."};
  const old=lots.get(lotId);if(old&&old.productId!==productId)return {ok:false,error:"Bir LOT farklı ürünlere atanamaz."};
  const total=(old?.kg||0)+kg;if(!Number.isFinite(total))return {ok:false,error:"Toplam sarf geçersiz."};
  lots.set(lotId,{productId,kg:total});
 }
 return {ok:true,lots};
}
export function productionRequestFingerprint(body:Row,lines:Row[],multiplier:number){
 return JSON.stringify([String(body.jobId||""),String(body.jobColorId||""),String(body.recipeId||""),String(body.colorId||""),String(body.version||"V1"),String(body.jobType||"PRODUCTION"),multiplier,lines.map(line=>[line.productId,line.lotId,line.referenceGram])]);
}

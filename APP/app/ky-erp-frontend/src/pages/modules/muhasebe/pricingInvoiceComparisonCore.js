// Manual comparison preview, never a canonical invoice assignment or accounting write.
import {displayPrice} from "./pricingWorkspaceCore.js";
const positive=v=>typeof v==="string"&&/^[1-9]\d{0,23}$/.test(v);
export function compareInvoicePricePreview(job,ref,line,scopeConfirmed){
 const blocked=reason=>({ok:false,reason,unitDelta:null,totalDelta:null});
 if(!scopeConfirmed)return blocked("Sipariş, varyant, işlem ve adet kapsamını kontrol edin.");
 const s=ref?.scope,p=ref?.reference;
 if(!job?.id||!s||!p||ref.issues?.length||s.customer!==job.customer_id||s.model!==job.model_id||s.variant!==job.variant_key||s.technique!==job.operation_key)return blocked("Teyitli fiyat kapsamı bulunamadı.");
 if(!line?.lineId||!line.documentId||!line.xmlLinked||!Array.isArray(line.issues)||line.issues.length)return blocked("Belge kaynağı inceleme gerektiriyor.");
 if(s.unit!=="PIECE"||line.unit!=="ADET"||s.tax!=="EXCLUDED"||s.currency!==line.currency||line.discountScaled!=="0")return blocked("Birim, KDV, para birimi veya iskonto karşılaştırılabilir değil.");
 if(!Number.isSafeInteger(s.minQty)||s.minQty!==s.maxQty||!Number.isSafeInteger(line.quantity)||line.quantity<1||line.quantity>s.maxQty)return blocked("Sipariş ve fatura kalemi adetleri doğrulanmalı.");
 if(!positive(p.amount)||!positive(line.unitPriceScaled)||!positive(line.lineTotalScaled))return blocked("Birim fiyat veya kalem toplamı eksik.");
 const day=line.issueDate;
 if(typeof day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day+"T00:00:00Z"))||new Date(Date.parse(day+"T00:00:00Z")).toISOString().slice(0,10)!==day||!Number.isFinite(Date.parse(p.at))||Date.parse(p.at)>=Date.parse(day+"T00:00:00+03:00"))return blocked("Fiyat teyidi faturadan önceki kesin tarihli bir kayıt olmalı; aynı gün incelemeye kalır.");
 const qty=BigInt(line.quantity),actual=BigInt(line.unitPriceScaled),agreed=BigInt(p.amount);
 if(actual*qty!==BigInt(line.lineTotalScaled))return blocked("Kalem toplamı birim fiyat × adet ile uyuşmuyor.");
 const delta=actual-agreed;
 return {ok:true,unitDelta:delta.toString(),totalDelta:(delta*qty).toString(),quantity:line.quantity,currency:s.currency,manual:true};
}
export function displaySignedPrice(value){
 if(typeof value!=="string"||! /^-?\d{1,24}$/.test(value))return "—";
 return value.startsWith("-")?"−"+displayPrice(value.slice(1)):displayPrice(value);
}

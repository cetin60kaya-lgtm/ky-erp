export function istanbulDispatchClock(now=new Date()){
 const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Istanbul",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(now);
 const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
 return {date:p.year+"-"+p.month+"-"+p.day,time:p.hour+":"+p.minute};
}
export const dispatchDefaultKeys=["deliveryAddress","carrier","driver","plate","carrierTaxNo","transportMode"];
export function applyDispatchDefaults(form,defaults,overwrite=false){
 const patch={};
 for(const key of dispatchDefaultKeys){const v=typeof defaults?.[key]==="string"?defaults[key].trim():"";if(v&&(overwrite||!String(form[key]||"").trim()))patch[key]=v}
 return Object.keys(patch).length?{...form,...patch}:form;
}

// Only explicit editable shared logistics fields are sent; driver identity and other settings remain untouched.
export function carrierSettingsFields(v){
 const field=(key,max)=>typeof v?.[key]==="string"?v[key].trim().replace(/\s+/g," ").slice(0,max):"";
 return {carrierName:field("carrierName",160),taxNo:field("taxNo",20),transportMode:["OWN","CARRIER"].includes(v?.transportMode)?v.transportMode:"",driverName:field("driverName",160),vehiclePlate:field("vehiclePlate",32),deliveryAddress:field("deliveryAddress",500)};
}
export function carrierSettingsEqual(actual,expected){
 if(!actual||typeof actual!=="object"||!["carrierName","taxNo","driverName","vehiclePlate","deliveryAddress"].every(k=>typeof actual[k]==="string"))return false;
 const a=carrierSettingsFields(actual),b=carrierSettingsFields(expected);
 return Object.keys(b).every(k=>a[k]===b[k]);
}
export function hasEnteredLines(lines,defaultVatRate=""){
 return (lines||[]).some(l=>Boolean(l.catalogId||l.description?.trim()||l.note?.trim()||l.sourceLineId||l.freeKind||Number(l.quantity)!==1||Number(l.price)!==0||String(l.vatRate??"")!==defaultVatRate||Number(l.withholdingTenths||0)!==0||Boolean(l.taxReviewCode||l.taxReviewNote)||Number(l.discountRate)!==0||l.unit!=="C62"));
}

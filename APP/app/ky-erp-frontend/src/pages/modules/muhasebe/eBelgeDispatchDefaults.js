export function istanbulDispatchClock(now=new Date()){
 const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Istanbul",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(now);
 const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
 return {date:p.year+"-"+p.month+"-"+p.day,time:p.hour+":"+p.minute};
}
export const dispatchDefaultKeys=["deliveryAddress","carrier","driver","plate"];
export function applyDispatchDefaults(form,defaults,overwrite=false){
 const patch={};
 for(const key of dispatchDefaultKeys){const v=typeof defaults?.[key]==="string"?defaults[key].trim():"";if(v&&(overwrite||!String(form[key]||"").trim()))patch[key]=v}
 return Object.keys(patch).length?{...form,...patch}:form;
}

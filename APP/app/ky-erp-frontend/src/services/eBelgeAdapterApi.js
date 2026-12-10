import {apiGet,apiPut} from "../utils/api";
const tenantParams=(company)=>{
 const mainCompanySlug=company?.slug||company?.mainCompanySlug||company?.id||company?.mainCompanyId||"";
 if(!mainCompanySlug)throw new Error("Firma seçilmeden adaptör yönetilemez.");
 return {mainCompanySlug};
};
const unwrap=(payload)=>payload?.ok===true&&Object.prototype.hasOwnProperty.call(payload,"data")?payload.data:payload;
export const getCompanyEBelgeAdapters=(company,{timeoutMs=30000}={})=>
 apiGet("/e-belge/adapters",tenantParams(company),{timeoutMs,forceFresh:true}).then(unwrap);
export const setCompanyEBelgeAdapter=(company,key,selected,enabled=true)=>
 apiPut("/e-belge/adapters/"+encodeURIComponent(key),{...tenantParams(company),selected,enabled},{timeoutMs:30000}).then(unwrap);

export const getCompanyEBelgeAdapterProfile=(company,key)=>
 apiGet("/e-belge/adapters/profile/"+encodeURIComponent(key),tenantParams(company),{forceFresh:true,timeoutMs:20000}).then(unwrap);
export const saveCompanyEBelgeAdapterProfile=(company,key,profile)=>
 apiPut("/e-belge/adapters/profile/"+encodeURIComponent(key),{...tenantParams(company),...profile},{timeoutMs:20000}).then(unwrap);

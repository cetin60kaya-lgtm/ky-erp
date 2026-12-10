// Shared workflow profile row: no new tables, provider side effects or tax approvals.
type Row=Record<string,unknown>;
const object=(v:unknown):Row=>v&&typeof v==="object"&&!Array.isArray(v)?v as Row:{};
const str=(v:unknown)=>typeof v==="string"?v.trim():"";
const profilesOf=(raw:unknown)=>{const r=object(raw);if(r.profiles!==undefined&&!Array.isArray(r.profiles))throw Error("DEFAULTS_INVALID");const profiles=(r.profiles||[]) as Row[];if(profiles.some(p=>!p||typeof p!=="object"||Array.isArray(p))||profiles.length&&!str(r.version))throw Error("DEFAULTS_INVALID");return profiles;};
const stringField=(v:unknown,max:number)=>typeof v==="string"?v.trim().slice(0,max):"";
const rate=(v:unknown)=>{const s=String(v??"").trim();return /^\d{1,3}(?:\.\d{1,2})?$/.test(s)&&Number(s)<=100?String(Number(s)):null;};
const currencies=["TRY","USD","EUR","GBP"];
const fields={invoiceNote:2000,dispatchNote:2000,carrierName:160,driver:160,plate:32,deliveryAddress:500,carrierTaxNo:20} as const;
export function workflowProfileSelection(raw:unknown,partyId:string){
 const all=profilesOf(raw).map(object);
 const exact=all.filter(p=>p.isDefault===true&&str(p.companyId)===partyId&&Boolean(partyId));
 const general=all.filter(p=>p.isDefault===true&&!str(p.companyId));
 const selected=exact.length?exact:general;
 if(selected.length>1)throw Error("DEFAULTS_CONFLICT");
 return {profile:selected[0]||null,source:exact.length?"PARTY":general.length?"GENERAL":"STANDARD"};
}
export function partyDefaultsView(raw:unknown,partyId:string,logistics:Row){
 const {profile,source}=workflowProfileSelection(raw,partyId),p=profile||{};
 const vat=rate(p.vat)??"20";
 const scenario=p.scenario==="TEMEL"?"TEMELFATURA":"TICARIFATURA";
 const currency=currencies.includes(str(p.currency))?str(p.currency):"TRY";
 const saved=(key:string,fallback:unknown,max:number)=>Object.prototype.hasOwnProperty.call(p,key)?stringField(p[key],max):stringField(fallback,max);
 const transportMode=p.transportMode==="OWN"||p.transportMode==="CARRIER"?p.transportMode:logistics.transportMode==="CARRIER"?"CARRIER":"OWN";
 // Empty logistics fields in both legacy and new profiles mean inherit, not erase.
 const profileLogistics={carrier:stringField(p.carrierName,160),driver:stringField(p.driver,160),plate:stringField(p.plate,32),deliveryAddress:stringField(p.deliveryAddress,500),carrierTaxNo:stringField(p.carrierTaxNo,20)};
 const inherit=(key:keyof typeof profileLogistics,max:number)=>profileLogistics[key]||stringField(logistics[key],max);
 const tax=inherit("carrierTaxNo",20);
 return {source,version:str(object(raw).version),profileLogistics,profileDeliveryAddress:profileLogistics.deliveryAddress,defaults:{scenario,vatRate:vat,currency,invoiceNote:saved("invoiceNote","",2000),dispatchNote:saved("dispatchNote","",2000),transportMode,carrier:inherit("carrier",160),driver:inherit("driver",160),plate:inherit("plate",32),deliveryAddress:inherit("deliveryAddress",500),carrierTaxNo:/^\d{10}$/.test(tax)?tax:""}};
}
// Whitelist only editable defaults. Retain unrelated legacy profile fields and other caries.
export function replacePartyDefault(raw:unknown,partyId:string,version:string,input:unknown,newVersion:string,newId:string){
 const root=object(raw),existingVersion=str(root.version);
 if(!partyId||version!==existingVersion)throw Error("DEFAULTS_CONFLICT");
 const all=profilesOf(raw).map(object),matches=all.filter(p=>p.isDefault===true&&str(p.companyId)===partyId);
 if(matches.length>1)throw Error("DEFAULTS_CONFLICT");
 const d=object(input),vat=rate(d.vatRate);
 if(vat===null||!["TEMELFATURA","TICARIFATURA"].includes(str(d.scenario))||!currencies.includes(str(d.currency))||!["OWN","CARRIER"].includes(str(d.transportMode)))throw Error("DEFAULTS_INVALID");
 const patch:Row={};
 for(const [key,max] of Object.entries(fields)){const source=key==="carrierName"?"carrier":key;const value=d[source];if(typeof value!=="string"||value.trim().length>max)throw Error("DEFAULTS_INVALID");patch[key]=value.trim();}
 if(patch.carrierTaxNo&&!/^\d{10}$/.test(String(patch.carrierTaxNo)))throw Error("DEFAULTS_CARRIER_VKN");
 const old=matches[0];if(!old&&all.length>=50)throw Error("DEFAULTS_INVALID");
 const deliveryMethod=["ELDEN_TESLIM","NAKLIYE","KARGO"].includes(str(old?.deliveryMethod))?str(old?.deliveryMethod):d.transportMode==="CARRIER"?"NAKLIYE":"ELDEN_TESLIM";
 const profile={...old,...patch,deliveryMethod,id:str(old?.id)||newId,name:str(old?.name)||"Cari belge varsayılanı",companyId:partyId,isDefault:true,vat,scenario:d.scenario==="TEMELFATURA"?"TEMEL":"TICARI",currency:d.currency,transportMode:d.transportMode};
 return {...root,version:newVersion,profiles:old?all.map(p=>p===old?profile:p):[...all,profile]};
}

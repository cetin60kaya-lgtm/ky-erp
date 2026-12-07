const field=(v:unknown,max:number)=>typeof v==="string"?v.trim().slice(0,max):"";
export function dispatchDefaultsFromRecords(carrier:Record<string,unknown>|null|undefined,partyAddress:unknown,hasParty:boolean){
 const carrierTaxNo=field(carrier?.taxNo,20);const validTax=/^\d{10}$/.test(carrierTaxNo);const explicit=field(carrier?.transportMode,20);const transportMode=explicit==="CARRIER"||explicit==="OWN"?explicit:validTax&&field(carrier?.carrierName,160)&&!field(carrier?.driverName,160)&&!field(carrier?.vehiclePlate,32)?"CARRIER":"";
 return {...(validTax?{carrierTaxNo}:{}),...(transportMode?{transportMode}:{}),deliveryAddress:hasParty?(field(partyAddress,500)||field(carrier?.deliveryAddress,500)):"",carrier:field(carrier?.carrierName,160),driver:field(carrier?.driverName,160),plate:field(carrier?.vehiclePlate,32)};
}

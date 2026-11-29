const field=(v:unknown,max:number)=>typeof v==="string"?v.trim().slice(0,max):"";
export function dispatchDefaultsFromRecords(carrier:Record<string,unknown>|null|undefined,partyAddress:unknown,hasParty:boolean){
 return {deliveryAddress:hasParty?(field(partyAddress,500)||field(carrier?.deliveryAddress,500)):"",carrier:field(carrier?.carrierName,160),driver:field(carrier?.driverName,160),plate:field(carrier?.vehiclePlate,32)};
}

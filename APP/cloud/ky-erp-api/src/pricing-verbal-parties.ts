// Resolve a declaration from server-read identities. No authority is inferred.
export type InternalIdentity={id:string;name:string};
export type ExternalIdentity={id:string;companyId:string;departmentCode:string;firstName:string;lastName:string};
export type PartySelection={ourPersonId:string;customerPersonId:string;giverSide:"OUR"|"CUSTOMER"|"NONE";giverPersonId:string|null;deciderPersonId:string|null;outcome:string};
export function resolveVerbalParties(tenant:string,customerId:string,input:PartySelection,internal:readonly InternalIdentity[],external:readonly ExternalIdentity[]){
  const fail=()=>{throw Error("PRICING_PARTY_UNCONFIRMED");};
  const distinct=<T extends {id:string}>(list:readonly T[],id:string)=>{const matches=list.filter(p=>p.id===id);return matches.length===1?matches[0]:null;};
  const our=(id:string)=>{const p=distinct(internal,id);if(!p||!p.name.trim())return fail();return {tenant,company:"main:"+tenant,person:p.id,department:null};};
  const customer=(id:string)=>{const p=distinct(external.filter(p=>p.companyId===customerId),id);if(!p||!p.departmentCode.trim())return fail();return {tenant,company:customerId,person:p.id,department:p.departmentCode};};
  if(!tenant||!customerId||customerId==="main:"+tenant||!['OUR','CUSTOMER','NONE'].includes(input.giverSide)||!['PRICE_GIVEN','PRICE_APPROVED','PRICE_REJECTED','ASSIGNED','DISCUSSION'].includes(input.outcome))return fail();
  const ourContact=our(input.ourPersonId),customerContact=customer(input.customerPersonId);
  const giver=input.giverPersonId;
  if((input.giverSide==="NONE"&&giver!==null)||(input.giverSide!=="NONE"&&!giver)||(input.outcome==="PRICE_GIVEN"&&input.giverSide==="NONE"))return fail();
  if(['PRICE_APPROVED','PRICE_REJECTED','ASSIGNED'].includes(input.outcome)&&!input.deciderPersonId)return fail();
  return {ourContact,customerContact,priceGivenBy:input.giverSide==="NONE"?null:input.giverSide==="OUR"?our(giver!):customer(giver!),decidedBy:input.deciderPersonId?customer(input.deciderPersonId):null};
}

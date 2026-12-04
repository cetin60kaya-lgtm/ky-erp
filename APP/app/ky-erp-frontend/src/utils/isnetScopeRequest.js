export function scopeRequestFor(scope,requestId){
 return {action:"VERIFY_SCOPE",requestId,expectedProofId:scope?.proofId??null,restart:scope?.state!=="SCANNING"};
}
export async function submitScopeRequest({read,post,uuid}){
 const before=await read();
 const intent=scopeRequestFor(before,uuid());
 try{return {scope:await post(intent),observed:true,uncertain:false}}catch{
  try{
   const after=await read();
   const observed=!!after&&(after.requestId===intent.requestId||before?.state==="SCANNING"&&after.proofId===before.proofId);
   return {scope:after,observed,uncertain:true};
  }catch{return {scope:before,observed:false,uncertain:true}}
 }
}

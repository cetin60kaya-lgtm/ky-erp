// Same-tab, authenticated user + tenant journal. Never share a draft across firms or users.
// No access token, credential or network synchronization is stored here.
export const emptyProductionDraft = () => ({version:1,rows:[],text:"",partialSaved:false});
export function productionDraftKey(userId,tenant,kind){
  if(!String(userId||"").trim()||!String(tenant||"").trim()||!["direct","smart"].includes(kind))return "";
  return "kyerp:production-draft:v1:"+JSON.stringify([String(userId),String(tenant),kind]);
}
export function readProductionDraft(storage,key){
  if(!key)return {draft:emptyProductionDraft(),blocked:true};
  try{
    const raw=storage.getItem(key);
    if(raw===null)return {draft:emptyProductionDraft(),blocked:false};
    const value=JSON.parse(raw);
    if(value.version!==1||!Array.isArray(value.rows)||typeof value.text!=="string"||typeof value.partialSaved!=="boolean"||
       value.rows.some(row=>!row||typeof row.id!=="string"||typeof row.requestId!=="string"||
       (row.pendingConfirmation&&(!row.pendingPayload||row.pendingPayload.requestId!==row.requestId||row.pendingPayload.clientId!==row.id))))throw Error("INVALID_JOURNAL");
    return {draft:value,blocked:false};
  }catch{return {draft:emptyProductionDraft(),blocked:true};}
}
export function writeProductionDraft(storage,key,draft){
  if(!key)return false;
  try{
    const raw=JSON.stringify(draft);
    storage.setItem(key,raw);
    return storage.getItem(key)===raw;
  }catch{return false;}
}
export function markProductionPending(rows,payload){
  const byId=new Map(payload.map(row=>[row.clientId,row]));
  return rows.map(row=>byId.has(row.id)?{...row,pendingConfirmation:true,pendingPayload:byId.get(row.id)}:row);
}
const safeRejections=new Set(["PRODUCTION_REQUEST_ID_INVALID","PRODUCTION_VALIDATION_FAILED","PRODUCTION_SCHEMA_NOT_READY"]);
export function applyProductionReceipt(rows,payload,result){
  const requested=new Set(payload.map(row=>row.clientId));
  const success=Array.isArray(result?.success)?result.success:[];
  const failed=Array.isArray(result?.failed)?result.failed:[];
  const all=[...success,...failed].map(row=>String(row?.clientId||""));
  if(requested.size!==payload.length||all.length!==requested.size||new Set(all).size!==all.length||all.some(id=>!requested.has(id))||
     success.some(row=>!/^KYPR:[a-f0-9]{64}$/.test(String(row.id||""))))throw Error("Seri kayıt sonucu doğrulanamadı.");
  const ok=new Set(success.map(row=>String(row.clientId)));
  const bad=new Map(failed.map(row=>[String(row.clientId),row]));
  const next=rows.filter(row=>!ok.has(row.id)).map(row=>{
    const reject=bad.get(row.id);
    if(!reject)return row;
    if(!safeRejections.has(reject.code))return {...row,pendingConfirmation:true,warnings:[reject.error||"Kayıt sonucu belirsiz."]};
    return {...row,pendingConfirmation:false,pendingPayload:null,status:"error",warnings:[reject.error||"Kayıt reddedildi."]};
  });
  return {rows:next,okIds:[...ok],failure:failed[0]?.error|| (failed.length?"Bazı satırlar kontrol bekliyor.":"")};
}

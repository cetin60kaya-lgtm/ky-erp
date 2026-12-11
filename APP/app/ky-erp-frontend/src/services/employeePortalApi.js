// KY ERP personel oz servis: firma-personel-cihaz anahtari IndexedDB'de tutulur.
// Ozel anahtar disariya aktarilmaz; personel portal istegi sunucuda imza ve nonce ile dogrulanir.
import { API_BASE, apiFetch } from "../utils/api";
import {getStaffSession,saveStaffSession} from "../mobile/personnelSession";

const API = String(API_BASE).replace(/\/+$/, "");
function token() { return getStaffSession()?.token || ""; }
function bytes64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
function keyOf(account) { return String(account.companySlug)+":"+String(account.userId); }
function openKeyDb() {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open("kyerp-personnel-trusted-devices",1);
    req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains("keys"))req.result.createObjectStore("keys");};
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
async function storeKey(id, value) {
  const db=await openKeyDb();
  try {
    await new Promise((resolve,reject)=>{
      const tx=db.transaction("keys","readwrite");
      tx.objectStore("keys").put(value,id);
      tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
    });
  }finally{db.close();}
}
export async function trustedPersonnelDevice(account) {
  const db=await openKeyDb();
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction("keys","readonly");
      const req=tx.objectStore("keys").get(keyOf(account));
      req.onsuccess=()=>resolve(req.result||null);req.onerror=()=>reject(req.error);
    });
  }finally{db.close();}
}
async function sha256Hex(value) {
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");
}
let desenResume=null;
async function resumeDesenSession(oldToken){
  const current=getStaffSession(),user=current?.user;
  if(!user?.id||!user?.mainCompanySlug||!String(user.username||"").endsWith("--desen"))return false;
  if(current.token!==oldToken)return true;
  if(desenResume)return desenResume;
  desenResume=(async()=>{
    const local=await trustedPersonnelDevice({companySlug:user.mainCompanySlug,userId:user.id});if(!local?.deviceId||!local.privateKey)return false;
    const result=await personnelRequest("employee-portal/design-viewer/resume",{method:"POST",body:{},device:local,allowResume:false});
    const after=getStaffSession();
    if(!after||after.user?.id!==user.id||after.user?.mainCompanySlug!==user.mainCompanySlug)return false;
    if(after.token!==oldToken)return true;
    if(!result?.token||result.user?.id!==user.id||result.user?.mainCompanySlug!==user.mainCompanySlug)return false;
    saveStaffSession(result.token,result.user);return true;
  })().catch(e=>{if(e?.status===401||e?.status===403)return Boolean(getStaffSession()?.token&&getStaffSession()?.token!==oldToken);throw e;}).finally(()=>{desenResume=null;});
  return desenResume;
}
export async function personnelRequest(path,{method="GET",body,device,responseType="json",signal,allowResume=true}={}) {
  const clean=path.replace(/^\/+/, "");
  let url=API+"/"+clean;const pathname="/api/"+clean;
  if(clean==="employee-portal/account"){
    const user=getStaffSession()?.user;
    if(user?.id&&user?.mainCompanySlug){const local=await trustedPersonnelDevice({companySlug:user.mainCompanySlug,userId:user.id});if(local?.deviceId)url+="?deviceId="+encodeURIComponent(local.deviceId);}
  }
  const raw=body===undefined?"":JSON.stringify(body);
  const requestToken=token();
  const headers={"Authorization":"Bearer "+requestToken,"Content-Type":"application/json"};
  if(device) {
    const timestamp=String(Date.now()),nonce=bytes64url(crypto.getRandomValues(new Uint8Array(24)));
    const bodyHash=await sha256Hex(raw);
    const user=getStaffSession()?.user || {};
    const signed=["KYERP-EMP-DEVICE-V1",device.deviceId,method.toUpperCase(),pathname,timestamp,nonce,user.id,bodyHash].join("|");
    const signature=new Uint8Array(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},device.privateKey,new TextEncoder().encode(signed)));
    Object.assign(headers,{"X-KYERP-Employee-Device":device.deviceId,"X-KYERP-Employee-Timestamp":timestamp,"X-KYERP-Employee-Nonce":nonce,"X-KYERP-Employee-Signature":bytes64url(signature)});
  }
  const controller=new AbortController();let timedOut=false;
  const abort=()=>controller.abort();if(signal?.aborted)abort();else signal?.addEventListener("abort",abort,{once:true});
  const limit=responseType==="blob"?60000:clean.endsWith("/photo-query")?45000:clean.endsWith("/catalog")?35000:20000;
  const timer=setTimeout(()=>{timedOut=true;controller.abort();},limit);
  try{
    const response=await fetch(url,{method,headers,cache:"no-store",signal:controller.signal,...(body!==undefined?{body:raw}:{})});
    if(response.status===401&&allowResume&&!signal?.aborted&&clean!=="employee-portal/design-viewer/resume"&&(clean==="employee-portal/account"||clean.startsWith("employee-portal/design-viewer/"))&&await resumeDesenSession(requestToken))return personnelRequest(path,{method,body,device,responseType,signal,allowResume:false});
    if(response.ok&&responseType==="blob")return await response.blob();
    const payload=await response.json().catch(error=>{if(controller.signal.aborted)throw error;return {ok:false,error:{message:"Sunucu yanıtı okunamadı."}};});
    if(!response.ok||payload.ok===false)throw Object.assign(new Error(payload?.error?.message||"İşlem başarısız."),{status:response.status,code:payload?.error?.code,requestId:response.headers.get("X-Request-Id")||""});
    return payload.data;
  }catch(error){
    if(signal?.aborted)throw error;
    if(timedOut)throw Object.assign(new Error("KY DESEN sunucusu zamanında yanıt vermedi. Tekrar deneyin."),{code:"REQUEST_TIMEOUT"});
    if(error instanceof TypeError)throw Object.assign(new Error("KY DESEN API bağlantısı kurulamadı. Tekrar deneyin."),{code:"NETWORK_ERROR"});
    throw error;
  }finally{clearTimeout(timer);signal?.removeEventListener("abort",abort);}
}
export async function registerPersonnelDevice(account,kind,label) {
  const old=await trustedPersonnelDevice(account);
  const status=account.devices?.find(d=>d.id===old?.deviceId);
  if(old?.privateKey&&status&&["PENDING","APPROVED"].includes(status.status)&&status.kind===kind)return status;
  let pending=old?.deviceId===""&&old.kind===kind&&old.privateKey&&old.publicKeyJwk?old:null;
  if(!pending){
    const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
    const publicKeyJwk=await crypto.subtle.exportKey("jwk",pair.publicKey);
    pending={deviceId:"",privateKey:pair.privateKey,publicKeyJwk,kind,label};
    // Persist before the POST, so a lost response can be retried with the same key.
    await storeKey(keyOf(account),pending);
  }
  const registered=await personnelRequest("employee-portal/devices/register",{method:"POST",body:{kind,label:pending.label,publicKeyJwk:pending.publicKeyJwk}});
  if(!registered?.id||!["PENDING","APPROVED"].includes(registered.status))throw Error("Cihaz kaydı doğrulanamadı.");
  await storeKey(keyOf(account),{deviceId:registered.id,privateKey:pending.privateKey,kind,label:registered.label||pending.label});
  return registered;
}
export async function managerPersonnelRequest(path,{method="GET",body,companySlug="",signal}={}) {
  // Administration must use the canonical ERP manager session, never the
  // independent personnel session stored in the same browser.
  const payload=await apiFetch("/employee-portal/admin/"+path,{
    method,signal,cache:"no-store",timeoutMs:method==="GET"?25000:30000,
    ...(method==="GET"?{params:{companySlug}}:{body:body??{companySlug}}),
  });
  return payload?.data;
}

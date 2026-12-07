// KY ERP personel oz servis: firma-personel-cihaz anahtari IndexedDB'de tutulur.
// Ozel anahtar disariya aktarilmaz; personel portal istegi sunucuda imza ve nonce ile dogrulanir.
import { API_BASE, apiFetch } from "../utils/api";
import {getStaffSession} from "../mobile/personnelSession";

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
export async function personnelRequest(path,{method="GET",body,device,responseType="json",signal}={}) {
  const clean=path.replace(/^\/+/, "");
  let url=API+"/"+clean;const pathname="/api/"+clean;
  if(clean==="employee-portal/account"){
    const user=getStaffSession()?.user;
    if(user?.id&&user?.mainCompanySlug){const local=await trustedPersonnelDevice({companySlug:user.mainCompanySlug,userId:user.id});if(local?.deviceId)url+="?deviceId="+encodeURIComponent(local.deviceId);}
  }
  const raw=body===undefined?"":JSON.stringify(body);
  const headers={"Authorization":"Bearer "+token(),"Content-Type":"application/json"};
  if(device) {
    const timestamp=String(Date.now()),nonce=bytes64url(crypto.getRandomValues(new Uint8Array(24)));
    const bodyHash=await sha256Hex(raw);
    const user=getStaffSession()?.user || {};
    const signed=["KYERP-EMP-DEVICE-V1",device.deviceId,method.toUpperCase(),pathname,timestamp,nonce,user.id,bodyHash].join("|");
    const signature=new Uint8Array(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},device.privateKey,new TextEncoder().encode(signed)));
    Object.assign(headers,{"X-KYERP-Employee-Device":device.deviceId,"X-KYERP-Employee-Timestamp":timestamp,"X-KYERP-Employee-Nonce":nonce,"X-KYERP-Employee-Signature":bytes64url(signature)});
  }
  const response=await fetch(url,{method,headers,cache:"no-store",signal,...(body!==undefined?{body:raw}:{})});
  if(response.ok&&responseType==="blob")return response.blob();
  const payload=await response.json().catch(()=>({ok:false,error:{message:"Yanıt okunamadi."}}));
  if(!response.ok||payload.ok===false)throw Object.assign(new Error(payload?.error?.message||"Islem basarisiz."),{status:response.status,code:payload?.error?.code});
  return payload.data;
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
    method,signal,cache:"no-store",timeoutMs:15000,
    ...(method==="GET"?{params:{companySlug}}:{body:body??{companySlug}}),
  });
  return payload?.data;
}

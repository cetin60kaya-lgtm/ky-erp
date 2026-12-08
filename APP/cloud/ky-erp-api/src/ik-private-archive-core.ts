// Private HR archive envelope. No plaintext filename, employee ID or document bytes
// are published to the general File Hub index. The key is domain-separated from OAuth.
const te = new TextEncoder();
export const IK_ARCHIVE_MAX = 25*1024*1024;
export const IK_ARCHIVE_PREFIX = "ikfh:v1:";
export type IkArchiveLocator = {connectionId:string;providerId:string;size:number;sha256:string};
function validId(value:unknown){return typeof value==="string"&&/^[A-Za-z0-9_-]{1,200}$/.test(value)}
export function encodeIkArchiveLocator(ref:IkArchiveLocator){return IK_ARCHIVE_PREFIX+JSON.stringify(ref)}
export function decodeIkArchiveLocator(path:string):IkArchiveLocator{
 if(!path.startsWith(IK_ARCHIVE_PREFIX))throw Error("IK_ARCHIVE_LOCATOR_INVALID");
 const value=JSON.parse(path.slice(IK_ARCHIVE_PREFIX.length)) as IkArchiveLocator;
 if(!validId(value.connectionId)||!validId(value.providerId)||!Number.isSafeInteger(value.size)||value.size<29||value.size>IK_ARCHIVE_MAX+28||!/^[a-f0-9]{64}$/.test(value.sha256))throw Error("IK_ARCHIVE_LOCATOR_INVALID");
 return value;
}
export function normalizeIkPrivateRoot(value:unknown){
 const raw=String(value??"").trim().replace(/\\/g,"/").replace(/^\/+|\/+$/g,"");
 const parts=raw.split("/");
 if(!raw||parts.some(p=>!p.trim()||p!==p.trim()||p==="."||p===".."||/[\x00-\x1f]/.test(p)))throw Error("IK_ARCHIVE_ROOT_INVALID");
 return parts;
}
async function archiveKey(secret:string){
 if(!secret.trim())throw Error("IK_ARCHIVE_KEY_MISSING");
 const base=await crypto.subtle.importKey("raw",te.encode(secret),"HKDF",false,["deriveKey"]);
 return crypto.subtle.deriveKey({name:"HKDF",hash:"SHA-256",salt:te.encode("KYERP/private-hr-archive/v1"),info:te.encode("AES-GCM/HR-document")},base,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}
function scope(company:string,employee:string,document:string){return te.encode(JSON.stringify(["KYERP-IK-v1",company,employee,document]))}
export async function sealIkArchive(bytes:ArrayBuffer,secret:string,company:string,employee:string,document:string){
 if(bytes.byteLength<1||bytes.byteLength>IK_ARCHIVE_MAX)throw Error("IK_ARCHIVE_SIZE_INVALID");
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const encrypted=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:scope(company,employee,document)},await archiveKey(secret),bytes);
 const payload=new Uint8Array(12+encrypted.byteLength);payload.set(iv);payload.set(new Uint8Array(encrypted),12);
 return payload.buffer;
}
export async function openIkArchive(bytes:ArrayBuffer,secret:string,company:string,employee:string,document:string){
 if(bytes.byteLength<29||bytes.byteLength>IK_ARCHIVE_MAX+28)throw Error("IK_ARCHIVE_SIZE_INVALID");
 return crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(0,12),additionalData:scope(company,employee,document)},await archiveKey(secret),bytes.slice(12));
}
export async function ikArchiveSha256(bytes:ArrayBuffer){
 return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
}
export async function readIkArchiveBytes(providerId:string,token:string,expectedSize:number,fetcher:typeof fetch=fetch){
 if(!validId(providerId)||!Number.isSafeInteger(expectedSize)||expectedSize<29||expectedSize>IK_ARCHIVE_MAX+28)throw Error("IK_ARCHIVE_SIZE_INVALID");
 const origin="https://www.googleapis.com";
 let url=new URL(origin+"/drive/v3/files/"+encodeURIComponent(providerId)+"?alt=media&supportsAllDrives=true");
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
 try{
  for(let hop=0;hop<4;hop++){
   if(url.protocol!=="https:"||url.username||url.password||url.port||!(url.origin===origin||url.hostname==="drive.usercontent.google.com"||url.hostname.endsWith(".googleusercontent.com")||url.hostname==="googleusercontent.com"))throw Error("IK_ARCHIVE_REDIRECT_DENIED");
   const headers=new Headers({Accept:"application/octet-stream"});
   if(url.origin===origin)headers.set("Authorization","Bearer "+token);
   const response=await fetcher(url.toString(),{method:"GET",headers,redirect:"manual",signal:controller.signal});
   if([301,302,303,307,308].includes(response.status)){
    const target=response.headers.get("Location");await response.body?.cancel();if(!target)throw Error("IK_ARCHIVE_REDIRECT_DENIED");url=new URL(target,url);continue;
   }
   if(response.status!==200||!response.body)throw Error("IK_ARCHIVE_READ_FAILED");
   const reader=response.body.getReader(),bytes=new Uint8Array(expectedSize);let offset=0;
   try{while(true){const part=await reader.read();if(part.done)break;if(offset+part.value.byteLength>expectedSize)throw Error("IK_ARCHIVE_SIZE_MISMATCH");bytes.set(part.value,offset);offset+=part.value.byteLength;}}
   finally{await reader.cancel().catch(()=>undefined);reader.releaseLock()}
   if(offset!==expectedSize)throw Error("IK_ARCHIVE_SIZE_MISMATCH");
   return bytes.buffer;
  }
  throw Error("IK_ARCHIVE_REDIRECT_LIMIT");
 }finally{clearTimeout(timer)}
}

// Bounded, read-only Google Drive evidence for the already verified archive PDF.
import {preservedPdfRevision,originalChecks,type ArchiveOriginalChecks} from "./isnet-archive-original-proof.ts";
type Row=Record<string,unknown>;
export type PdfProofStage="PDF_PRESERVED_INDEX"|"PDF_REVISION_QUERY"|"PDF_REVISION_MATCH"|"PDF_READBACK"|"PDF_REVISION_RECHECK"|"PDF_INDEX_RECHECK";
export type ArchiveStageError=Error&{code:string;status?:number;stage:string;kind?:string};
const statusOf=(e:unknown)=>{const n=Number((e as {status?:unknown}|null)?.status);return Number.isInteger(n)&&n>=100&&n<=599?n:undefined};
export async function archiveProofStep<T>(stage:string,fn:()=>Promise<T>,report?:(stage:string)=>void):Promise<T>{
 report?.(stage);
 try{return await fn()}catch(e){
  const err=e as Partial<ArchiveStageError>|null;
  const raw=String(err?.code||err?.message||"");
  const known=/^(PDF_|ARCHIVE_|DRIVE_)[A-Z0-9_]{1,60}$/.test(raw);
  const kind=err?.name==="AbortError"||err?.name==="TimeoutError"?"TIMEOUT":err?.name==="TypeError"?"TYPE_ERROR":undefined;
  const code=known?raw:stage+(kind==="TIMEOUT"?"_TIMEOUT":"_FAILED");
  throw Object.assign(new Error(code),{code,stage,status:statusOf(e),kind});
 }
}
const sha256=async(bytes:ArrayBuffer)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
const str=(x:unknown)=>String(x??"").trim();
const GOOGLE_API="https://www.googleapis.com";
function safeGoogleReadUrl(url:URL){
 return url.protocol==="https:"&&!url.username&&!url.password&&!url.port&&
 (url.origin===GOOGLE_API||url.hostname==="drive.usercontent.google.com"||url.hostname.endsWith(".googleusercontent.com")||url.hostname==="googleusercontent.com");
}
// Workers compatibility 2026-07-11 does not support redirect:error (flag absent),
// even before any HTTP request. Do not
// switch to unconditional follow: Workers may forward Authorization to another
// origin. Follow only Google's approved HTTPS media hosts, with no bearer on
// a different origin, a bounded hop count and an end-to-end timeout.
export async function readBoundedGoogleOriginal(providerId:string,token:string,expectedSize:number,fetcher:typeof fetch=fetch){
 if(!Number.isSafeInteger(expectedSize)||expectedSize<20||expectedSize>8*1024*1024)throw Error("PDF_PRESERVED_SIZE_MISMATCH");
 let url=new URL(GOOGLE_API+"/drive/v3/files/"+encodeURIComponent(providerId)+"?alt=media&supportsAllDrives=true");
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
 try{
  for(let hop=0;hop<=3;hop++){
   if(!safeGoogleReadUrl(url))throw Error("PDF_READBACK_REDIRECT_DENIED");
   const headers=new Headers({Accept:"application/pdf,application/octet-stream"});
   if(url.origin===GOOGLE_API)headers.set("Authorization","Bearer "+token);
   const response=await fetcher(url.toString(),{method:"GET",headers,redirect:"manual",signal:controller.signal});
   if([301,302,303,307,308].includes(response.status)){
    const location=response.headers.get("Location");
    await response.body?.cancel();
    if(!location||hop===3)throw Error("PDF_READBACK_REDIRECT_LIMIT");
    const next=new URL(location,url);
    if(!safeGoogleReadUrl(next))throw Error("PDF_READBACK_REDIRECT_DENIED");
    url=next;continue;
   }
   if(response.status!==200||!response.body)throw Object.assign(Error("PDF_READBACK_HTTP_FAILED"),{status:response.status});
   const reader=response.body.getReader(),actual=new Uint8Array(expectedSize);let got=0;
   try{
    while(true){const part=await reader.read();if(part.done)break;
     if(got+part.value.byteLength>expectedSize){await reader.cancel();throw Error("PDF_PRESERVED_SIZE_MISMATCH")}
     actual.set(part.value,got);got+=part.value.byteLength;
    }
   }finally{reader.releaseLock()}
   if(got!==expectedSize)throw Error("PDF_PRESERVED_SIZE_MISMATCH");
   return actual.buffer;
  }
  throw Error("PDF_READBACK_REDIRECT_LIMIT");
 }finally{clearTimeout(timer)}
}
type ProofInput={drive:Row;sourceBytes:ArrayBuffer;connectionId:string;assetId:string;providerId:string;loadIndex:()=>Promise<Row[]>;listRevisions:()=>Promise<Row>;readBytes:()=>Promise<ArrayBuffer>;recheck:()=>Promise<Row|null>;stage?:(stage:string)=>void};
export async function verifyPreservedOfficePdf(v:ProofInput):Promise<ArchiveOriginalChecks>{
 const step=<T>(stage:PdfProofStage,fn:()=>Promise<T>)=>archiveProofStep(stage,fn,v.stage);
 const records=await step("PDF_PRESERVED_INDEX",v.loadIndex);
 if(records.length!==1)throw Object.assign(Error("PDF_PRESERVED_INDEX_UNVERIFIED"),{stage:"PDF_PRESERVED_INDEX"});
 const index=records[0]!;
 const history=await step("PDF_REVISION_QUERY",v.listRevisions);
 await step("PDF_REVISION_MATCH",async()=>{
  if(!preservedPdfRevision(index,v.drive,history,v.connectionId,v.assetId,v.providerId))throw Error("PDF_PRESERVED_REVISION_UNVERIFIED");
 });
 const checks=originalChecks(v.drive,"application/pdf",v.sourceBytes.byteLength,await sha256(v.sourceBytes));
 await step("PDF_READBACK",async()=>{
  const bytes=await v.readBytes(),actual=new Uint8Array(bytes);
  if(bytes.byteLength!==Number(v.drive.size))throw Error("PDF_PRESERVED_SIZE_MISMATCH");
  if(!/^%PDF-\d\.\d/.test(new TextDecoder().decode(actual.subarray(0,8)))||await sha256(bytes)!==str(v.drive.sha256Checksum).toLowerCase())throw Error("PDF_PRESERVED_SHA256_MISMATCH");
 });
 const after=await step("PDF_REVISION_RECHECK",async()=>{
  const current=await v.recheck();
  if(!current||!preservedPdfRevision(index,current,history,v.connectionId,v.assetId,v.providerId)||current.sha256Checksum!==v.drive.sha256Checksum||current.headRevisionId!==v.drive.headRevisionId)throw Error("PDF_PRESERVED_REVISION_CHANGED");
  return current;
 });
 await step("PDF_INDEX_RECHECK",async()=>{
  const again=await v.loadIndex();
  if(again.length!==1||!preservedPdfRevision(again[0]!,after,history,v.connectionId,v.assetId,v.providerId)||again[0]!.checksum!==index.checksum||again[0]!.provider_modified_at!==index.provider_modified_at||again[0]!.created_at!==index.created_at)throw Error("PDF_PRESERVED_INDEX_CHANGED");
 });
 return {...checks,proof:"PRESERVED_REVISION"};
}
// Both actual database relations must be read back before releasing the old job.
export function verifiedOfficePdfRecovery(xmlSame:boolean,pdfAssetId:string,linkedAssetId:string,pdfRelationCount:number){
 if(!xmlSame||!pdfAssetId||linkedAssetId!==pdfAssetId||pdfRelationCount!==1)throw Error("PDF_ERP_LINK_PENDING");
 return {state:"VERIFIED" as const,pdfState:"VERIFIED" as const};
}

/**
 * Canonical File Hub relative path. It never moves/renames existing provider files;
 * used only for NEW accounting archive jobs. Provider root comes from File Hub binding.
 * XML and PDF of one document keep the same stem but remain separate files.
 */
import { archiveDirectionFolder, type ArchiveDirection } from "./e-belge-archive-folders.ts";
const val=(v:unknown)=>String(v??"").trim();
export function safeArchiveSegment(v:unknown,empty="BELIRTILMEDI",max=80){
 const s=val(v).normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001f]/g,"-")
  .replace(/[. ]+$/g,"").replace(/\s+/g," ").replace(/\.{2,}/g,".")
  .trim().slice(0,max).replace(/[. ]+$/g,"");
 return s && !/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(s)?s:empty;
}
export function modelArchiveFileStem(documentNo:unknown,modelNames:unknown[]){
 const number=safeArchiveSegment(documentNo,"BELGE",90);
 const seen=new Set<string>(),models:string[]=[];
 for(const value of modelNames||[]){
  const model=safeArchiveSegment(value,"",42);
  const key=model.normalize("NFC").toLocaleUpperCase("tr-TR");
  if(!model||seen.has(key))continue;
  seen.add(key);models.push(model);
 }
 const suffix=models.slice(0,3).join(" - ");
 const rest=models.length>3?" - +"+(models.length-3)+" MODEL":"";
 // Keep Windows paths short; full model links are always in ERP, not the filename.
 return (number+(suffix?" "+suffix+rest:"")).slice(0,188).replace(/[. ]+$/g,"");
}
// The HKN/DDM official outgoing archive uses the user-visible document number
// and verified canonical model names only. The ETTN remains the internal key.
export function usesOutgoingModelArchiveName(root:unknown,source:ArchiveDirection,documentNo:unknown){
 const bound=val(root).replace(/\\/g,"/").replace(/^\/+|\/+$/g,"");
 const no=val(documentNo);
 return bound==="MUHASEBE/e-Belgeler"&&((source==="INVOICE_OUT"&&/^HKN[0-9]{13}$/.test(no))||(source==="DISPATCH_OUT"&&/^DDM[0-9]{13}$/.test(no)));
}
export function outgoingModelArchiveFileStem(documentNo:unknown,modelNames:unknown[]){
 const no=safeArchiveSegment(documentNo,"BELGE",90),seen=new Set<string>();
 let stem=no;
 for(const value of modelNames||[]){
  const model=safeArchiveSegment(value,"",80),key=model.toLocaleUpperCase("tr-TR");
  if(!model||seen.has(key))continue;
  seen.add(key);
  const next=stem+(stem===no?" ":" - ")+model;
  if(next.length>188)break;
  stem=next;
 }
 return stem;
}
// Same immutable file stem for direct intake, manual XML/PDF, and office archive.
export function flatArchiveFileStem(documentNo:unknown,identity:unknown){
 const id=val(identity).toLowerCase();
 if(!/^[a-z0-9_-]{8,90}$/.test(id))throw Error("ARCHIVE_DOCUMENT_ID_REQUIRED");
 return safeArchiveSegment(documentNo,"BELGE",90)+"_"+id;
}
export function flatArchiveOriginalPath(root:unknown,source:ArchiveDirection,documentNo:unknown,identity:unknown,extension:unknown,verifiedModelNames?:unknown[]){
 const bound=val(root).replace(/\\/g,"/").replace(/^\/+|\/+$/g,"");
 if(bound.split("/").filter(Boolean).some(p=>p==="."||p===".."||/[\x00-\x1f]/.test(p)))throw Error("ARCHIVE_PATH_INVALID");
 const ext=val(extension).toLowerCase();
 if(!/^(xml|pdf|png|jpg|jpeg|webp|tif|tiff|bin)$/.test(ext))throw Error("ARCHIVE_PATH_INVALID");
 const identityStem=flatArchiveFileStem(documentNo,identity);
 const stem=Array.isArray(verifiedModelNames)&&usesOutgoingModelArchiveName(bound,source,documentNo)?outgoingModelArchiveFileStem(documentNo,verifiedModelNames):identityStem;
 return [bound,archiveDirectionFolder(bound,source),stem+"."+ext].filter(Boolean).join("/");
}
export function buildEBelgeArchiveRelativePath(input:{
 root:string;date:unknown;party:unknown;direction:unknown;documentType:unknown;
 documentNo:unknown;documentIdentity:unknown;modelNames?:unknown[];verifiedModelNames?:unknown[];originalFileName:unknown;
}){
 const direction=/OUTGOING|GIDEN/i.test(val(input.direction))?"GIDEN":"GELEN";
 const docType=val(input.documentType).normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/ı/g,"i").toUpperCase();
 const kind=/IRSALIYE|DESPATCH|DISPATCH/.test(docType)?"IRSALIYE":"FATURA";
 const ext=val(input.originalFileName).split(".").pop()?.toLowerCase();
 const extension=/^(xml|pdf|png|jpg|jpeg|webp|tif|tiff)$/i.test(ext||"")?ext:"bin";
 const root=val(input.root).replace(/\\/g,"/").replace(/^\/+|\/+$/g,"");
 const source=kind==="IRSALIYE"?(direction==="GIDEN"?"DISPATCH_OUT":"DISPATCH_IN"):(direction==="GIDEN"?(/E.?ARSIV|ARCHIVE/.test(docType)?"ARCHIVE_OUT":"INVOICE_OUT"):"INVOICE_IN");
 return flatArchiveOriginalPath(root,source,input.documentNo,input.documentIdentity,extension,input.verifiedModelNames);
}

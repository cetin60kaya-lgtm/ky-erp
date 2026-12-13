import {verifyIsnetDownloadedFile} from "./isnet-file-validation.ts";
export const OFFICE_PDF_PENDING_CODES=["INTAKE_PDF_MISSING","INTAKE_PDF_FORMAT_REVIEW","INTAKE_PDF_INPUT_LIMIT","INTAKE_PDF_LINK_REVIEW","INTAKE_PDF_READBACK_FAILED","INTAKE_PDF_ORIGINAL_CONFLICT","INTAKE_PDF_RESULT_UNCERTAIN"] as const;
export type OfficePdfPendingCode=typeof OFFICE_PDF_PENDING_CODES[number];
export function officePdfPendingCode(value:unknown):OfficePdfPendingCode {
 return OFFICE_PDF_PENDING_CODES.find(code=>code===value)||"INTAKE_PDF_LINK_REVIEW";
}
const fail=(code:OfficePdfPendingCode)=>Object.assign(Error(code),{code});
const hash=async(bytes:ArrayBuffer)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
/** A database pointer is not proof of the original bytes. No storage writes here. */
export async function verifyOfficeIntakePdfReadback(read:()=>Promise<{bytes:Uint8Array;mimeType:string}>,expected:ArrayBuffer|null):Promise<void>{
 let actual:{bytes:Uint8Array;mimeType:string};
 try{actual=await read()}catch{throw fail("INTAKE_PDF_READBACK_FAILED")}
 try{
  const bytes=Uint8Array.from(actual.bytes).buffer;
  if(bytes.byteLength>8*1024*1024)throw Error("limit");
  const mime=String(actual.mimeType||"").split(";")[0].trim().toLowerCase();
  if(!["application/pdf","application/octet-stream"].includes(mime))throw Error("mime");
  verifyIsnetDownloadedFile("pdf",bytes,mime);
  if(expected&&(bytes.byteLength!==expected.byteLength||await hash(bytes)!==await hash(expected)))throw fail("INTAKE_PDF_ORIGINAL_CONFLICT");
 }catch(e){if((e as {code?:unknown})?.code==="INTAKE_PDF_ORIGINAL_CONFLICT")throw e;throw fail("INTAKE_PDF_FORMAT_REVIEW")}
}

import test from "node:test";
import assert from "node:assert/strict";
import {verifyOfficeIntakePdfReadback,officePdfPendingCode} from "./isnet-office-intake-pdf.ts";
const bytes=(s:string)=>new TextEncoder().encode(s);
const original=bytes("%PDF-1.4\noriginal\n%%EOF\n"),different=bytes("%PDF-1.4\nmodified\n%%EOF\n");
const read=(b:Uint8Array,mimeType="application/pdf")=>async()=>({bytes:b,mimeType});
test("ordinary and strict readback: exact same PDF passes, same-size different bytes do not",async()=>{
 assert.equal(original.length,different.length);
 await verifyOfficeIntakePdfReadback(read(original),original.buffer);
 await verifyOfficeIntakePdfReadback(read(original,"application/octet-stream"),null);
 await assert.rejects(verifyOfficeIntakePdfReadback(read(different),original.buffer),/INTAKE_PDF_ORIGINAL_CONFLICT/);
});
test("PDF readback missing, HTML content, wrong MIME and excess size remain review",async()=>{
 await assert.rejects(verifyOfficeIntakePdfReadback(async()=>{throw Error("private error")},original.buffer),e=>String(e)==="Error: INTAKE_PDF_READBACK_FAILED");
 for(const r of [read(bytes("<html>login</html>")),read(original,"text/html"),read(new Uint8Array(8*1024*1024+1))])await assert.rejects(verifyOfficeIntakePdfReadback(r,null),/INTAKE_PDF_FORMAT_REVIEW/);
 assert.equal(officePdfPendingCode("private error"),"INTAKE_PDF_LINK_REVIEW");
});

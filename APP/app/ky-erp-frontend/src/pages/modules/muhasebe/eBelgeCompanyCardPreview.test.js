import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {Buffer} from "node:buffer";
import {verifyCompanyCardDocument,readCompanyCardOriginal,summarizeCompanyCardXml} from "./companyCardDocumentPreview.js";
const scope={tenant:"main",companyId:"selected",companyTaxNo:"1234567890"};
const row={id:"doc-id",uuid:"fd9152c8-884f-4a1d-8f6b-888db763cf0a",document_no:"DOC01",document_type:"GELEN_FATURA",direction:"INCOMING"};
const pdf=Buffer.from("%PDF-1.7 fixture"),sha=createHash("sha256").update(pdf).digest("hex");
const source={...row,party_company_id:"selected",party_tax_no:"1234567890",main_company_slug:"main",pdf_file_asset_id:"present",files:[
 {id:"present",file_name:"invoice.pdf",extension:"PDF",relation_type:"PDF",status:"AVAILABLE",sha256:sha,size_bytes:pdf.length},
 {id:"unrelated",file_name:"invoice.pdf",extension:"PDF",relation_type:"PDF",status:"AVAILABLE"},
]};
test("company preview pins current entity and document, never resolves an unrelated same-name asset",()=>{
 const verified=verifyCompanyCardDocument(source,scope,row);
 assert.equal(verified.pdf.id,"present");
 for (const alternate of [{...source,main_company_slug:"other"},{...source,party_company_id:"else"},{...source,id:"different"},{...source,uuid:"different"},{...source,document_no:"different"}]){
  assert.throws(()=>verifyCompanyCardDocument(alternate,scope,row),/doğrulanamadı|bağlı değil/);
 }
 assert.equal(verifyCompanyCardDocument({...source,pdf_file_asset_id:"nope"},scope,row).pdf,null);
});
test("unassigned-tax fallback must re-prove exact current unique company and listed ID",()=>{
 const unassigned={...source,party_company_id:null};
 assert.throws(()=>verifyCompanyCardDocument(unassigned,scope,row),/bağlı değil/);
 for (const fresh of [{companyId:"other",matchedByUniqueTax:true,items:[row]},{companyId:"selected",matchedByUniqueTax:false,items:[row]},{companyId:"selected",matchedByUniqueTax:true,items:[]}]){
  assert.throws(()=>verifyCompanyCardDocument(unassigned,scope,row,fresh),/bağlı değil/);
 }
 const okay={companyId:"selected",matchedByUniqueTax:true,items:[row]};
 assert.equal(verifyCompanyCardDocument(unassigned,scope,row,okay).documentId,row.id);
 assert.throws(()=>verifyCompanyCardDocument({...unassigned,party_tax_no:"0123456789"},scope,row,okay),/bağlı değil/);
});
test("verified read checks PDF hash and signature, legacy disables alternate assets",async()=>{
 const verified=verifyCompanyCardDocument(source,scope,row);
 assert.equal((await readCompanyCardOriginal(verified,"PDF",async id=>{
  assert.equal(id,"present");
  return new Blob([pdf]);
 })).type,"application/pdf");
 await assert.rejects(readCompanyCardOriginal(verified,"PDF",async()=>new Blob([Buffer.alloc(pdf.length,65)])),/hash uyuşmuyor/);
 const legacy=verifyCompanyCardDocument({...source,files:source.files.map(x=>({...x,sha256:null}))},scope,row);
 assert.equal((await readCompanyCardOriginal(legacy,"PDF",async()=>new Blob([pdf]))).type,"application/pdf");
 await assert.rejects(readCompanyCardOriginal(legacy,"PDF",async()=>new Blob([Buffer.alloc(pdf.length,65)])),/PDF imzası doğrulanamadı/);
 await assert.rejects(summarizeCompanyCardXml(new Blob(["<!DOCTYPE html>"]),verified,()=>{throw Error("not called");}),/güvenli/);
});

import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {build} from "esbuild";
import {date,fixture,root,tenant} from "../qa/isnet-preaccept-fixture.ts";

test("Production Center read keeps chemicals visible without forcing model legacy and leaves supplier stock untouched",async()=>{
 const f=fixture(),tmp=mkdtempSync(join(root,".boyahane-split-qa-")),out=join(tmp,"production.mjs");
 try{
  await build({entryPoints:[join(root,"src/production-center.ts")],outfile:out,bundle:true,platform:"node",format:"esm",packages:"external",logLevel:"silent"});
  const {buildCenter}=await import(pathToFileURL(out).href);
  const read=()=>buildCenter({env:f.c.env},tenant);
  f.sql.exec(`CREATE TABLE model_records(id TEXT PRIMARY KEY,main_company_slug TEXT,company_id TEXT,customer_id TEXT,model_name TEXT,model_code TEXT,status TEXT,deleted_at TEXT);
   CREATE TABLE accounting_document_model_links(id TEXT PRIMARY KEY,main_company_slug TEXT,document_id TEXT,document_line_id TEXT,model_id TEXT,deleted_at TEXT);
   INSERT INTO model_records VALUES ('model-1','${tenant}','customer','customer','QA model','M-1','ACTIVE',NULL);`);
  const c=f.sql.prepare("INSERT INTO companies (id,main_company_slug,name,tax_no,company_type,is_active) VALUES (?,? ,?,?,?,1)");
  c.run("supplier",tenant,"QA Chemical","1234567890","SUPPLIER");c.run("customer",tenant,"QA Textile","2345678901","CUSTOMER");
  f.sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?,?,?)").run("chemical-profile","MUHASEBE_CHEMICAL_SUPPLIER",tenant,"supplier",JSON.stringify({companyId:"supplier",isChemicalSupplier:true,requireLot:true}),date,date);
  const h=f.sql.prepare("INSERT INTO accounting_documents(id,main_company_slug,direction,document_type,status,record_scope,document_no,issue_date,party_company_id,party_tax_no,xml_file_asset_id,raw_metadata,created_at,updated_at) VALUES(?,?,'INCOMING','GELEN_IRSALIYE','REVIEW_REQUIRED','OFFICIAL',?,?,?,?,?,'{\"ublVerified\":true}',?,?)");
  h.run("chem-doc",tenant,"CHEM-1",date,"supplier","1234567890","xml-chem",date,date);
  h.run("model-doc",tenant,"TEXTILE-1",date,"customer","2345678901","xml-model",date,date);
  const l=f.sql.prepare("INSERT INTO accounting_document_lines(id,main_company_slug,document_id,line_no,description,quantity,unit_code,product_id,raw_metadata,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)");
  l.run("chem-1",tenant,"chem-doc",1,"QA chemical",20,"KGM",null,JSON.stringify({routingType:"BOYAHANE",chemical:true,lotPolicy:"REQUIRED",lotNo:"Lot-A"}),date,date);
  l.run("chem-2",tenant,"chem-doc",2,"QA chemical",20,"KGM","existing-stock-product",JSON.stringify({routingType:"BOYAHANE",chemical:true,lotPolicy:"NONE"}),date,date);
  l.run("model-line",tenant,"model-doc",1,"QA model",15,"ADET",null,JSON.stringify({modelId:"model-1"}),date,date);
  const header=f.sql.prepare("SELECT * FROM accounting_documents ORDER BY id").all();
  const lines=f.sql.prepare("SELECT * FROM accounting_document_lines ORDER BY id").all();
  const result=await read();
  assert.equal(result.summary.documentReviewCount,0);
  assert.equal(result.summary.boyahaneDocumentReviewCount,2);
  assert.equal(result.summary.documentReviewTotalCount,2);
  assert.equal(result.summary.documentActivitySource,"CANONICAL_ACCOUNTING_LINES");
  assert.equal(result.summary.canonicalDocumentTotals.received,15);
  assert.equal(result.summary.boyahaneDocumentReviewDocuments[0].documentId,"chem-doc");
  assert.deepEqual(f.sql.prepare("SELECT * FROM accounting_documents ORDER BY id").all(),header);
  assert.deepEqual(f.sql.prepare("SELECT * FROM accounting_document_lines ORDER BY id").all(),lines);
  assert.equal(f.count("stock_movements"),0);
  assert.equal(f.count("accounting_physical_operations"),0);
  // LOT-required alone without explicit chemical proof is deliberately not reclassified.
  l.run("unknown",tenant,"chem-doc",3,"Ambiguous stock",52,"NIU",null,JSON.stringify({routingType:"BOYAHANE",lotPolicy:"REQUIRED",lotRequired:true}),date,date);
  const uncertain=await read();
  assert.equal(uncertain.summary.documentReviewCount,1);
  assert.equal(uncertain.summary.boyahaneDocumentReviewCount,2);
  assert.equal(uncertain.summary.documentReviewTotalCount,3);
  assert.equal(uncertain.summary.documentActivitySource,"LEGACY_TRANSITION");
  f.sql.prepare("UPDATE json_store SET data=? WHERE id='chemical-profile'").run(JSON.stringify({companyId:"supplier",isChemicalSupplier:true,requireLot:false}));
  const unchecked=await read();
  assert.equal(unchecked.summary.boyahaneDocumentReviewCount,0);
  assert.equal(unchecked.summary.documentReviewTotalCount,3);
  assert.equal(unchecked.summary.documentReviewReasons.find(g=>g.reason==="SUPPLIER_ROUTING_REVIEW")?.count,2);
 }finally{f.sql.close();rmSync(tmp,{recursive:true,force:true});}
});

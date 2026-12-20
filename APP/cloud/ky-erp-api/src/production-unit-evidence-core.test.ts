import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {model360CanonicalLineAudit} from "./model-360-document-lines-core.ts";
import {productionOnlyUnit,productionUnitId,verifiedProductionUnitSql,PRODUCTION_UNIT_SCOPE} from "./production-unit-evidence-core.ts";
test("one verified manufacturing unit: same original PDF and XML, line version, quantity, tenant and ETTN",()=>{
 const db=new DatabaseSync(":memory:");
 try{
  db.exec(`CREATE TABLE accounting_documents(id,main_company_slug,record_scope,provider_type,duplicate_of_id,raw_metadata,uuid,document_no,party_company_id,party_tax_no,xml_file_asset_id,pdf_file_asset_id);
  CREATE TABLE accounting_document_lines(id,document_id,main_company_slug,unit_code,quantity,line_no,updated_at,raw_metadata);
  CREATE TABLE model_records(id,main_company_slug,company_id,customer_id,status,deleted_at);
  CREATE TABLE accounting_document_model_links(main_company_slug,document_id,document_line_id,model_id);
  INSERT INTO model_records VALUES('model','tenant','company',NULL,'ACTIVE',NULL);
  INSERT INTO accounting_document_model_links VALUES('tenant','doc','line','model');
  CREATE TABLE file_hub_assets(id,main_company_slug,extension,status,sha256,updated_at);
  CREATE TABLE file_hub_relations(file_asset_id,main_company_slug,entity_type,entity_id,relation_type);
  CREATE TABLE json_store(id PRIMARY KEY,scope,main_company_slug,data);
  INSERT INTO accounting_documents VALUES('doc','tenant','OFFICIAL','ISNET',NULL,'{}','b1393d96-2bd1-49fc-a61b-64e3b2a1b2f0','QAF2026000000001','company','1234567890','xml','pdf');
  INSERT INTO accounting_document_lines VALUES('line','doc','tenant','NIU',120,1,'v1','{}'),('other','doc','tenant','NIU',121,2,'v1','{}');
  INSERT INTO file_hub_relations VALUES('xml','tenant','DOCUMENT','doc','XML'),('pdf','tenant','DOCUMENT','doc','PDF');`);
  const hX="a".repeat(64),hP="b".repeat(64),key=productionUnitId("tenant","doc","line");
  db.prepare("INSERT INTO file_hub_assets VALUES('xml','tenant','XML','AVAILABLE',?,'src1'),('pdf','tenant','PDF','AVAILABLE',?,'src2')").run(hX,hP);
  const get=()=>db.prepare(`SELECT ${verifiedProductionUnitSql()} unit, l.unit_code raw FROM accounting_document_lines l JOIN accounting_documents d ON d.id=l.document_id AND d.main_company_slug=l.main_company_slug ORDER BY l.line_no`).all().map(x=>[x.unit,x.raw]);
  const base={version:1,unit:"ADET",sourceUnit:"NIU",documentId:"doc",lineId:"line",documentNo:"QAF2026000000001",ettn:"b1393d96-2bd1-49fc-a61b-64e3b2a1b2f0",qty:120,lineNo:1,lineVersion:"v1",companyId:"company",partyTax:"1234567890",modelId:"model",xmlId:"xml",pdfId:"pdf",xmlSha:hX,pdfSha:hP,xmlUpdatedAt:"src1",pdfUpdatedAt:"src2"};
  const put=(proof:typeof base,tenant="tenant")=>db.prepare("INSERT INTO json_store VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,main_company_slug=excluded.main_company_slug").run(key,PRODUCTION_UNIT_SCOPE,tenant,JSON.stringify(proof));
  const none=[[null,"NIU"],[null,"NIU"]];assert.deepEqual(get(),none);
  for(const proof of [{...base,qty:121},{...base,ettn:"different"},{...base,lineNo:2},{...base,lineId:"other"},{...base,pdfSha:hX},{...base,xmlId:"foreign"},{...base,lineVersion:"v2"},{...base,companyId:"different"},{...base,sourceUnit:"KG"}]){put(proof);assert.deepEqual(get(),none);}
  put(base,"foreign");assert.deepEqual(get(),none);
  put(base);put(base);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM json_store").get()!.n,1);
  assert.deepEqual(get(),[["ADET","NIU"],[null,"NIU"]]);
  db.exec("UPDATE accounting_document_model_links SET model_id='different'");assert.deepEqual(get(),none);
  db.exec("UPDATE accounting_document_model_links SET model_id='model'");
  db.exec("UPDATE file_hub_assets SET updated_at='changed' WHERE id='pdf'");assert.deepEqual(get(),none);
  db.exec("UPDATE file_hub_assets SET updated_at='src2' WHERE id='pdf'; UPDATE accounting_documents SET raw_metadata=json_object('officePdfReviewCode','PDF_CONFLICT')");assert.deepEqual(get(),none);
  db.exec("UPDATE accounting_documents SET raw_metadata='{}'; UPDATE accounting_document_lines SET quantity=121 WHERE id='line'");assert.deepEqual(get(),none);
 }finally{db.close()}
});
test("Model 360 allows verified production units only and preserves NIU on source line",()=>{
 const line={document_id:"d",line_id:"l",document_no:"N",document_type:"GIDEN_IRSALIYE",direction:"OUTGOING",party_company_id:"c",document_status:"REVIEW_REQUIRED",record_scope:"OFFICIAL",document_raw_metadata:{ublVerified:true},unit_code:"NIU",quantity:2,description:"ABC",model_id:"m",link_count:1};
 assert.equal(model360CanonicalLineAudit([line],"c").items[0]!.status,"UNIT_REVIEW");
 const yes=model360CanonicalLineAudit([{...line,verified_production_unit:"ADET"}],"c").items[0]!;
 assert.equal(yes.status,"VERIFIED_LINE");assert.equal(yes.sourceUnit,"NIU");assert.equal(yes.unit,"ADET");assert.equal(yes.productionUnitProof,true);
 assert.equal(productionOnlyUnit("KG","ADET"),"KG");
});

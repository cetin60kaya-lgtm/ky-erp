import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {buildSourceInvoiceDraft,fullSourceInvoiceGuard} from "./e-belge-batch-draft.ts";
const line={documentId:"d",lineId:"l",description:"Print",unit:"C62",quantity:10,sourceLineCount:1,invoiceDraftReserved:0,reservedMilli:0,issueDate:"2026-12-09"};
const build=(rows=[line])=>buildSourceInvoiceDraft(rows,"d","p","TICARIFATURA","2026-12-10");
test("bulk source draft is zero-price internal only and blocked from check",()=>{
 const d=build();assert.equal(d.lines[0]?.quantity,"10.000");assert.equal(d.lines[0]?.price,"0.0000");assert.equal(d.lines[0]?.vatRate,"0.00");assert.equal(d.sourceReconciliationRequired,true);assert.ok(d.blockingWarnings.length>=2);
 for(const patch of [{sourceLineCount:2},{reservedMilli:1},{invoiceDraftReserved:1},{quantity:0},{quantity:0.0001},{documentId:"other"},{issueDate:"2026-12-11"},{issueDate:"2026-02-30"},{description:""}])assert.throws(()=>build([{...line,...patch}]),/SOURCE_NOT_COMPLETE/);
 assert.throws(()=>build([{...line,sourceLineCount:2},{...line,sourceLineCount:2}]),/SOURCE_NOT_COMPLETE/);
});
test("atomic full-source gate rejects concurrent change, extra line, wrong role and tenant",()=>{
 const db=new DatabaseSync(":memory:");try{
 db.exec(`CREATE TABLE accounting_documents(id TEXT,main_company_slug TEXT,party_company_id TEXT,direction TEXT,document_type TEXT,deleted_at TEXT,record_scope TEXT,xml_file_asset_id TEXT,raw_metadata TEXT,status TEXT,issue_date TEXT);
 CREATE TABLE accounting_document_lines(id TEXT,main_company_slug TEXT,document_id TEXT,description TEXT,unit_code TEXT,quantity REAL);
 CREATE TABLE accounting_document_relations(main_company_slug TEXT,document_id TEXT,related_document_id TEXT,relation_type TEXT);
 CREATE TABLE companies(id TEXT,main_company_slug TEXT,deleted_at TEXT,is_active INTEGER,company_type TEXT,type TEXT);
 CREATE TABLE accounting_document_drafts(id TEXT,main_company_slug TEXT,kind TEXT,state TEXT,payload TEXT);
 INSERT INTO companies VALUES('p','a',NULL,1,'CUSTOMER','CUSTOMER');
 INSERT INTO accounting_documents VALUES('d','a','p','OUTGOING','GIDEN_IRSALIYE',NULL,'OFFICIAL','xml','{"ublVerified":true}','POSTED','2026-12-09');
 INSERT INTO accounting_document_lines VALUES('l','a','d','Print','C62',10);`);
 const g=fullSourceInvoiceGuard("a","p","d",build()),ok=()=>Boolean(db.prepare("SELECT 1 WHERE 1=1"+g.sql).get(...g.args));
 assert.equal(ok(),true);
 const put=db.prepare("INSERT INTO accounting_document_drafts VALUES(?,?,?,?,?)");
 put.run("bad","other","INVOICE","DRAFT",JSON.stringify({lines:[null]}));assert.equal(ok(),true);
 put.run("bad","a","INVOICE","DRAFT",JSON.stringify({lines:[{sourceLineId:"l"}]}));assert.equal(ok(),false);
 db.exec("DELETE FROM accounting_document_drafts WHERE main_company_slug='a'");assert.equal(ok(),true);
 for(const [change,restore] of [["UPDATE accounting_document_lines SET quantity=11","UPDATE accounting_document_lines SET quantity=10"],["INSERT INTO accounting_document_lines VALUES('extra','a','d','Print','C62',2)","DELETE FROM accounting_document_lines WHERE id='extra'"],["UPDATE companies SET company_type='SUPPLIER'","UPDATE companies SET company_type='CUSTOMER'"],["UPDATE accounting_documents SET status='PENDING'","UPDATE accounting_documents SET status='POSTED'"],["UPDATE accounting_documents SET issue_date='2026-12-11'","UPDATE accounting_documents SET issue_date='2026-12-09'"],["UPDATE accounting_documents SET main_company_slug='b'","UPDATE accounting_documents SET main_company_slug='a'"]]){db.exec(change!);assert.equal(ok(),false);db.exec(restore!);assert.equal(ok(),true)}
 }finally{db.close()}
});

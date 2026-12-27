import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {poolDocumentFamily,poolFamilyStatsSql} from "./e-belge-pool-family.ts";
test("family and workflow predicates intersect before pagination; deleted and other tenant rows are excluded",()=>{
 const db=new DatabaseSync(":memory:");
 try{
 db.exec(`CREATE TABLE accounting_documents(id TEXT,main_company_slug TEXT,deleted_at TEXT,direction TEXT,document_type TEXT,status TEXT,posted_at TEXT);
 INSERT INTO accounting_documents VALUES
 ('i1','one',NULL,'INCOMING','GELEN_FATURA','POSTED','2026-12-07'),
 ('i2','one',NULL,'INCOMING','GELEN_FATURA','REVIEW_REQUIRED',NULL),
 ('o1','one',NULL,'OUTGOING','GIDEN_ARSIV','POSTED','2026-12-07'),
 ('d1','one',NULL,'INCOMING','GELEN_IRSALIYE','REVIEW_REQUIRED',NULL),
 ('d2','one',NULL,'OUTGOING','GIDEN_IRSALIYE','INGESTED',NULL),
 ('other','two',NULL,'INCOMING','GELEN_FATURA','REVIEW_REQUIRED',NULL),
 ('deleted','one','2026-12-06','INCOMING','GELEN_FATURA','REVIEW_REQUIRED',NULL);`);
 const cases=[["ALL",5],["INCOMING_INVOICE",2],["OUTGOING_INVOICE",1],["INCOMING_DISPATCH",1],["OUTGOING_DISPATCH",1]] as const;
 for(const [key,n] of cases){
  const family=poolDocumentFamily(key);assert.ok(family);
  const base="FROM accounting_documents d WHERE d.main_company_slug=? AND d.deleted_at IS NULL AND "+family.sql;
  assert.equal(db.prepare("SELECT COUNT(*) n "+base).get("one")?.n,n);
 }
 const incoming=poolDocumentFamily("INCOMING_INVOICE")!;
 assert.deepEqual(db.prepare("SELECT d.id FROM accounting_documents d WHERE d.main_company_slug=? AND d.deleted_at IS NULL AND "+incoming.sql+" AND d.status='REVIEW_REQUIRED' ORDER BY d.id LIMIT 50").all("one").map(r=>r.id),["i2"]);
 const stats=db.prepare(poolFamilyStatsSql).get("one");
 assert.equal(stats?.total,5);assert.equal(stats?.incomingInvoices,2);assert.equal(stats?.outgoingInvoices,1);assert.equal(stats?.incomingDispatches,1);assert.equal(stats?.outgoingDispatches,1);assert.equal(stats?.posted,2);assert.equal(stats?.financialPosted,2);
 assert.equal(db.prepare(poolFamilyStatsSql).get("missing")?.incomingDispatches,0);
 }finally{db.close()}
});
test("unknown or malicious family rejected rather than silently expanding scope",()=>{
 assert.equal(poolDocumentFamily(undefined)?.key,"ALL");assert.equal(poolDocumentFamily("INCOMING_INVOICE' OR 1=1"),null);assert.equal(poolDocumentFamily("HISTORY"),null);
});

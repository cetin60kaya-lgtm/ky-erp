import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {invalidActiveInvoiceSql,invoiceReservationViewSql,projectInvoiceReservations} from "./e-belge-invoice-reservation-view.ts";
test("reservation view groups whole document once and isolates tenant, kind and cancelled drafts",()=>{
 const db=new DatabaseSync(":memory:");
 try{
  db.exec("CREATE TABLE accounting_document_drafts(id TEXT,main_company_slug TEXT,kind TEXT,state TEXT,payload TEXT)");
  const put=db.prepare("INSERT INTO accounting_document_drafts VALUES(?,?,?,?,?)");
  const payload=JSON.stringify({lines:[{sourceDocumentId:"d"},{sourceDocumentId:"d"}]});
  put.run("a","tenant","INVOICE","DRAFT",payload);put.run("b","other","INVOICE","CHECKED",payload);
  put.run("c","tenant","DISPATCH","DRAFT",payload);put.run("e","tenant","INVOICE","CANCELLED",payload);
  const read=()=>projectInvoiceReservations(["d","free"],db.prepare(invoiceReservationViewSql).all("tenant",'["d","free"]') as {documentId:string;owners:number}[]);
  assert.equal(db.prepare(invalidActiveInvoiceSql).get("tenant"),undefined);
  assert.equal(read().get("d"),"RESERVED");assert.equal(read().get("free"),"AVAILABLE");
  put.run("f","tenant","INVOICE","CHECKED",payload);assert.equal(read().get("d"),"REVIEW_REQUIRED");
  put.run("g","tenant","INVOICE","DRAFT","broken");assert.equal(db.prepare(invalidActiveInvoiceSql).get("tenant")?.bad,1);
 }finally{db.close()}
});
test("invalid grouped results are rejected instead of exposing a new invoice action",()=>{
 assert.throws(()=>projectInvoiceReservations(["d"],[{documentId:"other",owners:1}]));
 assert.throws(()=>projectInvoiceReservations(["d"],[{documentId:"d",owners:0}]));
 assert.throws(()=>projectInvoiceReservations(["d"],[{documentId:"d",owners:1},{documentId:"d",owners:1}]));
});

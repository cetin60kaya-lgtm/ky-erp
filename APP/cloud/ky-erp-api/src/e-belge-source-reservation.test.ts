import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {sourceReservationGuard,sourceLookupSql,sourceBrowseSql,incomingSourceBrowseSql,billedOutgoingSourceSql} from "./e-belge-source-reservation.ts";
import {normalizeDraft} from "./e-belge-draft-core.ts";
import {officialSourceAtomicGuard,type OfficialSourceProof} from "./isnet-official-source-proof.ts";
function fixture(){
 const db=new DatabaseSync(":memory:");
 db.exec(`CREATE TABLE accounting_documents(id TEXT,main_company_slug TEXT,party_company_id TEXT,document_no TEXT,direction TEXT,document_type TEXT,deleted_at TEXT,record_scope TEXT,xml_file_asset_id TEXT,raw_metadata TEXT,status TEXT);
 CREATE TABLE accounting_document_lines(id TEXT,main_company_slug TEXT,document_id TEXT,line_no INTEGER,description TEXT,unit_code TEXT,quantity REAL);
 CREATE TABLE accounting_document_relations(main_company_slug TEXT,document_id TEXT,related_document_id TEXT,relation_type TEXT);
 CREATE TABLE accounting_document_drafts(id TEXT,main_company_slug TEXT,kind TEXT,state TEXT,payload TEXT,PRIMARY KEY(main_company_slug,id));
 INSERT INTO accounting_documents VALUES ('d1','a','p','N1','OUTGOING','GIDEN_IRSALIYE',NULL,'OFFICIAL','xml','{"ublVerified":true}','POSTED'),('d2','a','p','N2','OUTGOING','GIDEN_IRSALIYE',NULL,'OFFICIAL','xml','{"ublVerified":true}','POSTED'),('foreign','b','p','N1','OUTGOING','GIDEN_IRSALIYE',NULL,'OFFICIAL','xml','{"ublVerified":true}','POSTED');
 INSERT INTO accounting_document_lines VALUES ('l1','a','d1',1,'Print','C62',10),('l2','a','d2',1,'Print','C62',5),('l1','b','foreign',1,'Print','C62',10);`);
 db.exec("ALTER TABLE accounting_documents ADD COLUMN uuid TEXT; ALTER TABLE accounting_document_drafts ADD COLUMN version INTEGER DEFAULT 1; ALTER TABLE accounting_document_drafts ADD COLUMN party_company_id TEXT DEFAULT 'p'; CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,data TEXT);");
 return db;
}
const line=(quantity:string,sourceDocumentId="d1",sourceLineId="l1")=>({description:"Print",unit:"C62",quantity,price:"2",vatRate:"20",sourceDocumentId,sourceLineId});
const payload=(...lines:ReturnType<typeof line>[])=>normalizeDraft({issueDate:"2026-11-27",partyId:"p",scenario:"TICARIFATURA",lines},"INVOICE");
function insert(db:DatabaseSync,id:string,data:ReturnType<typeof payload>,tenant="a",party="p"){
 const json=JSON.stringify(data),g=sourceReservationGuard(tenant,id,party,json);
 return Number(db.prepare("INSERT INTO accounting_document_drafts(id,main_company_slug,kind,state,payload) SELECT ?,?,'INVOICE','DRAFT',? WHERE 1=1"+g.sql+" ON CONFLICT(main_company_slug,id) DO NOTHING").run(id,tenant,json,...g.args).changes);
}
test("own dispatch reserved at document level, different source still selectable; cancellation releases",()=>{
 const db=fixture();try{
 assert.equal(insert(db,"one",payload(line("6"))),1);
 assert.equal(insert(db,"two",payload(line("4"),line("2","d2","l2"))),0);
 assert.equal(insert(db,"two",payload(line("2","d2","l2"))),1);
 assert.equal(insert(db,"three",payload(line("0.001"))),0);
 const found=db.prepare(sourceLookupSql).get("a","p","N1");assert.equal(found?.reservedMilli,6000);assert.equal(found?.invoiceDraftReserved,1);
 db.prepare("UPDATE accounting_document_drafts SET state='CANCELLED' WHERE id='one'").run();
 assert.equal(insert(db,"three",payload(line("10"))),1);
 }finally{db.close();}
});
test("source identity, party, tenant and existing official relation fail closed",()=>{
 const db=fixture();try{
 assert.equal(insert(db,"bad",payload(line("1","foreign","l1"))),0);
 assert.equal(insert(db,"bad",payload(line("1")),"a","other"),0);
 assert.equal(insert(db,"bad",payload({...line("1"),description:"Other"})),0);
 assert.equal(insert(db,"bad",payload({...line("1"),unit:"KGM"})),0);
 db.exec("INSERT INTO accounting_documents(id,main_company_slug,party_company_id,document_no,direction,document_type,deleted_at,record_scope,xml_file_asset_id,raw_metadata,status) VALUES ('i','a','p','INV','OUTGOING','GIDEN_FATURA',NULL,'OFFICIAL','xml','{}','POSTED'); INSERT INTO accounting_document_relations VALUES ('a','i','d1','INVOICE_OF');");
 assert.equal(insert(db,"bad",payload(line("1"))),0);
 }finally{db.close();}
});
test("source normalization rejects duplicates and does not imply external acceptance",()=>{
 assert.throws(()=>payload(line("1"),line("1")));
 assert.throws(()=>payload({...line("1"),sourceDocumentId:""}));
 assert.match(payload(line("1")).warnings.join(" "),/mutabakat/);
});
test("update uses same guard and excludes its own reservation",()=>{
 const db=fixture();try{
 assert.equal(insert(db,"one",payload(line("6"))),1);
 assert.equal(insert(db,"two",payload(line("4"))),0);
 for(const [qty,expected] of [["6",1],["11",0],["5",1]] as const){
 const j=JSON.stringify(payload(line(qty))),g=sourceReservationGuard("a","one","p",j);
 assert.equal(Number(db.prepare("UPDATE accounting_document_drafts SET payload=? WHERE main_company_slug='a' AND id='one'"+g.sql).run(j,...g.args).changes),expected);
 }
 }finally{db.close();}
});

test("source browse is tenant and customer scoped; direct ID resolves only that dispatch",()=>{const db=fixture();try{db.exec("ALTER TABLE accounting_documents ADD COLUMN issue_date TEXT");const q=db.prepare(sourceBrowseSql);assert.equal(q.all("a","p","","","","",101,0).length,2);assert.equal(q.all("b","p","","","","",101,0).length,1);assert.equal(q.all("a","other","","","","",101,0).length,0);assert.equal(q.all("a","p","","","d2","d2",201,0).length,1);assert.equal(q.all("a","p","","","foreign","foreign",201,0).length,0);}finally{db.close()}});

test("incoming customer dispatch has independent atomic reservation and cancellation",()=>{const db=fixture();try{
 db.exec(`ALTER TABLE accounting_documents ADD COLUMN issue_date TEXT;
 CREATE TABLE companies(id TEXT,main_company_slug TEXT,deleted_at TEXT,is_active INTEGER,company_type TEXT,type TEXT);
 INSERT INTO companies VALUES('p','a',NULL,1,'CUSTOMER','CUSTOMER');
 INSERT INTO accounting_documents(id,main_company_slug,party_company_id,document_no,direction,document_type,record_scope,xml_file_asset_id,raw_metadata,status) VALUES('in','a','p','IN','INCOMING','GELEN_IRSALIYE','OFFICIAL','xml','{"ublVerified":true}','POSTED');
 INSERT INTO accounting_document_lines VALUES('inl','a','in',1,'Print','C62',10);`);
 const data=(qty:string,doc="in",lineId="inl")=>normalizeDraft({issueDate:"2026-12-07",partyId:"p",scenario:"TEMELIRSALIYE",dispatchDate:"2026-12-07",dispatchTime:"10:00",deliveryAddress:"Test address",driver:"Test driver",plate:"TEST",lines:[{...line(qty,doc,lineId)}]},"DISPATCH");
 const save=(id:string,qty:string,doc="in",lineId="inl")=>{const j=JSON.stringify(data(qty,doc,lineId)),g=sourceReservationGuard("a",id,"p",j,"DISPATCH");return Number(db.prepare("INSERT INTO accounting_document_drafts(id,main_company_slug,kind,state,payload) SELECT ?,?,'DISPATCH','DRAFT',? WHERE 1=1"+g.sql).run(id,"a",j,...g.args).changes)};
 assert.equal(save("one","6"),1);assert.equal(save("bad","5"),0);assert.equal(save("two","4"),1);
 assert.equal(save("wrong","1","d1","l1"),0);
 const q=db.prepare(incomingSourceBrowseSql);assert.equal(q.get("a","p","","","in","in",201,0)?.reservedMilli,10000);
 db.exec("UPDATE accounting_document_drafts SET state='CANCELLED' WHERE id='one'");assert.equal(save("three","6"),1);
 db.exec("UPDATE accounting_document_drafts SET state='CANCELLED' WHERE id='three'; UPDATE companies SET company_type='SUPPLIER'");assert.equal(save("supplier","1"),0);
 db.exec("UPDATE companies SET company_type='CUSTOMER'; INSERT INTO accounting_document_relations VALUES('a','in','d1','DISPATCH_OF')");assert.equal(save("related","1"),0);assert.equal(q.all("a","p","","","in","in",201,0).length,0);
 assert.equal(insert(db,"invoice",payload(line("1","in","inl"))),0);
 }finally{db.close()}});

test("5000 incoming -> 4000 outgoing official -> 1000 remaining; own outgoing invoice cannot be repeated",()=>{
 const db=fixture();try{
 db.exec("ALTER TABLE accounting_documents ADD COLUMN issue_date TEXT; CREATE TABLE companies(id TEXT,main_company_slug TEXT,deleted_at TEXT,is_active INTEGER,company_type TEXT,type TEXT); INSERT INTO companies VALUES('p','a',NULL,1,'CUSTOMER','CUSTOMER');");
 db.prepare("INSERT INTO accounting_documents(id,main_company_slug,party_company_id,document_no,direction,document_type,record_scope,xml_file_asset_id,raw_metadata,status) VALUES('in','a','p','IN','INCOMING','GELEN_IRSALIYE','OFFICIAL','xml','{\"ublVerified\":true}','POSTED')").run();
 db.exec("INSERT INTO accounting_document_lines VALUES('inl','a','in',1,'Print','C62',5000); UPDATE accounting_documents SET uuid='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' WHERE id='d1'; UPDATE accounting_document_lines SET quantity=4000 WHERE main_company_slug='a' AND id='l1';");
 const save=(id:string,qty:string)=>{const j=JSON.stringify(normalizeDraft({issueDate:"2026-12-09",partyId:"p",scenario:"TEMELIRSALIYE",dispatchDate:"2026-12-09",dispatchTime:"10:00",deliveryAddress:"Test",driver:"Test driver",plate:"TEST",lines:[line(qty,"in","inl")]},"DISPATCH"));const g=sourceReservationGuard("a",id,"p",j,"DISPATCH");return Number(db.prepare("INSERT INTO accounting_document_drafts(id,main_company_slug,kind,state,payload) SELECT ?,?,'DISPATCH','DRAFT',? WHERE 1=1"+g.sql).run(id,"a",j,...g.args).changes)};
 assert.equal(save("first","4000"),1);
 assert.equal(save("excess","1001"),0);
 db.exec("UPDATE accounting_document_drafts SET state='CHECKED' WHERE id='first'; INSERT INTO accounting_document_relations VALUES('a','d1','in','DISPATCH_OF');");
 const browse=db.prepare(incomingSourceBrowseSql);
 assert.equal(browse.all("a","p","","","in","in",201,0).length,0);
 const proof={draftId:"first",environment:"PROD",kind:"E_IRSALIYE",status:"PROVIDER_ACCEPTED",version:"1",providerEttn:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",documentNo:"N1",reconcile:{provider1300Reported:true,xmlVerified:true,canonicalIntake:true,documentId:"d1"}};
 db.prepare("INSERT INTO json_store VALUES('proof','ISNET_PROD_SEND_CLAIM_V1','a',?)").run(JSON.stringify(proof));
 assert.equal(browse.get("a","p","","","in","in",201,0)?.reservedMilli,4000000);
 assert.equal(save("second","1000"),1);assert.equal(save("excess2","1"),0);
 assert.equal(insert(db,"own-invoice",payload(line("4000"))),1);
 assert.equal(insert(db,"duplicate-invoice",payload(line("1"))),0);
 db.exec("INSERT INTO accounting_documents(id,main_company_slug,party_company_id,document_no,direction,document_type,record_scope,xml_file_asset_id,raw_metadata,status) VALUES('i','a','p','INV','OUTGOING','GIDEN_FATURA','OFFICIAL','xml','{}','POSTED'); INSERT INTO accounting_document_relations VALUES('a','i','d1','INVOICE_OF');");
 assert.equal(db.prepare(billedOutgoingSourceSql).get("a","p","","","d1","d1")?.invoiceNo,"INV");
 assert.equal(insert(db,"duplicate-official",payload(line("1"))),0);
 assert.equal(browse.get("a","p","","","in","in",201,0)?.reservedMilli,5000000);
 }finally{db.close();}
});

test("official source snapshot rejects changed source XML pointer, document identity, line quantity and new invoice owner",()=>{
 const db=fixture();try{
  db.exec("ALTER TABLE accounting_documents ADD COLUMN issue_date TEXT; UPDATE accounting_documents SET uuid='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',issue_date='2026-11-26' WHERE main_company_slug='a' AND id='d1';");
  const stored=JSON.stringify(payload(line("10")));
  assert.equal(insert(db,"one",payload(line("10"))),1);
  const proof:OfficialSourceProof=[{sourceDocumentId:"d1",sourceAssetId:"xml",documentNo:"N1",issueDate:"2026-11-26",ettn:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",xmlSha256:"a".repeat(64),allocations:[{lineIndex:0,sourceDocumentId:"d1",sourceLineId:"l1",sourceUblLineId:"7",unit:"C62",quantity:"10.000"}],canonicalLines:[{id:"l1",lineNo:1,description:"Print",unit:"C62",quantityMilli:10000}]}];
  const g=officialSourceAtomicGuard("a","one","INVOICE",stored,proof);
  const ok=()=>Boolean(db.prepare("SELECT 1 AS ok WHERE 1=1"+g.sql).get(...g.args));
  assert.equal(ok(),true);
  for(const [change,restore] of [
   ["UPDATE accounting_documents SET xml_file_asset_id='changed' WHERE id='d1'","UPDATE accounting_documents SET xml_file_asset_id='xml' WHERE id='d1'"],
   ["UPDATE accounting_documents SET document_no='changed' WHERE id='d1'","UPDATE accounting_documents SET document_no='N1' WHERE id='d1'"],
   ["UPDATE accounting_document_lines SET quantity=11 WHERE document_id='d1'","UPDATE accounting_document_lines SET quantity=10 WHERE document_id='d1'"],
   ["UPDATE accounting_document_lines SET line_no=2 WHERE document_id='d1'","UPDATE accounting_document_lines SET line_no=1 WHERE document_id='d1'"],
   ["INSERT INTO accounting_document_lines VALUES('extra','a','d1',2,'Print','C62',1)","DELETE FROM accounting_document_lines WHERE id='extra'"],
  ]){db.exec(change!);assert.equal(ok(),false);db.exec(restore!);assert.equal(ok(),true)}
  db.prepare("INSERT INTO accounting_document_drafts(id,main_company_slug,kind,state,payload) VALUES('other','a','INVOICE','CHECKED',?)").run(stored);
  assert.equal(ok(),false);
  assert.throws(()=>officialSourceAtomicGuard("a","one","INVOICE",stored,[]),/PROOF_REQUIRED/);
  assert.throws(()=>officialSourceAtomicGuard("a","one","INVOICE",stored,[{...proof[0]!,allocations:[{...proof[0]!.allocations[0]!,quantity:"9.000"}]}]),/PROOF_CHANGED/);
 }finally{db.close()}
});

test("exact source browse exposes missing invalid canonical lines rather than implying full transfer",()=>{
 const db=fixture();try{
  db.exec("ALTER TABLE accounting_documents ADD COLUMN issue_date TEXT");
  const q=db.prepare(sourceBrowseSql);
  assert.equal(q.get("a","p","","","d1","d1",201,0)?.sourceLineCount,1);
  db.exec("INSERT INTO accounting_document_lines VALUES('invalid','a','d1',2,'Print','C62',0)");
  const lines=q.all("a","p","","","d1","d1",201,0);
  assert.equal(lines.length,1);assert.equal(lines[0]?.sourceLineCount,2);
  db.exec("INSERT INTO accounting_document_lines VALUES('foreign-extra','b','d1',2,'Print','C62',2)");
  assert.equal(q.get("a","p","","","d1","d1",201,0)?.sourceLineCount,2);
 }finally{db.close()}
});

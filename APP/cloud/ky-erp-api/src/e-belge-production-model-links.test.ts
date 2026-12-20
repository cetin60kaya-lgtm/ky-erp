import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {applyProductionModelLinks,readProductionModelLinkReceipt,productionModelLinkPreview,validProductionModelDateRange,indexProductionModels,classifyProductionModelLine,suggestProductionModels} from "./e-belge-production-model-links.ts";

function fixture(){
 const s=new DatabaseSync(":memory:");
 s.exec(`
 CREATE TABLE accounting_documents(id,main_company_slug,party_company_id,party_tax_no,party_name,document_no,issue_date,direction,document_type,status,raw_metadata,xml_file_asset_id,updated_at,record_scope,duplicate_of_id,deleted_at);
 CREATE TABLE accounting_document_lines(id,main_company_slug,document_id,updated_at,raw_metadata,description,product_code,supplier_product_code,quantity,unit_code,product_id);
 CREATE TABLE companies(id,main_company_slug,deleted_at,is_active,company_type,type,tax_no);
 CREATE TABLE model_records(id,main_company_slug,company_id,customer_id,deleted_at,status,model_name,model_code,order_no);
 CREATE TABLE accounting_document_model_links(id PRIMARY KEY,main_company_slug,document_id,document_line_id,model_id,created_at);
 CREATE TABLE accounting_document_issues(main_company_slug,document_id,is_resolved,issue_code,severity,field_name);
 CREATE TABLE file_hub_relations(main_company_slug,entity_type,entity_id,relation_type,file_asset_id);
 CREATE TABLE file_hub_assets(id,main_company_slug,extension,status);
 CREATE TABLE activity_logs(id PRIMARY KEY,main_company_slug,module,entity_type,entity_id,action,action_type,description,old_value,new_value,after_data,actor,created_at);
 INSERT INTO companies VALUES('firm','tenant',NULL,1,'CUSTOMER','CUSTOMER','1234567890');
 INSERT INTO model_records VALUES('1','tenant','firm',NULL,NULL,'NEW_ARRIVAL','BUNELLA','C-1','PO-1'),('2','tenant','firm',NULL,NULL,'ACTIVE','SEVGI','C-2','PO-2'),('x','other','firm',NULL,NULL,'ACTIVE','SEVGI','C-2','PO-2'),('arch','tenant','firm',NULL,NULL,'ARCHIVE','SEVGI','C-2','PO-2');
 INSERT INTO accounting_documents VALUES('doc','tenant','firm','1234567890','Taha','20260001','2026-12-20','INCOMING','GELEN_IRSALIYE','REVIEW_REQUIRED','{"ublVerified":true}','xml','d1','OFFICIAL',NULL,NULL);
 INSERT INTO file_hub_relations VALUES('tenant','DOCUMENT','doc','XML','xml');
 INSERT INTO file_hub_assets VALUES('xml','tenant','xml','AVAILABLE');
 INSERT INTO accounting_document_lines VALUES('l1','tenant','doc','l1-v1','{"itemName":"BUNELLA","orderNo":"PO-1"}','BUNELLA','C-1',NULL,4,'C62',NULL);
 INSERT INTO accounting_document_lines VALUES('l2','tenant','doc','l2-v1','{"itemName":"SEVGI","orderNo":"PO-2"}','SEVGI',NULL,NULL,4,'C62',NULL);
 INSERT INTO accounting_document_lines VALUES('l3','tenant','doc','l3-v1','{"itemName":"BUNELLA"}','BUNELLA',NULL,NULL,4,'C62',NULL);
 INSERT INTO accounting_document_lines VALUES('l4','tenant','doc','l4-v1','{}','SEVGI','C-2',NULL,4,'NIU',NULL);
 `);
 const db={
  prepare(sql:string){let args:any[]=[];return {bind(...v:any[]){args=v;return this},sql,query:()=>s.prepare(sql).all(...args),run:()=>s.prepare(sql).run(...args),async all(){return {results:this.query()}},async first(){return this.query()[0]||null}}},
  async batch(queries:any[]){s.exec("BEGIN");try{const r=queries.map(q=>{if(q.sql.startsWith("SELECT"))q.query();else q.run();return {success:true};});s.exec("COMMIT");return r;}catch(e){s.exec("ROLLBACK");throw e;}}
 };
 return {s,db:db as unknown as D1Database};
}
const preview=(db:D1Database,tenant="tenant")=>productionModelLinkPreview(db,tenant,"2026-12-01","2026-12-22");
test("exact code, independently corroborated name, and manual-only suggestion are distinct",async()=>{
 const {s,db}=fixture();try{
  const a=await preview(db);
  assert.deepEqual(a.data.ready.map(x=>[x.lineId,x.modelId,x.basis]),[["l1","1","EXACT_MODEL_CODE"],["l2","2","EXACT_MODEL_NAME_AND_PO"]]);
  assert.deepEqual(a.data.review.map(x=>[x.lineId,x.reason,x.suggestions?.[0]?.confidence||0]),[["l3","SOURCE_MODEL_EVIDENCE_REQUIRED",90],["l4","UNIT_OR_QUANTITY",90]]);
  assert.equal(a.data.alreadyLinked,0);assert.equal((await preview(db,"other")).data.total,0);
  assert.equal(s.prepare("SELECT count(*) n FROM accounting_document_model_links").get()?.n,0);
 }finally{s.close();}
});
test("bulk link and actor audit commit atomically, raw/qty unchanged; stale preview never repeats",async()=>{
 const {s,db}=fixture();try{
  const a=await preview(db),old=s.prepare("SELECT * FROM accounting_document_lines ORDER BY id").all();
  assert.equal(await applyProductionModelLinks(db,"tenant","operator",a.planned),2);
  const b=await preview(db);assert.equal(b.data.ready.length,0);assert.equal(b.data.linked.length,2);assert.notEqual(a.data.token,b.data.token);
  await assert.rejects(applyProductionModelLinks(db,"tenant","operator",a.planned));
  assert.equal(s.prepare("SELECT count(*) n FROM activity_logs WHERE actor='operator'").get()?.n,2);
  assert.deepEqual(s.prepare("SELECT * FROM accounting_document_lines ORDER BY id").all(),old);
 }finally{s.close();}
});
test("second row race rolls first write and audit back",async()=>{
 const {s,db}=fixture();try{
  const a=await preview(db);s.exec("UPDATE accounting_document_lines SET quantity=5 WHERE id='l2'");
  await assert.rejects(applyProductionModelLinks(db,"tenant","operator",a.planned));
  assert.equal(s.prepare("SELECT count(*) n FROM accounting_document_model_links").get()?.n,0);assert.equal(s.prepare("SELECT count(*) n FROM activity_logs").get()?.n,0);
 }finally{s.close();}
});
test("new same-firm duplicate after preview aborts whole batch; canonical XML required",async()=>{
 const {s,db}=fixture();try{
  const a=await preview(db);s.exec("INSERT INTO model_records VALUES('collision','tenant','firm',NULL,NULL,'ACTIVE','SEVGI','C-2','PO-2')");
  await assert.rejects(applyProductionModelLinks(db,"tenant","operator",a.planned));assert.equal((await preview(db)).data.ready.length,1);
  s.exec("DELETE FROM file_hub_relations");
  assert.equal((await preview(db)).data.ready.length,0);
 }finally{s.close();}
});
test("party VKN, stock, different PO and direction cannot bypass guard",async()=>{
 const {s,db}=fixture();try{
  s.exec(`UPDATE accounting_document_lines SET raw_metadata='{"itemName":"BUNELLA","orderNo":"OTHER"}' WHERE id='l1';UPDATE accounting_document_lines SET raw_metadata='{"itemName":"SEVGI","orderNo":"PO-2","routingType":"STOCK"}' WHERE id='l2'`);
  assert.deepEqual((await preview(db)).data.review.slice(0,2).map(x=>x.reason),["ORDER_CONFLICT","ROUTING_OR_STOCK"]);
  s.exec("UPDATE accounting_documents SET party_tax_no='1234567891'");
  assert.ok((await preview(db)).data.review.every(x=>x.reason==="SOURCE_UNVERIFIED"));
  s.exec("UPDATE accounting_documents SET direction='OUTGOING'");
  assert.equal((await preview(db)).data.total,0);
 }finally{s.close();}
});
test("date boundaries and preview-only contextual suggestions are strict",()=>{
 assert.equal(validProductionModelDateRange("2026-12-01","2026-12-20"),true);
 assert.equal(validProductionModelDateRange("2026-02-30","2026-12-20"),false);
 assert.equal(validProductionModelDateRange("2026-12-01","2026-03-01"),false);
 const idx=indexProductionModels([{id:"1",firm:"f",model_name:"SEVGI",model_code:"SG56"}]);
 const row={party_company_id:"f",line_raw:'{"itemName":"SEVGI F-1"}',doc_raw:'{"ublVerified":true}',tax_ok:1,xml_ok:1,record_scope:"OFFICIAL",unit_code:"C62",quantity:1};
 assert.equal(suggestProductionModels(row,idx)[0]?.confidence,85);
 assert.equal(classifyProductionModelLine(row,idx).model,undefined);
});


test("indexed XML product code regression for SEVGİ and FADEM; appearance alone only suggests",()=>{
 const idx=indexProductionModels([{id:"sevgi",firm:"taha",model_name:"SEVGİ",model_code:"1009876571"},{id:"fadem",firm:"taha",model_name:"FADEM",model_code:"1009876572"}]);
 const row={party_company_id:"taha",doc_raw:'{"ublVerified":true}',tax_ok:1,xml_ok:1,record_scope:"OFFICIAL",unit_code:"C62",quantity:12};
 assert.equal(classifyProductionModelLine({...row,line_raw:'{"itemName":"SEVGİ 1009876571"}'},idx).model?.id,"sevgi");
 assert.equal(classifyProductionModelLine({...row,line_raw:'{"itemName":"FADEM 1009876572"}'},idx).model?.id,"fadem");
 assert.equal(classifyProductionModelLine({...row,line_raw:'{"itemName":"SEVGİ 1009876571 1009876572"}'},idx).reason,"MULTIPLE_MODELS");
 assert.equal(classifyProductionModelLine({...row,line_raw:'{"itemName":"SEVGİ 1009876571"}',unit_code:"NIU"},idx).reason,"UNIT_OR_QUANTITY");
 assert.equal(classifyProductionModelLine({...row,description:"SEVGİ 1009876571",line_raw:'{}'},idx).reason,"MODEL_NOT_FOUND");
});

test("batch receipt is bounded and idempotent across actor and tenant boundaries",async()=>{
 const {s,db}=fixture();try{
  const a=await preview(db);
  assert.equal(await applyProductionModelLinks(db,"tenant","operator",a.planned,a.data.token),a.data.ready.length);
  assert.equal(await readProductionModelLinkReceipt(db,"tenant","operator",a.data.token),2);
  assert.equal(await readProductionModelLinkReceipt(db,"tenant","different",a.data.token),null);
  assert.equal(await readProductionModelLinkReceipt(db,"other","operator",a.data.token),null);
  assert.equal(s.prepare("SELECT count(*) n FROM accounting_document_model_links").get()?.n,2);
 }finally{s.close();}
});

function dispatchFixture(){
 const f=fixture();
 const notes=JSON.stringify({itemName:"B-FLEO BOXER",routingType:"EXPENSE"});
 const allocation={dispatchId:"out",dispatchLineId:"out-line",dispatchNo:"DDM-1",quantity:1200,lotSource:"NONE",lotNo:""};
 f.s.exec(`INSERT INTO accounting_documents VALUES('out','tenant','firm','1234567890','Taha','DDM-1','2026-12-20','OUTGOING','GIDEN_IRSALIYE','POSTED','{"ublVerified":true}','out-xml','d1','OFFICIAL',NULL,NULL),('inv','tenant','firm','1234567890','Taha','HKN-1','2026-12-20','OUTGOING','GIDEN_FATURA','POSTED','{"ublVerified":true}','inv-xml','d1','OFFICIAL',NULL,NULL);
 INSERT INTO file_hub_relations VALUES('tenant','DOCUMENT','out','XML','out-xml'),('tenant','DOCUMENT','inv','XML','inv-xml');
 INSERT INTO file_hub_assets VALUES('out-xml','tenant','XML','AVAILABLE'),('inv-xml','tenant','XML','AVAILABLE');
 INSERT INTO model_records VALUES('fle','tenant','firm','firm',NULL,'ACTIVE','B-FLEO','B-FLEO',NULL);
 INSERT INTO accounting_document_model_links VALUES('source-link','tenant','out','out-line','fle','now');
 `);
 const line=f.s.prepare("INSERT INTO accounting_document_lines VALUES(?,?,?,?,?,?,?,?,?,?,?)");
 line.run("out-line","tenant","out","s1",notes,"B-FLEO BOXER",null,null,1200,"NIU",null);
 line.run("inv-line","tenant","inv","v1",JSON.stringify({...JSON.parse(notes),lotAllocations:[allocation]}),"B-FLEO BOXER",null,null,1200,"NIU",null);
 return {...f,allocation};
}
test("linked dispatch proves exact NIU model without treating NIU as physical piece counts",async()=>{
 const {s,db}=dispatchFixture();try{
  const a=await preview(db),r=a.data.ready.find(x=>x.lineId==="inv-line");
  assert.deepEqual([r?.basis,r?.modelId,r?.dispatchDocuments],["EXACT_LINKED_DISPATCH","fle",["DDM-1"]]);
  const old=s.prepare("SELECT * FROM accounting_document_lines").all();
  assert.equal(await applyProductionModelLinks(db,"tenant","operator",a.planned,a.data.token),3);
  assert.deepEqual(s.prepare("SELECT * FROM accounting_document_lines").all(),old);
  assert.equal(s.prepare("SELECT model_id FROM accounting_document_model_links WHERE document_line_id='inv-line'").get()?.model_id,"fle");
  const audit=s.prepare("SELECT after_data FROM activity_logs WHERE entity_id='inv-line'").get();
  assert.deepEqual(JSON.parse(String(audit?.after_data)).dispatchSources,[{documentId:"out",lineId:"out-line",documentNo:"DDM-1"}]);
 }finally{s.close()}
});
test("linked dispatch rejects lot text, mixed/duplicate pointers, wrong firm, wrong line, differing XML and quantity",async()=>{
 const cases=[
  {allocation:{lotNo:"CHEM01"}},{allocation:{lotSource:"XML"}},{allocation:{quantity:1199}},
  {allocation:{dispatchLineId:"not-found"}},{allocation:{dispatchNo:"different"}},
  {sql:"UPDATE accounting_documents SET party_tax_no='3333333333' WHERE id='out'"},
  {sql:"UPDATE accounting_documents SET party_company_id='other' WHERE id='out'"},
  {sql:"UPDATE accounting_document_lines SET quantity=1201 WHERE id='out-line'"},
  {sql:"UPDATE accounting_document_lines SET unit_code='C62' WHERE id='out-line'"},
  {sql:"UPDATE accounting_document_lines SET description='B-ANOTHER BOXER' WHERE id='out-line'"},
  {sql:"UPDATE accounting_document_model_links SET document_line_id=NULL WHERE id='source-link'"},
  {sql:"INSERT INTO accounting_document_model_links VALUES('conflict','tenant','out','out-line','2','now')"},
  {sql:"UPDATE model_records SET status='ARCHIVE' WHERE id='fle'"},
  {sql:"DELETE FROM file_hub_relations WHERE entity_id='out'"},
  {duplicate:true}
 ];
 for(const c of cases){
  const {s,db,allocation}=dispatchFixture();try{
   if(c.sql)s.exec(c.sql);
   if(c.allocation||c.duplicate){const rows=c.duplicate?[allocation,allocation]:[{...allocation,...c.allocation}];s.prepare("UPDATE accounting_document_lines SET raw_metadata=? WHERE id='inv-line'").run(JSON.stringify({itemName:"B-FLEO BOXER",lotAllocations:rows}));}
   assert.equal((await preview(db)).data.ready.some(x=>x.lineId==="inv-line"),false,JSON.stringify(c));
  }finally{s.close()}
 }
});
test("dispatch source change or link race rolls back all other prepared rows",async()=>{
 for(const sql of ["UPDATE accounting_document_lines SET quantity=1 WHERE id='out-line'","UPDATE accounting_document_model_links SET model_id='2' WHERE id='source-link'","DELETE FROM file_hub_relations WHERE entity_id='out'"]){
  const {s,db}=dispatchFixture();try{
   const a=await preview(db);assert.equal(a.planned.length,3);s.exec(sql);
   await assert.rejects(applyProductionModelLinks(db,"tenant","operator",a.planned,a.data.token));
   assert.equal(s.prepare("SELECT count(*) n FROM activity_logs").get()?.n,0);
   assert.equal(s.prepare("SELECT count(*) n FROM accounting_document_model_links").get()?.n,1);
  }finally{s.close()}
 }
});

test("explicit immutable Item/Name model-code plus PO identifies an official NIU dispatch, not quantities",async()=>{
 const {s,db}=dispatchFixture();try{
  s.exec(`DELETE FROM accounting_document_model_links WHERE id='source-link';
   UPDATE model_records SET model_name='DIO',model_code='DIO',order_no=NULL WHERE id='fle';
   UPDATE accounting_document_lines SET description='DİO PO :1417660 MAVİ-YEŞİL 10Y-11Y',raw_metadata='{"itemName":"DİO PO :1417660 MAVİ-YEŞİL 10Y-11Y"}',product_code=NULL,supplier_product_code=NULL WHERE id='out-line';
   UPDATE accounting_document_lines SET description='DİO PO :1417660 MAVİ-YEŞİL 10Y-11Y',raw_metadata=json_set(raw_metadata,'$.itemName','DİO PO :1417660 MAVİ-YEŞİL 10Y-11Y') WHERE id='inv-line';`);
  const matching=await preview(db);
  const accepted=matching.data.ready.find(v=>v.lineId==="out-line");
  assert.equal(accepted?.modelId,"fle");assert.equal(accepted?.basis,"EXACT_XML_ITEM_MODEL_CODE_PO");
  const prior=s.prepare("SELECT description,raw_metadata,quantity,unit_code FROM accounting_document_lines WHERE id='out-line'").get();
  await applyProductionModelLinks(db,"tenant","operator",matching.planned.filter(x=>x.lineId==="out-line"));
  assert.deepEqual(s.prepare("SELECT description,raw_metadata,quantity,unit_code FROM accounting_document_lines WHERE id='out-line'").get(),prior);
  const after=await preview(db);assert.equal(after.data.ready.find(x=>x.lineId==="inv-line")?.basis,"EXACT_LINKED_DISPATCH");
 }finally{s.close();}
});
test("explicit XML model code, same firm, one PO and exact original text all remain necessary",()=>{
 const model={id:"dio",firm:"firm",model_name:"DIO",model_code:"DIO",order_no:null};
 const row={party_company_id:"firm",tax_ok:1,xml_ok:1,doc_raw:'{"ublVerified":true}',record_scope:"OFFICIAL",direction:"OUTGOING",document_type:"GIDEN_IRSALIYE",unit_code:"NIU",quantity:5,status:"INGESTED",description:"DİO PO: 1417660 MAVI",line_raw:'{"itemName":"DİO PO: 1417660 MAVI"}'};
 const go=(a:any,m=[model])=>classifyProductionModelLine({...row,...a},indexProductionModels(m));
 assert.equal(go({}).basis,"EXACT_XML_ITEM_MODEL_CODE_PO");
 for(const overrides of [
  {direction:"INCOMING",document_type:"GELEN_IRSALIYE"},{document_type:"GIDEN_FATURA"},{tax_ok:0},{xml_ok:0},
  {description:"DIO PO: 1417660 DIFFERENT"},{line_raw:'{"itemName":"DİO"}'},
  {line_raw:'{"itemName":"DİO PO: 1417660 MAVI","orderNo":"20262012"}'},{product_code:"DIO-B"},
  {line_raw:'{"itemName":"DİO PO: 1417660 MAVI","lotNo":"123"}'},{quantity:0},{unit_code:"KG"},
  {description:"DİO PO: 1417660 MAVI PO: 2222222",line_raw:'{"itemName":"DİO PO: 1417660 MAVI PO: 2222222"}'},
 ])assert.equal(go(overrides).model,undefined);
 assert.equal(go({},[{...model,order_no:"20111222"}]).model,undefined);
 assert.equal(go({},[{...model,model_code:"DIO-V2"}]).model,undefined);
 assert.equal(go({},[{...model,id:"other",model_name:"DIO",model_code:"DIO-V2"},model]).model,undefined);
 assert.equal(go({},[{...model,id:"other",model_name:"DIO-OTHER",model_code:"DIO"},model]).model,undefined);
 assert.equal(go({},[{...model,firm:"other"}]).model,undefined);
});

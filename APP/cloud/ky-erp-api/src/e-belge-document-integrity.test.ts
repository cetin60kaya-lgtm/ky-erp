import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {assertSameDocument,findExistingDocument,attachCanonicalOriginal,expenseApprovalSql,originalPresentSql} from "./e-belge-document-integrity.ts";
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec(`CREATE TABLE accounting_documents(id TEXT PRIMARY KEY,main_company_slug TEXT,deleted_at TEXT,document_no TEXT,party_tax_no TEXT,issue_date TEXT,direction TEXT,document_type TEXT,uuid TEXT,currency TEXT,payable_total REAL,provider_type TEXT,provider_document_id TEXT,xml_file_asset_id TEXT,pdf_file_asset_id TEXT,file_asset_id TEXT,updated_at TEXT,posted_at TEXT,status TEXT,record_scope TEXT,raw_metadata TEXT,party_company_id TEXT);
 CREATE TABLE file_hub_assets(id TEXT,main_company_slug TEXT,extension TEXT,status TEXT);
 CREATE TABLE file_hub_relations(id TEXT,main_company_slug TEXT,file_asset_id TEXT,entity_type TEXT,entity_id TEXT,relation_type TEXT,is_primary INTEGER,confidence REAL,source TEXT,metadata TEXT,created_at TEXT,updated_at TEXT,UNIQUE(main_company_slug,file_asset_id,entity_type,entity_id,relation_type));
 CREATE TABLE companies(id TEXT,main_company_slug TEXT,deleted_at TEXT,tax_no TEXT);
 CREATE TABLE accounting_document_lines(main_company_slug TEXT,document_id TEXT,raw_metadata TEXT);
 CREATE TABLE accounting_document_issues(main_company_slug TEXT,document_id TEXT,is_resolved INTEGER,severity TEXT,issue_code TEXT,field_name TEXT);
 INSERT INTO accounting_documents(id,main_company_slug,document_no,party_tax_no,issue_date,direction,document_type,uuid,currency,payable_total,provider_type,provider_document_id,status,record_scope,raw_metadata,party_company_id) VALUES('d','t','F1','1111111111','2026-12-01','INCOMING','GELEN_FATURA','uuid-a','TRY',100,'ISNET','p1','REVIEW_REQUIRED','OFFICIAL','{"ublVerified":true,"reconciliation":{"status":"NOT_REQUIRED"}}','c');
 INSERT INTO companies VALUES('c','t',NULL,'1111111111');
 INSERT INTO accounting_document_lines VALUES('t','d','{"routingType":"EXPENSE","lotRequired":false}');
 INSERT INTO file_hub_assets VALUES('x','t','XML','AVAILABLE'),('p','t','PDF','AVAILABLE'),('other','t','PDF','AVAILABLE'),('foreign','other','PDF','AVAILABLE');`);
 const db={prepare(q:string){return {bind(...args:any[]){return {q,args,async first(){return sql.prepare(q).get(...args)??null},async all(){return{results:sql.prepare(q).all(...args)}}}}}},async batch(stmts:any[]){sql.exec("BEGIN IMMEDIATE");try{for(const st of stmts){if(st.q.startsWith("SELECT"))sql.prepare(st.q).get(...st.args);else sql.prepare(st.q).run(...st.args)}sql.exec("COMMIT")}catch(e){sql.exec("ROLLBACK");throw e}}} as unknown as Cloudflare.Env["DB"];
 return {db,sql};
}
const parsed={documentNo:"F1",partyTaxNo:"1111111111",issueDate:"2026-12-01",direction:"INCOMING",documentType:"GELEN_FATURA",uuid:"uuid-a",currency:"TRY",payableTotal:100,providerType:"ISNET",providerDocumentId:"p1"};
test("orijinal kimlik, toplam, VKN ve yön doğrulanmadan tekrar bağlantı kurulmaz",async()=>{const {db,sql}=fixture();try{
 assert.equal((await findExistingDocument(db,"t",parsed))?.id,"d");
 for(const p of [{uuid:"different"},{payableTotal:101},{partyTaxNo:"2222222222"},{direction:"OUTGOING"},{currency:"USD"}])await assert.rejects(findExistingDocument(db,"t",{...parsed,...p}),/uyuşmuyor/);
 assert.equal(await findExistingDocument(db,"other",parsed),null);
 }finally{sql.close()}});
test("aynı orijinal tekrarlanabilir, farklı veya başka firmaya ait dosya bağlanamaz; ana dosya ve ilişki atomiktir",async()=>{const {db,sql}=fixture();try{
 await Promise.all([attachCanonicalOriginal(db,"t","d","p","PDF"),attachCanonicalOriginal(db,"t","d","p","PDF")]);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM file_hub_relations").get()?.n,1);
 await assert.rejects(attachCanonicalOriginal(db,"t","d","other","PDF"));await assert.rejects(attachCanonicalOriginal(db,"t","d","foreign","PDF"));
 assert.equal(sql.prepare("SELECT pdf_file_asset_id FROM accounting_documents").get()?.pdf_file_asset_id,"p");
 sql.exec("CREATE TRIGGER fail_xml BEFORE INSERT ON file_hub_relations WHEN NEW.relation_type='XML' BEGIN SELECT RAISE(ABORT,'test'); END;");
 await assert.rejects(attachCanonicalOriginal(db,"t","d","x","XML"));assert.equal(sql.prepare("SELECT xml_file_asset_id FROM accounting_documents").get()?.xml_file_asset_id,null);
 }finally{sql.close()}});
test("onay sayacı gerçek ana dosya ve gider kanıtına dayanır, eksik orijinal veya hata onay göstermez",async()=>{const {db,sql}=fixture();try{
 const ready=()=>Number(sql.prepare("SELECT COUNT(*) n FROM accounting_documents d WHERE "+expenseApprovalSql).get()?.n);
 assert.equal(ready(),0);await attachCanonicalOriginal(db,"t","d","x","XML");await attachCanonicalOriginal(db,"t","d","p","PDF");assert.equal(ready(),1);
 sql.exec("INSERT INTO accounting_document_issues VALUES('t','d',0,'CRITICAL','LOT_CONFLICT','lines')");assert.equal(ready(),0);sql.exec("UPDATE accounting_document_issues SET is_resolved=1");assert.equal(ready(),1);
 sql.exec("UPDATE accounting_document_lines SET raw_metadata='{\"routingType\":\"BOYAHANE\"}'");assert.equal(ready(),0);
 sql.exec("UPDATE file_hub_relations SET relation_type='SOURCE_REVIEW' WHERE file_asset_id='x'");assert.equal(Number(sql.prepare("SELECT "+originalPresentSql("XML")+" n FROM accounting_documents d").get()?.n),0);
 }finally{sql.close()}});

test("eksik model kartı giden faturada üretim takibidir; kritik hata ve model çelişkisi onayı engeller",async()=>{const {db,sql}=fixture();try{await attachCanonicalOriginal(db,"t","d","x","XML");await attachCanonicalOriginal(db,"t","d","p","PDF");sql.exec("UPDATE accounting_documents SET direction='OUTGOING',document_type='GIDEN_FATURA'");const ready=()=>Number(sql.prepare("SELECT COUNT(*) n FROM accounting_documents d WHERE "+expenseApprovalSql).get()?.n);sql.exec("INSERT INTO accounting_document_issues VALUES('t','d',0,'ERROR','MODEL_NOT_FOUND','model')");assert.equal(ready(),1);sql.exec("UPDATE accounting_document_issues SET issue_code='MODEL_MATCH_REVIEW'");assert.equal(ready(),0);sql.exec("UPDATE accounting_document_issues SET issue_code='MODEL_NOT_FOUND',severity='CRITICAL'");assert.equal(ready(),0);sql.exec("UPDATE accounting_document_issues SET severity='ERROR',field_name='lines'");assert.equal(ready(),0);sql.exec("UPDATE accounting_document_issues SET field_name='model'; UPDATE accounting_documents SET direction='INCOMING'");assert.equal(ready(),0);}finally{sql.close()}});

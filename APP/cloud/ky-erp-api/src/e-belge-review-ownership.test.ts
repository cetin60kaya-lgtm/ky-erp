import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {reviewWhereSql,reviewCountSql,readReviewOwner,ownerCaseSql,issueOwner,boyahaneReviewSql} from "./e-belge-review-ownership.ts";
import {financialInvoiceSql,poolDocumentFamily,poolFamilyStatsSql} from "./e-belge-pool-family.ts";
function fixture(){
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE accounting_documents(id TEXT,main_company_slug TEXT,direction TEXT,document_type TEXT,status TEXT,posted_at TEXT,deleted_at TEXT);CREATE TABLE accounting_document_issues(document_id TEXT,main_company_slug TEXT,issue_code TEXT,field_name TEXT,severity TEXT,is_resolved INTEGER);CREATE TABLE accounting_document_lines(document_id TEXT,main_company_slug TEXT,raw_metadata TEXT)");
 const doc=(id:string,direction="OUTGOING",type="E_IRSALIYE",status="POSTED",tenant="hkn",deleted=null as string|null)=>db.prepare("INSERT INTO accounting_documents VALUES(?,?,?,?,?,?,?)").run(id,tenant,direction,type,status,status==="POSTED"?"2026-12-27":null,deleted);
 const issue=(id:string,code:string,field="model",severity="ERROR",tenant="hkn",resolved=0)=>db.prepare("INSERT INTO accounting_document_issues VALUES(?,?,?,?,?,?)").run(id,tenant,code,field,severity,resolved);
 const rows=(owner:Parameters<typeof reviewWhereSql>[0],scope="1=1")=>db.prepare("SELECT d.id FROM accounting_documents d WHERE d.main_company_slug='hkn' AND d.deleted_at IS NULL AND "+reviewWhereSql(owner)+" AND "+scope+" ORDER BY id").all().map(r=>r.id);
 return {db,doc,issue,rows};
}
test("model-only 79 outgoing dispatches leave document error queue, real error remains",()=>{
 const {db,doc,issue,rows}=fixture();
 for(let i=0;i<79;i++){doc("dispatch"+i);issue("dispatch"+i,"MODEL_NOT_FOUND","model","WARNING");}
 doc("real");issue("real","UNKNOWN_VALIDATION","xml","ERROR");
 assert.equal(rows("MODEL").length,79);assert.deepEqual(rows("DOCUMENT"),["real"]);
 assert.equal(rows("ALL").length,80);assert.equal(db.prepare("SELECT COUNT(*) n FROM accounting_document_issues WHERE is_resolved=0").get()?.n,80);
});
test("mixed issue counts are independent, critical never diverted, archive INFO visible",()=>{
 const {db,doc,issue,rows}=fixture();doc("mixed");issue("mixed","MODEL_NOT_FOUND");issue("mixed","PACKAGE_STOCK_REVIEW_REQUIRED","lines");issue("mixed","CANONICAL_ARCHIVE_PENDING","file_asset_id","INFO");issue("mixed","XML_SIGNATURE_UNKNOWN","xml","ERROR");
 doc("critical");issue("critical","MODEL_NOT_FOUND","model","CRITICAL");
 doc("resolved");issue("resolved","UNKNOWN","xml","WARNING","hkn",1);doc("info");issue("info","UNKNOWN","xml","INFO");
 assert.deepEqual(rows("DOCUMENT"),["critical","mixed"]);assert.deepEqual(rows("MODEL"),["mixed"]);assert.deepEqual(rows("PHYSICAL"),["mixed"]);assert.deepEqual(rows("ARCHIVE"),["mixed"]);
 for(const owner of ["DOCUMENT","MODEL","PHYSICAL","ARCHIVE"] as const)assert.equal(db.prepare("SELECT "+reviewCountSql(owner)+" AS n FROM accounting_documents d WHERE id='mixed'").get()?.n,1);
 const classified=db.prepare("SELECT i.*,d.direction,"+ownerCaseSql()+" AS owner FROM accounting_document_issues i JOIN accounting_documents d ON d.id=i.document_id AND d.main_company_slug=i.main_company_slug").all();
 for(const r of classified)assert.equal(issueOwner(r,r.direction),r.owner);
});
test("tenant, deleted, resolved, family and page predicates guard scoped queues",()=>{
 const {db,doc,issue,rows}=fixture();doc("shared","INCOMING","E_FATURA","INGESTED");doc("shared","INCOMING","E_FATURA","INGESTED","ddm");issue("shared","UNKNOWN","xml","ERROR","ddm");doc("deleted","INCOMING","E_FATURA","INGESTED","hkn","2026-12-27");issue("deleted","UNKNOWN");doc("physical","INCOMING","E_FATURA","INGESTED");issue("physical","LOT_REQUIRED","lines");doc("match","INCOMING","E_FATURA","INGESTED");issue("match","DISPATCH_UNMATCHED","relations");doc("dispatch","OUTGOING","E_IRSALIYE");issue("dispatch","MODEL_NOT_FOUND");
 assert.deepEqual(rows("DOCUMENT"),[]);assert.deepEqual(rows("PHYSICAL",poolDocumentFamily("INCOMING_INVOICE")!.sql),["physical"]);assert.deepEqual(rows("PHYSICAL",poolDocumentFamily("OUTGOING_DISPATCH")!.sql),[]);assert.deepEqual(rows("MATCHING"),["match"]);
 assert.equal(db.prepare("SELECT count(*) n FROM accounting_documents d WHERE d.main_company_slug='hkn' AND d.deleted_at IS NULL AND "+reviewWhereSql("MODEL")).get()?.n,1);
 assert.equal(db.prepare("SELECT d.id FROM accounting_documents d WHERE d.main_company_slug='hkn' AND d.deleted_at IS NULL AND "+reviewWhereSql("MODEL")+" ORDER BY id LIMIT 1 OFFSET 1").all().length,0);
 assert.equal(readReviewOwner("MODEL' OR 1=1"),null);assert.equal(readReviewOwner(""),"ALL");
});
test("Boyahane receives only incoming physical issues with same-tenant explicit routing",()=>{
 const {db,doc,issue,rows}=fixture();
 for(const id of ["paint","stock","wrongtenant","badjson","out"]){doc(id,id==="out"?"OUTGOING":"INCOMING");issue(id,"LOT_REQUIRED","lines");}
 const line=db.prepare("INSERT INTO accounting_document_lines VALUES(?,?,?)");
 line.run("paint","hkn",'{"routingType":"BOYAHANE"}');line.run("stock","hkn",'{"routingType":"STOCK"}');line.run("wrongtenant","ddm",'{"routingType":"BOYAHANE"}');line.run("badjson","hkn","bad json");line.run("out","hkn",'{"routingType":"BOYAHANE"}');
 assert.deepEqual(rows("PHYSICAL",boyahaneReviewSql),["paint"]);assert.equal(rows("PHYSICAL").length,5);
});
test("legacy POSTED dispatch is not financial posting; unknown and mixed types excluded",()=>{
 const {db,doc}=fixture();doc("dispatch");doc("incoming","INCOMING","E_FATURA");doc("outgoing","OUTGOING","E_FATURA");doc("archive","OUTGOING","E_ARSIV");doc("unknown","OUTGOING","UNKNOWN");doc("mixed","OUTGOING","FATURA_IRSALIYE");doc("other","OUTGOING","E_FATURA","POSTED","ddm");
 assert.deepEqual(db.prepare("SELECT id FROM accounting_documents d WHERE main_company_slug='hkn' AND "+financialInvoiceSql+" ORDER BY id").all().map(r=>r.id),["archive","incoming","outgoing"]);
 const stats=db.prepare(poolFamilyStatsSql).get("hkn");assert.equal(stats?.posted,6);assert.equal(stats?.financialPosted,3);
});
test("dashboard count, legacy ISSUE route and new scoped queue share exact predicate",async()=>{
 const {readFileSync}=await import("node:fs");
 const source=readFileSync(new URL("./e-belge-center-cloud.ts",import.meta.url),"utf8");
 assert.match(source,/if\(f==="ISSUE"\)return\{sql:reviewWhereSql\("DOCUMENT"\)\}/);
 assert.match(source,/if\(f==="MATCHING_WAIT"\)return\{sql:reviewWhereSql\("MATCHING"\)\}/);
 assert.match(source,/const attention=.*reviewWhereSql\("DOCUMENT"\)/);
 assert.match(source,/const matching=.*reviewWhereSql\("MATCHING"\)/);
 assert.match(source,/where\.push\(reviewWhereSql\(reviewOwner\)\)/);
});
test("ambiguous dispatch aliases cannot appear in invoice family or financial history",()=>{
 const {db,doc,rows}=fixture();doc("canonical");doc("english","OUTGOING","DESPATCH_ADVICE");doc("mixed","OUTGOING","FATURA_IRSALIYE");doc("invoice","OUTGOING","E_FATURA");
 assert.deepEqual(rows("ALL",poolDocumentFamily("OUTGOING_INVOICE")!.sql),["invoice"]);
 assert.deepEqual(rows("ALL",poolDocumentFamily("OUTGOING_DISPATCH")!.sql),["canonical","english","mixed"]);
 assert.equal(db.prepare(poolFamilyStatsSql).get("hkn")?.financialPosted,1);
});

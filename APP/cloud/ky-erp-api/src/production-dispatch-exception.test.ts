import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Hono } from "hono";
import { build } from "esbuild";
import { fixture, root, tenant, other, date } from "../qa/isnet-preaccept-fixture.ts";

async function setup(t: import("node:test").TestContext) {
  const f = fixture();
  const dir = mkdtempSync(join(root, ".dispatch-qa-"));
  t.after(() => { f.sql.close(); rmSync(dir, {recursive:true, force:true}); });
  const outfile = join(dir, "center.mjs");
  await build({ entryPoints:[join(root, "src/production-center.ts")], outfile, bundle:true,
    platform:"node", format:"esm", packages:"external", logLevel:"silent" });
  const app = new Hono();
  (await import(pathToFileURL(outfile).href)).registerProductionCenterRoutes(app);
  const schema = readFileSync(join(root,"migrations/0001_cloud_runtime_baseline.sql"),"utf8");
  for (const name of ["model_records","production_records","model_production_links","machine_shift_defaults"]) {
    const start = schema.indexOf("CREATE TABLE IF NOT EXISTS "+name+" (");
    assert.ok(start >= 0);
    f.sql.exec(schema.slice(start, schema.indexOf(";",start)+1));
  }
  f.sql.exec("ALTER TABLE model_records ADD deleted_at TEXT; ALTER TABLE model_records ADD company_id TEXT; ALTER TABLE model_records ADD customer_id TEXT;");
  f.sql.exec("CREATE TABLE accounting_document_model_links(id TEXT PRIMARY KEY,main_company_slug TEXT,document_id TEXT,document_line_id TEXT,model_id TEXT,deleted_at TEXT)");
  f.sql.prepare("INSERT INTO machine_shift_defaults(id,main_company_slug,raw) VALUES (?,?,?)").run("machine",tenant,"{}");
  const model = (id:string, target=0, regions=["Ön"]) => f.sql.prepare(
    "INSERT INTO model_records(id,main_company_slug,model_name,created_at,raw) VALUES(?,?,?,?,?)"
  ).run(id,tenant,id,date,JSON.stringify({companyId:"qa",expectedQty:target,printRegions:regions,defaultDispatchNo:"D1"}));
  model("single"); model("planned",100); model("double",0,["Ön","Arka"]);
  const call = async (path:string, body?:object, method=body?"POST":"GET", slug=tenant, status=method==="POST"?201:200) => {
    const res = await app.request("/api/production-center"+path, {
      method, headers:{"X-KYERP-Tenant-Slug":slug,"content-type":"application/json"},
      body:body ? JSON.stringify(body) : undefined,
    },f.c.env);
    const result:any = await res.json();
    assert.equal(res.status,status,JSON.stringify(result).slice(0,400));
    return result.data;
  };
  const row = (modelId="single", quantity=2400) => ({
    modelId,quantity,printRegion:"Ön",machineId:"machine",operatorName:"QA",date,shift:"Gündüz",
    clientId:crypto.randomUUID(),requestId:crypto.randomUUID(),
  });
  const waiting = () => call("?pool=IRSALIYE&search=single");
  return {f,call,row,waiting};
}

test("İstisna fişi imalatta kalır, mükerrer oluşturmaz ve normal fişi gizlemez",async t=>{
  const {f,call,row,waiting} = await setup(t);
  assert.equal((await call("/dictionaries")).dispatchPolicySupported,true);
  const entry = {...row(),dispatchExempt:true,printDefectQty:10,fabricDefectQty:5};
  const save = (entries:object[])=>call("/entries/serial",{entries});
  const result = await save([entry]);
  assert.equal(result.successCount,1);
  assert.equal((await save([entry])).success[0].idempotent,true);
  assert.equal((await call("/entries/serial",{entries:[{...entry,dispatchExempt:false}]},"POST",tenant,207)).failed[0].code,"PRODUCTION_REQUEST_PAYLOAD_CONFLICT");
  const card = await call("/models/single");
  assert.equal(card.status,"DISPATCH_EXEMPT");
  assert.equal(card.operationRows[0].status,"DISPATCH_EXEMPT");
  assert.equal(card.completedGrossQty,2400);
  assert.equal(card.completedNetQty,2385);
  assert.equal(card.overProducedQty,0);
  assert.equal(card.productionEntries[0].dispatchNo,"");
  assert.equal(card.netInvoiceCeilingQty,null);
  assert.equal(card.dispatchCount,0);
  assert.equal((await call("?pool=IMALATTA&search=single")).pagination.total,1);
  assert.equal((await waiting()).pagination.total,0);
  await save([row("single",30)]);
  const list=await waiting();
  assert.equal(list.summary.dispatchWaitingCount,1);
  assert.equal(list.summary.totalCompletedNetQty,30);
  assert.equal(list.rows[0].regularGrossQty,30);
  assert.equal((await call("/models/single")).completedNetQty,2415);
  assert.equal(f.count("production_records"),2);
  assert.equal(f.count("model_production_links"),2);
  assert.equal(f.count("accounting_documents"),0);
});

test("Kayıtlı fişte aç/kapat, sürüm ve firma koruması, kalıcı geçmiş", async t=>{
  const {f,call,row,waiting}=await setup(t);
  const saved=await call("/entries",row());
  const route="/entries/"+saved.id;
  const read=async()=> (await call("/models/single")).productionEntries[0];
  const original=await read();
  const policy={dispatchPolicyOnly:true,dispatchExempt:true,expectedUpdatedAt:original.updatedAt};
  await call(route,policy,"PATCH",other,404);
  await call(route,{...policy,dispatchExempt:"true"},"PATCH",tenant,400);
  await call(route,{...policy,quantity:1},"PATCH");
  assert.equal((await waiting()).pagination.total,0);
  await call(route,policy,"PATCH",tenant,409);
  const flagged=await read();
  assert.equal(flagged.grossQty,2400);
  assert.equal(flagged.raw.revisions.at(-1).before.dispatchExempt,false);
  await call(route,{...policy,dispatchExempt:false,expectedUpdatedAt:flagged.updatedAt},"PATCH");
  assert.equal((await waiting()).pagination.total,1);
  assert.equal((await read()).dispatchNo,original.dispatchNo);
  assert.equal(f.count("production_records"),1);
  assert.equal(f.count("accounting_documents"),0);
});

test("Plan, kapasite, karma seri fiş ve çoklu baskı bölgesi birbirine karışmaz", async t=>{
  const {call,row}=await setup(t);
  const exempt={...row("planned",100),dispatchExempt:true};
  await call("/entries",exempt);
  assert.equal((await call("?pool=IRSALIYE&search=planned")).pagination.total,0);
  assert.equal((await call("?pool=TAMAMLANAN&search=planned")).pagination.total,1);
  const entries=[{...row("planned",10),dispatchExempt:true},row("planned",60),row("planned",41)];
  const batch=await call("/entries/serial",{entries},"POST",tenant,207);
  assert.equal(batch.successCount,2);
  assert.equal(batch.failed[0].clientId,entries[2].clientId);
  const card=await call("/models/planned");
  assert.equal(card.productionRemainingQty,40);
  assert.equal(card.completedGrossQty,170);
  assert.equal(card.regularGrossQty,60);
  assert.equal((await call("?pool=IRSALIYE&search=planned")).pagination.total,1);
  await call("/entries",{...row("double",50),dispatchExempt:true,batchNo:"A"});
  await call("/entries",{...row("double",50),printRegion:"Arka",batchNo:"A"});
  assert.equal((await call("/models/double")).completedGrossQty,0);
});

test("Sonradan gelen irsaliyeyi istisna fişi tüketmez, belge aynı kalır",async t=>{
  const {f,call,row,waiting}=await setup(t);
  await call("/entries",{...row(),dispatchExempt:true});
  f.sql.prepare("INSERT INTO companies(id,main_company_slug,name,company_type,is_active) VALUES('qa',?,'QA','CUSTOMER',1)").run(tenant);
  f.sql.prepare("INSERT INTO accounting_documents(id,main_company_slug,direction,document_type,status,record_scope,document_no,issue_date,party_company_id,xml_file_asset_id,raw_metadata,created_at,updated_at) VALUES('doc',?,'INCOMING','GELEN_IRSALIYE','REVIEW_REQUIRED','OFFICIAL','D1',?,'qa','xml',?,?,?)")
    .run(tenant,date,JSON.stringify({ublVerified:true}),date,date);
  f.sql.prepare("INSERT INTO accounting_document_lines(id,main_company_slug,document_id,line_no,description,quantity,unit_code,raw_metadata,created_at,updated_at) VALUES('line',?,'doc',1,'single',50,'ADET',?,?,?)")
    .run(tenant,JSON.stringify({modelId:"single"}),date,date);
  const before=f.doc();
  const withDoc=await call("/models/single");
  assert.equal(withDoc.dispatchQty,50);
  assert.equal(withDoc.productionRemainingQty,50);
  assert.equal(withDoc.regularNetQty,0);
  assert.equal(withDoc.netInvoiceCeilingQty,null);
  await call("/entries",row("single",50));
  await call("/entries",row("single",1),"POST",tenant,409);
  const done=await call("/models/single");
  assert.equal(done.productionRemainingQty,0);
  assert.equal(done.completedGrossQty,2450);
  assert.equal(done.regularGrossQty,50);
  assert.equal(done.overProducedQty,0);
  assert.equal((await waiting()).pagination.total,0);
  assert.deepEqual(f.doc(),before);
});

test("Geçmiş Excel fişi yeni istisna ile irsaliye kuyruğuna dönmez",async t=>{
  const {f,call,row,waiting}=await setup(t);
  f.sql.prepare("INSERT INTO production_records(id,main_company_slug,model_id,total_quantity,print_area,created_at,raw) VALUES('old',?,'single',100,'Ön',?,?)")
    .run(tenant,date,JSON.stringify({source:"XLSM_IMPORT"}));
  await call("/entries",{...row(),dispatchExempt:true});
  assert.equal((await waiting()).pagination.total,0);
  await call("/entries",row("single",25));
  assert.equal((await waiting()).summary.totalCompletedGrossQty,25);
});

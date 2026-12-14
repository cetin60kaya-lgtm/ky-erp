import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {Hono} from "hono";
import {readFileSync} from "node:fs";
import {accountingAccess,accountingTenantReadAllowed} from "./accounting-access-policy.ts";
import {registerIncomingDispatchApprovalRoutes} from "./e-belge-incoming-dispatch-approval.ts";
const path="/api/e-belge/incoming-dispatches/approve",version="2026-12-14T13:00:00Z";
const permission=(approve:boolean)=>[{moduleKey:"MUHASEBE",canView:true,canApprove:approve,canUpdate:true}];
const users={approver:{id:"u1",role:"ACCOUNTING",mainCompanySlug:"firm-a",permissions:permission(true)},viewer:{id:"u2",role:"ACCOUNTING",mainCompanySlug:"firm-a",permissions:permission(false)},other:{id:"u3",role:"ACCOUNTING",mainCompanySlug:"firm-b",permissions:permission(true)}};
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec(`CREATE TABLE accounting_documents(id TEXT PRIMARY KEY,main_company_slug TEXT,updated_at TEXT,status TEXT,raw_metadata TEXT,xml_file_asset_id TEXT,pdf_file_asset_id TEXT,direction TEXT,document_type TEXT,deleted_at TEXT,record_scope TEXT);
 CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,file_name TEXT,data TEXT,created_at TEXT,updated_at TEXT);
 CREATE TABLE file_hub_assets(id TEXT,main_company_slug TEXT,extension TEXT,status TEXT);
 CREATE TABLE file_hub_relations(main_company_slug TEXT,file_asset_id TEXT,entity_type TEXT,entity_id TEXT,relation_type TEXT);
 CREATE TABLE accounting_document_read_state(main_company_slug TEXT,user_id TEXT,document_id TEXT,read_at TEXT);
 CREATE TABLE accounting_ledger_entries(id TEXT);CREATE TABLE stock_movements(id TEXT);
 INSERT INTO accounting_document_read_state VALUES('firm-a','u1','a','original-read-time');
 INSERT INTO accounting_ledger_entries VALUES('unchanged-ledger');INSERT INTO stock_movements VALUES('unchanged-stock');`);
 function seed(id:string,tenant="firm-a",direction="INCOMING",type="GELEN_IRSALIYE",scope="OFFICIAL",verified=true){
  sql.prepare("INSERT INTO accounting_documents VALUES(?,?,?,'INGESTED',?,?,NULL,?,?,NULL,?)").run(id,tenant,version,JSON.stringify({ublVerified:verified}),"xml-"+id,direction,type,scope);
  sql.prepare("INSERT INTO file_hub_assets VALUES(?,?,'XML','AVAILABLE')").run("xml-"+id,tenant);
  sql.prepare("INSERT INTO file_hub_relations VALUES(?,?,'DOCUMENT',?,'XML')").run(tenant,"xml-"+id,id);
 }
 for(const id of ["a","b","c","failure","after","stale","missing-xml"])seed(id);
 seed("foreign","firm-b");seed("out","firm-a","OUTGOING","GIDEN_IRSALIYE");seed("invoice","firm-a","INCOMING","GELEN_FATURA");seed("test","firm-a","INCOMING","GELEN_IRSALIYE","TEST");seed("unverified","firm-a","INCOMING","GELEN_IRSALIYE","OFFICIAL",false);
 sql.prepare("DELETE FROM file_hub_relations WHERE entity_id='missing-xml'").run();
 let failAfterCommit=false;
 const db={prepare(q:string){return{bind:(...args:any[])=>({
  all:async()=>({results:sql.prepare(q).all(...args)}),
  run:async()=>{if(q.startsWith("INSERT INTO json_store")&&args[3]==="failure"){if(failAfterCommit)sql.prepare(q).run(...args);throw Error("simulated D1 failure");}return {meta:{changes:sql.prepare(q).run(...args).changes}}}
 })}}};
 const app=new Hono<any>();
 registerIncomingDispatchApprovalRoutes(app,async(c,method,body={})=>{
  const user=users[c.req.header("X-QA-User") as keyof typeof users];
  const tenants=[...new Set([c.req.query("mainCompanySlug"),c.req.header("X-KYERP-Tenant-Slug"),body.mainCompanySlug].filter(Boolean))];
  if(tenants.length!==1||!user||!accountingTenantReadAllowed(user,tenants[0])||!accountingAccess(user,method,c.req.path))return null;
  return {tenant:tenants[0]!,userId:user.id,role:user.role};
 });
 const send=async(ids:string[],user="approver",tenant="firm-a",extra:Record<string,any>={})=>{
  const r=await app.request(path,{method:"POST",headers:{"content-type":"application/json","X-QA-User":user},body:JSON.stringify({mainCompanySlug:tenant,confirmInternalApproval:true,items:ids.map(id=>({id,version})),...extra})},{DB:db});return {http:r.status,body:await r.json() as any};
 };
 const get=async(ids:string[],user="approver",tenant="firm-a")=>{
  const r=await app.request(path+"?mainCompanySlug="+tenant+"&ids="+ids.join(","),{headers:{"X-QA-User":user}},{DB:db});return {http:r.status,body:await r.json() as any};
 };
 return {sql,send,get,setFailAfterCommit:()=>{failAfterCommit=true},count:()=>Number(sql.prepare("SELECT count(*) n FROM json_store").get()?.n)};
}
test("internal dispatch HTTP approval is connected to real operatorAccess and approve permission, not read-state",()=>{
 const source=readFileSync(new URL("./e-belge-draft-routes.ts",import.meta.url),"utf8");
 assert.match(source,/registerIncomingDispatchApprovalRoutes\(app,operatorAccess\)/);
 assert.equal(accountingAccess(users.viewer,"POST",path),false);
 assert.equal(accountingAccess(users.approver,"POST",path),true);
});
test("wrong company, missing approve permission, unauthenticated and wrong document types cannot approve",async()=>{
 const f=fixture();
 assert.equal((await f.send(["a"],"viewer")).http,403);
 assert.equal((await f.send(["a"],"other")).http,403);
 assert.equal((await f.send(["a"],"missing")).http,403);
 const view=await f.get(["a"],"viewer");assert.equal(view.body.data.canApprove,false);
 const r=await f.send(["foreign","out","invoice","test","unverified","missing-xml"]);
 assert.equal(r.http,200);assert.deepEqual(r.body.data.results.map((r:any)=>r.state),["NOT_FOUND","NOT_FOUND","NOT_FOUND","NOT_FOUND","REVIEW_REQUIRED","REVIEW_REQUIRED"]);
 assert.equal(f.count(),0);f.sql.close();
});
test("repeat and concurrent approval produce one immutable receipt, no read, stock or ledger mutation",async()=>{
 const f=fixture(),before=f.sql.prepare("SELECT * FROM accounting_documents WHERE id='a'").get();
 const [x,y]=await Promise.all([f.send(["a"]),f.send(["a"])]);
 for(const r of [x,y]){assert.equal(r.http,200);assert.equal(r.body.data.internalOnly,true);assert.equal(r.body.data.results[0].state,"APPROVED_INTERNAL");}
 assert.equal(f.count(),1);
 const receipt=f.sql.prepare("SELECT data FROM json_store").get()?.data;
 const replay=await f.send(["a"]);assert.equal(replay.body.data.results[0].replayed,true);assert.equal(f.sql.prepare("SELECT data FROM json_store").get()?.data,receipt);
 assert.deepEqual(f.sql.prepare("SELECT * FROM accounting_documents WHERE id='a'").get(),before);
 assert.equal(f.sql.prepare("SELECT read_at FROM accounting_document_read_state").get()?.read_at,"original-read-time");
 assert.equal(f.sql.prepare("SELECT count(*) n FROM accounting_ledger_entries").get()?.n,1);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM stock_movements").get()?.n,1);
 assert.equal((await f.get(["a","b"])).body.data.statuses.a.state,"APPROVED_INTERNAL");
 f.sql.close();
});
test("partial failure records successful items, does not retry uncertain result, and reads back exact states",async()=>{
 const f=fixture();f.sql.prepare("UPDATE accounting_documents SET updated_at='changed' WHERE id='stale'").run();
 const r=await f.send(["b","failure","stale","after"]);
 assert.deepEqual(r.body.data.results.map((r:any)=>r.state),["APPROVED_INTERNAL","UNCERTAIN","REVIEW_REQUIRED","APPROVED_INTERNAL"]);
 assert.equal(f.count(),2);
 const state=(await f.get(["b","failure","stale","after"])).body.data.statuses;
 assert.equal(state.b.state,"APPROVED_INTERNAL");assert.equal(state.failure.state,"PENDING");assert.equal(state.after.state,"APPROVED_INTERNAL");assert.equal(state.stale.version,"changed");
 f.sql.close();
});
test("ambiguous write receipt is not counted as success; later read confirms one durable approval",async()=>{
 const f=fixture();f.setFailAfterCommit();const r=await f.send(["failure","c"]);
 assert.deepEqual(r.body.data.results.map((r:any)=>r.state),["UNCERTAIN","APPROVED_INTERNAL"]);
 assert.equal(f.count(),2);assert.equal((await f.get(["failure"])).body.data.statuses.failure.state,"APPROVED_INTERNAL");
 const repeat=await f.send(["failure"]);assert.equal(repeat.body.data.results[0].replayed,true);assert.equal(f.count(),2);
 f.sql.close();
});
test("explicit confirmation, unique selection, stale version and changed verified source fail closed",async()=>{
 const f=fixture();assert.equal((await f.send(["a"],"approver","firm-a",{confirmInternalApproval:false})).http,400);assert.equal((await f.send(["a","a"])).http,400);
 await f.send(["a"]);f.sql.prepare("UPDATE accounting_documents SET updated_at='new' WHERE id='a'").run();
 assert.equal((await f.get(["a"])).body.data.statuses.a.state,"REVIEW_REQUIRED");
 assert.equal((await f.send(["a"],"approver","firm-a",{items:[{id:"a",version:"new"}]})).body.data.results[0].state,"REVIEW_REQUIRED");
 assert.equal(f.count(),1);f.sql.close();
});

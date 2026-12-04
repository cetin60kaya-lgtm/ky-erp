import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { SCOPE_PROOF } from "./isnet-archive-scope.ts";
import { getScopeXmlRead, isInternalScopeXmlRead, queueScopeXmlRead, stepScopeXmlRead, type XmlReadSteps } from "./isnet-scope-xml-read.ts";

const tenant="synthetic",actor="owner",proofId="11111111-1111-4111-8111-111111111111",requestId="22222222-2222-4222-8222-222222222222";
const ettn="55555555-5555-4555-8555-555555555555",root="MUHASEBE/e-Belgeler",path=root+"/Gelen e-Fatura/original.xml";
const otherRequest="33333333-3333-4333-8333-333333333333";
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec("CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,file_name TEXT,data TEXT,created_at TEXT,updated_at TEXT);");
 const p={id:proofId,state:"REVIEW_REQUIRED",config:{root},nodes:[["provider",path,"application/xml"]],pages:1,queue:[],startedAt:Date.now(),error:"DRIVE_SCOPE_UNLINKED_XML",diff:{missingPdf:0,pathDiff:0,missingOther:0,conflicts:0,unlinkedXml:1}};
 sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?,?,?)").run(SCOPE_PROOF+":"+tenant,SCOPE_PROOF,tenant,"proof",JSON.stringify(p),"original","revision");
 const db={prepare(q:string){return {bind(...args:any[]){return {
   async first(){return sql.prepare(q).get(...args)??null},async run(){return {meta:{changes:sql.prepare(q).run(...args).changes}}}
 }}}}} as unknown as Cloudflare.Env["DB"];
 const start=(id=requestId,who=actor)=>queueScopeXmlRead(db,tenant,who,proofId,id);
 const get=(who=actor)=>getScopeXmlRead(db,tenant,who,proofId);
 const calls:string[]=[];
 const steps:XmlReadSteps={
  select:async()=>{calls.push("SCOPE");return {at:"revision",node:["provider",path,"application/xml"]}},
  drive:async()=>{calls.push("DRIVE");return {ettn,first:{id:"provider",path,mime:"application/xml",name:"original.xml",size:32,sha:"a".repeat(64),md5:"",modified:"stamp"}}},
  finish:async()=>{calls.push("ERP");return {documentNo:"SYN2026000000001",sha256:"a".repeat(64),sizeBytes:32,proofDigest:"b".repeat(64)}},
 };
 const tick=(clock=Date.now())=>stepScopeXmlRead(db,tenant,actor,requestId,steps,clock);
 return {sql,db,p,start,get,tick,steps,calls};
}
test("start persists one request; duplicate starts, lost response and owner isolation",async()=>{
 const f=fixture();try{
  const q=await f.start();assert.equal(q.state,"QUEUED");assert.equal(q.stage,"SCOPE_CANDIDATE");
  assert.deepEqual(await f.start(otherRequest),q);
  assert.equal(await f.get("another-owner"),null);
  await assert.rejects(f.start(otherRequest,"another-owner"),/BUSY/);
  assert.deepEqual(f.calls,[]);
  assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM json_store").get()?.n,2);
 }finally{f.sql.close()}
});
test("one lease per stage; valid progress exposes verified evidence without raw internals",async()=>{
 const f=fixture();try{
  await f.start();
  await Promise.all([f.tick(),f.tick()]);assert.deepEqual(f.calls,["SCOPE"]);assert.equal((await f.get())?.stage,"DRIVE_ORIGINAL");
  await f.tick();assert.deepEqual(f.calls,["SCOPE","DRIVE"]);assert.equal((await f.get())?.stage,"ERP_STAGING");
  assert.equal((await f.get())?.candidate,undefined);
  await f.tick();const q=await f.get();assert.equal(q?.state,"VERIFIED");assert.equal(q?.result?.proofDigest,"b".repeat(64));
  assert.equal(q?.candidate,undefined);assert.doesNotMatch(JSON.stringify(q),/selection|revision|actor|modified/);
 }finally{f.sql.close()}
});
test("expired lease retries a single read stage; stale invocation cannot overwrite its successor",async()=>{
 const f=fixture();try{
  await f.start();const before=Date.now();
  let complete!:()=>void;
  let start!:()=>void;const active=new Promise<void>(resolve=>{start=resolve});
  const selection=await f.steps.select(proofId);
  f.steps.select=async()=>{start();await new Promise<void>(r=>{complete=r});return selection};
  const stalled=f.tick(before);await active;
  assert.equal((await f.get())?.state,"RUNNING");
  f.steps.select=async()=>({...selection,at:"replacement"});
  await f.tick(before+36_000);
  assert.equal((await f.get())?.stage,"DRIVE_ORIGINAL");
  complete();await stalled;
  const raw=f.sql.prepare("SELECT data FROM json_store WHERE file_name='xml-read'").get()!;
  assert.equal(JSON.parse(String(raw.data)).selection.at,"replacement");
 }finally{f.sql.close()}
});
test("safe stage+candidate only after verified scope source; errors never expose payload or cross-proof metadata",async()=>{
 const f=fixture();try{
  await f.start();await f.tick();await f.tick();
  f.steps.finish=async()=>{throw Error("ISNET_XML_STAGING_UNAVAILABLE")};
  await f.tick();const q=await f.get();assert.equal(q?.state,"REVIEW_REQUIRED");assert.equal(q?.stage,"ERP_STAGING");
  assert.equal(q?.code,"ISNET_XML_STAGING_UNAVAILABLE");assert.deepEqual(q?.candidate,{name:"original.xml",path,ettn});assert.equal(q?.result,undefined);
  f.sql.exec("UPDATE json_store SET updated_at='different' WHERE file_name='proof'");
  const stale=await f.get();assert.equal(stale?.code,"ISNET_XML_PROOF_CHANGED");assert.equal(stale?.candidate,undefined);
 }finally{f.sql.close()}
});
test("unknown provider exceptions are bounded and redacted",async()=>{
 const f=fixture();try{
  await f.start();await f.tick();
  f.steps.drive=async()=>{throw Error("raw private provider error")};
  await f.tick();await f.tick();await f.tick();const q=await f.get();
  assert.equal(q?.state,"REVIEW_REQUIRED");assert.equal(q?.stage,"DRIVE_ORIGINAL");assert.equal(q?.code,"ISNET_XML_READ_UNAVAILABLE");
  assert.equal(q?.candidate,undefined);assert.doesNotMatch(JSON.stringify(q),/raw private/);
 }finally{f.sql.close()}
});

test("private XML job scope is denied by the generic JSON store reader",async()=>{
 const fs=await import("node:fs/promises");
 assert.equal(isInternalScopeXmlRead("isnet_scope_xml_read_v1"),true);
 assert.equal(isInternalScopeXmlRead("ISNET_OTHER"),false);
 const index=await fs.readFile(new URL("./index.ts",import.meta.url),"utf8");
 assert.match(index,/async function jsonStoreList[\s\S]*?if \(isInternalScopeXmlRead\(scope\)\) return \[\]/);
 assert.match(index,/async function jsonStorePut[\s\S]*?if \(isInternalScopeXmlRead\(scope\)\) throw/);
 assert.deepEqual([...index.matchAll(/app\.(get|post|put|patch|delete|all)\("(\/api\/json-store[^"]*)"/g)].map(m=>[m[1],m[2]]),[["get","/api/json-store"],["get","/api/json-store/:scope/*"]]);
 assert.match(index,/async function jsonStoreGet[\s\S]*?if \(isInternalScopeXmlRead\(scope\)\) return null/);
});

test("adapter is rechecked only under the acquired background stage; pause stops all provider reads",async()=>{
 const f=fixture();try{
  await f.start();let checks=0;
  f.steps.beforeStage=async()=>{checks++;throw Error("ISNET_ADAPTER_INACTIVE")};
  await Promise.all([f.tick(),f.tick()]);assert.equal(checks,1);assert.deepEqual(f.calls,[]);
  const q=await f.get();assert.equal(q?.state,"REVIEW_REQUIRED");assert.equal(q?.code,"ISNET_ADAPTER_INACTIVE");
 }finally{f.sql.close()}
});
test("the exact status route reads the private job without a preceding adapter selection round trip",async()=>{
 const fs=await import("node:fs/promises"),file=await fs.readFile(new URL("./isnet-office-routes.ts",import.meta.url),"utf8");
 const from=file.indexOf('app.get("/api/isnet/office/archive-xml-proof"'), to=file.indexOf('app.post("/api/isnet/office/archive-job"',from);
 const route=file.slice(from,to);
 assert.match(route,/canManageOwnCompanyStorage/);assert.match(route,/getScopeXmlRead/);assert.match(route,/waitUntil\(runXmlRead/);
 assert.doesNotMatch(route,/await selections\(/);assert.match(file,/beforeStage:async\(\)=>[\s\S]*?await selections\(c,tenant\)/);
});

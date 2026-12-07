import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { createIkMonthlyDocumentService } from "./ik-monthly-document-service.ts";
import { readIkMonthlySyncState } from "./ik-monthly-sync-service.ts";
import { decodeIkArchiveLocator, ikArchiveSha256 } from "./ik-private-archive-core.ts";
const content=new TextEncoder().encode("Synthetic HR QA only").buffer;
function fixture(options={}){
 const objects=new Map(),rows=new Map(),events=[];
 const locator={connectionId:"test-connection",providerId:"test-file",size:content.byteLength+28,sha256:"a".repeat(64)};
 let providerReads=0,providerWrites=0;
 const db={
  prepare(sql){return {bind(...args){return {sql,args}}}},
  async batch(statements){
   if(options.batchFailure==="before")throw Error("synthetic failure");
   for(const s of statements){
    if(s.sql.startsWith("INSERT INTO hr_employee_documents")){
     const [id,employee_id,document_type,file_name,file_path,date,status]=s.args;
     rows.set(id,{id,employee_id,document_type,file_name,file_path,date,status,tenant:"qa-tenant"});
    }else events.push(s);
   }
   if(options.batchFailure==="after")throw Error("synthetic response failure");
   return [];
  }
 };
 const files={
  async put(key,bytes,meta){objects.set(key,{bytes:bytes.slice(0),customMetadata:meta.customMetadata})},
  async delete(key){objects.delete(key)},
  async get(key){const item=objects.get(key);return item?{body:new Response(item.bytes).body,customMetadata:item.customMetadata,arrayBuffer:async()=>item.bytes.slice(0)}:null}
 };
 const service=createIkMonthlyDocumentService({
  companyIdOf:c=>c.req.header("X-Test-Tenant")||"qa-tenant",
  hrDateOnly:value=>String(value||"").slice(0,10),hrTodayIstanbul:()=>"2026-12-08",
  employeeBelongsToCompany:async(c,id,company)=>id==="qa-employee"&&company==="qa-tenant",
  first:async(c,sql,args)=>{
   const row=rows.get(args[0]);const tenant=args.at(-1);
   return row&&row.tenant===tenant?row:null;
  },
  ikAuditStatement:(c,input)=>({sql:"audit",args:[input]}),
  readBinding:async()=>({state:options.binding||"CONFIGURED_UNVERIFIED"}),
  provider:async()=>({
   verifyIkPrivateGoogleFolder:async()=>({state:"FOLDER_VERIFIED",providerVerified:true,writeVerified:false}),
   archiveIkPrivateDocument:async()=>{providerWrites++;if(options.providerFailure)throw Error("synthetic provider error");return locator},
   readIkPrivateDocument:async()=>{providerReads++;if(options.readFailure)throw Error("synthetic read failure");return content.slice(0)}
  })
 });
 const app=new Hono();
 app.get("/storage",service.verifyAdvancedDocumentStorage);
 app.post("/documents",service.uploadAdvancedDocument);
 app.get("/documents/:documentId",service.downloadAdvancedDocument);
 const env={DB:db,FILES:files};
 const upload=async(tenant="qa-tenant")=>{const form=new FormData();form.append("employeeId","qa-employee");form.append("documentType","Test");form.append("note","QA");form.append("file",new File([content],"test.txt",{type:"text/plain"}));return app.request("/documents",{method:"POST",body:form,headers:{"X-Test-Tenant":tenant}},env)};
 const download=(id,source="",tenant="qa-tenant")=>app.request("/documents/"+id+source,{headers:{"X-Test-Tenant":tenant}},env);
 return {app,env,upload,download,objects,rows,events,counts:()=>({providerReads,providerWrites}),service};
}
test("private document upload, audit, verified provider download and recovery round trip",async()=>{
 const f=fixture();
 const response=await f.upload();assert.equal(response.status,201);
 const {data}=await response.json();assert.equal(data.storageType,"FILE_HUB_PRIVATE");assert.equal(f.rows.size,1);assert.equal(f.events.length,1);assert.equal(f.objects.size,1);
 assert.equal(decodeIkArchiveLocator(f.rows.get(data.id).file_path).providerId,"test-file");
 const publicRow=f.service.mapPrivateDocument(f.rows.get(data.id));assert.equal(publicRow.storageType,"FILE_HUB_PRIVATE");assert.doesNotMatch(JSON.stringify(publicRow),/test-file|ikfh:v1:/);
 const remote=await f.download(data.id);assert.equal(remote.status,200);assert.deepEqual(await remote.arrayBuffer(),content);
 const recovery=await f.download(data.id,"?source=recovery");assert.equal(recovery.status,200);assert.deepEqual(await recovery.arrayBuffer(),content);
 const bad=await f.download(data.id,"","other-tenant");assert.equal(bad.status,404);
 assert.deepEqual(f.counts(),{providerReads:1,providerWrites:1});
 const object=[...f.objects.values()][0];assert.equal(object.customMetadata.sha256,await ikArchiveSha256(content));
 new Uint8Array(object.bytes)[0]^=1;assert.equal((await f.download(data.id,"?source=recovery")).status,409);
});
test("missing binding is explicit private ERP archive, broken binding cannot write",async()=>{
 const f=fixture({binding:"BINDING_MISSING"});const res=await f.upload();assert.equal(res.status,201);const {data}=await res.json();assert.equal(data.storageType,"R2_PRIVATE");assert.deepEqual(f.counts(),{providerReads:0,providerWrites:0});assert.deepEqual(await (await f.download(data.id)).arrayBuffer(),content);
 const invalid=fixture({binding:"BINDING_INCOMPLETE"});assert.equal((await invalid.upload()).status,409);assert.equal(invalid.objects.size,0);assert.equal(invalid.rows.size,0);
 const foreign=fixture();assert.equal((await foreign.upload("other-tenant")).status,400);assert.equal(foreign.objects.size,0);
});
test("provider failure never creates a successful record, provider read failure requires explicit recovery",async()=>{
 const f=fixture({providerFailure:true});assert.equal((await f.upload()).status,409);assert.equal(f.rows.size,0);assert.equal(f.objects.size,0);
 const g=fixture({readFailure:true});const {data}=await (await g.upload()).json();assert.equal((await g.download(data.id)).status,409);assert.equal((await g.download(data.id,"?source=recovery")).status,200);
});
test("ambiguous database response retains recovery original and confirms only exact readback",async()=>{
 const f=fixture({batchFailure:"before"});const res=await f.upload();assert.equal(res.status,409);assert.equal((await res.json()).error.code,"IK_DOCUMENT_COMMIT_UNCERTAIN");assert.equal(f.rows.size,0);assert.equal(f.objects.size,1);
 const g=fixture({batchFailure:"after"});assert.equal((await g.upload()).status,201);assert.equal(g.rows.size,1);assert.equal(g.objects.size,1);
});
test("sync uses a single tenant-scoped query and fails closed on incomplete probe set",async()=>{
 let calls=0;
 const db={prepare(sql){calls++;const names=[...sql.matchAll(/SELECT '([^']+)' AS probe_key/g)].map(x=>x[1]);assert.equal(names.length,13);return{bind(...args){assert.equal(args.length,13);assert.ok(args.every(x=>x==="qa-tenant"));return{all:async()=>({results:names.map(probe_key=>({probe_key,stamp:"2026-12-08",count:1}))})}}}}};
 const state=await readIkMonthlySyncState(db,"qa-tenant");assert.equal(calls,1);assert.equal(state.version.split("|").length,13);
 await assert.rejects(readIkMonthlySyncState({prepare(){return{bind(){return{all:async()=>({results:[]})}}}}},"qa-tenant"),/IK_SYNC_PROBE_MISSING/);
});

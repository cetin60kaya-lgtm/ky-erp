import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {canReadScopeConflictDetails} from "./isnet-scope-conflict-access.ts";
import {classifyScopeIndex,getScopeIndexConflictDetails,GOOGLE_FOLDER,SCOPE_PROOF,type ScopeProof} from "./isnet-archive-scope.ts";

const root="MUHASEBE/e-Belgeler",tenant="synthetic",proofId="11111111-1111-4111-8111-111111111111";
const path=root+"/fixtures/a.pdf";
const index=(relative_path=path,provider_file_id="file-a")=>({relative_path,provider_file_id,file_asset_id:"asset-a",asset_id:"asset-a",is_available:1,status:"AVAILABLE"});
const p:ScopeProof={id:proofId,config:{root,connectionId:"synthetic-connection",remoteRootId:"base",accountId:"account",baseId:"base",driveId:"drive"},state:"REVIEW_REQUIRED",error:"DRIVE_SCOPE_INDEX_MISMATCH",startedAt:5000,queue:[],nodes:[["file-a",path,"application/pdf"],["folder",root+"/occupied",GOOGLE_FOLDER]],chain:[{id:"root",parentId:"base",name:"e-Belgeler"}],changeToken:"never-expose",pages:1};

test("all conflict branches are explained without changing counters or repair candidates",()=>{
 const cases=[
  [[index(),index()],"MULTIPLE_AT_PATH","fixtures/a.pdf"],
  [[index(),index(root+"/old.pdf")],"MULTIPLE_FOR_IDENTITY","fixtures/a.pdf"],
  [[index(path,"wrong")],"PATH_POINTS_TO_OTHER_FILE","fixtures/a.pdf"],
  [[{...index(),is_available:0}],"INDEX_UNAVAILABLE","fixtures/a.pdf"],
  [[{...index(),asset_id:null}],"INDEX_ASSET_MISMATCH","fixtures/a.pdf"],
  [[index("UNRELATED/private.pdf")],"INDEX_PATH_OUTSIDE_SCOPE","fixtures/a.pdf"],
  [[index(root+"/occupied")],"INDEX_PATH_OCCUPIED","fixtures/a.pdf"],
  [[index(),index(root+"/fixtures/old.pdf","wrong")],"INDEX_FILE_NOT_IN_PROOF","fixtures/old.pdf"],
 ] as const;
 for(const [rows,code,relativePath] of cases){
  const plain=classifyScopeIndex(p,[...rows]), details=classifyScopeIndex(p,[...rows],true);
  assert.deepEqual(details.diff,plain.diff);
  assert.deepEqual(details.candidates,plain.candidates);
  assert.deepEqual(details.conflicts[0],{code,path:relativePath});
  assert.equal(plain.conflicts.length,0);
 }
});

test("path output is bounded and outside-root, traversal and deceptive paths are redacted",()=>{
 const rows=Array.from({length:13},(_,i)=>index(i===0?"UNRELATED/private.pdf":i===1?root+"/../secret.pdf":i===2?root+"/\u202ereversed.pdf":i===3?root+"/"+("a/".repeat(513))+"long.pdf":i===4?root+"/new\nline.pdf":i===5?root+"/nul\u0000.pdf":i===6?root+"/./hidden.pdf":root+"/safe-"+i+".pdf","other-"+i));
 const out=classifyScopeIndex(p,[index(),...rows],true);
 assert.equal(out.diff.conflicts,13);assert.equal(out.conflicts.length,10);
 assert.deepEqual(out.conflicts.slice(0,7).map(x=>x.path),[null,null,null,null,null,null,null]);
 assert.match(JSON.stringify(out.conflicts),/safe-7/);
});

function fixture(rows:ReturnType<typeof index>[],patch:Partial<ScopeProof>={},changed=false){
 const snapshot={...p,diff:classifyScopeIndex(p,rows).diff,...patch};
 let reads=0;
 const db={prepare(sql:string){
  assert.match(sql,/^SELECT /);assert.match(sql,/main_company_slug=\?/);
  return {bind(...args:any[]){
   if(sql.includes("FROM json_store")){
    assert.deepEqual(args,[SCOPE_PROOF+":"+tenant,SCOPE_PROOF,tenant]);
    return {first:async()=>({data:JSON.stringify(snapshot),updated_at:changed&&++reads===2?"changed":"same"})};
   }
   assert.deepEqual(args,[tenant,p.config.connectionId,root.length+1,root+"/"]);
   return {all:async()=>({results:rows})};
  }};
 }};
 return {db:db as unknown as Cloudflare.Env["DB"],snapshot};
}
test("matching terminal checkpoint reads tenant index and returns only minimal scope-relative diagnostic",async()=>{
 const {db}=fixture([index(),index(root+"/fixtures/absent.pdf","orphan-private-remote-id")]);
 const out=await getScopeIndexConflictDetails(db,tenant,proofId,6000);
 assert.deepEqual(out,{proofId,total:1,items:[{code:"INDEX_FILE_NOT_IN_PROOF",path:"fixtures/absent.pdf"}],truncated:false,basis:"STORED_SCOPE_CHECKPOINT"});
});
test("changed, expired, incomplete, active, wrong-root and wrong-baseline proofs fail closed",async()=>{
 const rows=[index(),index(root+"/fixtures/absent.pdf","other")],stale=/DRIVE_SCOPE_DIAGNOSTIC_STALE/;
 for(const patch of [{queue:[{id:"f",path,token:""}]},{error:"DRIVE_SCOPE_CHANGED"},{startedAt:7000},{startedAt:-7200000},{config:{...p.config,root:"UNRELATED"}},{repair:{id:"r",state:"ACTIVE" as const,items:[],authorizedAt:5000}},{diff:{...classifyScopeIndex(p,rows).diff,pathDiff:1}}]){
  await assert.rejects(getScopeIndexConflictDetails(fixture(rows,patch).db,tenant,proofId,6000),stale);
 }
 await assert.rejects(getScopeIndexConflictDetails(fixture(rows,{},true).db,tenant,proofId,6000),stale);
 await assert.rejects(getScopeIndexConflictDetails(fixture(rows).db,tenant,"22222222-2222-4222-8222-222222222222",6000),stale);
 await assert.rejects(getScopeIndexConflictDetails(fixture(rows).db,tenant,"",6000),/INPUT_INVALID/);
});
test("same-tenant owners with accounting access only; the diagnostic is gated before read",()=>{
 const own={role:"COMPANY_ADMIN",mainCompanySlug:tenant},view=[{moduleKey:"MUHASEBE",canView:true}];
 assert.equal(canReadScopeConflictDetails({...own,permissions:view},tenant),true);
 assert.equal(canReadScopeConflictDetails(own,tenant),false);
 assert.equal(canReadScopeConflictDetails({...own,role:"ACCOUNTING",permissions:view},tenant),false);
 assert.equal(canReadScopeConflictDetails({role:"SUPER_ADMIN",mainCompanySlug:"other"},tenant),false);
 assert.equal(canReadScopeConflictDetails(null,tenant),false);
 const source=readFileSync(new URL("./isnet-office-routes.ts",import.meta.url),"utf8");
 const route=source.slice(source.indexOf('app.get("/api/isnet/office/archive-scope"'),source.indexOf("const runXmlRead"));
 assert.ok(route.indexOf("!canReadScopeConflictDetails(user,tenant)")<route.indexOf("await getScopeIndexConflictDetails"));
 assert.match(route,/Cache-Control","no-store/);
 assert.match(route,/tenants.length!==1/);
 assert.doesNotMatch(route,/waitUntil|\.run\(|\.batch\(|refreshAccessToken/);
});

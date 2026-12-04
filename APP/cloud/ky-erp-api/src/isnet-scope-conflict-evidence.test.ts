import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {classifyScopeIndex,GOOGLE_FOLDER,type ScopeProof,type ScopeNode} from "./isnet-archive-scope.ts";
import {readScopeConflictPdfEvidence} from "./isnet-scope-conflict-evidence.ts";
import type {RepairSource} from "./isnet-scope-index-repair.ts";
const root="MUHASEBE/e-Belgeler",tenant="synthetic",id="11111111-1111-4111-8111-111111111111";
const direction=root+"/direction",oldFolder=direction+"/old",newFolder=direction+"/new";
const oldPath=oldFolder+"/doc.pdf",newPath=newFolder+"/doc.pdf",index={relative_path:oldPath,provider_file_id:"old-id",is_available:1,asset_id:"old-asset",file_asset_id:"old-asset",mime_type:"application/pdf",status:"AVAILABLE",relations:1,active_pointers:1};
const candidate:ScopeNode=["new-id",newPath,"application/pdf"];
const bytes=new TextEncoder().encode("%PDF-1.7 synthetic PDF testing fixture").buffer;
const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
const file=(fileId:string,parent:string)=>({id:fileId,name:"doc.pdf",mimeType:"application/pdf",parents:[parent],trashed:false,size:bytes.byteLength,sha256Checksum:hash,modifiedTime:"synthetic-version",headRevisionId:"revision"});
type Options={nodes?:ScopeNode[];oldMeta?:Record<string,unknown>|null;newMeta?:Record<string,unknown>;newBytes?:ArrayBuffer;oldBytes?:ArrayBuffer;unavailable?:boolean;change?:boolean;otherConfig?:boolean;revisionRace?:boolean;staleRows?:boolean;duplicateLocation?:boolean;candidateRows?:Record<string,unknown>[]};
function fixture(o:Options={}){
 const p:ScopeProof={id,config:{root,connectionId:"connection",remoteRootId:"base",accountId:"account",baseId:"base",driveId:"drive"},state:"REVIEW_REQUIRED",error:"DRIVE_SCOPE_INDEX_MISMATCH",startedAt:1000,queue:[],chain:[{id:"root",name:"e-Belgeler",parentId:"base"}],nodes:[["dir",direction,GOOGLE_FOLDER],["old-parent",oldFolder,GOOGLE_FOLDER],["new-parent",newFolder,GOOGLE_FOLDER],...(o.nodes??[candidate])],pages:1,changeToken:"private-proof"};
 p.diff=classifyScopeIndex(p,[index]).diff;
 let oldReads=0,newReads=0,sourceReads=0;const media:string[]=[];
 const db={prepare(q:string){
  assert.match(q,/^SELECT /);assert.match(q,/main_company_slug=\?/);
  return {bind(...args:any[]){
   if(q.includes("FROM json_store")){assert.equal(args[2],tenant);return{first:async()=>({data:JSON.stringify(p),updated_at:"same"})};}
   assert.deepEqual(args.slice(0,2),[tenant,"connection"]);
   if(q.includes("CASE WHEN UPPER(a.extension)"))return {all:async()=>({results:[index]})};
   if(args[2]===newPath)assert.deepEqual(args,[tenant,"connection",newPath,"new-id",root.length+1,root+"/"]);
   assert.match(q,/active_pointers/);assert.match(q,/r\.main_company_slug=l\.main_company_slug/);
   return {all:async()=>({results:args[2]===oldPath?(++oldReads>1&&o.staleRows?[{...index,relations:2}]:o.duplicateLocation?[index,index]:[{...index,indexed_provider_sha:hash}]):o.candidateRows??[]})};
  }};
 }} as unknown as Cloudflare.Env["DB"];
 const source=async():Promise<RepairSource>=>{
  sourceReads++;if(o.unavailable)throw Error("DRIVE_SCOPE_DIAGNOSTIC_TOKEN_UNAVAILABLE");
  return {config:o.otherConfig?{...p.config,connectionId:"wrong"}:p.config,
   file:async(fid)=>{if(fid==="old-id"){if(o.oldMeta===null)throw Object.assign(Error("gone"),{status:404});return o.oldMeta??file(fid,"old-parent");}
    if(++newReads===2&&o.revisionRace)return {...file(fid,"new-parent"),headRevisionId:"different"};
    return o.newMeta??file(fid,"new-parent");
   },
   bytes:async(fid)=>{media.push(fid);return (fid==="old-id"?o.oldBytes:o.newBytes)??bytes;},
   resolve:async()=>{throw Error("unexpected resolve");},
   children:async()=>{throw Error("unexpected children");},
   changes:async()=>({newStartPageToken:"next",changes:o.change?[{fileId:"new-id"}]:[]}),
  };
 };
 return {run:()=>readScopeConflictPdfEvidence(db,tenant,id,source,()=>2000),media,gets:()=>sourceReads};
}
test("compares both real byte hashes and safe relation counts without disclosing private IDs or hashes",async()=>{
 const f=fixture(),v=await f.run();
 assert.equal(v.status,"EXACT_BYTES_ONLY");assert.equal(v.identity,"DIFFERENT");assert.deepEqual(v.oldUsage,{relations:1,activePointers:1});assert.equal(v.candidateUsage,null);
 assert.deepEqual(f.media,["new-id","old-id"]);
 assert.doesNotMatch(JSON.stringify(v),new RegExp("old-id|new-id|old-asset|private-proof|"+hash));
});
test("candidate usage includes an earlier same-identity in-scope index location",async()=>{
 const f=fixture({candidateRows:[{...index,relative_path:newFolder+"/earlier.pdf",provider_file_id:"new-id",asset_id:"candidate-asset",relations:2,active_pointers:1}]});
 assert.deepEqual((await f.run()).candidateUsage,{relations:2,activePointers:1});
});
test("equal indexed SHA never substitutes for old original bytes; provider 404 is ambiguous",async()=>{
 for(const [oldMeta,providerStatus] of [[null,"INSUFFICIENT"],[{id:"old-id",trashed:true},"TRASHED"],[file("old-id","outside"),"AVAILABLE"]] as const){
  const f=fixture({oldMeta}),r=await f.run();
  assert.equal(r.status,"INSUFFICIENT");assert.equal(r.oldProvider,providerStatus);assert.equal(r.indexedSha,"MATCH");assert.deepEqual(f.media,["new-id"]);
 }
});
test("two valid PDFs with unequal actual hashes remain different",async()=>{
 const oldBytes=new TextEncoder().encode("%PDF-1.7 different original test fixture").buffer;
 const sha256Checksum=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",oldBytes)),n=>n.toString(16).padStart(2,"0")).join("");
 const f=fixture({oldBytes,oldMeta:{...file("old-id","old-parent"),size:oldBytes.byteLength,sha256Checksum}});
 const r=await f.run();
 assert.equal(r.status,"CONTENT_DIFFERS");assert.deepEqual(f.media,["new-id","old-id"]);
});
test("missing or multiple candidates, duplicate rows and conflicting indexed candidate do not open the provider",async()=>{
 for(const [o,status] of [[{nodes:[]},"NO_CANDIDATE"],[{nodes:[candidate,["other-id",direction+"/separate/doc.pdf","application/pdf"] as ScopeNode]},"MULTIPLE_CANDIDATES"],[{duplicateLocation:true},"INDEX_AMBIGUOUS"],[{candidateRows:[index]},"INDEX_AMBIGUOUS"]] as const){
  const f=fixture(o as Options);assert.equal((await f.run()).status,status);assert.equal(f.gets(),0);
 }
});
test("expired account, invalid parents and wrong media fail insufficient without candidate disclosure of raw data",async()=>{
 for(const o of [{unavailable:true},{newMeta:file("new-id","wrong")},{newBytes:new ArrayBuffer(32)}]){
  const f=fixture(o);const v=await f.run();assert.equal(v.status,"INSUFFICIENT");assert.equal(v.indexedSha,"UNKNOWN");
 }
});
test("changed binding, Drive revision, Drive checkpoint or index state aborts without exposing a receipt",async()=>{
 for(const o of [{change:true},{otherConfig:true},{revisionRace:true},{staleRows:true}]){
  const f=fixture(o); await assert.rejects(f.run(),/DRIVE_SCOPE_DIAGNOSTIC_STALE/);
  if(o.otherConfig)assert.equal(f.media.length,0);
 }
});
test("canonical route uses same-owner read gate and provider proof mode does not refresh or reconnect",()=>{
 const routes=readFileSync(new URL("./isnet-office-routes.ts",import.meta.url),"utf8"), oauth=readFileSync(new URL("./file-hub-cloud-oauth.ts",import.meta.url),"utf8");
 const start=routes.indexOf('app.get("/api/isnet/office/archive-scope"'),route=routes.slice(start,routes.indexOf("const runXmlRead",start));
 assert.ok(route.indexOf("!canReadScopeConflictDetails(user,tenant)")<route.indexOf("await readScopeConflictPdfEvidence"));
 assert.doesNotMatch(route,/waitUntil|\.run\(|\.batch\(/);
 assert.match(oauth,/if\(!allowRefresh\)throw Error\("DRIVE_SCOPE_DIAGNOSTIC_TOKEN_UNAVAILABLE"\)[\s\S]*account = await refreshProviderToken/);
 assert.match(oauth,/connectionAccount\(c,slug,selected.connectionId,!diagnosticSignal\)/);
 assert.match(oauth,/isnetScopeSource\(c,slug,AbortSignal.timeout\(12000\)\)/);
});

test("production migration SQL reads exact tenant and all three active ERP pointers",async()=>{
 const sql=new DatabaseSync(":memory:");
 try{
  for(const name of ["0030_file_hub_multistorage.sql","0034_accounting_document_core.sql"])sql.exec(readFileSync(new URL("../migrations/"+name,import.meta.url),"utf8"));
  sql.exec("CREATE TABLE json_store(id TEXT,scope TEXT,main_company_slug TEXT,data TEXT,updated_at TEXT)");
  const scopedIndex={...index,file_asset_id:"asset",asset_id:"asset"};
  const p:ScopeProof={id,config:{root,connectionId:"connection",remoteRootId:"base",accountId:"account",baseId:"base",driveId:"drive"},state:"REVIEW_REQUIRED",error:"DRIVE_SCOPE_INDEX_MISMATCH",startedAt:1000,queue:[],nodes:[candidate],chain:[{id:"root",name:"e-Belgeler",parentId:"base"}],pages:1,changeToken:"private"};
  p.diff=classifyScopeIndex(p,[scopedIndex]).diff;
  sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?)").run("ISNET_EBELGE_ROOT_PROOF_V1:"+tenant,"ISNET_EBELGE_ROOT_PROOF_V1",tenant,JSON.stringify(p),"now");
  sql.prepare("INSERT INTO file_hub_connections(id,main_company_slug,provider_type,name,created_at,updated_at) VALUES(?,?,?,?,?,?)").run("connection",tenant,"GOOGLE_DRIVE","Fixture","now","now");
  sql.prepare("INSERT INTO file_hub_assets(id,main_company_slug,file_name,mime_type,size_bytes,sha256,status,source_type,first_seen_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run("asset",tenant,"doc.pdf","application/pdf",bytes.byteLength,hash,"AVAILABLE","CLOUD_API","now","now","now","now");
  sql.prepare("INSERT INTO file_hub_locations(id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,location_role,is_available,provider_modified_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run("location",tenant,"asset","connection","old-id",oldPath,"PRIMARY",1,"now","now","now","now");
  const doc=sql.prepare("INSERT INTO accounting_documents(id,main_company_slug,file_asset_id,xml_file_asset_id,pdf_file_asset_id,created_at,updated_at,deleted_at) VALUES(?,?,?,?,?,?,?,?)");
  doc.run("primary",tenant,"asset",null,null,"now","now",null);doc.run("xml",tenant,null,"asset",null,"now","now",null);doc.run("pdf",tenant,null,null,"asset","now","now",null);
  doc.run("other-tenant","other",null,null,"asset","now","now",null);doc.run("deleted",tenant,null,null,"asset","now","now","now");
  const rel=sql.prepare("INSERT INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)");
  rel.run("own",tenant,"asset","DOCUMENT","pdf","PDF","now","now");rel.run("other","other","asset","DOCUMENT","other-tenant","PDF","now","now");
  const db={prepare(q:string){assert.match(q,/^SELECT /);return{bind(...a:any[]){const stmt=sql.prepare(q);return{first:async()=>stmt.get(...a)??null,all:async()=>({results:stmt.all(...a)})};}};}} as unknown as Cloudflare.Env["DB"];
  const r=await readScopeConflictPdfEvidence(db,tenant,id,async()=>{throw Error("token unavailable");},()=>2000);
  assert.deepEqual(r.oldUsage,{relations:1,activePointers:3});assert.equal(r.status,"INSUFFICIENT");
 }finally{sql.close();}
});

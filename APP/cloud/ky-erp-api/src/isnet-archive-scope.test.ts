import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {addScopePage,assertScopeIndex,scopeChangeRelevant,stepScopeProof,requireScopeProof,queueScopeVerification,getScopeProofView,expireScopeRepair,refreshReadyScopeProof,scopeRefreshDecision,SCOPE_REPAIR_HISTORY,GOOGLE_FOLDER,SCOPE_QUEUE_SQL,scopeQueueArgs,type ScopeProof,type ScopeSource} from "./isnet-archive-scope.ts";
const root="MUHASEBE/e-Belgeler",config={connectionId:"conn",root,remoteRootId:"root",accountId:"account",baseId:"base",driveId:""},chain=[{id:"m",parentId:"base",name:"MUHASEBE"},{id:"e",parentId:"m",name:"e-Belgeler"}];
const child=(id:string,name:string,mimeType:string,parent:string)=>({id,name,mimeType,parents:[parent]});
const initial=():ScopeProof=>({id:"proof",config,state:"SCANNING",startedAt:1,queue:[{id:"e",path:root,token:""}],nodes:[],chain,changeToken:"start",pages:0});
const complete=()=>{const p=initial();addScopePage(p,{files:[child("f","Gelen e-Fatura",GOOGLE_FOLDER,"e")]});addScopePage(p,{files:[child("x","x.xml","application/xml","f"),child("p","x.pdf","application/pdf","f")]});return p};
const rows=[{relative_path:root+"/Gelen e-Fatura/x.xml",provider_file_id:"x",file_asset_id:"ax",asset_id:"ax",is_available:1,status:"AVAILABLE",extension:"XML",xml_links:1},{relative_path:root+"/Gelen e-Fatura/x.pdf",provider_file_id:"p",file_asset_id:"ap",asset_id:"ap",is_available:1,status:"AVAILABLE",extension:"PDF",xml_links:0}];
test("whole subtree and paginated files required; unrelated design change irrelevant",()=>{const p=initial();addScopePage(p,{files:[child("f","Gelen e-Fatura",GOOGLE_FOLDER,"e")],nextPageToken:"next"});assert.throws(()=>assertScopeIndex(p,rows),/INCOMPLETE/);addScopePage(p,{files:[]});addScopePage(p,{files:[child("x","x.xml","application/xml","f"),child("p","x.pdf","application/pdf","f")]});assert.doesNotThrow(()=>assertScopeIndex(p,rows));assert.equal(scopeChangeRelevant(p,{fileId:"desen",file:{name:"Giden Desenler",parents:["design"]}}),false);assert.equal(scopeChangeRelevant(p,{fileId:"new",file:{name:"x.xml",parents:["f"]}}),true)});
test("same path different provider ID or repeated folder across pages fails",()=>{const p=initial();addScopePage(p,{files:[child("f","Gelen e-Fatura",GOOGLE_FOLDER,"e")],nextPageToken:"next"});assert.throws(()=>addScopePage(p,{files:[child("other","Gelen e-Fatura",GOOGLE_FOLDER,"e")]}),/PATH_IDENTITY_CONFLICT/);assert.throws(()=>addScopePage(initial(),{files:[],incompleteSearch:true}),/INCOMPLETE/)});
test("missing index, stale path, mismatched identity, unavailable or unlinked XML remain blocked",()=>{for(const bad of [rows.slice(0,1),[{...rows[0],provider_file_id:"other"},rows[1]],[{...rows[0],xml_links:0},rows[1]],[{...rows[0],xml_links:2},rows[1]],[{...rows[0],is_available:0},rows[1]],[...rows,{...rows[0],relative_path:root+"/extra.xml",provider_file_id:"z"}]])assert.throws(()=>assertScopeIndex(complete(),bad),/DRIVE_SCOPE_/);assert.doesNotThrow(()=>assertScopeIndex(complete(),rows))});
test("known file removal, new child and ancestor replacement invalidate proof; unrelated removal does not",()=>{const p=complete();assert.equal(scopeChangeRelevant(p,{fileId:"x",removed:true}),true);assert.equal(scopeChangeRelevant(p,{fileId:"new",file:{name:"y",parents:["f"]}}),true);assert.equal(scopeChangeRelevant(p,{fileId:"new",file:{name:"MUHASEBE",parents:["base"]}}),true);assert.equal(scopeChangeRelevant(p,{fileId:"design",removed:true}),false);assert.equal(scopeChangeRelevant(p,{fileId:"unknown",file:{}}),true)});
function fixture(){
 const sql=new DatabaseSync(":memory:");sql.exec("CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,file_name TEXT,data TEXT,created_at TEXT,updated_at TEXT); CREATE TABLE file_hub_locations(main_company_slug TEXT,storage_connection_id TEXT,relative_path TEXT,provider_file_id TEXT,file_asset_id TEXT,is_available INTEGER); CREATE TABLE file_hub_assets(id TEXT,main_company_slug TEXT,status TEXT,extension TEXT,mime_type TEXT,size_bytes INTEGER,metadata TEXT,file_name TEXT); CREATE TABLE file_hub_relations(main_company_slug TEXT,file_asset_id TEXT,entity_type TEXT,entity_id TEXT,relation_type TEXT); CREATE TABLE accounting_documents(id TEXT,main_company_slug TEXT,deleted_at TEXT,xml_file_asset_id TEXT); CREATE TABLE file_hub_connections(id TEXT,connection_status TEXT,last_error TEXT); INSERT INTO file_hub_connections VALUES('conn','ERROR','CLOUD_PATH_IDENTITY_CONFLICT');");
 for(const row of rows){sql.prepare("INSERT INTO file_hub_locations VALUES(?,?,?,?,?,?)").run("tenant","conn",row.relative_path,row.provider_file_id,row.file_asset_id,1);sql.prepare("INSERT INTO file_hub_assets(id,main_company_slug,status,extension,file_name) VALUES(?,?,?,?,?)").run(row.asset_id,"tenant","AVAILABLE",row.extension,row.relative_path.split("/").pop())}
 sql.exec("INSERT INTO accounting_documents VALUES('doc','tenant',NULL,'ax'); INSERT INTO file_hub_relations VALUES('tenant','ax','DOCUMENT','doc','XML');");
 const db={
  prepare(q:string){
   return {bind(...args:any[]){
    return {
     q,args,
     async first(){return sql.prepare(q).get(...args)??null},
     async all(){return {results:sql.prepare(q).all(...args)}},
     async run(){return {meta:{changes:sql.prepare(q).run(...args).changes}}}
    };
   }};
  },
  async batch(statements:any[]){sql.exec("BEGIN IMMEDIATE");try{const out=statements.map(st=>({meta:{changes:sql.prepare(st.q).run(...st.args).changes}}));sql.exec("COMMIT");return out}catch(e){sql.exec("ROLLBACK");throw e}}
 } as unknown as Cloudflare.Env["DB"];
 let changes:any[]=[];const source:ScopeSource={config,resolve:async()=>({chain,token:"start"}),children:async(id)=>({files:id==="e"?[child("f","Gelen e-Fatura",GOOGLE_FOLDER,"e")]:[child("x","x.xml","application/xml","f"),child("p","x.pdf","application/pdf","f")]}),changes:async()=>({changes,newStartPageToken:"end"})};
 return{sql,db,source,setChanges:(v:any[])=>{changes=v}};
}
test("SQLite checkpoint and admission pass with global DESEN error; scope changes invalidate proof",async()=>{const f=fixture();try{await assert.rejects(requireScopeProof(f.db,"tenant",f.source,false),/DRIVE_INDEX_NOT_READY/);const result=await stepScopeProof(f.db,"tenant",f.source,true);assert.equal(result?.state,"READY");assert.equal(result?.files,2);assert.ok(await requireScopeProof(f.db,"tenant",f.source,false));assert.equal(f.sql.prepare("SELECT connection_status FROM file_hub_connections").get()?.connection_status,"ERROR");assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM file_hub_relations").get()?.n,1);f.setChanges([{fileId:"design",file:{parents:["elsewhere"],name:"giden"}}]);assert.ok(await requireScopeProof(f.db,"tenant",f.source,false));f.setChanges([{fileId:"new",file:{parents:["f"],name:"new.xml"}}]);await assert.rejects(requireScopeProof(f.db,"tenant",f.source,false),/DRIVE_SCOPE_CHANGED/);await assert.rejects(requireScopeProof(f.db,"tenant",f.source,true),/DRIVE_SCOPE_NOT_READY/)}finally{f.sql.close()}});
test("changed binding, other tenant and unlinked XML never consume proof",async()=>{const f=fixture();try{await stepScopeProof(f.db,"tenant",f.source,true);await assert.rejects(requireScopeProof(f.db,"other",f.source,false),/INDEX_NOT_READY/);await assert.rejects(requireScopeProof(f.db,"tenant",{...f.source,config:{...config,accountId:"other"}},false),/SCOPE_NOT_READY/);f.sql.exec("DELETE FROM file_hub_relations");await assert.rejects(requireScopeProof(f.db,"tenant",f.source,false),/UNLINKED_XML/)}finally{f.sql.close()}});
test("failed new traversal invalidates previous proof even when root resolution fails",async()=>{const f=fixture();try{await stepScopeProof(f.db,"tenant",f.source,true);const fail={...f.source,resolve:async()=>{throw Error("DRIVE_SCOPE_ROOT_UNVERIFIED")}};assert.equal((await stepScopeProof(f.db,"tenant",fail,true))?.state,"REVIEW_REQUIRED");await assert.rejects(requireScopeProof(f.db,"tenant",f.source,true),/SCOPE_NOT_READY/)}finally{f.sql.close()}});

test("atomic SQL proof gate rejects stale, missing, concurrent restart and wrong root; unrelated global error remains",async()=>{const f=fixture();try{
 const stamp=Date.now(),allowed=(id:string|null,b=config)=>Number(f.sql.prepare("SELECT "+SCOPE_QUEUE_SQL+" n").get(...scopeQueueArgs("tenant",id,b,stamp))?.n);
 assert.equal(allowed(null),1);await stepScopeProof(f.db,"tenant",f.source,true,()=>stamp);
 const id=await requireScopeProof(f.db,"tenant",f.source,false,()=>stamp);assert.ok(id);
 assert.equal(allowed(id),1);assert.equal(allowed(null),0);assert.equal(allowed(id,{...config,root:"DESEN"}),0);assert.equal(allowed("bad"),0);
 const later=stamp+31*60000;assert.equal(Number(f.sql.prepare("SELECT "+SCOPE_QUEUE_SQL+" n").get(...scopeQueueArgs("tenant",id,config,later))?.n),0);
 await stepScopeProof(f.db,"tenant",{...f.source,resolve:async()=>{throw Error("DRIVE_SCOPE_ROOT_UNVERIFIED")}},true,()=>stamp+1);
 assert.equal(allowed(id),0);assert.equal(allowed(null),0);
 }finally{f.sql.close()}});

test("durable scope request is replay safe and an existing scanning proof is never replaced",async()=>{const f=fixture();try{
 const id=crypto.randomUUID(),now=Date.now(),input={requestId:id,expectedProofId:null,restart:true};
 const one=await queueScopeVerification(f.db,"tenant",config,input,now),two=await queueScopeVerification(f.db,"tenant",config,input,now+1),three=await queueScopeVerification(f.db,"tenant",config,{...input,requestId:crypto.randomUUID()},now+2);
 assert.equal(one?.proofId,two?.proofId);assert.equal(one?.proofId,three?.proofId);
 assert.equal((await getScopeProofView(f.db,"tenant"))?.pendingFolders,0);
 assert.equal((await stepScopeProof(f.db,"tenant",f.source,false,()=>now+3))?.state,"READY");
 const stale=await queueScopeVerification(f.db,"tenant",config,input,now+4);assert.equal(stale?.proofId,one?.proofId);assert.equal(stale?.state,"READY");
 }finally{f.sql.close()}});
test("timeout and 5xx after a committed page retain cursor; retry completes without duplicate nodes",async()=>{const f=fixture();try{
 const now=Date.now();let failures=0;const source={...f.source,children:async(id:string,token:string)=>{if(id==="f"&&failures++<2)throw Object.assign(Error("transient"),failures===1?{name:"TimeoutError"}:{status:503});return f.source.children(id,token)}};
 const first=await stepScopeProof(f.db,"tenant",source,true,()=>now);assert.equal(first?.state,"SCANNING");assert.equal(first?.pages,1);assert.equal(first?.pendingFolders,1);assert.equal(first?.retry?.code,"DRIVE_SCOPE_TIMEOUT");
 const early=await stepScopeProof(f.db,"tenant",source,false,()=>now+1);assert.equal(early?.pages,1);assert.equal(failures,1);
 const second=await stepScopeProof(f.db,"tenant",source,false,()=>now+11000);assert.equal(second?.retry?.httpStatus,503);assert.equal(second?.pages,1);
 const third=await stepScopeProof(f.db,"tenant",source,false,()=>now+33000);assert.equal(third?.state,"READY");assert.equal(third?.files,2);assert.equal(third?.pages,2);
 }finally{f.sql.close()}});
test("legacy checkpoint adopts timestamp; stale continuation cannot overwrite newer committed page",async()=>{const f=fixture();try{
 const now=Date.now(),p={...initial(),startedAt:now};f.sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?,?,?)").run("ISNET_EBELGE_ROOT_PROOF_V1:tenant","ISNET_EBELGE_ROOT_PROOF_V1","tenant","proof",JSON.stringify(p),"","legacy");
 const [a,b]=await Promise.all([stepScopeProof(f.db,"tenant",f.source,false,()=>now),stepScopeProof(f.db,"tenant",f.source,false,()=>now)]);
 assert.equal(a?.proofId,"proof");assert.equal(b?.proofId,"proof");const final=await stepScopeProof(f.db,"tenant",f.source,false,()=>now+1);assert.equal(final?.state,"READY");assert.equal(final?.pages,2);assert.equal(final?.files,2);
 }finally{f.sql.close()}});

test("explicit resume of transient failed proof preserves existing folder cursor",async()=>{const f=fixture();try{
 const now=Date.now(),p={...initial(),startedAt:now,state:"REVIEW_REQUIRED" as const,error:"DRIVE_SCOPE_PROVIDER_UNAVAILABLE"};
 f.sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?,?,?)").run("ISNET_EBELGE_ROOT_PROOF_V1:tenant","ISNET_EBELGE_ROOT_PROOF_V1","tenant","proof",JSON.stringify(p),"","legacy");
 const resumed=await queueScopeVerification(f.db,"tenant",config,{requestId:crypto.randomUUID(),expectedProofId:"proof",restart:true},now);
 assert.equal(resumed?.proofId,"proof");assert.equal(resumed?.pendingFolders,1);assert.equal(resumed?.state,"SCANNING");
 assert.equal((await stepScopeProof(f.db,"tenant",f.source,false,()=>now))?.state,"READY");
 }finally{f.sql.close()}});

test("expired ACTIVE repair is fenced, archived intact and concurrent restart creates one independent proof",async()=>{const f=fixture();try{
 const now=Date.now(),old:ScopeProof={...complete(),state:"REVIEW_REQUIRED",error:"DRIVE_SCOPE_INDEX_MISMATCH",startedAt:now-7200000,repair:{id:"repair",state:"ACTIVE",items:[{kind:"PDF_INDEX",node:["p",root+"/Gelen e-Fatura/x.pdf","application/pdf"]}],authorizedAt:now-1000,lastProgressAt:now-500,remaining:1}};
 f.sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?,?,?)").run("ISNET_EBELGE_ROOT_PROOF_V1:tenant","ISNET_EBELGE_ROOT_PROOF_V1","tenant","proof",JSON.stringify(old),"","legacy");
 await assert.rejects(queueScopeVerification(f.db,"tenant",config,{requestId:crypto.randomUUID(),expectedProofId:old.id,restart:true},now-1),/REFRESH_REQUIRED/);
 assert.equal(await expireScopeRepair(f.db,"tenant",now),true);
 assert.equal((await getScopeProofView(f.db,"tenant"))?.repair?.error,"DRIVE_SCOPE_REPAIR_EXPIRED");
 const request=()=>queueScopeVerification(f.db,"tenant",config,{requestId:crypto.randomUUID(),expectedProofId:old.id,restart:true},now);
 const [one,two]=await Promise.all([request(),request()]);assert.equal(one?.proofId,two?.proofId);assert.notEqual(one?.proofId,old.id);
 const history=f.sql.prepare("SELECT data FROM json_store WHERE scope=?").all(SCOPE_REPAIR_HISTORY);assert.equal(history.length,1);
 const archived=JSON.parse(String(history[0]?.data));assert.deepEqual(archived.repair.items,old.repair!.items);assert.equal(archived.repair.id,"repair");assert.equal(archived.repair.lastProgressAt,now-500);
 await assert.rejects(requireScopeProof(f.db,"tenant",f.source,false),/NOT_READY/);
 assert.equal((await stepScopeProof(f.db,"tenant",f.source,false,()=>now+1))?.state,"READY");
 }finally{f.sql.close()}});

test("unchanged scoped change feed renews READY without listing folders or replacing proof",async()=>{const f=fixture();try{
 const start=Date.now(),later=start+31*60000, old=await stepScopeProof(f.db,"tenant",f.source,true,()=>start);
 const p=JSON.parse(String(f.sql.prepare("SELECT data FROM json_store").get()?.data)) as ScopeProof;
 assert.equal(scopeRefreshDecision(p,later),"REFRESH");
 const noList=async():Promise<never>=>{throw Error("UNEXPECTED_FULL_LIST")};
 f.setChanges([{fileId:"outside",file:{name:"design.png",parents:["outside-folder"]}}]);
 assert.equal(await refreshReadyScopeProof(f.db,"tenant",{...f.source,resolve:noList,children:noList},()=>later),"RENEWED");
 const renewed=await getScopeProofView(f.db,"tenant");assert.equal(renewed?.proofId,old?.proofId);assert.equal(renewed?.pages,old?.pages);assert.equal(renewed?.completedAt,later);
 }finally{f.sql.close()}});

test("a relevant change or D1 mismatch cannot renew READY",async()=>{const f=fixture();try{
 const start=Date.now(),later=start+31*60000;await stepScopeProof(f.db,"tenant",f.source,true,()=>start);
 f.setChanges([{fileId:"p",removed:true}]);
 assert.equal(await refreshReadyScopeProof(f.db,"tenant",f.source,()=>later),"REVIEW_REQUIRED");
 assert.equal((await getScopeProofView(f.db,"tenant"))?.state,"REVIEW_REQUIRED");
 f.setChanges([]);await stepScopeProof(f.db,"tenant",f.source,true,()=>start);f.sql.exec("DELETE FROM file_hub_relations");
 assert.equal(await refreshReadyScopeProof(f.db,"tenant",f.source,()=>later),"REVIEW_REQUIRED");
 assert.equal((await getScopeProofView(f.db,"tenant"))?.completedAt,start);
 }finally{f.sql.close()}});

test("paged delta checkpoints the cursor without extending admission until its final page",async()=>{const f=fixture();try{
 const start=Date.now(),later=start+31*60000;await stepScopeProof(f.db,"tenant",f.source,true,()=>start);
 let i=0;const seen:string[]=[];const source:ScopeSource={...f.source,changes:async(token)=>{seen.push(token);return ++i<=4?{changes:[],nextPageToken:"d"+i}:{changes:[],newStartPageToken:"done"}}};
 assert.equal(await refreshReadyScopeProof(f.db,"tenant",source,()=>later),"PENDING");
 assert.equal((await getScopeProofView(f.db,"tenant"))?.completedAt,start);
 assert.equal(await refreshReadyScopeProof(f.db,"tenant",source,()=>later),"RENEWED");
 assert.deepEqual(seen,["end","d1","d2","d3","d4"]);
 }finally{f.sql.close()}});

const deltaSha="a".repeat(64);
const pdfDelta=(id:string,name:string)=>({id,name,mimeType:"application/pdf",parents:["f"],size:"100",sha256Checksum:deltaSha,modifiedTime:"2026-12-05T10:00:00Z",headRevisionId:"rev1"});
function indexedPdf(f:ReturnType<typeof fixture>,id:string,name:string){
 const asset="a"+id;f.sql.prepare("INSERT INTO file_hub_assets(id,main_company_slug,status,extension,mime_type,size_bytes,metadata,file_name) VALUES(?,?,?,?,?,?,?,?)").run(asset,"tenant","AVAILABLE","PDF","application/pdf",100,JSON.stringify({providerSha256:deltaSha}),name);
 f.sql.prepare("INSERT INTO file_hub_locations VALUES(?,?,?,?,?,?)").run("tenant","conn",root+"/Gelen e-Fatura/"+name,id,asset,1);
}
function deltaSource(f:ReturnType<typeof fixture>,file:ReturnType<typeof pdfDelta>){
 const reads:string[]=[];const fail=async():Promise<never>=>{throw Error("UNEXPECTED_FULL_LIST")};
 const source:ScopeSource={...f.source,resolve:fail,children:fail,file:async id=>{reads.push(id);return file},changes:async token=>token==="end"?{changes:[{fileId:file.id,file:{id:file.id,name:file.name,parents:file.parents}}],newStartPageToken:"delta"}:{changes:[],newStartPageToken:"stable"}};
 return {source,reads};
}
test("one new independently indexed PDF updates only its proof node without folder traversal; replay is idempotent",async()=>{const f=fixture();try{
 const now=Date.now(),later=now+31*60000,old=await stepScopeProof(f.db,"tenant",f.source,true,()=>now);
 indexedPdf(f,"p2","new.pdf");const {source,reads}=deltaSource(f,pdfDelta("p2","new.pdf"));
 const [a,b]=await Promise.all([refreshReadyScopeProof(f.db,"tenant",source,()=>later),refreshReadyScopeProof(f.db,"tenant",source,()=>later)]);
 assert.ok([a,b].includes("RENEWED"));assert.ok([a,b].includes("UNCHANGED"));
 const first=await getScopeProofView(f.db,"tenant");assert.equal(first?.state,"READY");assert.equal(first?.files,3);assert.notEqual(first?.proofId,old?.proofId);assert.ok(reads.every(id=>id==="p2"));
 assert.equal(await refreshReadyScopeProof(f.db,"tenant",source,()=>later+1),"RENEWED");assert.equal((await getScopeProofView(f.db,"tenant"))?.files,3);
 assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM file_hub_locations").get()?.n,3);assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM accounting_documents").get()?.n,1);
 }finally{f.sql.close()}});
test("one changed existing PDF with exact indexed SHA-256 renews without duplicates",async()=>{const f=fixture();try{
 const now=Date.now();await stepScopeProof(f.db,"tenant",f.source,true,()=>now);
 f.sql.prepare("UPDATE file_hub_assets SET mime_type=?,size_bytes=?,metadata=? WHERE id='ap'").run("application/pdf",100,JSON.stringify({providerSha256:deltaSha}));
 const {source,reads}=deltaSource(f,pdfDelta("p","x.pdf"));assert.equal(await refreshReadyScopeProof(f.db,"tenant",source,()=>now+31*60000),"RENEWED");
 assert.deepEqual(reads,["p","p"]);assert.equal((await getScopeProofView(f.db,"tenant"))?.files,2);
 }finally{f.sql.close()}});
test("unindexed PDF, changed SHA, moved file, mismatched identity, root change and expired cursor fail closed",async()=>{
 for(const mode of ["unindexed","sha","move","identity","root","cursor","xml"]){
  const f=fixture();try{
   const now=Date.now();await stepScopeProof(f.db,"tenant",f.source,true,()=>now);
   if(mode!=="unindexed")indexedPdf(f,"p2","new.pdf");
   const m=pdfDelta("p2","new.pdf"),{source}=deltaSource(f,m);
   if(mode==="sha")m.sha256Checksum="b".repeat(64);
   if(mode==="move"){m.id="p";m.parents=["elsewhere"];}
   if(mode==="identity")source.file=async()=>({...m,id:"different"});
   if(mode==="root")source.config={...config,remoteRootId:"different"};
   if(mode==="cursor")source.changes=async()=>{throw Object.assign(Error("expired"),{status:410})};
   if(mode==="xml")m.mimeType="application/xml";
   assert.equal(await refreshReadyScopeProof(f.db,"tenant",source,()=>now+31*60000),"REVIEW_REQUIRED",mode);
   const view=await getScopeProofView(f.db,"tenant");assert.equal(view?.state,"REVIEW_REQUIRED",mode);assert.equal(view?.files,2,mode);
   assert.equal(scopeRefreshDecision(JSON.parse(String(f.sql.prepare("SELECT data FROM json_store").get()?.data)),now+32*60000),"NONE",mode);
   await assert.rejects(requireScopeProof(f.db,"tenant",source,false,()=>now+31*60000),/NOT_READY/);
  }finally{f.sql.close()}
 }
});

test("admission before idle maintenance validates the same single PDF delta and fences the old proof",async()=>{const f=fixture();try{
 const now=Date.now(),old=await stepScopeProof(f.db,"tenant",f.source,true,()=>now);
 indexedPdf(f,"p2","new.pdf");const {source,reads}=deltaSource(f,pdfDelta("p2","new.pdf"));
 const next=await requireScopeProof(f.db,"tenant",source,false,()=>now+1);
 assert.notEqual(next,old?.proofId);assert.deepEqual(reads,["p2","p2"]);
 const view=await getScopeProofView(f.db,"tenant");assert.equal(view?.state,"READY");assert.equal(view?.files,3);assert.equal(view?.proofId,next);
 const gate=(id:string)=>Number(f.sql.prepare("SELECT "+SCOPE_QUEUE_SQL+" n").get(...scopeQueueArgs("tenant",id,config,now+1))?.n);
 assert.equal(gate(String(old?.proofId)),0);assert.equal(gate(String(next)),1);
 }finally{f.sql.close()}});

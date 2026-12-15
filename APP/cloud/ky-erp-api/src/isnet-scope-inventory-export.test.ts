import test from "node:test";
import assert from "node:assert/strict";
import {fixture,tenant,other} from "../qa/isnet-preaccept-fixture.ts";
import {readStoredScopeInventory} from "./isnet-scope-inventory-export.ts";
import {SCOPE_PROOF,type ScopeProof} from "./isnet-archive-scope.ts";
const root="MUHASEBE/e-Belgeler",folder=root+"/Gelen e-Fatura",proofId="11111111-1111-4111-8111-111111111111",stamp="2026-12-15T00:00:00Z",hash="a".repeat(64);
function setup(n=4320,missing=88){
 const f=fixture(),sql=f.sql,db=f.c.env.DB as unknown as Cloudflare.Env["DB"];
 const proof:ScopeProof={id:proofId,checkpoint:"checkpoint-1",config:{connectionId:"qa-c",root,remoteRootId:"base",accountId:"not-exported",baseId:"base",driveId:""},state:"REVIEW_REQUIRED",error:"DRIVE_SCOPE_INDEX_MISMATCH",startedAt:Date.parse(stamp),queue:[],nodes:[["dir",folder,"application/vnd.google-apps.folder"]],chain:[{id:"m",parentId:"base",name:"MUHASEBE"},{id:"root",parentId:"m",name:"e-Belgeler"}],changeToken:"not-exported",pages:10,diff:{missingPdf:missing,pathDiff:n,missingOther:0,conflicts:0,unlinkedXml:0}};
 const insertAsset=sql.prepare("INSERT INTO file_hub_assets(id,main_company_slug,file_name,extension,mime_type,sha256,size_bytes,status,metadata,first_seen_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)");
 const insertLocation=sql.prepare("INSERT INTO file_hub_locations(id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,is_available,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,1,?,?,?)");
 const add=(i:number,t=tenant,conn="qa-c",path=folder+"/old-"+i+".pdf")=>{
  const id=t+"-"+i;
  insertAsset.run("a-"+id,t,"file-"+i+".pdf","PDF","application/pdf",hash,100,"AVAILABLE",JSON.stringify({providerSha256:hash,providerRevision:"rev-"+i,secret:"not-exported"}),stamp,stamp,stamp,stamp);
  insertLocation.run("l-"+id,t,"a-"+id,conn,"p-"+i,path,stamp,stamp,stamp);
 };
 sql.exec("BEGIN");
 for(const c of ["qa-c","other-connection"])sql.prepare("INSERT INTO file_hub_connections(id,main_company_slug,provider_type,name,sync_mode,remote_root_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(c,tenant,"GOOGLE_DRIVE","QA","CLOUD_API","base",stamp,stamp);
 for(let i=0;i<n+missing;i++){proof.nodes.push(["p-"+i,folder+"/file-"+i+".pdf","application/pdf"]);if(i<n)add(i)}
 add(n+missing+1,other);add(n+missing+2,tenant,"other-connection");add(n+missing+3,tenant,"qa-c","DESEN/private.pdf");
 const doc="qa-doc",asset="a-"+tenant+"-0",outside="a-"+other+"-"+(n+missing+1),ettn="abcdef12-abcd-4abc-8def-abcdef123456";
 sql.prepare("INSERT INTO accounting_documents(id,main_company_slug,uuid,direction,document_type,issue_date,pdf_file_asset_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)").run(doc,tenant,ettn,"INCOMING","GELEN_FATURA","2026-12-01",asset,stamp,stamp);
 sql.prepare("INSERT INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run("qa-rel",tenant,asset,"DOCUMENT",doc,"PDF",stamp,stamp);
 sql.prepare("INSERT INTO accounting_documents(id,main_company_slug,uuid,pdf_file_asset_id,created_at,updated_at) VALUES(?,?,?,?,?,?)").run("other-doc",other,ettn,outside,stamp,stamp);
 sql.prepare("INSERT INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run("other-rel",other,outside,"DOCUMENT","other-doc","PDF",stamp,stamp);

 sql.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run(SCOPE_PROOF+":"+tenant,SCOPE_PROOF,tenant,"proof",JSON.stringify(proof),stamp,stamp);
 sql.exec("COMMIT");
 return {...f,db,proof,add};
}
test("stored proof export of 4408 synthetic candidates is complete, same tenant/root, read-only, missing evidence remains null",async()=>{
 const f=setup();try{
  const before=f.sql.prepare("SELECT total_changes() n").get()?.n;
  const v=await readStoredScopeInventory(f.db,tenant,proofId,Date.parse(stamp)+60000);
  assert.equal(v.proofId,proofId);assert.equal(v.rootId,"root");assert.equal(v.checkpoint,"checkpoint-1");
  assert.equal(v.counts.drive,4408);assert.equal(v.counts.index,4320);assert.equal(v.counts.relations,1);assert.equal(v.counts.documents,1);assert.equal(v.relations[0]?.document_id,"qa-doc");assert.equal(v.documents[0]?.pdf_file_asset_id,v.relations[0]?.file_asset_id);assert.deepEqual(v.observedDiff,v.storedDiff);assert.equal(v.sameCounts,true);
  assert.equal(v.sameHistoricalCutVerified,false);assert.equal(v.providerContentVerified,false);
  assert.ok(v.drive.every(x=>x.revision===null&&x.verifiedContentSha256===null&&x.parentId==="dir"));
  assert.ok(v.index.every(x=>x.providerSha256===hash&&x.verifiedContentSha256===null));
  assert.doesNotMatch(JSON.stringify(v),/not-exported|DESEN\/private|other-connection|other-doc|other-rel/);
  assert.equal(f.sql.prepare("SELECT total_changes() n").get()?.n,before);
  console.log("STORED_EXPORT_PROOF",JSON.stringify({counts:v.counts,storedDiff:v.storedDiff,observedDiff:v.observedDiff,sameHistoricalCutVerified:v.sameHistoricalCutVerified,providerContentVerified:v.providerContentVerified,dbChanges:0}));
 }finally{f.sql.close()}
});
test("stored export rejects other tenant, changed scan ID and incomplete proof; index drift is reported without claiming historical parity",async()=>{
 const f=setup(2,1);try{
  await assert.rejects(readStoredScopeInventory(f.db,other,proofId),/EXPORT_STALE/);
  await assert.rejects(readStoredScopeInventory(f.db,tenant,"22222222-2222-4222-8222-222222222222"),/EXPORT_STALE/);
  f.sql.prepare("UPDATE file_hub_locations SET relative_path=? WHERE id=?").run(folder+"/file-0.pdf","l-"+tenant+"-0");
  const v=await readStoredScopeInventory(f.db,tenant,proofId);assert.equal(v.sameCounts,false);assert.equal(v.observedDiff.pathDiff,1);assert.equal(v.storedDiff.pathDiff,2);assert.equal(v.sameHistoricalCutVerified,false);
  f.sql.prepare("UPDATE json_store SET data=json_set(data,'$.state','SCANNING') WHERE scope=?").run(SCOPE_PROOF);
  await assert.rejects(readStoredScopeInventory(f.db,tenant,proofId),/EXPORT_STALE/);
 }finally{f.sql.close()}
});

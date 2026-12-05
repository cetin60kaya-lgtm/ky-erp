import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { folderCandidates,folderSnapshot,INSERT_SELECTED_FOLDER_RELATIONS,isInModelFolder,parseFolderSelection,selectedFolderRows } from "./model-folder-selection.ts";

const folder="Hakan Emp/DESEN/Modeller/SPIDER 14/";
const fixture=(id:string,name:string,path=folder+name,extra:Record<string,unknown>={})=>({
  id,file_name:name,extension:name.split(".").at(-1),size_bytes:123,location_id:"loc_"+id,provider_file_id:"drive_"+id,
  provider_modified_at:"m1",asset_updated_at:"a1",location_updated_at:"l1",relative_path:path,...extra,
});
const example=[
  fixture("generic1","SPIDER14-B.pdf"), fixture("generic2","SPIDER14-B_20260325_222004420.ai (1).pdf"),
  fixture("temp","~ai-session.tmp.pdf"),fixture("hidden","hidden.pdf",folder+".staging/hidden.pdf"),
  fixture("outside","other.pdf",folder.replace("14/","14 B/")+"other.pdf"),
  fixture("financial","HKN2026000011234.pdf"),
  fixture("old","orijinal.jpg",undefined,{already_linked:1}),
];
const doc=(f:string)=>f.startsWith("HKN");
const scope=["tenant-a","canonical1","customer-a","SPIDER 14","ACTIVE","bind","conn-a","root",folder];

test("folder membership is exact, accepts real subfolders, rejects parent traversal and sibling prefixes",()=>{
  assert.equal(isInModelFolder(folder+"alt/ok.psd",folder),true);
  assert.equal(isInModelFolder(folder.toLowerCase()+"alt/ok.psd",folder),true);
  assert.equal(isInModelFolder(folder+"../other.psd",folder),false);
  assert.equal(isInModelFolder(folder.replace("14/","14 B/")+"other.psd",folder),false);
  assert.equal(isInModelFolder("Hakan Emp/İSTANBUL/model.pdf","Hakan Emp/istanbul/"),true);
});
test("only explicit proper candidates are offered, with source name and path; real revisions are not collapsed by name",()=>{
  const p=folderCandidates(example,folder,doc);
  assert.deepEqual(p.files.filter(r=>r.eligible&&!r.alreadyLinked).map(r=>r.id).sort(),["generic1","generic2"]);
  assert.equal(p.byId.get("generic2")?.candidate.relativePath,example[1].relative_path);
  assert.equal(p.byId.get("temp")?.candidate.eligible,false);
  assert.equal(p.byId.get("hidden")?.candidate.eligible,false);
  assert.equal(p.byId.get("financial")?.candidate.eligible,false);
  assert.equal(p.byId.has("outside"),false);
  const n=folderCandidates([example[0],fixture("generic4","SPIDER14-B.pdf",folder+"valid/other.pdf"),fixture("generic5","SPIDER14-B.pdf",folder+"valid/SPIDER14-B.pdf")],folder,doc);
  assert.equal(n.byId.get("generic4")?.candidate.eligible,false);
  assert.equal(n.byId.get("generic5")?.candidate.eligible,true);
});
test("no eligible link for ambiguous locations and provider identities",()=>{
  const p=folderCandidates([example[0],{...example[1],provider_file_id:example[0].provider_file_id},{
    ...example[0],location_id:"loc_same_asset_secondary",relative_path:folder+"sub/SPIDER14-B.pdf",
  }],folder,doc);
  assert.deepEqual(p.files.map(r=>r.eligible),[false,false]);
});
test("different Drive IDs at the same canonical path are blocked, not identical basenames in distinct subfolders",async()=>{
  const nfc="ÉVCO.jpg", nfd=nfc.toLowerCase().normalize("NFD");
  const rows=[fixture("exactA","EVCO.jpg"), fixture("exactB","EVCO.jpg"), fixture("caseA","ANGELY.pdf",folder+"main/ANGELY.pdf"),
    fixture("caseB","angely.PDF",folder+"MAIN/angely.PDF"),fixture("unicodeA",nfc),fixture("unicodeB",nfd),
    fixture("sub1","EVCO.jpg",folder+"sub1/EVCO.jpg"),fixture("sub2","EVCO.jpg",folder+"sub2/EVCO.jpg")];
  const preview=folderCandidates(rows,folder,doc);
  assert.deepEqual(preview.files.filter(c=>c.eligible).map(c=>c.id).sort(),["sub1","sub2"]);
  const snapshot=await folderSnapshot(scope,preview.fingerprint);
  for(const row of rows.slice(0,6)){
    assert.match(preview.byId.get(row.id)?.candidate.reason||"",/aynı drive yolu/i);
    assert.throws(()=>selectedFolderRows(parseFolderSelection({snapshot,selectedAssetIds:[row.id]}),snapshot,preview),{code:"MODEL_FOLDER_FILE_INELIGIBLE"});
  }
});
test("old empty POST, duplicates and over-limit selections fail without a usable request",()=>{
  const snapshot="f".repeat(64);
  for(const body of [{},{snapshot,selectedAssetIds:[]},{snapshot,selectedAssetIds:["generic1","generic1"]},
    {snapshot,selectedAssetIds:Array.from({length:31},(_,i)=>"a_"+i)},{snapshot:"x",selectedAssetIds:["generic1"]},
    {snapshot,selectedAssetIds:["generic1/../generic2"]}]){
    assert.throws(()=>parseFolderSelection(body),{code:"MODEL_FOLDER_SELECTION_REQUIRED"});
  }
});
test("stale rows/tenant/model/folder invalidate even otherwise eligible selections",async()=>{
  const p=folderCandidates(example,folder,doc),s=await folderSnapshot(scope,p.fingerprint);
  assert.equal(s,await folderSnapshot(scope,folderCandidates([...example].reverse(),folder,doc).fingerprint));
  const a=parseFolderSelection({snapshot:s,selectedAssetIds:["generic2"]});
  assert.deepEqual(selectedFolderRows(a,s,p).map(x=>x.candidate.id),["generic2"]);
  for(const altered of [[...scope].map((v,i)=>i===0?"tenant-b":v),[...scope].map((v,i)=>i===1?"different_id":v)]){
    const other=await folderSnapshot(altered,p.fingerprint);
    assert.throws(()=>selectedFolderRows(a,other,p),{code:"MODEL_FOLDER_SNAPSHOT_CHANGED"});
  }
  for(const altered of [example.slice(1),example.map((r,i)=>i===0?{...r,provider_modified_at:"m2"}:r),example.map((r,i)=>i===0?{...r,already_linked:1}:r)]){
    const q=folderCandidates(altered,folder,doc),changed=await folderSnapshot(scope,q.fingerprint);
    assert.throws(()=>selectedFolderRows(a,changed,q),{code:"MODEL_FOLDER_SNAPSHOT_CHANGED"});
  }
  for(const forbidden of ["outside","temp","hidden","financial","guess"]){
    assert.throws(()=>selectedFolderRows(parseFolderSelection({snapshot:s,selectedAssetIds:[forbidden]}),s,p),{code:"MODEL_FOLDER_FILE_INELIGIBLE"});
  }
});
function dbFixture(){
  const d=new DatabaseSync(":memory:");
  d.exec(`
    CREATE TABLE file_hub_bindings(id,storage_connection_id,root_path,main_company_slug,module_code,purpose_code,read_enabled,sync_enabled);
    CREATE TABLE file_hub_connections(id,main_company_slug,is_active,sync_mode,provider_type);
    CREATE TABLE file_hub_locations(id,main_company_slug,file_asset_id,is_available,storage_connection_id,provider_file_id,relative_path,updated_at,provider_modified_at);
    CREATE TABLE file_hub_assets(id,main_company_slug,status,file_name,updated_at);
    CREATE TABLE model_records(id,main_company_slug,deleted_at,model_name,company_id,customer_id,status);
    CREATE TABLE file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,is_primary,confidence,source,metadata,created_at,updated_at);
    INSERT INTO file_hub_bindings VALUES('bind','conn-a','root','tenant-a','DESEN','MODEL_SOURCE',1,1);
    INSERT INTO file_hub_connections VALUES('conn-a','tenant-a',1,'CLOUD_API','GOOGLE_DRIVE');
    INSERT INTO model_records VALUES('canonical1','tenant-a',NULL,'SPIDER 14','customer-a',NULL,'ACTIVE');
  `);
  for(const f of example.slice(0,2)){
    d.prepare("INSERT INTO file_hub_assets VALUES(?,?,'AVAILABLE',?,?)").run(f.id,"tenant-a",f.file_name,f.asset_updated_at);
    d.prepare("INSERT INTO file_hub_locations VALUES(?,?,?,1,'conn-a',?,?,?,?)").run(f.location_id,"tenant-a",f.id,f.provider_file_id,f.relative_path,f.location_updated_at,f.provider_modified_at);
  }
  return d;
}
const approved=example.slice(0,2).map(f=>({relationId:"new_"+f.id,assetId:f.id,locationId:f.location_id,
  providerFileId:f.provider_file_id,relativePath:f.relative_path,fileName:f.file_name,assetUpdatedAt:f.asset_updated_at,
  locationUpdatedAt:f.location_updated_at,providerModifiedAt:f.provider_modified_at,relationMetadata:"{}"}));
const link=(d:DatabaseSync,rows=approved)=>Number(d.prepare(INSERT_SELECTED_FOLDER_RELATIONS)
  .run(JSON.stringify(rows),"tenant-a","canonical1","bind","conn-a","root","SPIDER 14","customer-a","now").changes);
test("actual SQLite only inserts explicit sources; new source does not replace existing purpose",()=>{
  const d=dbFixture();
  d.exec("INSERT INTO file_hub_relations VALUES('original','tenant-a','generic1','MODEL','canonical1','PLACEMENT',1,1,'existing','{}','then','then')");
  assert.equal(link(d,[approved[1]]),1);
  assert.deepEqual(d.prepare("SELECT relation_type FROM file_hub_relations ORDER BY id").all().map(r=>r.relation_type),["MODEL_SOURCE","PLACEMENT"]);
  assert.equal(link(d,[approved[0]]),0);
  assert.equal(d.prepare("SELECT updated_at FROM file_hub_relations WHERE id='original'").get()?.updated_at,"then");
});
test("actual SQLite guards entire INSERT when any selected row, root, company or concurrent relation became stale",()=>{
  for(const change of [
    "UPDATE file_hub_locations SET relative_path='other' WHERE id='loc_generic2'",
    "UPDATE file_hub_locations SET provider_modified_at='m2' WHERE id='loc_generic2'",
    "UPDATE file_hub_locations SET main_company_slug='tenant-b' WHERE id='loc_generic2'",
    "UPDATE file_hub_assets SET updated_at='a2' WHERE id='generic2'",
    "UPDATE model_records SET status='ARCHIVE'",
    "UPDATE model_records SET company_id='another-company'",
    "UPDATE file_hub_bindings SET root_path='different'",
    "INSERT INTO file_hub_relations VALUES('existing','tenant-a','generic2','MODEL','canonical1','PLACEMENT',1,1,'existing','{}','then','then')",
  ]){
    const d=dbFixture();d.exec(change);assert.equal(link(d),0);
    assert.equal(d.prepare("SELECT COUNT(*) n FROM file_hub_relations WHERE source='EXISTING_DRIVE_FOLDER'").get()?.n,0);
  }
});
test("actual SQLite blocks a concurrent same-path twin but preserves distinct subfolders and tenant/connection scope",()=>{
  const target=example[1].relative_path;
  for(const twin of [target,target.toLowerCase(),"/"+target.replace(/\//g,"\\")+"/"]){
    const d=dbFixture();
    d.prepare("INSERT INTO file_hub_locations VALUES('twin','tenant-a','different-asset',1,'conn-a','different-drive-file',?,'l2','m2')").run(twin);
    assert.equal(link(d),0);
    assert.equal(d.prepare("SELECT COUNT(*) n FROM file_hub_relations").get()?.n,0);
  }
  const d=dbFixture();
  const add=d.prepare("INSERT INTO file_hub_locations VALUES(?,?,'different-asset',?,?,?,?,'l2','m2')");
  add.run("sub","tenant-a",1,"conn-a","other-drive-1",folder+"different-sub/"+example[1].file_name);
  add.run("tenant","tenant-b",1,"conn-a","other-drive-2",target);
  add.run("connection","tenant-a",1,"conn-b","other-drive-3",target);
  add.run("inactive","tenant-a",0,"conn-a","other-drive-4",target);
  assert.equal(link(d),2);
});
test("route and UI contracts: no implicit folder POST, stale preview clears selection",()=>{
  const api=readFileSync(new URL("./model-file-transfer.ts",import.meta.url),"utf8");
  const ui=readFileSync(new URL("../../../app/ky-erp-frontend/src/components/shared/ModelFilesPanel.jsx",import.meta.url),"utf8");
  const linkRoute=api.slice(api.indexOf("async function linkExistingModelFolder"),api.indexOf("async function outgoingBinding"));
  assert.match(linkRoute,/parseFolderSelection\(await c\.req\.json/);
  assert.match(linkRoute,/selectedFolderRows\(selection,snapshot,candidates\)/);
  assert.match(linkRoute,/prepare\(INSERT_SELECTED_FOLDER_RELATIONS\)/);
  assert.doesNotMatch(linkRoute,/syncFileHubDesignModel|archiveFileToCloudConnection/);
  assert.match(ui,/useState\(\[\]\);/);
  assert.match(ui,/setFolderPreview\(null\);setSelectedFolderIds\(\[\]\)/);
  assert.match(ui,/body:\{snapshot:previewInScope\.snapshot,selectedAssetIds:selectedFolderIds\}/);
  assert.match(ui,/checked=\{selectedFolderIds\.includes\(file\.id\)\}/);
  assert.match(ui,/\{file\.relativePath\}/);
  assert.doesNotMatch(ui,/Bu Klasörü Model Kartına Bağla/);
});

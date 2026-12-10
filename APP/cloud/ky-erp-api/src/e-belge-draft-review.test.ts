import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {draftReviewPredicate,draftFamilyPredicate,safeDraftListRow} from "./e-belge-draft-review.ts";
test("draft review queue matches current blockers, not stale creation context or official warnings",()=>{
 const db=new DatabaseSync(":memory:");try{
 db.exec("CREATE TABLE drafts(id TEXT,main_company_slug TEXT,state TEXT,payload TEXT)");
 const put=db.prepare("INSERT INTO drafts VALUES(?,?,?,?)");
 for(const [id,tenant,state,payload] of [
 ["price","a","DRAFT",JSON.stringify({blockingWarnings:["price"]})],
 ["clear","a","DRAFT",JSON.stringify({blockingWarnings:[],warnings:["source proof"]})],
 ["legacy","a","DRAFT","{}"],["broken","a","DRAFT","broken"],
 ["other","b","DRAFT",JSON.stringify({blockingWarnings:["price"]})],
 ["cancel","a","CANCELLED",JSON.stringify({blockingWarnings:["price"]})],
 ["checked","a","CHECKED",JSON.stringify({blockingWarnings:["price"]})]
 ] as const)put.run(id,tenant,state,payload);
 assert.deepEqual(db.prepare("SELECT id FROM drafts WHERE main_company_slug=? AND "+draftReviewPredicate+" ORDER BY id").all("a").map(r=>r.id),["broken","legacy","price"]);
 }finally{db.close()}
});

test("family filtering tolerates malformed JSON and does not misclassify valid archive or normal drafts",()=>{
 const db=new DatabaseSync(":memory:");try{
 db.exec("CREATE TABLE drafts(id TEXT,payload TEXT)");
 const put=db.prepare("INSERT INTO drafts VALUES(?,?)");put.run("bad","broken");put.run("normal",'{"scenario":"TICARIFATURA"}');put.run("archive",'{"scenario":"EARSIVFATURA"}');
 const list=(family:string)=>db.prepare("SELECT id FROM drafts WHERE 1=1"+draftFamilyPredicate(family)+" ORDER BY id").all().map(r=>r.id);
 assert.deepEqual(list("ARCHIVE"),["archive","bad"]);assert.deepEqual(list("EINVOICE"),["bad","normal"]);
 }finally{db.close()}
});
test("unreadable draft projection keeps healthy records usable and hides malformed content",()=>{
 const raw={id:"d",kind:"INVOICE",state:"DRAFT",provider_key:"ISNET",version:1,creation_context:"{}"};
 const bad=safeDraftListRow({...raw,payload:"broken"});assert.equal(bad.unreadable,true);assert.equal("payload" in bad,false);
 assert.equal(safeDraftListRow({...raw,payload:'{"lines":[null]}'}).unreadable,true);
 const good=safeDraftListRow({...raw,payload:JSON.stringify({issueDate:"2026-12-10",partyName:"QA",scenario:"TICARIFATURA",lines:[{description:"QA"}],blockingWarnings:[]})});
 assert.equal(good.unreadable,false);assert.equal(good.payload.partyName,"QA");
});

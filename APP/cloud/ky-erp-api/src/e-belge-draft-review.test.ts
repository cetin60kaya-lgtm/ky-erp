import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {draftReviewPredicate} from "./e-belge-draft-review.ts";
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

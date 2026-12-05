import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {aiConversationIdentity,deleteOwnAiConversation,getOwnAiConversation,isPrivateAiConversationScope,listOwnAiConversations,saveOwnAiConversation} from "./ai-conversation-ownership.ts";

const alice=aiConversationIdentity("tenant-a","user-a")!,bob=aiConversationIdentity("tenant-a","user-b")!,other=aiConversationIdentity("tenant-b","user-a")!;
const legacy="11111111-1111-4111-8111-111111111111", stamp="2026-12-01T00:00:00Z";
const message={title:"Synthetic title",messages:[{role:"assistant",content:"synthetic"}],pageContext:{module:"DESEN"}};
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec("CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,file_name TEXT,data TEXT,created_at TEXT,updated_at TEXT)");
 sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?,?,?)").run(legacy,"KYERP_AI_CONVERSATION","tenant-a",legacy,JSON.stringify({title:"legacy TEST",ownerUserId:"user-a"}),stamp,stamp);
 const db={prepare(q:string){return{bind(...args:any[]){return{first:async()=>sql.prepare(q).get(...args)??null,all:async()=>({results:sql.prepare(q).all(...args)}),run:async()=>({meta:{changes:sql.prepare(q).run(...args).changes}})};}};}} as unknown as Cloudflare.Env["DB"];
 return {sql,db};
}
test("same tenant roles receive only their own history; actor, tenant, ID and scope all fence writes and deletes",async()=>{
 const {sql,db}=fixture();
 const a=await saveOwnAiConversation(db,alice,null,message);assert.ok(a);
 const b=await saveOwnAiConversation(db,bob,null,{...message,title:"Bob only"});assert.ok(b);
 const o=await saveOwnAiConversation(db,other,null,{...message,title:"Other tenant"});assert.ok(o);
 assert.deepEqual((await listOwnAiConversations(db,alice)).map(x=>x.id),[a.id]);
 assert.deepEqual((await listOwnAiConversations(db,bob)).map(x=>x.id),[b.id]);
 assert.deepEqual((await listOwnAiConversations(db,other)).map(x=>x.id),[o.id]);
 const aRow=await getOwnAiConversation(db,alice,a.id);assert.ok(aRow);
 assert.equal(aRow.conversation.title,message.title);
 assert.equal(await getOwnAiConversation(db,bob,a.id),null);
 assert.equal(await getOwnAiConversation(db,other,a.id),null);
 assert.equal(await deleteOwnAiConversation(db,bob,a.id),false);
 assert.equal(await deleteOwnAiConversation(db,other,a.id),false);
 assert.equal(await saveOwnAiConversation(db,bob,{id:a.id,revision:aRow.revision},message),null);
 assert.equal(await saveOwnAiConversation(db,other,{id:a.id,revision:aRow.revision},message),null);
 assert.deepEqual(await getOwnAiConversation(db,alice,a.id),aRow);
 sql.close();
});
test("legacy rows never appear or become editable even if untrusted payload has a matching alleged actor",async()=>{
 const {sql,db}=fixture(),before=sql.prepare("SELECT * FROM json_store WHERE id=?").get(legacy);
 assert.equal(await getOwnAiConversation(db,alice,legacy),null);
 assert.deepEqual(await listOwnAiConversations(db,alice),[]);
 assert.equal(await deleteOwnAiConversation(db,alice,legacy),false);
 assert.equal(await saveOwnAiConversation(db,alice,{id:legacy,revision:crypto.randomUUID()},message),null);
 assert.deepEqual(sql.prepare("SELECT * FROM json_store WHERE id=?").get(legacy),before);
 assert.equal(isPrivateAiConversationScope(" KYERP_AI_CONVERSATION "),true);
 assert.equal(isPrivateAiConversationScope("kyerp_ai_conversation_v2"),true);
 assert.equal(isPrivateAiConversationScope("MUHASEBE_CHEQUE"),false);
 assert.equal(aiConversationIdentity("tenant-a",""),null);
 sql.close();
});
test("resume preserves ID, concurrent stale updates and responses after deletion can't create or replace records",async()=>{
 const {sql,db}=fixture();
 const first=await saveOwnAiConversation(db,alice,null,message);assert.ok(first);
 const state=await getOwnAiConversation(db,alice,first.id);assert.ok(state);
 const old={id:first.id,revision:state.revision};
 const next=await saveOwnAiConversation(db,alice,old,{...message,title:"only updated title"});
 assert.equal(next?.id,first.id);assert.equal(await saveOwnAiConversation(db,alice,old,message),null);
 const latest=await getOwnAiConversation(db,alice,first.id);assert.equal(latest?.conversation.title,"only updated title");
 assert.equal(await deleteOwnAiConversation(db,alice,first.id),true);
 assert.equal(await saveOwnAiConversation(db,alice,{id:first.id,revision:latest!.revision},message),null);
 assert.deepEqual(await listOwnAiConversations(db,alice),[]);
 sql.close();
});
test("registered routes derive verified ownership and generic route has no private read, list or mutator bypass",()=>{
 const api=readFileSync(new URL("./ai-cloud.ts",import.meta.url),"utf8"),generic=readFileSync(new URL("./index.ts",import.meta.url),"utf8");
 assert.equal([...api.matchAll(/aiConversationIdentity\((?:scope\.slug|slug),user\.id\)/g)].length,4);
 assert.match(api,/await listOwnAiConversations\(c.env.DB,owner\)/);
 assert.match(api,/await deleteOwnAiConversation\(c.env.DB,owner,c.req.param\("id"\)\)/);
 assert.match(api,/if\(body.conversationId!==undefined&&body.conversationId!==null&&!owned\)return missingConversation\(c\)/);
 assert.match(api,/const conversationId=saved.id/);
 assert.equal([...generic.matchAll(/if \(isPrivateAiConversationScope\(scope\)\)/g)].length,3);
 assert.equal([...generic.matchAll(/app\.get\("\/api\/json-store/g)].length,2);
 assert.doesNotMatch(generic,/app\.(post|put|patch|delete)\("\/api\/json-store/);
});

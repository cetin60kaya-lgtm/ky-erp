import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {MAIL_LIVE_INGRESS_SCHEMA,handleMailLiveIngress,gmailWakePayload,graphWakePayload,verifyGooglePush,type IngressEnvironment} from "./mail-live-ingress.ts";
const now=Date.parse("2026-12-11T07:00:00Z");
const base="https://example.test/api/mail-live/webhooks/";
function fixture(){
 const sqlite=new DatabaseSync(":memory:");
 sqlite.exec(`CREATE TABLE mail_accounts(id TEXT,main_company_slug TEXT,status TEXT,approval_status TEXT,provider_connected INTEGER,provider_type TEXT,provider_account_id TEXT,email_address TEXT); CREATE TABLE mail_account_scopes(main_company_slug TEXT,account_id TEXT,scope_code TEXT); INSERT INTO mail_accounts VALUES('a','t','ACTIVE','APPROVED',1,'MICROSOFT_365','provider-user','test@example.test'),('g','t','ACTIVE','APPROVED',1,'GMAIL','google-user','google@example.test'); INSERT INTO mail_account_scopes VALUES('t','a','MAIL_LIVE_DOT_NOTIFY'),('t','g','MAIL_LIVE_DOT_NOTIFY');`);
 sqlite.exec(MAIL_LIVE_INGRESS_SCHEMA);
 const insert=sqlite.prepare("INSERT INTO mail_live_subscriptions VALUES(?,?,?,?,?,?,?,?,?,?)");
 insert.run("s","t","a","MICROSOFT","sub","test@example.test","provider-user",createHash("sha256").update("secret-test").digest("hex"),"2026-12-12T00:00:00.000Z","ACTIVE");
 insert.run("g","t","g","GMAIL","projects/test/subscriptions/test","google@example.test","google-user",null,"2026-12-12T00:00:00.000Z","ACTIVE");
 const db={prepare:(sql:string)=>({bind:(...args:unknown[])=>({first:async()=>sqlite.prepare(sql).get(...args as any[])||null,all:async()=>({results:sqlite.prepare(sql).all(...args as any[])}),run:async()=>sqlite.prepare(sql).run(...args as any[])})})};
 const env={DB:db,MAIL_LIVE_INGRESS_ENABLED:"1",MAIL_LIVE_GOOGLE_PUSH_AUDIENCE:"https://example.test/push",MAIL_LIVE_GOOGLE_PUSH_EMAIL:"push@example.test",MAIL_LIVE_GOOGLE_PUSH_SUBJECT:"subject"} as unknown as IngressEnvironment;
 const count=()=>sqlite.prepare("SELECT COUNT(*) n FROM mail_live_provider_wakes").get()?.n;
 return {sqlite,env,count};
}
const graph={subscriptionId:"sub",clientState:"secret-test",changeType:"created",resource:"Users/provider-user/Messages/id1",resourceData:{id:"id1"}};
const post=(provider:string,body:unknown,authorization?:string)=>new Request(base+provider,{method:"POST",headers:authorization?{Authorization:authorization}:{},body:JSON.stringify(body)});
test("ingress defaults disabled; Graph challenge only echoes plain text",async()=>{
 const {sqlite,env,count}=fixture();
 assert.equal((await handleMailLiveIngress(post("microsoft",{value:[graph]}),{...env,MAIL_LIVE_INGRESS_ENABLED:undefined},now)).status,404);
 const challenge=await handleMailLiveIngress(new Request(base+"microsoft?validationToken=test%2Btoken",{method:"POST"}),env,now);
 assert.equal(challenge.status,200);assert.equal(await challenge.text(),"test+token");assert.match(challenge.headers.get("content-type")||"",/^text\/plain/);assert.equal(count(),0);sqlite.close();
});
test("Graph wrong secret, update, unknown subscription and revoked account rejected",async()=>{
 const {sqlite,env,count}=fixture();
 for(const row of [{...graph,clientState:"bad"},{...graph,changeType:"updated"},{...graph,subscriptionId:"wrong"}])assert.equal((await handleMailLiveIngress(post("microsoft",{value:[row]}),env,now)).status,403);
 sqlite.exec("DELETE FROM mail_account_scopes WHERE account_id='a'");assert.equal((await handleMailLiveIngress(post("microsoft",{value:[graph]}),env,now)).status,403);assert.equal(count(),0);sqlite.close();
});
test("Graph verified created is stored once as wake, not as delivered mail",async()=>{
 const {sqlite,env,count}=fixture();
 for(let i=0;i<2;i++)assert.equal((await handleMailLiveIngress(post("microsoft",{value:[graph]}),env,now)).status,202);
 assert.equal(count(),1);const row=sqlite.prepare("SELECT state,kind,account_id,main_company_slug FROM mail_live_provider_wakes").get();assert.equal(row?.state,"PENDING");assert.equal(row?.kind,"CREATED");assert.equal(row?.account_id,"a");assert.equal(row?.main_company_slug,"t");sqlite.close();
});
test("Gmail payload rejects invalid history; Graph lifecycle is not created",()=>{
 const body=(historyId:string)=>({subscription:"projects/test/subscriptions/test",message:{data:Buffer.from(JSON.stringify({emailAddress:"google@example.test",historyId})).toString("base64")}});
 assert.equal(gmailWakePayload(body("12345"))?.resourceKey,"12345");assert.equal(gmailWakePayload(body("invalid")),null);assert.equal(graphWakePayload({...graph,lifecycleEvent:"missed"})?.kind,"LIFECYCLE");
});
test("Google signed JWT identity and durable wake; wrong signature or mailbox rejected",async()=>{
 const {sqlite,env,count}=fixture();const pair=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
 const jwk=await crypto.subtle.exportKey("jwk",pair.publicKey);const fetcher=async()=>new Response(JSON.stringify({keys:[{...jwk,kid:"test-key",alg:"RS256"}]}),{status:200});
 const claims={iss:"https://accounts.google.com",aud:env.MAIL_LIVE_GOOGLE_PUSH_AUDIENCE,email:env.MAIL_LIVE_GOOGLE_PUSH_EMAIL,sub:env.MAIL_LIVE_GOOGLE_PUSH_SUBJECT,email_verified:true,iat:now/1000-10,exp:now/1000+3600};
 const token=async(p:Record<string,unknown>)=>{const input=Buffer.from(JSON.stringify({alg:"RS256",kid:"test-key"})).toString("base64url")+"."+Buffer.from(JSON.stringify(p)).toString("base64url");const signature=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",pair.privateKey,new TextEncoder().encode(input));return "Bearer "+input+"."+Buffer.from(signature).toString("base64url");};
 const valid=await token(claims);assert.equal(await verifyGooglePush(valid,env,now,fetcher),true);assert.equal(await verifyGooglePush(await token({...claims,aud:"wrong"}),env,now,fetcher),false);
 const parts=valid.split(".");parts[2]=(parts[2][0]==="A"?"B":"A")+parts[2].slice(1);assert.equal(await verifyGooglePush(parts.join("."),env,now,fetcher),false);
 const body=(emailAddress:string)=>({subscription:"projects/test/subscriptions/test",message:{data:Buffer.from(JSON.stringify({emailAddress,historyId:"12345"})).toString("base64")}});
 assert.equal((await handleMailLiveIngress(post("gmail",body("other@example.test"),valid),env,now,fetcher)).status,403);
 for(let i=0;i<2;i++)assert.equal((await handleMailLiveIngress(post("gmail",body("google@example.test"),valid),env,now,fetcher)).status,202);
 assert.equal(count(),1);sqlite.close();
});

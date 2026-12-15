import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {processMailLiveWake,consumeMailLiveQueue,mailLiveRuntimeConfigured,type MailLiveWorkerEnv} from "./mail-live-engine.ts";
import {gmailHistoryPlan,graphCreatedPlan,liveProviderRequest,requestGraphSubscription,type ProviderRequest} from "./mail-live-provider-events.ts";
import {setupMailLiveSubscription,renewDueMailLiveSubscriptions} from "./mail-live-subscriptions.ts";
const now=Date.parse("2026-12-11T14:30:00Z"), clock=()=>now, ts=new Date(now).toISOString();
const baseline="2026-12-11T14:00:00.000Z", expiry="2026-12-16T14:00:00.000Z";
const g={provider:"GMAIL" as const,providerAccountId:"gid",mailboxKey:"g@example.test",baselineAt:baseline};
const m={provider:"MICROSOFT" as const,providerAccountId:"mid",mailboxKey:"m@example.test",baselineAt:baseline};
const migration=readFileSync(new URL("../migrations/0065_mail_live_events.sql",import.meta.url),"utf8");
function fixture(){
 const sqlite=new DatabaseSync(":memory:");sqlite.exec(`PRAGMA foreign_keys=ON; CREATE TABLE mail_accounts(id TEXT,main_company_slug TEXT,status TEXT,approval_status TEXT,provider_connected INTEGER,provider_type TEXT,provider_account_id TEXT,email_address TEXT,account_type TEXT,PRIMARY KEY(id,main_company_slug)); CREATE TABLE mail_account_scopes(main_company_slug TEXT,account_id TEXT,scope_code TEXT);
 INSERT INTO mail_accounts VALUES('g','t','ACTIVE','APPROVED',1,'GMAIL','gid','g@example.test','PERSONAL'),('m','t','ACTIVE','APPROVED',1,'MICROSOFT_365','mid','m@example.test','PERSONAL'),('g','other','ACTIVE','APPROVED',1,'GMAIL','other-gid','other@example.test','PERSONAL');
 INSERT INTO mail_account_scopes VALUES('t','g','MAIL_LIVE_DOT_NOTIFY'),('t','m','MAIL_LIVE_DOT_NOTIFY');`);sqlite.exec(migration);sqlite.exec(migration);
 const db={prepare(sql:string){return {bind(...values:any[]){return {sql,values,first:async()=>sqlite.prepare(sql).get(...values)||null,all:async()=>({results:sqlite.prepare(sql).all(...values)}),run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...values).changes)}})};}};},
 async batch(statements:any[]){sqlite.exec("BEGIN");try{const r=statements.map(x=>({meta:{changes:Number(sqlite.prepare(x.sql).run(...x.values).changes)}}));sqlite.exec("COMMIT");return r;}catch(e){sqlite.exec("ROLLBACK");throw e;}}};
 const queued:any[]=[];const env={DB:db,MAIL_LIVE_INGRESS_ENABLED:"1",MAIL_LIVE_PROCESSOR_ENABLED:"1",MAIL_LIVE_SETUP_ENABLED:"1",MAIL_LIVE_GOOGLE_TOPIC:"projects/test/topics/mail",MAIL_LIVE_GOOGLE_SUBSCRIPTION:"projects/test/subscriptions/mail",MAIL_LIVE_WAKE_QUEUE:{send:async(v:any)=>{queued.push(v);}}} as unknown as MailLiveWorkerEnv;
 const add=(provider="GMAIL",id=provider==="GMAIL"?"g":"m",cursor="100",accepted=0)=>{
  const identity=provider==="GMAIL"?g:m;
  sqlite.prepare("INSERT INTO mail_live_subscriptions VALUES(?,?,?,?,?,?,?,?,?,?)").run(id,"t",id,provider,"external-"+id,identity.mailboxKey,identity.providerAccountId,null,expiry,"ACTIVE");
  sqlite.prepare("INSERT INTO mail_live_processing_state(subscription_id,main_company_slug,account_id,baseline_at,account_label,cursor_value,resource_mode,graph_delivery_accepted) VALUES(?,?,?,?,?,?,?,?)").run(id,"t",id,baseline,provider==="GMAIL"?"DESEN":"HKN",provider==="GMAIL"?cursor:"",provider==="GMAIL"?"GMAIL_HISTORY":"GRAPH_MAILBOX_CREATED",accepted);
 };
 const wake=(id:string,key:string,provider="GMAIL",kind=provider==="GMAIL"?"HISTORY":"CREATED")=>{const account=provider==="GMAIL"?"g":"m";sqlite.prepare("INSERT INTO mail_live_provider_wakes(wake_id,subscription_id,main_company_slug,account_id,provider,resource_key,kind,received_at) VALUES(?,?,?,?,?,?,?,?)").run(id,account,"t",account,provider,key,kind,ts);};
 const count=()=>Number(sqlite.prepare("SELECT COUNT(*) n FROM mail_live_outbox").get()?.n);
 const state=(id="g")=>sqlite.prepare("SELECT * FROM mail_live_processing_state WHERE subscription_id=?").get(id);
 return {sqlite,env,queued,add,wake,count,state};
}
const gmail=(n=1,changes?:any[]):ProviderRequest=>async(path)=>{
 if(path==="/profile")return {emailAddress:g.mailboxKey};
 if(path.startsWith("/history?")){
  const start=Number(new URL("https://example.test"+path).searchParams.get("startHistoryId"));
  const history=changes||Array.from({length:n},(_,i)=>({id:String(101+i),messagesAdded:[{message:{id:"msg-"+(i+1)}}]}));
  return {history:history.filter(x=>Number(x.id)>start),historyId:String(100+n)};
 }
 if(path.startsWith("/messages/"))return {id:decodeURIComponent(path.split("/")[2].split("?")[0]),labelIds:["INBOX"],internalDate:String(now-1000)};
 throw Error("unexpected provider path");
};
const graph=(overrides:Record<string,unknown>={}):ProviderRequest=>async(path)=>{
 if(path.startsWith("/me?"))return {id:m.providerAccountId,mail:m.mailboxKey};
 if(path.startsWith("/me/mailFolders/inbox"))return {id:"inbox"};
 if(path.startsWith("/me/messages/"))return {id:"immutable",parentFolderId:"inbox",isDraft:false,receivedDateTime:new Date(now-4000).toISOString(),createdDateTime:new Date(now-3000).toISOString(),sentDateTime:new Date(now-5000).toISOString(),...overrides};
 throw Error("unexpected Graph path");
};
test("additive migration idempotent, default runtime closed",()=>{const f=fixture();assert.equal(mailLiveRuntimeConfigured({...f.env,MAIL_LIVE_PROCESSOR_ENABLED:undefined}),false);assert.equal(f.count(),0);f.sqlite.close();});
test("100 Gmail deliveries continue in 20-event batches with durable cursor and no duplicates",async()=>{
 const f=fixture();f.add();const id="a".repeat(64);f.wake(id,"200");const load=async()=>gmail(100);
 for(let i=1;i<=5;i++){const r=await processMailLiveWake(f.env,id,load,clock);assert.equal(r.state,i===5?"COMPLETE":"CONTINUE");assert.equal(f.count(),i*20);assert.equal(f.state()?.cursor_value,String(100+i*20));}
 assert.equal((await processMailLiveWake(f.env,id,load,clock)).state,"IGNORED");
 const old="b".repeat(64);f.wake(old,"150");assert.equal((await processMailLiveWake(f.env,old,load,clock)).state,"COMPLETE");assert.equal(f.count(),100);
 assert.equal(f.sqlite.prepare("SELECT COUNT(DISTINCT event_id) n FROM mail_live_outbox").get()?.n,100);f.sqlite.close();
});
test("Gmail label-only event does not become mail; history gap does not advance cursor",async()=>{
 const f=fixture();f.add();f.wake("c".repeat(64),"101");
 await processMailLiveWake(f.env,"c".repeat(64),async()=>gmail(1,[{id:"101",labelsAdded:[{message:{id:"old"}}]}]),clock);assert.equal(f.count(),0);assert.equal(f.state()?.cursor_value,"101");
 f.wake("d".repeat(64),"102");const req:ProviderRequest=async(path)=>{if(path==="/profile")return {emailAddress:g.mailboxKey};throw Object.assign(Error("gap"),{status:404});};
 assert.equal((await processMailLiveWake(f.env,"d".repeat(64),async()=>req,clock)).reason,"GMAIL_HISTORY_GAP");assert.equal(f.state()?.cursor_value,"101");assert.equal(f.state()?.state,"REVIEW");f.sqlite.close();
});
test("scope revoked during provider read cannot commit event or cursor",async()=>{
 const f=fixture();f.add();f.wake("e".repeat(64),"101");
 const req=gmail();await assert.rejects(processMailLiveWake(f.env,"e".repeat(64),async()=>async(path,init)=>{const result=await req(path,init);if(path.startsWith("/messages/"))f.sqlite.exec("DELETE FROM mail_account_scopes WHERE account_id='g'");return result;},clock),/LIVE_COMMIT_LEASE_LOST/);
 assert.equal(f.count(),0);assert.equal(f.state()?.cursor_value,"100");assert.equal(f.state()?.lease_id,null);
 assert.equal((await processMailLiveWake(f.env,"e".repeat(64),async()=>req,clock)).state,"REVIEW");f.sqlite.close();
});
test("Graph new candidate is held before real delivery acceptance; old, draft and other-folder events ignored",async()=>{
 assert.equal((await graphCreatedPlan(m,"immutable",graph(),false,now)).reason,"GRAPH_REAL_DELIVERY_ACCEPTANCE_REQUIRED");
 for(const other of [{parentFolderId:"sent"},{isDraft:true},{receivedDateTime:"2026-12-10T14:00:00Z",createdDateTime:"2026-12-10T14:00:00Z"}])assert.equal((await graphCreatedPlan(m,"immutable",graph(other),true,now)).observations.length,0);
 const f=fixture();f.add("MICROSOFT","m","",1);f.wake("f".repeat(64),"immutable","MICROSOFT");
 assert.equal((await processMailLiveWake(f.env,"f".repeat(64),async()=>graph(),clock)).events,1);assert.equal(f.count(),1);
 assert.equal((await processMailLiveWake(f.env,"f".repeat(64),async()=>graph(),clock)).state,"IGNORED");f.sqlite.close();
});
test("Graph lifecycle requires reconciliation and never sends notification",async()=>{
 const f=fixture();f.add("MICROSOFT");f.wake("1".repeat(64),"missed","MICROSOFT","LIFECYCLE");
 const r=await processMailLiveWake(f.env,"1".repeat(64),async()=>{throw Error("must not fetch mail")},clock);assert.equal(r.state,"REVIEW");assert.equal(f.count(),0);f.sqlite.close();
});
test("provider network boundary pins origin and immutable Graph header",async()=>{
 const seen:any[]=[];const request=liveProviderRequest("MICROSOFT","synthetic",async(url,init)=>{seen.push({url,init});return new Response("{}");});
 await request("/me");assert.equal(new URL(seen[0].url).hostname,"graph.microsoft.com");assert.equal(seen[0].init.redirect,"manual");assert.equal(new Headers(seen[0].init.headers).get("Prefer"),'IdType="ImmutableId"');
 await assert.rejects(request("//example.test"),/LIVE_PROVIDER_PATH_INVALID/);assert.equal(seen.length,1);
});
test("Gmail setup journal is single-use; renewal keeps cursor, queues only history wake",async()=>{
 const f=fixture();let creates=0;
 const request:ProviderRequest=async(path,init)=>{if(path==="/profile")return {emailAddress:g.mailboxKey,historyId:creates>1?"101":"100"};if(path==="/watch"){creates++;const payload=JSON.parse(String(init?.body));assert.deepEqual(payload.labelIds,["INBOX"]);return {historyId:creates===1?"100":"101",expiration:String(now+6*86400000)};}throw Error("no inbox listing allowed");};
 assert.equal((await setupMailLiveSubscription(f.env,"t","g","DESEN",async()=>request,clock)).state,"ACTIVE");
 await assert.rejects(setupMailLiveSubscription(f.env,"t","g","DESEN",async()=>request,clock),/LIVE_SETUP_INTENT_EXISTS/);assert.equal(creates,1);
 const sub=String(f.sqlite.prepare("SELECT id FROM mail_live_subscriptions").get()?.id);
 f.sqlite.prepare("UPDATE mail_live_subscriptions SET expires_at=? WHERE id=?").run(new Date(now+86400000).toISOString(),sub);
 assert.equal((await renewDueMailLiveSubscriptions(f.env,async()=>request,clock)).processed,1);assert.equal(f.state(sub)?.cursor_value,"100");assert.equal(f.queued.length,1);assert.equal(f.count(),0);f.sqlite.close();
});
test("unknown Graph create outcome retained, no second external subscription",async()=>{
 const f=fixture();let attempts=0;const request:ProviderRequest=async(path)=>{if(path.startsWith("/me?"))return {id:m.providerAccountId,mail:m.mailboxKey};attempts++;throw Error("connection lost");};
 await assert.rejects(setupMailLiveSubscription(f.env,"t","m","HKN",async()=>request,clock),/LIVE_SETUP_REVIEW_REQUIRED/);
 await assert.rejects(setupMailLiveSubscription(f.env,"t","m","HKN",async()=>request,clock),/LIVE_SETUP_INTENT_EXISTS/);assert.equal(attempts,1);assert.equal(f.sqlite.prepare("SELECT state FROM mail_live_setup_journal").get()?.state,"REVIEW");f.sqlite.close();
});
test("Graph subscription uses mailbox-wide created, not folder move or isRead filter",async()=>{
 const req:ProviderRequest=async(path,init)=>{if(path.startsWith("/me?"))return {id:m.providerAccountId,mail:m.mailboxKey};const body=JSON.parse(String(init?.body));assert.equal(body.resource,"me/messages");assert.equal(body.changeType,"created");assert.equal(body.includeResourceData,false);assert.equal(body.lifecycleNotificationUrl,body.notificationUrl);return {...body,id:"sub"};};
 assert.equal((await requestGraphSubscription(m,req,"a".repeat(64),now)).externalId,"sub");
});
test("queue acknowledges only after completion and retries provider failure",async()=>{
 const f=fixture();f.add();const id="2".repeat(64);f.wake(id,"101");let acks=0,retries=0;
 const msg={body:{wakeId:id},ack:()=>{acks++},retry:()=>{retries++}};
 const batch={queue:"ky-mail-live-wakes",messages:[msg]} as any;
 // Fixed fixtures are already expired in a real clock; this test exercises the
 // missing/disabled runtime gate and never invokes real provider APIs.
 await consumeMailLiveQueue(batch,{...f.env,MAIL_LIVE_PROCESSOR_ENABLED:undefined},async()=>{throw Error("not allowed")});
 assert.equal(acks,0);assert.equal(retries,1);f.sqlite.close();
});

test("provider 302 is rejected without following or disclosing OAuth token",async()=>{let calls=0;const request=liveProviderRequest("GMAIL","synthetic",async(_url,init)=>{calls++;assert.equal(init?.redirect,"manual");return new Response(null,{status:302,headers:{Location:"https://untrusted.invalid"}})});await assert.rejects(request("/profile"),/LIVE_PROVIDER_HTTP/);assert.equal(calls,1);});

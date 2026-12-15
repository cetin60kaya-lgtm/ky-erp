import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {handleFileHubLiveIngress,processFileHubWake,setupFileHubLiveSubscription,renewDueFileHubLiveSubscription,type FileHubPin} from "./file-hub-live-events.ts";
const tick=Date.parse("2026-12-11T14:30:00Z"),expiry=new Date(tick+86400000).toISOString();
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const p:FileHubPin={tenant:"tenant",connectionId:"drive",oauthAccountId:"oauth",provider:"GOOGLE_DRIVE",rootId:"root-a",driveId:""};
function fixture(){
 const sqlite=new DatabaseSync(":memory:");
 sqlite.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE file_hub_connections(id TEXT,main_company_slug TEXT,provider_type TEXT,remote_root_id TEXT,is_active INTEGER,sync_mode TEXT);
 CREATE TABLE file_hub_cloud_connection_accounts(connection_id TEXT,main_company_slug TEXT,oauth_account_id TEXT,provider_drive_id TEXT);
 CREATE TABLE file_hub_oauth_accounts(id TEXT,main_company_slug TEXT);
 CREATE TABLE file_hub_bindings(main_company_slug TEXT,storage_connection_id TEXT,read_enabled INTEGER,sync_enabled INTEGER);
 INSERT INTO file_hub_connections VALUES('drive','tenant','GOOGLE_DRIVE','root-a',1,'CLOUD_API'),('ms','tenant','ONEDRIVE','root-b',1,'CLOUD_API');
 INSERT INTO file_hub_cloud_connection_accounts VALUES('drive','tenant','oauth',NULL),('ms','tenant','oauth-ms','drive-ms');
 INSERT INTO file_hub_oauth_accounts VALUES('oauth','tenant'),('oauth-ms','tenant');
 INSERT INTO file_hub_bindings VALUES('tenant','drive',1,1),('tenant','ms',1,1);`);
 sqlite.exec(readFileSync(new URL("../migrations/0065_mail_live_events.sql",import.meta.url),"utf8"));
 const db={
  prepare(sql:string){
   return {bind(...args:any[]){
    return {
     first:async()=>sqlite.prepare(sql).get(...args)||null,
     run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}})
    };
   }};
  }
 };
 const queued:{fileWakeId:string}[]=[];
 const env={DB:db,FILE_HUB_LIVE_ENABLED:"1",FILE_HUB_LIVE_SETUP_ENABLED:"1",MAIL_LIVE_WAKE_QUEUE:{send:async(v:{fileWakeId:string})=>{queued.push(v)}}} as any;
 const add=()=>sqlite.prepare("INSERT INTO file_hub_live_subscriptions(id,main_company_slug,connection_id,oauth_account_id,provider,root_id,drive_id,external_id,resource_id,secret_hash,expires_at,state) VALUES(?,?,?,?,?,?,?,?,?,?,?,'ACTIVE')").run("sub","tenant","drive","oauth","GOOGLE_DRIVE","root-a","","channel","resource",hash("secret"),expiry);
 const count=()=>Number(sqlite.prepare("SELECT COUNT(*) n FROM file_hub_live_wakes").get()?.n);
 return{sqlite,env,queued,add,count};
}
const req=(overrides:Record<string,string>={})=>new Request("https://example.test/api/file-hub-live/webhooks/google",{method:"POST",headers:{"X-Goog-Channel-ID":"channel","X-Goog-Resource-ID":"resource","X-Goog-Channel-Token":"secret","X-Goog-Message-Number":"100","X-Goog-Resource-State":"change",...overrides}});
test("Drive push verifies channel/resource/token; initial sync is not a file change",async()=>{
 const f=fixture();f.add();
 assert.equal((await handleFileHubLiveIngress(req(),{...f.env,FILE_HUB_LIVE_ENABLED:undefined},tick)).status,404);
 for(const invalid of [{"X-Goog-Channel-Token":"wrong"},{"X-Goog-Resource-ID":"wrong"},{"X-Goog-Channel-ID":"wrong"}])assert.equal((await handleFileHubLiveIngress(req(invalid),f.env,tick)).status,403);
 assert.equal((await handleFileHubLiveIngress(req({"X-Goog-Resource-State":"sync"}),f.env,tick)).status,204);
 assert.equal(f.count(),0);
 for(let i=0;i<2;i++)assert.equal((await handleFileHubLiveIngress(req(),f.env,tick)).status,202);
 assert.equal(f.count(),1);assert.equal(f.queued[0].fileWakeId,f.queued[1].fileWakeId);f.sqlite.close();
});
test("File Hub wake uses exact existing root and continuation, then completes once",async()=>{
 const f=fixture();f.add();await handleFileHubLiveIngress(req(),f.env,tick);const id=f.queued[0].fileWakeId;let calls=0;
 const run=async(_env:any,pin:FileHubPin)=>{assert.deepEqual(pin,p);calls++;return {delta:true,hasMore:calls===1};};
 assert.equal(await processFileHubWake(f.env,id,run,tick),"CONTINUE");assert.equal(await processFileHubWake(f.env,id,run,tick),"COMPLETE");
 assert.equal(await processFileHubWake(f.env,id,run,tick),"IGNORED");assert.equal(calls,2);f.sqlite.close();
});
test("Revoked binding or changed root is held before any delta write",async()=>{
 const f=fixture();f.add();await handleFileHubLiveIngress(req(),f.env,tick);
 f.sqlite.exec("UPDATE file_hub_connections SET remote_root_id='different' WHERE id='drive'");
 assert.equal(await processFileHubWake(f.env,f.queued[0].fileWakeId,async()=>{throw Error("must not run")},tick),"REVIEW");
 assert.equal((await handleFileHubLiveIngress(req(),f.env,tick)).status,403);f.sqlite.close();
});
test("Microsoft drive notification accepts only bound subscription and correct secret",async()=>{
 const f=fixture();f.sqlite.prepare("INSERT INTO file_hub_live_subscriptions(id,main_company_slug,connection_id,oauth_account_id,provider,root_id,drive_id,external_id,resource_id,secret_hash,expires_at,state) VALUES(?,?,?,?,?,?,?,?,?,?,?,'ACTIVE')").run("sub-ms","tenant","ms","oauth-ms","ONEDRIVE","root-b","drive-ms","ms-sub","drives/drive-ms/root",hash("secret"),expiry);
 const post=(clientState:string)=>new Request("https://example.test/api/file-hub-live/webhooks/microsoft",{method:"POST",body:JSON.stringify({value:[{subscriptionId:"ms-sub",clientState,changeType:"updated",resource:"https://ignored.invalid"}]})});
 assert.equal((await handleFileHubLiveIngress(post("wrong"),f.env,tick)).status,403);
 assert.equal((await handleFileHubLiveIngress(post("secret"),f.env,tick)).status,202);
 assert.equal(f.count(),1);assert.equal(await processFileHubWake(f.env,f.queued[0].fileWakeId,async(_env,pin)=>{assert.equal(pin.driveId,"drive-ms");assert.equal(pin.rootId,"root-b");return {delta:true,requiresFullReconciliation:true}},tick),"REVIEW");f.sqlite.close();
});
test("Setup commits single subscription and queues baseline catch-up; renewal rotates Google channel",async()=>{
 const f=fixture();let created=0;
 const load=async()=>({pin:p,create:async(channel:string,_secret:string)=>{created++;return {externalId:channel,resourceId:"resource-"+created,expiresAt:expiry}}});
 assert.equal((await setupFileHubLiveSubscription(f.env,"tenant","drive",load,tick)).state,"ACTIVE");
 await assert.rejects(setupFileHubLiveSubscription(f.env,"tenant","drive",load,tick),/FILE_LIVE_SETUP_EXISTS/);assert.equal(created,1);assert.equal(f.count(),1);
 const first=f.sqlite.prepare("SELECT external_id FROM file_hub_live_subscriptions").get()?.external_id;
 assert.equal((await renewDueFileHubLiveSubscription(f.env,load,tick)).processed,1);
 assert.equal(created,2);assert.notEqual(f.sqlite.prepare("SELECT external_id FROM file_hub_live_subscriptions").get()?.external_id,first);assert.equal(f.count(),2);f.sqlite.close();
});
test("Unknown provider setup outcome stays in review; no repeated POST",async()=>{
 const f=fixture();let creates=0;
 const load=async()=>({pin:p,create:async()=>{creates++;throw Error("unknown provider result")}});
 await assert.rejects(setupFileHubLiveSubscription(f.env,"tenant","drive",load,tick),/FILE_LIVE_SETUP_REVIEW/);
 await assert.rejects(setupFileHubLiveSubscription(f.env,"tenant","drive",load,tick),/FILE_LIVE_SETUP_EXISTS/);
 assert.equal(creates,1);assert.equal(f.sqlite.prepare("SELECT state FROM file_hub_live_subscriptions").get()?.state,"REVIEW");f.sqlite.close();
});

import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {runPricingMailCacheSweep} from "./pricing-mail-cache-review.ts";
const now=Date.parse("2026-12-09T12:00:00.000Z"),at="2026-12-09T09:00:00.000Z";
type V=string|number|null;
test("real SQLite cache sweep: owner scope, tenant, folder, retry and changed source",async()=>{
 const db=new DatabaseSync(":memory:");
 try{
  db.exec(readFileSync(new URL("../migrations/0050_mail_communication_core.sql",import.meta.url),"utf8"));
  db.exec(readFileSync(new URL("../migrations/0067_pricing_mail_cache_review.sql",import.meta.url),"utf8"));
  db.prepare("INSERT INTO mail_accounts(id,main_company_slug,provider_type,account_type,email_address,status,approval_status,provider_connected,created_at,updated_at) VALUES(?,?,'MICROSOFT_365','PERSONAL',?,'ACTIVE','APPROVED',1,?,?)").run("a","t","a@example.invalid",at,at);
  db.prepare("INSERT INTO mail_accounts(id,main_company_slug,provider_type,account_type,email_address,status,approval_status,provider_connected,created_at,updated_at) VALUES(?,?,'MICROSOFT_365','PERSONAL',?,'ACTIVE','APPROVED',1,?,?)").run("b","other","b@example.invalid",at,at);
  for(const [id,t,a,type,name] of [["f","t","a","INBOX","Inbox"],["trash","t","a","TRASH","fiyat verilmeyenler"],["g","other","b","INBOX","Inbox"]])db.prepare("INSERT INTO mail_folders(id,main_company_slug,account_id,folder_type,name,sync_enabled,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)").run(id,t,a,type,name,at,at);
  for(const [id,t,a,f] of [["m","t","a","f"],["x","t","a","trash"],["y","other","b","g"]])db.prepare("INSERT INTO mail_messages(id,main_company_slug,account_id,folder_id,direction,subject,body_html,received_at,is_read,has_attachments,created_at,updated_at) VALUES(?,?,?,?,'INCOMING','Fiyat',?,?,0,0,?,?)").run(id,t,a,f,"<table><tr><th>MODEL</th><th>ADET</th><th>1 BASKI TUR</th></tr><tr><td>Test</td><td>100</td><td>8,50</td></tr></table>",at,at,at);
  function prepare(sql:string){const stmt=db.prepare(sql);let args:V[]=[];const s={bind(...v:V[]){args=v;return s;},async first(){return stmt.get(...args)??null;},async all(){return {results:stmt.all(...args)};},async run(){return {meta:{changes:Number(stmt.run(...args).changes)}};}};return s;}
  const env={DB:{prepare}} as unknown as Parameters<typeof runPricingMailCacheSweep>[0];
  assert.equal((await runPricingMailCacheSweep(env,now)).status,"DISABLED");
  db.prepare("INSERT INTO mail_account_scopes VALUES('s','t','a','PRICING_CACHE_REVIEW',?)").run(at);
  assert.equal((await runPricingMailCacheSweep(env,now)).processed,1);
  assert.equal(db.prepare("SELECT message_id FROM pricing_mail_cache_reviews").get()?.message_id,"m");
  assert.equal((await runPricingMailCacheSweep(env,now+300000)).processed,0);
  db.prepare("UPDATE mail_messages SET body_html='',updated_at=? WHERE id='m'").run("2026-12-09T09:01:00.000Z");
  assert.equal((await runPricingMailCacheSweep(env,now+600000)).processed,1);
  assert.equal(db.prepare("SELECT review_kind FROM pricing_mail_cache_reviews").get()?.review_kind,"TEXT_REVIEW");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM pricing_mail_cache_reviews").get()?.n,1);
  assert.equal(db.prepare("SELECT SUM(is_read) n FROM mail_messages").get()?.n,0);
  db.exec("DELETE FROM mail_account_scopes WHERE id='s'");
  assert.equal((await runPricingMailCacheSweep(env,now+900000)).status,"DISABLED");
 }finally{db.close();}
});

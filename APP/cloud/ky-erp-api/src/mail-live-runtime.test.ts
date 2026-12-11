import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { MAIL_LIVE_OUTBOX_SCHEMA } from "./mail-live-outbox.ts";
import { persistVerifiedMailEvent,gmailNewMessageCandidates,gmailDeliveryObservation,graphDeliveryObservation,type MailLiveDatabase } from "./mail-live-runtime.ts";
import type { MailAccount } from "./mail-live-contract.ts";
const now=Date.parse("2026-12-11T07:00:00Z");
const account:MailAccount={tenantId:"tenant",accountId:"account",provider:"GMAIL",providerAccountId:"provider-user",enabled:true,enabledAt:"2026-12-11T06:00:00Z",label:"TEST"};
test("Gmail history ignores labelsAdded and messages-only records, deduplicates messagesAdded",()=>{
 assert.deepEqual(gmailNewMessageCandidates([{labelsAdded:[{message:{id:"old"}}],messages:[{id:"unknown"}],messagesAdded:[{message:{id:"new"}},{message:{id:"new"}}]},{messagesAdded:[{message:{id:"another"}}]}]),["new","another"]);
});
test("Gmail candidate must be actual Inbox, not sent or draft, with valid timestamp",()=>{
 const msg={id:"new",internalDate:String(now-1000),labelIds:["INBOX"]};
 assert.equal(gmailDeliveryObservation(account.providerAccountId,msg)?.isNewDelivery,true);
 for(const labelIds of [["SENT"],["INBOX","DRAFT"],["INBOX","TRASH"],["INBOX","SPAM"]])assert.equal(gmailDeliveryObservation(account.providerAccountId,{...msg,labelIds}),null);
 assert.equal(gmailDeliveryObservation(account.providerAccountId,{...msg,internalDate:"bad"}),null);
});
test("Graph created without independent delivery proof remains unconfirmed",()=>{
 const msg={id:"immutable",receivedDateTime:"2026-12-11T06:59:00Z"};
 assert.equal(graphDeliveryObservation("provider-user",msg,false),null);
 assert.equal(graphDeliveryObservation("provider-user",msg,true)?.provider,"MICROSOFT");
});
test("verified candidate persists exactly once, revoked policy prevents new events",async()=>{
 const sqlite=new DatabaseSync(":memory:");
 sqlite.exec(`CREATE TABLE mail_accounts(id TEXT,main_company_slug TEXT,status TEXT,approval_status TEXT,provider_connected INTEGER,provider_type TEXT); CREATE TABLE mail_account_scopes(main_company_slug TEXT,account_id TEXT,scope_code TEXT); INSERT INTO mail_accounts VALUES('account','tenant','ACTIVE','APPROVED',1,'GMAIL'); INSERT INTO mail_account_scopes VALUES('tenant','account','MAIL_LIVE_DOT_NOTIFY');`);
 sqlite.exec(MAIL_LIVE_OUTBOX_SCHEMA);
 const db:MailLiveDatabase={prepare:sql=>({bind:(...values)=>({run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...values as Parameters<ReturnType<DatabaseSync["prepare"]>["run"]>).changes)}})})})};
 const msg={id:"new",internalDate:String(now-1000),labelIds:["INBOX"]};
 const obs=gmailDeliveryObservation(account.providerAccountId,msg);assert.ok(obs);
 assert.equal((await persistVerifiedMailEvent(db,account,obs,now)).state,"PENDING");
 assert.equal((await persistVerifiedMailEvent(db,account,obs,now)).state,"NOT_ENQUEUED");
 assert.equal((await persistVerifiedMailEvent(db,account,{...obs,providerAccountId:"wrong"},now)).state,"IGNORED");
 sqlite.exec("DELETE FROM mail_account_scopes");
 assert.equal((await persistVerifiedMailEvent(db,account,{...obs,messageId:"new2"},now)).state,"NOT_ENQUEUED");
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM mail_live_outbox").get()?.n,1);
 sqlite.close();
});

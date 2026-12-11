import { normalizeMailObservation, type MailAccount, type MailLiveEvent } from "./mail-live-contract.ts";
import { gmailHistoryPlan, graphCreatedPlan, type EventPlan, type ProviderIdentity, type ProviderRequest } from "./mail-live-provider-events.ts";

export const MAIL_LIVE_PROCESSING_SCHEMA = `CREATE TABLE IF NOT EXISTS mail_live_processing_state (
 subscription_id TEXT PRIMARY KEY NOT NULL REFERENCES mail_live_subscriptions(id),
 main_company_slug TEXT NOT NULL, account_id TEXT NOT NULL,
 baseline_at TEXT NOT NULL, account_label TEXT NOT NULL,
 cursor_value TEXT NOT NULL DEFAULT '', history_target TEXT NOT NULL DEFAULT '',
 resource_mode TEXT NOT NULL CHECK(resource_mode IN ('GMAIL_HISTORY','GRAPH_MAILBOX_CREATED')),
 graph_delivery_accepted INTEGER NOT NULL DEFAULT 0 CHECK(graph_delivery_accepted IN (0,1)),
 state TEXT NOT NULL DEFAULT 'READY' CHECK(state IN ('READY','REVIEW','DISABLED')),
 lease_id TEXT, lease_until TEXT, last_processed_at TEXT, last_wake_id TEXT, last_error TEXT NOT NULL DEFAULT '',
 CHECK((lease_id IS NULL)=(lease_until IS NULL)),
 UNIQUE(main_company_slug,account_id)
);
CREATE TABLE IF NOT EXISTS mail_live_setup_journal (
 main_company_slug TEXT NOT NULL, account_id TEXT NOT NULL,
 provider TEXT NOT NULL CHECK(provider IN ('GMAIL','MICROSOFT')), mailbox_key TEXT NOT NULL,
 operation_id TEXT NOT NULL UNIQUE, state TEXT NOT NULL CHECK(state IN ('PREPARING','ACTIVE','REVIEW')),
 updated_at TEXT NOT NULL, PRIMARY KEY(main_company_slug,account_id), UNIQUE(provider,mailbox_key)
);
CREATE INDEX IF NOT EXISTS idx_mail_live_subscription_expiry ON mail_live_subscriptions(state,expires_at);`;

export type LiveWake={wakeId:string};
export type LiveQueue={send(body:LiveWake):Promise<void>};
export type MailLiveWorkerEnv={DB:D1Database;MAIL_LIVE_INGRESS_ENABLED?:string;MAIL_LIVE_PROCESSOR_ENABLED?:string;MAIL_LIVE_WAKE_QUEUE?:LiveQueue;MAIL_LIVE_SETUP_ENABLED?:string;MAIL_LIVE_GOOGLE_TOPIC?:string;MAIL_LIVE_GOOGLE_SUBSCRIPTION?:string};
type Row=Record<string,any>;
export type ProviderLoader=(env:MailLiveWorkerEnv,account:Row)=>Promise<ProviderRequest>;
const s=(v:unknown)=>typeof v==="string"?v:"";
const iso=(n=Date.now())=>new Date(n).toISOString();
const validWake=(v:unknown)=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const labels=new Set(["DESEN","HKN","GMAIL","HOTMAIL","MICROSOFT"]);
export function approvedLiveLabel(value:unknown){return typeof value==="string"&&labels.has(value)?value:"";}
export function mailLiveRuntimeConfigured(env:MailLiveWorkerEnv){return env.MAIL_LIVE_INGRESS_ENABLED==="1"&&env.MAIL_LIVE_PROCESSOR_ENABLED==="1"&&typeof env.MAIL_LIVE_WAKE_QUEUE?.send==="function";}
const approved=`a.status='ACTIVE' AND a.approval_status='APPROVED' AND a.provider_connected=1 AND a.account_type='PERSONAL'
 AND a.provider_account_id=s.provider_account_id AND LOWER(a.email_address)=s.mailbox_key
 AND a.provider_type=CASE s.provider WHEN 'GMAIL' THEN 'GMAIL' ELSE 'MICROSOFT_365' END
 AND EXISTS(SELECT 1 FROM mail_account_scopes x WHERE x.main_company_slug=a.main_company_slug AND x.account_id=a.id AND x.scope_code='MAIL_LIVE_DOT_NOTIFY')`;
const joins=`FROM mail_live_provider_wakes w
 JOIN mail_live_subscriptions s ON s.id=w.subscription_id AND s.main_company_slug=w.main_company_slug AND s.account_id=w.account_id AND s.provider=w.provider
 JOIN mail_live_processing_state p ON p.subscription_id=s.id AND p.main_company_slug=s.main_company_slug AND p.account_id=s.account_id
 JOIN mail_accounts a ON a.id=s.account_id AND a.main_company_slug=s.main_company_slug`;
const selection=`SELECT a.*,w.wake_id,w.kind,w.resource_key,w.state AS wake_state,s.id AS subscription_id,s.provider,s.mailbox_key,s.provider_account_id AS pinned_provider_id,s.expires_at,s.state AS subscription_state,p.baseline_at,p.cursor_value,p.history_target,p.resource_mode,p.graph_delivery_accepted,p.account_label,p.state AS processing_state,p.lease_id,p.lease_until,CASE WHEN ${approved} THEN 1 ELSE 0 END AS eligible ${joins} WHERE w.wake_id=?`;
const guard=`EXISTS(SELECT 1 ${joins} WHERE w.wake_id=? AND w.state='PENDING' AND s.state='ACTIVE' AND s.expires_at>? AND p.state='READY' AND p.lease_id=? AND p.lease_until>? AND p.cursor_value=? AND ${approved})`;
export function liveIdentity(row:Row):ProviderIdentity{return {provider:row.provider,providerAccountId:s(row.pinned_provider_id||row.provider_account_id),mailboxKey:s(row.mailbox_key||row.email_address).toLowerCase(),baselineAt:s(row.baseline_at)};}
function liveAccount(row:Row):MailAccount{return {tenantId:s(row.main_company_slug),accountId:s(row.id),provider:row.provider,providerAccountId:s(row.pinned_provider_id),enabled:true,enabledAt:s(row.baseline_at),label:approvedLiveLabel(row.account_label)};}
const resultChanges=(result:D1Result)=>Number(result.meta?.changes||0);
function isEligible(row:Row,stamp:string){return Number(row.eligible)===1&&row.subscription_state==="ACTIVE"&&row.expires_at>stamp&&row.processing_state==="READY"&&!!approvedLiveLabel(row.account_label)&&((row.provider==="GMAIL"&&row.resource_mode==="GMAIL_HISTORY")||(row.provider==="MICROSOFT"&&row.resource_mode==="GRAPH_MAILBOX_CREATED")));}
async function finish(env:MailLiveWorkerEnv,row:Row,lease:string,plan:EventPlan,now:number){
 const stamp=iso(now),db=env.DB,conditions=[row.wake_id,stamp,lease,stamp,row.cursor_value],statements:D1PreparedStatement[]=[];
 const events:MailLiveEvent[]=[];
 if(plan.status!=="REVIEW")for(const observation of plan.observations){
  const event=await normalizeMailObservation(liveAccount(row),observation,now);
  if(event)events.push(event);
  else if(Date.parse(observation.receivedAt)>=Date.parse(row.baseline_at))throw Error("LIVE_EVENT_CONTRACT_INVALID");
 }
 if(events.length)statements.push(db.prepare(`INSERT INTO mail_live_outbox(event_id,main_company_slug,account_id,provider,account_label,received_at,updated_at)
 SELECT json_extract(value,'$.eventId'),json_extract(value,'$.tenantId'),json_extract(value,'$.accountId'),json_extract(value,'$.provider'),json_extract(value,'$.label'),json_extract(value,'$.receivedAt'),? FROM json_each(?) WHERE ${guard} ON CONFLICT(event_id) DO NOTHING`).bind(stamp,JSON.stringify(events),...conditions));
 // All event inserts, cursor and durable wake acknowledgement share one D1 transaction.
 statements.push(db.prepare(`UPDATE mail_live_processing_state SET cursor_value=?,history_target=?,state=?,last_error=?,last_processed_at=?,last_wake_id=?,lease_id=NULL,lease_until=NULL
 WHERE subscription_id=? AND ${guard}`).bind(plan.status!=="REVIEW"?plan.cursor:row.cursor_value,plan.status==="CONTINUE"?plan.targetCursor||row.history_target:plan.status==="COMPLETE"?"":row.history_target,plan.status==="REVIEW"?"REVIEW":"READY",plan.reason,stamp,row.wake_id,row.subscription_id,...conditions));
 statements.push(db.prepare(`UPDATE mail_live_provider_wakes SET state=? WHERE wake_id=? AND state='PENDING'
 AND EXISTS(SELECT 1 FROM mail_live_processing_state p WHERE p.subscription_id=mail_live_provider_wakes.subscription_id AND p.last_wake_id=mail_live_provider_wakes.wake_id AND p.last_processed_at=?)`).bind(plan.status==="CONTINUE"?"PENDING":plan.status==="COMPLETE"?"COMPLETE":"REVIEW",row.wake_id,stamp));
 const results=await db.batch(statements);
 if(resultChanges(results[results.length-2])!==1||resultChanges(results[results.length-1])!==1)throw Error("LIVE_COMMIT_LEASE_LOST");
 return {state:plan.status,events:events.length,reason:plan.reason};
}
export async function processMailLiveWake(env:MailLiveWorkerEnv,wakeId:string,load:ProviderLoader,clock=Date.now){
 if(!validWake(wakeId))throw Error("LIVE_WAKE_ID_INVALID");
 if(!mailLiveRuntimeConfigured(env))throw Error("LIVE_RUNTIME_DISABLED");
 const db=env.DB,stamp=iso(clock());
 const row=await db.prepare(selection).bind(wakeId).first<Row>();
 if(!row){
  const wake=await db.prepare("SELECT state FROM mail_live_provider_wakes WHERE wake_id=?").bind(wakeId).first<Row>();
  if(wake?.state==="PENDING"){
   await db.prepare("UPDATE mail_live_provider_wakes SET state='REVIEW' WHERE wake_id=? AND state='PENDING'").bind(wakeId).run();
   return {state:"REVIEW",events:0,reason:"LIVE_BINDING_MISSING"};
  }
  return {state:"IGNORED",events:0,reason:"LIVE_WAKE_NOT_PENDING"};
 }
 if(row.wake_state!=="PENDING")return {state:"IGNORED",events:0,reason:"LIVE_WAKE_NOT_PENDING"};
 if(!isEligible(row,stamp)){
  await db.prepare("UPDATE mail_live_provider_wakes SET state='REVIEW' WHERE wake_id=? AND state='PENDING'").bind(wakeId).run();
  return {state:"REVIEW",events:0,reason:"LIVE_ACCOUNT_OR_SUBSCRIPTION_NOT_READY"};
 }
 const lease=crypto.randomUUID(),until=iso(clock()+120000);
 const claimed=await db.prepare(`UPDATE mail_live_processing_state SET lease_id=?,lease_until=? WHERE subscription_id=? AND state='READY' AND cursor_value=? AND (lease_id IS NULL OR lease_until<=?) AND EXISTS(SELECT 1 ${joins} WHERE w.wake_id=? AND w.state='PENDING' AND s.state='ACTIVE' AND s.expires_at>? AND ${approved})`).bind(lease,until,row.subscription_id,row.cursor_value,stamp,wakeId,stamp).run();
 if(resultChanges(claimed)!==1)throw Error("LIVE_ACCOUNT_BUSY");
 try{
  let plan:EventPlan;
  if(row.kind==="LIFECYCLE")plan={status:"REVIEW",cursor:row.cursor_value,observations:[],reason:"GRAPH_LIFECYCLE_RECONCILIATION_REQUIRED"};
  else {
   const request=await load(env,row),identity=liveIdentity(row);
   if(row.provider==="GMAIL"&&row.kind==="HISTORY"){
    const target=/^[0-9]{1,30}$/.test(row.history_target)&&/^[0-9]{1,30}$/.test(row.resource_key)&&BigInt(row.history_target)>BigInt(row.resource_key)?row.history_target:row.resource_key;
    plan=await gmailHistoryPlan(identity,row.cursor_value,target,request);
   }
   else if(row.provider==="MICROSOFT"&&row.kind==="CREATED")plan=await graphCreatedPlan(identity,row.resource_key,request,Number(row.graph_delivery_accepted)===1,clock());
   else plan={status:"REVIEW",cursor:row.cursor_value,observations:[],reason:"LIVE_WAKE_KIND_INVALID"};
  }
  return await finish(env,row,lease,plan,clock());
 }catch(error){
  // Provider metadata reads are safe to retry; never retry an external mail/Dot send here.
  await db.prepare("UPDATE mail_live_processing_state SET lease_id=NULL,lease_until=NULL,last_error='LIVE_PROVIDER_RETRY' WHERE subscription_id=? AND lease_id=?").bind(row.subscription_id,lease).run();
  throw error;
 }
}
export async function consumeMailLiveQueue(batch:MessageBatch<LiveWake>,env:MailLiveWorkerEnv,load:ProviderLoader){
 if(batch.queue!=="ky-mail-live-wakes")throw Error("LIVE_QUEUE_UNEXPECTED");
 for(const [index,item] of batch.messages.entries()){
  if(index>0){item.retry({delaySeconds:10});continue;}
  if(!validWake(item.body?.wakeId)){item.ack();continue;}
  try{const result=await processMailLiveWake(env,item.body.wakeId,load);if(result.state==="CONTINUE")await env.MAIL_LIVE_WAKE_QUEUE!.send(item.body);item.ack();}
  catch{item.retry({delaySeconds:30});}
 }
}

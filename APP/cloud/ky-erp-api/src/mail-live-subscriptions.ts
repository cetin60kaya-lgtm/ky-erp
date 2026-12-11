import { approvedLiveLabel, liveIdentity, mailLiveRuntimeConfigured, type MailLiveWorkerEnv, type ProviderLoader } from "./mail-live-engine.ts";
import { requestGmailWatch, requestGraphSubscription, renewGraphSubscription, type ProviderIdentity } from "./mail-live-provider-events.ts";
type Row=Record<string,any>;
const stamp=(n=Date.now())=>new Date(n).toISOString();
const changed=(v:D1Result)=>Number(v.meta?.changes||0);
const sha=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");
const randomState=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");
const allowed=`a.status='ACTIVE' AND a.approval_status='APPROVED' AND a.provider_connected=1 AND a.account_type='PERSONAL' AND a.provider_type IN ('GMAIL','MICROSOFT_365')
 AND length(COALESCE(a.provider_account_id,''))>0 AND EXISTS(SELECT 1 FROM mail_account_scopes x WHERE x.main_company_slug=a.main_company_slug AND x.account_id=a.id AND x.scope_code='MAIL_LIVE_DOT_NOTIFY')`;
const setupEnabled=(env:MailLiveWorkerEnv)=>mailLiveRuntimeConfigured(env)&&env.MAIL_LIVE_SETUP_ENABLED==="1";
function googleConfig(env:MailLiveWorkerEnv){
 const topic=env.MAIL_LIVE_GOOGLE_TOPIC||"",sub=env.MAIL_LIVE_GOOGLE_SUBSCRIPTION||"";
 const t=topic.match(/^projects\/([A-Za-z0-9_-]+)\/topics\/[A-Za-z0-9_.~-]+$/),s=sub.match(/^projects\/([A-Za-z0-9_-]+)\/subscriptions\/[A-Za-z0-9_.~-]+$/);
 if(!t||!s||t[1]!==s[1])throw Error("GMAIL_PUBSUB_CONFIG_REQUIRED");
 return {topic,subscription:sub};
}
// Internal setup service. The caller must be an explicitly authorized release
// operator. This service never grants account scope or requests broader OAuth.
export async function setupMailLiveSubscription(env:MailLiveWorkerEnv,tenant:string,accountId:string,label:string,load:ProviderLoader,clock=Date.now){
 if(!setupEnabled(env)||!approvedLiveLabel(label))throw Error("LIVE_SETUP_DISABLED_OR_INVALID");
 const db=env.DB,account=await db.prepare(`SELECT a.* FROM mail_accounts a WHERE a.main_company_slug=? AND a.id=? AND ${allowed}`).bind(tenant,accountId).first<Row>();
 if(!account)throw Error("LIVE_ACCOUNT_NOT_APPROVED");
 const provider=account.provider_type==="GMAIL"?"GMAIL":"MICROSOFT",mailboxKey=String(account.email_address||"").toLowerCase(),baselineAt=stamp(clock());
 if(!mailboxKey||mailboxKey!==mailboxKey.trim())throw Error("LIVE_MAILBOX_MISMATCH");
 const google=provider==="GMAIL"?googleConfig(env):null;
 const identity:ProviderIdentity={provider,providerAccountId:String(account.provider_account_id),mailboxKey,baselineAt};
 const operationId=crypto.randomUUID(),subscriptionId=crypto.randomUUID();
 // A durable intent exists before the first external side effect. Unknown
 // create outcomes remain REVIEW, never automatically issue another POST.
 const begin=await db.prepare(`INSERT INTO mail_live_setup_journal(main_company_slug,account_id,provider,mailbox_key,operation_id,state,updated_at)
 SELECT a.main_company_slug,a.id,?,?,?,'PREPARING',? FROM mail_accounts a WHERE a.main_company_slug=? AND a.id=? AND ${allowed} AND a.provider_account_id=? AND LOWER(a.email_address)=?
 ON CONFLICT DO NOTHING`).bind(provider,mailboxKey,operationId,baselineAt,tenant,accountId,identity.providerAccountId,mailboxKey).run();
 if(changed(begin)!==1)throw Error("LIVE_SETUP_INTENT_EXISTS");
 try{
  const request=await load(env,account);
  let externalId:string,expiresAt:string,cursor="",clientStateHash:string|null=null;
  if(google){
   const result=await requestGmailWatch(identity,request,google.topic,clock());
   externalId=google.subscription;expiresAt=result.expiresAt;cursor=result.historyId;
  }else{
   const clientState=randomState();
   const result=await requestGraphSubscription(identity,request,clientState,clock());
   externalId=result.externalId;expiresAt=result.expiresAt;clientStateHash=await sha(clientState);
  }
  const ts=stamp(clock()),mode=provider==="GMAIL"?"GMAIL_HISTORY":"GRAPH_MAILBOX_CREATED";
  const results=await db.batch([
   db.prepare(`INSERT INTO mail_live_subscriptions(id,main_company_slug,account_id,provider,external_id,mailbox_key,provider_account_id,client_state_hash,expires_at,state)
    SELECT ?,a.main_company_slug,a.id,?,?,?,?,?,?,'ACTIVE' FROM mail_accounts a JOIN mail_live_setup_journal j ON j.main_company_slug=a.main_company_slug AND j.account_id=a.id
    WHERE a.main_company_slug=? AND a.id=? AND a.provider_account_id=? AND LOWER(a.email_address)=? AND j.operation_id=? AND j.state='PREPARING' AND ${allowed}`).bind(subscriptionId,provider,externalId,mailboxKey,identity.providerAccountId,clientStateHash,expiresAt,tenant,accountId,identity.providerAccountId,mailboxKey,operationId),
   db.prepare(`INSERT INTO mail_live_processing_state(subscription_id,main_company_slug,account_id,baseline_at,account_label,cursor_value,resource_mode)
    SELECT id,main_company_slug,account_id,?,?,?,? FROM mail_live_subscriptions WHERE id=? AND main_company_slug=? AND account_id=?`).bind(baselineAt,label,cursor,mode,subscriptionId,tenant,accountId),
   db.prepare(`UPDATE mail_live_setup_journal SET state='ACTIVE',updated_at=? WHERE main_company_slug=? AND account_id=? AND operation_id=? AND state='PREPARING' AND EXISTS(SELECT 1 FROM mail_live_processing_state WHERE subscription_id=? AND main_company_slug=? AND account_id=?)`).bind(ts,tenant,accountId,operationId,subscriptionId,tenant,accountId)
  ]);
  if(results.some(x=>changed(x)!==1))throw Error("LIVE_SETUP_COMMIT_UNVERIFIED");
  if(google){
   // The initial Pub/Sub wake can arrive before the subscription row commits.
   // Read the current history marker once, without listing messages, then queue
   // the already established baseline range for normal event processing.
   try{
    const profile=await request("/profile");
    const latest=typeof profile.historyId==="string"?profile.historyId:"";
    if(typeof profile.emailAddress!=="string"||profile.emailAddress.toLowerCase()!==mailboxKey||!/^[0-9]{1,30}$/.test(latest)||BigInt(latest)<BigInt(cursor))throw Error("GMAIL_SETUP_HISTORY_UNVERIFIED");
    if(BigInt(latest)>BigInt(cursor)){
     const wakeId=await sha(JSON.stringify([subscriptionId,"HISTORY",latest]));
     await db.prepare("INSERT INTO mail_live_provider_wakes(wake_id,subscription_id,main_company_slug,account_id,provider,resource_key,kind,received_at) SELECT ?,id,main_company_slug,account_id,provider,?,'HISTORY',? FROM mail_live_subscriptions WHERE id=? AND state='ACTIVE' ON CONFLICT(wake_id) DO NOTHING").bind(wakeId,latest,stamp(clock()),subscriptionId).run();
     await env.MAIL_LIVE_WAKE_QUEUE!.send({wakeId});
    }
   }catch{
    await db.batch([db.prepare("UPDATE mail_live_processing_state SET state='REVIEW',last_error='GMAIL_SETUP_CATCHUP_REVIEW' WHERE subscription_id=?").bind(subscriptionId),db.prepare("UPDATE mail_live_setup_journal SET state='REVIEW',updated_at=? WHERE main_company_slug=? AND account_id=? AND operation_id=?").bind(stamp(clock()),tenant,accountId,operationId)]);
    throw Error("LIVE_SETUP_CATCHUP_REVIEW");
   }
  }
  return {state:"ACTIVE",provider,expiresAt,deliveryAcceptanceRequired:provider==="MICROSOFT"};
 }catch{
  await db.prepare("UPDATE mail_live_setup_journal SET state='REVIEW',updated_at=? WHERE main_company_slug=? AND account_id=? AND operation_id=? AND state='PREPARING'").bind(stamp(clock()),tenant,accountId,operationId).run();
  throw Error("LIVE_SETUP_REVIEW_REQUIRED");
 }
}
// Subscription lifetime maintenance only. No list messages, no history list and
// no periodic Inbox scanning. Gmail watch renewal never resets its live cursor.
export async function renewDueMailLiveSubscriptions(env:MailLiveWorkerEnv,load:ProviderLoader,clock=Date.now){
 if(!setupEnabled(env))return {processed:0};
 const db=env.DB,now=clock(),ts=stamp(now),due=stamp(now+2*86400000);
 const rows=(await db.prepare(`SELECT a.*,s.id AS subscription_id,s.provider,s.external_id,s.mailbox_key,s.provider_account_id AS pinned_provider_id,s.expires_at,p.baseline_at,p.cursor_value,p.resource_mode
  FROM mail_live_subscriptions s JOIN mail_live_processing_state p ON p.subscription_id=s.id AND p.main_company_slug=s.main_company_slug AND p.account_id=s.account_id JOIN mail_accounts a ON a.id=s.account_id AND a.main_company_slug=s.main_company_slug
  WHERE s.state='ACTIVE' AND p.state='READY' AND s.expires_at<=? AND (p.lease_id IS NULL OR p.lease_until<=?) AND a.provider_account_id=s.provider_account_id AND LOWER(a.email_address)=s.mailbox_key AND a.provider_type=CASE s.provider WHEN 'GMAIL' THEN 'GMAIL' ELSE 'MICROSOFT_365' END AND ${allowed} ORDER BY s.expires_at LIMIT 1`).bind(due,ts).all<Row>()).results||[];
 let processed=0;
 for(const row of rows){
  const lease=crypto.randomUUID();
  const lock=await db.prepare("UPDATE mail_live_processing_state SET lease_id=?,lease_until=? WHERE subscription_id=? AND state='READY' AND (lease_id IS NULL OR lease_until<=?)").bind(lease,stamp(clock()+120000),row.subscription_id,ts).run();
  if(changed(lock)!==1)continue;
  try{
   if(row.expires_at<=ts){
    await db.prepare("UPDATE mail_live_processing_state SET state='REVIEW',last_error='LIVE_SUBSCRIPTION_EXPIRED',lease_id=NULL,lease_until=NULL WHERE subscription_id=? AND lease_id=?").bind(row.subscription_id,lease).run();
    continue;
   }
   const identity=liveIdentity(row),request=await load(env,row);
   let expiry:string,history="";
   if(row.provider==="GMAIL"){
    const cfg=googleConfig(env);if(cfg.subscription!==row.external_id)throw Error("GMAIL_PUBSUB_CONFIG_CHANGED");
    const renewed=await requestGmailWatch(identity,request,cfg.topic,clock());expiry=renewed.expiresAt;history=renewed.historyId;
    if(!/^[0-9]{1,30}$/.test(row.cursor_value)||BigInt(history)<BigInt(row.cursor_value))throw Error("GMAIL_HISTORY_REGRESSION");
   }else{
    expiry=(await renewGraphSubscription(identity,request,row.external_id,clock())).expiresAt;
   }
   const end=stamp(clock());
   const guard=`EXISTS(SELECT 1 FROM mail_live_processing_state p JOIN mail_accounts a ON a.main_company_slug=p.main_company_slug AND a.id=p.account_id WHERE p.subscription_id=mail_live_subscriptions.id AND p.lease_id=? AND p.lease_until>? AND a.provider_account_id=mail_live_subscriptions.provider_account_id AND LOWER(a.email_address)=mail_live_subscriptions.mailbox_key AND a.provider_type=CASE mail_live_subscriptions.provider WHEN 'GMAIL' THEN 'GMAIL' ELSE 'MICROSOFT_365' END AND ${allowed})`;
   const operations=[db.prepare(`UPDATE mail_live_subscriptions SET expires_at=? WHERE id=? AND state='ACTIVE' AND expires_at=? AND ${guard}`).bind(expiry,row.subscription_id,row.expires_at,lease,end)];
   let wakeId="";
   if(history){
    wakeId=await sha(JSON.stringify([row.subscription_id,"HISTORY",history]));
    operations.push(db.prepare(`INSERT INTO mail_live_provider_wakes(wake_id,subscription_id,main_company_slug,account_id,provider,resource_key,kind,received_at)
     SELECT ?,id,main_company_slug,account_id,provider,?,'HISTORY',? FROM mail_live_subscriptions WHERE id=? AND state='ACTIVE' AND expires_at=? AND ${guard} ON CONFLICT(wake_id) DO NOTHING`).bind(wakeId,history,end,row.subscription_id,expiry,lease,end));
   }
   const committed=await db.batch(operations);
   if(changed(committed[0])!==1)throw Error("LIVE_RENEW_LEASE_LOST");
   if(wakeId){
    const persisted=await db.prepare("SELECT wake_id FROM mail_live_provider_wakes WHERE wake_id=? AND subscription_id=?").bind(wakeId,row.subscription_id).first<Row>();
    if(!persisted)throw Error("LIVE_RENEW_WAKE_NOT_PERSISTED");
    await env.MAIL_LIVE_WAKE_QUEUE!.send({wakeId});
   }
   await db.prepare("UPDATE mail_live_processing_state SET lease_id=NULL,lease_until=NULL,last_error='' WHERE subscription_id=? AND lease_id=?").bind(row.subscription_id,lease).run();
   processed++;
  }catch{
   // Do not recreate a subscription or reset its cursor after an uncertain outcome.
   await db.prepare("UPDATE mail_live_processing_state SET state='REVIEW',lease_id=NULL,lease_until=NULL,last_error='LIVE_RENEW_REVIEW_REQUIRED' WHERE subscription_id=? AND lease_id=?").bind(row.subscription_id,lease).run();
  }
 }
 return {processed};
}

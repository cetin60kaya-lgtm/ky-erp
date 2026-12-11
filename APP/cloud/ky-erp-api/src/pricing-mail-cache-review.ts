// Existing ERP cron only. This worker does not call Graph, modify mail or write pricing events.
import {extractPricingMailTables} from "./pricing-mail-tables.ts";
import {stagePricingTable} from "./pricing-table-intake.ts";
import {pricingMailFolderAllowed,pricingMailWindow,pricingMailReviewKind} from "./pricing-mail-worklist.ts";
export const PRICING_CACHE_SCOPE="PRICING_CACHE_REVIEW";
export const PRICING_CACHE_CURSOR="PRICING_CACHE_REVIEW_V1";
type Row=Record<string,unknown>;
const text=(v:unknown)=>typeof v==="string"?v:"";
export async function classifyPricingCacheMessage(row:Row){
 const html=text(row.body_html),body=text(row.body_text),subject=text(row.subject);
 const parsed=extractPricingMailTables(html),tables=parsed.tables.map(t=>stagePricingTable(t.header,t.rows,"UNKNOWN"));
 const rowCount=tables.reduce((n,t)=>n+t.rows.length,0),issues=[...new Set([...parsed.issues,...tables.flatMap(t=>t.issues)])].slice(0,20);
 const attachments=Number(row.has_attachments)===1;
 const reviewKind=pricingMailReviewKind(rowCount,attachments,subject,body,issues);
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([row.main_company_slug,row.account_id,row.id,row.folder_id,row.updated_at,subject,html,body,attachments])))),b=>b.toString(16).padStart(2,"0")).join("");
 return {rowCount,issues,reviewKind,digest,authoritative:false as const};
}
export const pricingCacheEligible=(folder:Row)=>pricingMailFolderAllowed(folder.folder_type,folder.name)&&Number(folder.sync_enabled)===1;
export async function runPricingMailCacheSweep(env:Pick<Cloudflare.Env,"DB">,now=Date.now()){
 const db=env.DB;
 const ready=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pricing_mail_cache_reviews'").first();
 if(!ready)return {processed:0,status:"SCHEMA_NOT_READY"};
 // Fair one account/folder per tick; existing provider sync and its cursors are untouched.
 const f=await db.prepare("SELECT f.* FROM mail_folders f JOIN mail_accounts a ON a.id=f.account_id AND a.main_company_slug=f.main_company_slug JOIN mail_account_scopes p ON p.account_id=a.id AND p.main_company_slug=a.main_company_slug AND p.scope_code=? LEFT JOIN mail_sync_cursors c ON c.main_company_slug=f.main_company_slug AND c.account_id=f.account_id AND c.folder_id=f.id AND c.cursor_type=? WHERE a.provider_type='MICROSOFT_365' AND a.account_type='PERSONAL' AND a.status='ACTIVE' AND a.approval_status='APPROVED' AND a.provider_connected=1 AND f.sync_enabled=1 AND (f.folder_type IN ('INBOX','SENT') OR (f.folder_type='CUSTOM' AND LOWER(REPLACE(TRIM(f.name),'İ','i'))='fiyat verilmeyenler')) ORDER BY COALESCE(c.last_sync_at,''),f.id LIMIT 1").bind(PRICING_CACHE_SCOPE,PRICING_CACHE_CURSOR).first<Row>();
 if(!f)return {processed:0,status:"DISABLED"};
 const tenant=text(f.main_company_slug),account=text(f.account_id),folder=text(f.id),ts=new Date(now).toISOString();
 const checkpoint=async(status:string)=>db.prepare("INSERT INTO mail_sync_cursors(id,main_company_slug,account_id,folder_id,cursor_type,cursor_value,last_sync_at,last_success_at,last_error,updated_at) VALUES(?,?,?,?,?,NULL,?,?,?,?) ON CONFLICT(main_company_slug,account_id,folder_id,cursor_type) DO UPDATE SET last_sync_at=excluded.last_sync_at,last_success_at=COALESCE(excluded.last_success_at,mail_sync_cursors.last_success_at),last_error=excluded.last_error,updated_at=excluded.updated_at").bind(crypto.randomUUID(),tenant,account,folder,PRICING_CACHE_CURSOR,ts,status==="OK"?ts:null,status==="OK"?null:status,ts).run();
 if(!pricingCacheEligible(f)){await checkpoint("FOLDER_SCOPE_REVIEW");return {processed:0,status:"FOLDER_SCOPE_REVIEW"};}
 const fs=await db.prepare("SELECT id,folder_type,name,sync_enabled FROM mail_folders WHERE main_company_slug=? AND account_id=? LIMIT 1001").bind(tenant,account).all<Row>();
 const allowed=fs.results.filter(x=>pricingMailFolderAllowed(x.folder_type,x.name));
 if(fs.results.length>1000||["INBOX","SENT","CUSTOM"].some(t=>allowed.filter(x=>x.folder_type===t).length>1)){await checkpoint("FOLDER_SCOPE_REVIEW");return {processed:0,status:"FOLDER_SCOPE_REVIEW"};}
 const window=pricingMailWindow(now);
 const occurred="strftime('%Y-%m-%dT%H:%M:%fZ',CASE WHEN m.direction='OUTGOING' THEN COALESCE(NULLIF(m.sent_at,''),NULLIF(m.received_at,'')) ELSE COALESCE(NULLIF(m.received_at,''),NULLIF(m.sent_at,'')) END)";
 const rows=await db.prepare("SELECT m.id,m.main_company_slug,m.account_id,m.folder_id,m.updated_at,m.subject,substr(COALESCE(m.body_html,''),1,350001) body_html,substr(COALESCE(m.body_text,''),1,4000) body_text,m.has_attachments FROM mail_messages m LEFT JOIN pricing_mail_cache_reviews q ON q.main_company_slug=m.main_company_slug AND q.account_id=m.account_id AND q.message_id=m.id WHERE m.main_company_slug=? AND m.account_id=? AND m.folder_id=? AND ("+occurred+">=? AND "+occurred+"<? OR q.message_id IS NOT NULL) AND (q.message_id IS NULL OR q.source_updated_at<>m.updated_at OR q.folder_id<>m.folder_id) ORDER BY m.updated_at,m.id LIMIT 10").bind(tenant,account,folder,window.start,window.end).all<Row>();
 let processed=0;
 try{
  for(const row of rows.results){
   const r=await classifyPricingCacheMessage(row);
   const result=await db.prepare("INSERT INTO pricing_mail_cache_reviews(main_company_slug,account_id,message_id,folder_id,source_updated_at,source_digest,review_kind,row_count,issues_json,reviewed_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM mail_messages m JOIN mail_accounts a ON a.main_company_slug=m.main_company_slug AND a.id=m.account_id JOIN mail_account_scopes p ON p.main_company_slug=a.main_company_slug AND p.account_id=a.id AND p.scope_code=? JOIN mail_folders f ON f.main_company_slug=m.main_company_slug AND f.account_id=m.account_id AND f.id=m.folder_id WHERE m.main_company_slug=? AND m.account_id=? AND m.id=? AND m.folder_id=? AND m.updated_at=? AND a.status='ACTIVE' AND a.approval_status='APPROVED' AND a.provider_connected=1 AND f.sync_enabled=1) ON CONFLICT(main_company_slug,account_id,message_id) DO UPDATE SET folder_id=excluded.folder_id,source_updated_at=excluded.source_updated_at,source_digest=excluded.source_digest,review_kind=excluded.review_kind,row_count=excluded.row_count,issues_json=excluded.issues_json,reviewed_at=excluded.reviewed_at").bind(tenant,account,row.id,folder,row.updated_at,r.digest,r.reviewKind,r.rowCount,JSON.stringify(r.issues),ts,PRICING_CACHE_SCOPE,tenant,account,row.id,folder,row.updated_at).run();
   processed+=Number(result.meta.changes||0);
  }
  await checkpoint("OK");return {processed,status:"OK"};
 }catch{await checkpoint("CACHE_REVIEW_RETRY");return {processed,status:"CACHE_REVIEW_RETRY"};}
}

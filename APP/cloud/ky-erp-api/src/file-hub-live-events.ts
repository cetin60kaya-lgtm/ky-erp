// File Hub push acceleration: use the existing bound-root delta index, never a second file store.
export const FILE_HUB_LIVE_SCHEMA=`CREATE TABLE IF NOT EXISTS file_hub_live_subscriptions (
 id TEXT PRIMARY KEY, main_company_slug TEXT NOT NULL, connection_id TEXT NOT NULL,
 oauth_account_id TEXT NOT NULL, provider TEXT NOT NULL CHECK(provider IN ('GOOGLE_DRIVE','ONEDRIVE','SHAREPOINT')),
 root_id TEXT NOT NULL, drive_id TEXT NOT NULL DEFAULT '', external_id TEXT NOT NULL,
 resource_id TEXT NOT NULL, secret_hash TEXT NOT NULL, expires_at TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('PREPARING','ACTIVE','REVIEW','DISABLED')),
 last_error TEXT NOT NULL DEFAULT '', UNIQUE(main_company_slug,connection_id), UNIQUE(provider,external_id)
);
CREATE TABLE IF NOT EXISTS file_hub_live_wakes (
 wake_id TEXT PRIMARY KEY, subscription_id TEXT NOT NULL REFERENCES file_hub_live_subscriptions(id),
 received_at TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','COMPLETE','REVIEW'))
);
CREATE INDEX IF NOT EXISTS idx_file_hub_live_wakes ON file_hub_live_wakes(subscription_id,state);`;
type Row=Record<string,any>;
export type FileWake={fileWakeId:string};
type Env={DB:D1Database;FILE_HUB_LIVE_ENABLED?:string;MAIL_LIVE_WAKE_QUEUE?:{send(value:FileWake):Promise<void>}};
export type FileHubPin={tenant:string;connectionId:string;oauthAccountId:string;provider:string;rootId:string;driveId:string};
export type DeltaResult={busy?:boolean;hasMore?:boolean;requiresFullReconciliation?:boolean;skipped?:boolean;delta?:boolean};
export type DeltaRunner=(env:Env,pin:FileHubPin)=>Promise<DeltaResult>;
const str=(v:unknown)=>typeof v==="string"?v:"";
const valid=(v:unknown,max=2048)=>typeof v==="string"&&v.length>0&&v.length<=max&&v===v.trim()&&!/[\u0000-\u001f]/.test(v);
const sha=async(v:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v))),x=>x.toString(16).padStart(2,"0")).join("");
const equal=(a:string,b:string)=>{let n=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)n|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return n===0;};
const res=(status:number)=>new Response(null,{status,headers:{"Cache-Control":"no-store"}});
export const fileHubLiveConfigured=(env:Env)=>env.FILE_HUB_LIVE_ENABLED==="1"&&typeof env.MAIL_LIVE_WAKE_QUEUE?.send==="function";
const binding=`FROM file_hub_live_subscriptions s
 JOIN file_hub_connections c ON c.id=s.connection_id AND c.main_company_slug=s.main_company_slug
 JOIN file_hub_cloud_connection_accounts x ON x.connection_id=c.id AND x.main_company_slug=c.main_company_slug AND x.oauth_account_id=s.oauth_account_id
 JOIN file_hub_oauth_accounts a ON a.id=x.oauth_account_id AND a.main_company_slug=x.main_company_slug
 WHERE s.state='ACTIVE' AND s.expires_at>? AND c.is_active=1 AND c.sync_mode='CLOUD_API'
 AND c.provider_type=s.provider AND c.remote_root_id=s.root_id AND COALESCE(x.provider_drive_id,'')=s.drive_id
 AND EXISTS(SELECT 1 FROM file_hub_bindings b WHERE b.main_company_slug=c.main_company_slug AND b.storage_connection_id=c.id AND b.read_enabled=1 AND b.sync_enabled=1)`;
const pin=(r:Row):FileHubPin=>({tenant:r.main_company_slug,connectionId:r.connection_id,oauthAccountId:r.oauth_account_id,provider:r.provider,rootId:r.root_id,driveId:r.drive_id});
export function googleFileWake(headers:Headers){
 const externalId=headers.get("X-Goog-Channel-ID"),resourceId=headers.get("X-Goog-Resource-ID"),secret=headers.get("X-Goog-Channel-Token"),message=headers.get("X-Goog-Message-Number"),kind=headers.get("X-Goog-Resource-State");
 if(!valid(externalId,256)||!valid(resourceId)||!valid(secret,256)||!valid(message,30)||!/^[0-9]+$/.test(message!)||!["sync","change"].includes(kind||""))return null;
 return {externalId:externalId!,resourceId:resourceId!,secret:secret!,message:message!,kind:kind!};
}
export function graphFileWake(value:unknown){
 const r=value as Row;if(!r||typeof r!=="object"||!valid(r.subscriptionId,512)||!valid(r.clientState,256)||r.changeType!=="updated")return null;
 return {externalId:str(r.subscriptionId),secret:str(r.clientState)};
}
async function persistWake(env:Env,row:Row,key:string,stamp:string){
 const fileWakeId=await sha(JSON.stringify([row.id,key]));
 await env.DB.prepare(`INSERT INTO file_hub_live_wakes(wake_id,subscription_id,received_at)
 SELECT ?,s.id,? ${binding} AND s.id=? AND s.secret_hash=? AND s.external_id=? ON CONFLICT(wake_id) DO NOTHING`).bind(fileWakeId,stamp,stamp,row.id,row.secret_hash,row.external_id).run();
 const persisted=await env.DB.prepare("SELECT wake_id FROM file_hub_live_wakes WHERE wake_id=? AND subscription_id=?").bind(fileWakeId,row.id).first();
 if(!persisted)throw Error("FILE_LIVE_WAKE_NOT_PERSISTED");
 await env.MAIL_LIVE_WAKE_QUEUE!.send({fileWakeId});
}
async function body(request:Request){
 if(!request.body)throw Error("EMPTY");
 const reader=request.body.getReader();let total=0;const parts:Uint8Array[]=[];
 try{while(true){const r=await reader.read();if(r.done)break;total+=r.value.length;if(total>65536){await reader.cancel();throw Error("BODY_LIMIT");}parts.push(r.value);}}
 finally{reader.releaseLock();}
 const all=new Uint8Array(total);let offset=0;for(const p of parts){all.set(p,offset);offset+=p.length;}return JSON.parse(new TextDecoder().decode(all));
}
export async function handleFileHubLiveIngress(request:Request,env:Env,now=Date.now()){
 const url=new URL(request.url),google=url.pathname==="/api/file-hub-live/webhooks/google",graph=url.pathname==="/api/file-hub-live/webhooks/microsoft";
 if(!fileHubLiveConfigured(env)||(!google&&!graph))return res(404);
 if(request.method!=="POST")return res(405);
 if(graph&&url.searchParams.has("validationToken")){
  const t=url.searchParams.get("validationToken");return valid(t,4096)?new Response(t,{headers:{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}}):res(400);
 }
 const stamp=new Date(now).toISOString();
 try{
  if(google){
   const w=googleFileWake(request.headers);if(!w)return res(400);
   const row=await env.DB.prepare(`SELECT s.* ${binding} AND s.provider='GOOGLE_DRIVE' AND s.external_id=? AND s.resource_id=?`).bind(stamp,w.externalId,w.resourceId).first<Row>();
   if(!row||!equal(await sha(w.secret),row.secret_hash))return res(403);
   if(w.kind==="sync")return res(204);
   await persistWake(env,row,w.message,stamp);return res(202);
  }
  let payload:any;try{payload=await body(request);}catch{return res(400);}
  if(!Array.isArray(payload?.value)||!payload.value.length||payload.value.length>25)return res(400);
  let accepted=0;
  for(const v of payload.value){
   const w=graphFileWake(v);if(!w)continue;
   const row=await env.DB.prepare(`SELECT s.* ${binding} AND s.provider IN ('ONEDRIVE','SHAREPOINT') AND s.external_id=?`).bind(stamp,w.externalId).first<Row>();
   if(!row||!equal(await sha(w.secret),row.secret_hash))continue;
   // Graph drive-root notifications do not identify individual changes. Never
   // trust a resource URL in the payload; dedup occurs in the existing delta cursor.
   await persistWake(env,row,crypto.randomUUID(),stamp);accepted++;
  }
  return res(accepted?202:403);
 }catch{return res(503);}
}
export async function processFileHubWake(env:Env,fileWakeId:string,run:DeltaRunner,now=Date.now()){
 if(!fileHubLiveConfigured(env)||!/^[a-f0-9]{64}$/.test(fileWakeId))throw Error("FILE_LIVE_DISABLED_OR_INVALID");
 const stamp=new Date(now).toISOString();
 const w=await env.DB.prepare("SELECT * FROM file_hub_live_wakes WHERE wake_id=?").bind(fileWakeId).first<Row>();
 if(!w||w.state!=="PENDING")return "IGNORED";
 const row=await env.DB.prepare(`SELECT s.* ${binding} AND s.id=?`).bind(stamp,w.subscription_id).first<Row>();
 const mark=async(state:string)=>env.DB.prepare("UPDATE file_hub_live_wakes SET state=? WHERE wake_id=? AND state='PENDING'").bind(state,fileWakeId).run();
 if(!row){await mark("REVIEW");return "REVIEW";}
 const result=await run(env,pin(row));
 if(result.busy)throw Error("FILE_LIVE_BUSY");
 if(result.requiresFullReconciliation||result.skipped||!result.delta){await mark("REVIEW");return "REVIEW";}
 if(result.hasMore)return "CONTINUE";
 await mark("COMPLETE");return "COMPLETE";
}

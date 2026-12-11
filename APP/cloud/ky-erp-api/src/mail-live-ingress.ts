// Provider ingress only. A wake is not a confirmed new mail or a Dot delivery.
// Provision the schema and explicit account policy before enabling the route.
export const MAIL_LIVE_INGRESS_SCHEMA = `CREATE TABLE IF NOT EXISTS mail_live_subscriptions (
 id TEXT PRIMARY KEY, main_company_slug TEXT NOT NULL, account_id TEXT NOT NULL,
 provider TEXT NOT NULL CHECK(provider IN ('GMAIL','MICROSOFT')), external_id TEXT NOT NULL,
 mailbox_key TEXT NOT NULL, provider_account_id TEXT NOT NULL, client_state_hash TEXT,
 expires_at TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('ACTIVE','REVIEW','DISABLED')),
 UNIQUE(provider,external_id,mailbox_key)
);
CREATE TABLE IF NOT EXISTS mail_live_provider_wakes (
 wake_id TEXT PRIMARY KEY, subscription_id TEXT NOT NULL, main_company_slug TEXT NOT NULL,
 account_id TEXT NOT NULL, provider TEXT NOT NULL, resource_key TEXT NOT NULL,
 kind TEXT NOT NULL, received_at TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'PENDING',
 FOREIGN KEY(subscription_id) REFERENCES mail_live_subscriptions(id)
);
CREATE INDEX IF NOT EXISTS idx_mail_live_wakes_pending ON mail_live_provider_wakes(state,received_at);`;

type Row=Record<string,unknown>;
type Binding={ bind(...values:unknown[]):{first<T=Row>():Promise<T|null>;all<T=Row>():Promise<{results:T[]}>;run():Promise<unknown>} };
export type IngressEnvironment={DB:{prepare(sql:string):Binding};MAIL_LIVE_INGRESS_ENABLED?:string;MAIL_LIVE_GOOGLE_PUSH_AUDIENCE?:string;MAIL_LIVE_GOOGLE_PUSH_EMAIL?:string;MAIL_LIVE_GOOGLE_PUSH_SUBJECT?:string};
const asObject=(v:unknown):Row=>v&&typeof v==="object"&&!Array.isArray(v)?v as Row:{};
const str=(v:unknown)=>typeof v==="string"?v:"";
const clean=(v:unknown,max=2048)=>typeof v==="string"&&v.length>0&&v.length<=max&&v===v.trim()&&!/[\u0000-\u001f]/.test(v);
const response=(status:number)=>new Response(null,{status,headers:{"Cache-Control":"no-store"}});
const toBytes=(value:string)=>Uint8Array.from(atob(value.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(value.length/4)*4,"=")),c=>c.charCodeAt(0));
const parse64=(value:string)=>asObject(JSON.parse(new TextDecoder().decode(toBytes(value))));
async function digest(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),v=>v.toString(16).padStart(2,"0")).join("");}
function constantEqual(a:string,b:string){let n=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)n|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return n===0;}

export async function verifyGooglePush(authorization:string,env:IngressEnvironment,now=Date.now(),fetcher=fetch):Promise<boolean>{
  if(!env.MAIL_LIVE_GOOGLE_PUSH_AUDIENCE||!env.MAIL_LIVE_GOOGLE_PUSH_EMAIL||!env.MAIL_LIVE_GOOGLE_PUSH_SUBJECT||authorization.length>12000)return false;
  const token=authorization.match(/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i)?.[1];if(!token)return false;
  try{
    const [head,body,sig]=token.split("."),h=parse64(head),p=parse64(body),seconds=now/1000;
    if(h.alg!=="RS256"||!clean(h.kid,256)||!["accounts.google.com","https://accounts.google.com"].includes(str(p.iss))||p.aud!==env.MAIL_LIVE_GOOGLE_PUSH_AUDIENCE||p.email!==env.MAIL_LIVE_GOOGLE_PUSH_EMAIL||p.sub!==env.MAIL_LIVE_GOOGLE_PUSH_SUBJECT||p.email_verified!==true||typeof p.exp!=="number"||typeof p.iat!=="number"||p.exp<=seconds||p.iat>seconds+60||p.exp<=p.iat)return false;
    let keys:Response;try{keys=await fetcher("https://www.googleapis.com/oauth2/v3/certs",{redirect:"manual"});}catch{throw Error("GOOGLE_KEYS_UNAVAILABLE");}
    if(!keys.ok)throw Error("GOOGLE_KEYS_UNAVAILABLE");
    const jwks=asObject(await keys.json()),matches=Array.isArray(jwks.keys)?jwks.keys.map(asObject).filter(k=>k.kid===h.kid&&k.kty==="RSA"&&(!k.alg||k.alg==="RS256")):[];
    if(matches.length!==1)return false;
    const key=await crypto.subtle.importKey("jwk",matches[0] as JsonWebKey,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
    return crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,toBytes(sig).buffer as ArrayBuffer,new TextEncoder().encode(head+"."+body));
  }catch(error){if(error instanceof Error&&error.message==="GOOGLE_KEYS_UNAVAILABLE")throw error;return false;}
}

export function gmailWakePayload(value:unknown){
  const row=asObject(value),message=asObject(row.message);
  if(!clean(row.subscription,512)||!clean(message.data,12000))return null;
  try{const data=parse64(str(message.data)),email=str(data.emailAddress).toLowerCase(),historyId=str(data.historyId);
    if(!clean(email,320)||!email.includes("@")||!/^\d{1,30}$/.test(historyId))return null;
    return {externalId:str(row.subscription),mailboxKey:email,resourceKey:historyId,kind:"HISTORY"};
  }catch{return null;}
}

export function graphWakePayload(value:unknown){
  const row=asObject(value),resource=asObject(row.resourceData),life=str(row.lifecycleEvent);
  if(!clean(row.subscriptionId,512)||!clean(row.clientState,256))return null;
  if(["missed","subscriptionRemoved","reauthorizationRequired"].includes(life))return {externalId:str(row.subscriptionId),clientState:str(row.clientState),resourceKey:life,kind:"LIFECYCLE"};
  if(row.changeType!=="created"||!clean(resource.id)||!clean(row.resource,4096))return null;
  // The resource is never fetched as a URL. The processor must independently
  // resolve this ID against the configured Graph mailbox and Inbox.
  return {externalId:str(row.subscriptionId),clientState:str(row.clientState),resourceKey:str(resource.id),kind:"CREATED"};
}

async function limitedJson(request:Request):Promise<unknown>{
  if(!request.body)throw Error("BODY_REQUIRED");
  const reader=request.body.getReader(),parts:Uint8Array[]=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>131072){await reader.cancel();throw Error("BODY_LIMIT");}parts.push(value);}}
  finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;for(const p of parts){bytes.set(p,offset);offset+=p.length;}return JSON.parse(new TextDecoder().decode(bytes));
}

const subscriptionQuery=`SELECT s.* FROM mail_live_subscriptions s JOIN mail_accounts a ON a.id=s.account_id AND a.main_company_slug=s.main_company_slug
 WHERE s.provider=? AND s.external_id=? AND s.state='ACTIVE' AND s.expires_at>?
 AND a.status='ACTIVE' AND a.approval_status='APPROVED' AND a.provider_connected=1 AND a.provider_account_id=s.provider_account_id
 AND a.provider_type=CASE s.provider WHEN 'GMAIL' THEN 'GMAIL' ELSE 'MICROSOFT_365' END
 AND LOWER(a.email_address)=s.mailbox_key AND EXISTS(SELECT 1 FROM mail_account_scopes m WHERE m.main_company_slug=a.main_company_slug AND m.account_id=a.id AND m.scope_code='MAIL_LIVE_DOT_NOTIFY')`;

async function storeWake(env:IngressEnvironment,s:Row,resourceKey:string,kind:string,stamp:string,onWake?: (wakeId:string)=>Promise<void>){
  const wakeId=await digest(JSON.stringify([s.id,kind,resourceKey,...(kind==="LIFECYCLE"?[stamp]:[])]));
  await env.DB.prepare(`INSERT INTO mail_live_provider_wakes(wake_id,subscription_id,main_company_slug,account_id,provider,resource_key,kind,received_at)
    SELECT ?,s.id,s.main_company_slug,s.account_id,s.provider,?,?,? FROM mail_live_subscriptions s
    JOIN mail_accounts a ON a.id=s.account_id AND a.main_company_slug=s.main_company_slug WHERE s.id=? AND s.state='ACTIVE' AND s.expires_at>? AND s.main_company_slug=? AND s.account_id=? AND s.provider=? AND s.external_id=? AND s.provider_account_id=? AND s.mailbox_key=? AND COALESCE(s.client_state_hash,'')=? AND a.status='ACTIVE' AND a.approval_status='APPROVED' AND a.provider_connected=1 AND a.provider_account_id=s.provider_account_id AND LOWER(a.email_address)=s.mailbox_key
    AND a.provider_type=CASE s.provider WHEN 'GMAIL' THEN 'GMAIL' ELSE 'MICROSOFT_365' END AND EXISTS(SELECT 1 FROM mail_account_scopes m WHERE m.main_company_slug=a.main_company_slug AND m.account_id=a.id AND m.scope_code='MAIL_LIVE_DOT_NOTIFY')
    ON CONFLICT(wake_id) DO NOTHING`).bind(wakeId,resourceKey,kind,stamp,s.id,stamp,s.main_company_slug,s.account_id,s.provider,s.external_id,s.provider_account_id,s.mailbox_key,str(s.client_state_hash)).run();
  if(onWake){
    const persisted=await env.DB.prepare("SELECT wake_id FROM mail_live_provider_wakes WHERE wake_id=? AND subscription_id=? AND main_company_slug=? AND account_id=?").bind(wakeId,s.id,s.main_company_slug,s.account_id).first<Row>();
    if(!persisted)throw Error("LIVE_WAKE_NOT_PERSISTED");
    // A queue failure returns 503, letting the provider retry the same durable wake.
    await onWake(wakeId);
  }
}

export async function handleMailLiveIngress(request:Request,env:IngressEnvironment,now=Date.now(),fetcher=fetch,onWake?: (wakeId:string)=>Promise<void>):Promise<Response>{
  const url=new URL(request.url),gmail=url.pathname==="/api/mail-live/webhooks/gmail",graph=url.pathname==="/api/mail-live/webhooks/microsoft";
  if((!gmail&&!graph)||env.MAIL_LIVE_INGRESS_ENABLED!=="1")return response(404);
  if(request.method!=="POST")return response(405);
  if(graph&&url.searchParams.has("validationToken")){
    const token=url.searchParams.get("validationToken");
    if(!clean(token,4096))return response(400);
    return new Response(token,{status:200,headers:{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
  }
  try{
    if(gmail&&!(await verifyGooglePush(request.headers.get("Authorization")||"",env,now,fetcher)))return response(403);
    let payload:unknown;try{payload=await limitedJson(request);}catch{return response(400);}
    const stamp=new Date(now).toISOString();
    if(gmail){
      const wake=gmailWakePayload(payload);if(!wake)return response(400);
      const result=await env.DB.prepare(subscriptionQuery+" AND s.mailbox_key=? LIMIT 2").bind("GMAIL",wake.externalId,stamp,wake.mailboxKey).all<Row>();
      if(result.results.length!==1)return response(403);
      await storeWake(env,result.results[0],wake.resourceKey,wake.kind,stamp,onWake);return response(202);
    }
    const values=asObject(payload).value;
    if(!Array.isArray(values)||!values.length||values.length>50)return response(400);
    let accepted=0;
    for(const item of values){
      const wake=graphWakePayload(item);if(!wake)continue;
      const rows=(await env.DB.prepare(subscriptionQuery+" LIMIT 2").bind("MICROSOFT",wake.externalId,stamp).all<Row>()).results;
      if(rows.length!==1||!constantEqual(await digest(wake.clientState),str(rows[0].client_state_hash)))continue;
      await storeWake(env,rows[0],wake.resourceKey,wake.kind,stamp,onWake);accepted++;
    }
    return response(accepted?202:403);
  }catch{return response(503);}
}

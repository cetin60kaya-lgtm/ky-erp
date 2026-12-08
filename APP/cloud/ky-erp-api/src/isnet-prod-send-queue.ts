// Private immutable R2 payload + existing D1 send journal. No client-provided
// evidence or public enqueue route. Only the verified office leader reads it.
import {reserveLiveOfficeSend,consumeLiveOfficeSend,settleLiveOfficeSend,PROD_SEND_SCOPE} from "./isnet-prod-send-journal.ts";
import {officeFenceCondition,type VerifiedOfficeDevice,type OfficeFence} from "./isnet-office-coordinator.ts";
import {LIVE_SEND_CONTRACT_SHA256} from "./isnet-live-send-contract.ts";
type DB=Cloudflare.Env["DB"];
type Bucket=Cloudflare.Env["FILES"];
type Task=NonNullable<Awaited<ReturnType<typeof reserveLiveOfficeSend>>>;
type Reserve=Parameters<typeof reserveLiveOfficeSend>[1];
type Binding=Parameters<typeof consumeLiveOfficeSend>[4];
type Receipt=Parameters<typeof settleLiveOfficeSend>[3];
type Row={claimId:string;tenant:string;draftId:string;deviceId:string;instanceId:string;fence:string;environment:string;kind:string;version:string;ettn:string;contentSha256:string;contractHash:string;requestSha256:string;expectedSeries:string;expiresAt:number;status:string;payloadSha256?:string;documentNo?:string;providerEttn?:string};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,hex=/^[a-f0-9]{64}$/,tenantId=/^[A-Za-z0-9_-]{1,100}$/;
const digest=async(v:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v))),x=>x.toString(16).padStart(2,"0")).join("");
const key=(tenant:string,draft:string)=>PROD_SEND_SCOPE+":"+JSON.stringify([tenant,draft]);
function objectKey(tenant:string,claim:string){if(!tenantId.test(tenant)||!uuid.test(claim))throw Error("LIVE_QUEUE_IDENTITY");return "isnet-private-send/"+tenant+"/"+claim+".json"}
async function readRow(db:DB,tenant:string,draft:string):Promise<Row|null>{
 if(!tenantId.test(tenant)||!uuid.test(draft))throw Error("LIVE_QUEUE_IDENTITY");
 const row=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(key(tenant,draft),PROD_SEND_SCOPE,tenant).first<{data:string}>();
 if(!row)return null;
 const j=JSON.parse(row.data) as Row;
 if(j.tenant!==tenant||j.draftId!==draft||j.environment!=="PROD"||!uuid.test(j.claimId)||j.contractHash!==LIVE_SEND_CONTRACT_SHA256)throw Error("LIVE_QUEUE_IDENTITY");
 return j;
}
function taskMatches(t:Task,j:Row){return t&&t.environment==="PROD"&&t.tenant===j.tenant&&t.draftId===j.draftId&&t.claimId===j.claimId&&t.deviceId===j.deviceId&&t.instanceId===j.instanceId&&t.fence===j.fence&&t.kind===j.kind&&t.version===j.version&&t.ettn.toLowerCase()===j.ettn&&t.localEttn===t.ettn&&t.contentSha256===j.contentSha256&&t.contractHash===j.contractHash&&t.requestSha256===j.requestSha256&&t.expectedSeries===j.expectedSeries&&t.expiresAt===j.expiresAt}
async function readTask(bucket:Bucket,j:Row):Promise<Task>{
 if(!hex.test(j.payloadSha256||""))throw Error("LIVE_QUEUE_PAYLOAD_NOT_READY");
 const obj=await bucket.get(objectKey(j.tenant,j.claimId));
 if(!obj||obj.size>15000000)throw Error("LIVE_QUEUE_PAYLOAD_MISSING");
 const raw=await obj.text();if(await digest(raw)!==j.payloadSha256)throw Error("LIVE_QUEUE_PAYLOAD_HASH");
 const task=JSON.parse(raw) as Task;if(!taskMatches(task,j))throw Error("LIVE_QUEUE_TASK_CHANGED");
 return task;
}
/** Called only after server-side official approval, provider capability, UBL
 * validation and immutable source reconciliation have actually been verified. */
export async function queuePreparedLiveSend(db:DB,bucket:Bucket,input:Reserve){
 const task=await reserveLiveOfficeSend(db,input);if(!task)return null;
 const raw=JSON.stringify(task),sha=await digest(raw),id=key(task.tenant,task.draftId),obj=objectKey(task.tenant,task.claimId);
 try{
  if(raw.length>15000000)throw Error("LIVE_QUEUE_PAYLOAD_LIMIT");
  await bucket.put(obj,raw,{httpMetadata:{contentType:"application/json"},customMetadata:{purpose:"PRIVATE_ISNET_SEND",sha256:sha}});
  const verify=await bucket.get(obj);if(!verify||verify.size>15000000||await digest(await verify.text())!==sha)throw Error("LIVE_QUEUE_PAYLOAD_READBACK");
  const now=Date.now(),gate=officeFenceCondition(input.fence,task.tenant,now);
  const q=await db.prepare("UPDATE json_store SET data=json_set(data,'$.payloadSha256',?),updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND json_extract(data,'$.claimId')=? AND json_extract(data,'$.status')='READY' AND json_extract(data,'$.expiresAt')>? AND json_extract(data,'$.payloadSha256') IS NULL"+gate.sql).bind(sha,new Date(now).toISOString(),id,PROD_SEND_SCOPE,task.tenant,task.claimId,now,...gate.args).run();
  if(Number(q.meta.changes)!==1)throw Error("LIVE_QUEUE_PUBLISH_CONFLICT");
  return {claimId:task.claimId,draftId:task.draftId,status:"READY" as const,expiresAt:task.expiresAt};
 }catch{
  // Reservation is retained. No requeue or delete on ambiguous storage writes.
  await db.prepare("UPDATE json_store SET data=json_set(data,'$.status','QUEUE_REVIEW_REQUIRED'),updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND json_extract(data,'$.claimId')=? AND json_extract(data,'$.status')='READY' AND json_extract(data,'$.payloadSha256') IS NULL").bind(new Date().toISOString(),id,PROD_SEND_SCOPE,task.tenant,task.claimId).run();
  throw Error("LIVE_QUEUE_REVIEW_REQUIRED");
 }
}
export async function nextLiveOfficeSend(db:DB,bucket:Bucket,lease:OfficeFence):Promise<Task|null>{
 const now=Date.now(),gate=officeFenceCondition(lease,lease.tenant,now);
 const r=await db.prepare("SELECT data FROM json_store WHERE scope=? AND main_company_slug=? AND json_extract(data,'$.status')='READY' AND json_extract(data,'$.deviceId')=? AND json_extract(data,'$.instanceId')=? AND json_extract(data,'$.fence')=? AND json_extract(data,'$.expiresAt')>? AND json_extract(data,'$.payloadSha256') IS NOT NULL"+gate.sql+" ORDER BY created_at,id LIMIT 1").bind(PROD_SEND_SCOPE,lease.tenant,lease.deviceId,lease.instanceId,lease.fence,now,...gate.args).first<{data:string}>();
 if(!r)return null;const j=JSON.parse(r.data) as Row;
 if(j.tenant!==lease.tenant||j.deviceId!==lease.deviceId||j.instanceId!==lease.instanceId||j.fence!==lease.fence||j.status!=="READY")return null;
 return readTask(bucket,j);
}
export async function grantQueuedLiveSend(db:DB,bucket:Bucket,device:VerifiedOfficeDevice,lease:OfficeFence,draftId:string,binding:Binding){
 const j=await readRow(db,device.tenant,draftId);
 if(!j||j.status!=="READY"||j.deviceId!==device.deviceId||j.instanceId!==device.instanceId||j.fence!==lease.fence||j.expiresAt<=Date.now())return {granted:false as const};
 return consumeLiveOfficeSend(db,device,lease,await readTask(bucket,j),binding);
}
export async function settleQueuedLiveSend(db:DB,bucket:Bucket,device:VerifiedOfficeDevice,draftId:string,claimId:string,receipt:Receipt){
 const j=await readRow(db,device.tenant,draftId);
 if(!j||j.claimId!==claimId||j.deviceId!==device.deviceId||j.instanceId!==device.instanceId||j.status!=="DISPATCHED")throw Error("LIVE_SETTLE_CONFLICT");
 return settleLiveOfficeSend(db,device,await readTask(bucket,j),receipt);
}
export async function liveSendStatus(db:DB,tenant:string,draftId:string,now=Date.now()){
 const j=await readRow(db,tenant,draftId);if(!j)return null;
 const status=j.status==="READY"&&j.expiresAt<=now?"EXPIRED_REVIEW_REQUIRED":j.status==="DISPATCHED"&&j.expiresAt+90000<=now?"UNKNOWN_REVIEW_REQUIRED":j.status;
 return {claimId:j.claimId,draftId:j.draftId,version:j.version,kind:j.kind,status,expiresAt:j.expiresAt,documentNo:j.documentNo??null,providerEttn:j.providerEttn??null,finalStatusVerified:false};
}

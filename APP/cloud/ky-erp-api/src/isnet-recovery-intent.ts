// Durable intent for one existing blocked archive: no provider IO or file
// mutations in the browser POST. Identity/binding checks precede agent work.
export const ARCHIVE_RECOVERY_SCOPE="ISNET_OFFICE_ARCHIVE_V1";
const READ_SCOPE="ISNET_OFFICE_READ_V1",UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
type DB=Cloudflare.Env["DB"];
type Binding={connectionId:string;root:string;companyFolder:string};
type Rec={id:string;state:string;expiresAt:number;binding:Binding;pdfAssetId?:string};
export type RecoveryIntentJob={id:string;state:string;error?:string;updatedAt:number;cursor:number;entries:{ettn:string;source:string}[];binding:Binding;claim?:unknown;recovery?:Rec};
export type RecoveryIntent={jobId:string;requestId:string;expectedUpdatedAt:number};
const active=(r:Rec|undefined,now:number)=>!!r&&["QUEUED","RUNNING"].includes(r.state)&&r.expiresAt>now;
const validBinding=(b:Binding|undefined)=>!!b&&typeof b.connectionId==="string"&&!!b.connectionId&&typeof b.root==="string"&&typeof b.companyFolder==="string"&&!!b.companyFolder;
export function recoveryIntentPlan<T extends RecoveryIntentJob>(job:T|null,input:RecoveryIntent,now:number):{kind:"REPLAY"|"QUEUE";job:T}{
 if(!job||job.id!==input.jobId)throw Error("ARCHIVE_RECOVERY_NOT_READY");
 if(job.recovery?.id===input.requestId||active(job.recovery,now))return {kind:"REPLAY",job};
 if(job.updatedAt!==input.expectedUpdatedAt)throw Error("ARCHIVE_RECOVERY_STALE");
 if(job.state!=="REVIEW_REQUIRED"||job.error!=="ARCHIVE_RESULT_UNCERTAIN"||job.claim||!job.entries?.[job.cursor])throw Error("ARCHIVE_RECOVERY_NOT_READY");
 const binding=job.recovery?.binding??job.binding;
 if(!validBinding(binding))throw Error("DRIVE_BINDING_REQUIRED");
 const updatedAt=Math.max(now,job.updatedAt+1);
 return {kind:"QUEUE",job:{...job,updatedAt,recovery:{id:input.requestId,state:"QUEUED",binding,expiresAt:updatedAt+15*60*1000,pdfAssetId:job.recovery?.pdfAssetId}} as T};
}
export async function queueRecoveryIntent<T extends RecoveryIntentJob>(db:DB,tenant:string,input:RecoveryIntent,now=Date.now()){
 if(!UUID.test(input.jobId)||!UUID.test(input.requestId)||!Number.isSafeInteger(input.expectedUpdatedAt)||input.expectedUpdatedAt<1)throw Error("ARCHIVE_RECOVERY_REFRESH_REQUIRED");
 const id=ARCHIVE_RECOVERY_SCOPE+":"+tenant;
 const get=()=>db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(id,ARCHIVE_RECOVERY_SCOPE,tenant).first<{data:string}>();
 const row=await get(),plan=recoveryIntentPlan(row?JSON.parse(row.data) as T:null,input,now);
 if(plan.kind==="REPLAY")return plan;
 // CAS and read-job interlock in one statement; no new table.
 const result=await db.prepare(`UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?
 AND NOT EXISTS(SELECT 1 FROM json_store readjob WHERE readjob.id=? AND readjob.scope=? AND readjob.main_company_slug=? AND json_extract(readjob.data,'$.state') IN ('QUEUED','RUNNING') AND json_extract(readjob.data,'$.expiresAt')>?)`)
 .bind(JSON.stringify(plan.job),new Date(plan.job.updatedAt).toISOString(),id,ARCHIVE_RECOVERY_SCOPE,tenant,row!.data,READ_SCOPE+":"+tenant,READ_SCOPE,tenant,now).run();
 if(Number(result.meta.changes)===1)return plan;
 const after=await get(),current=after?JSON.parse(after.data) as T:null;
 if(current?.id===input.jobId&&(current.recovery?.id===input.requestId||active(current.recovery,now)))return {kind:"REPLAY" as const,job:current};
 if(after?.data===row!.data)throw Error("OFFICE_READ_BUSY");
 throw Error("ARCHIVE_RECOVERY_STALE");
}
export const NO_ACTIVE_RECOVERY_SQL="NOT EXISTS(SELECT 1 FROM json_store recoveryjob WHERE recoveryjob.id=? AND recoveryjob.scope=? AND recoveryjob.main_company_slug=? AND (json_extract(recoveryjob.data,'$.claim.id') IS NOT NULL OR (json_extract(recoveryjob.data,'$.recovery.state') IN ('QUEUED','RUNNING') AND json_extract(recoveryjob.data,'$.recovery.expiresAt')>?)))";
export const noActiveRecoveryArgs=(tenant:string,now:number)=>[ARCHIVE_RECOVERY_SCOPE+":"+tenant,ARCHIVE_RECOVERY_SCOPE,tenant,now] as const;

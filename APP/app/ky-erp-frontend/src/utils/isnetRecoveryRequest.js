// After a lost response read durable server status, never automatically POST again.
export function recoveryRequestFor(job,previous,newId){
 if(previous?.jobId===job.id&&previous.expectedUpdatedAt===job.updatedAt)return previous;
 return {action:"RECONCILE",jobId:job.id,requestId:newId(),expectedUpdatedAt:job.updatedAt};
}
export function recoveryIntentObserved(job,intent){
 return job?.id===intent.jobId&&!!job.recovery&&(job.recovery.id===intent.requestId||
 (job.updatedAt>intent.expectedUpdatedAt&&["QUEUED","RUNNING"].includes(job.recovery.state)));
}
export async function submitRecoveryIntent({intent,post,read}){
 try{return {job:await post(intent),observed:true}}
 catch(error){
  if(!["REQUEST_TIMEOUT","NETWORK_ERROR","UNKNOWN_ERROR"].includes(error?.code)&&![0,500,502,503,504].includes(Number(error?.status||0)))throw error;
  let current=null;
  try{current=await read()}catch{/* Never treat unavailable readback as failure to queue. */}
  return {job:current,observed:recoveryIntentObserved(current,intent),uncertain:true,error};
 }
}

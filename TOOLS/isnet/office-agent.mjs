// Existing KYERP İşNet tools: outbound-only heartbeat for authorized office PCs.
// No inbound port or remote commands. Only a server-claimed immutable PROD task may send.
// Secrets supplied by the approved Windows service account, not by command line or repo.
import {randomUUID} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
import {readOfficeTask,readOfficeArchiveTask} from "./office-live-read.mjs";
import {probeLiveWsdl,LIVE_NOT_BEFORE} from "./live-wsdl-probe.mjs";
import {executeClaimedOfficeSend} from "./office-live-send.mjs";
import {prepareOfficeDocument} from "./office-live-prepare.mjs";
import {appendVerifiedPdfQr} from "./office-pdf-qr.mjs";
const url="https://api.kyerp.net/api/isnet/office/heartbeat";
const tenant=process.env.KYERP_ISNET_TENANT||"",deviceId=process.env.KYERP_ISNET_DEVICE_ID||"",key=process.env.KYERP_ISNET_DEVICE_KEY||"";
if(!/^[A-Za-z0-9_-]{1,100}$/.test(tenant)||!/^[A-Za-z0-9_-]{1,100}$/.test(deviceId)||!/^[A-Za-z0-9_-]{43}$/.test(key)){console.error("OFFICE_AGENT_NOT_CONFIGURED");process.exit(2)}
const instanceId=randomUUID();
let last="",delay=30000,stop=false,probe=null,lastProbe=0,authorized=false,readReport=null,keepAliveSupported=false;
const nativeHeaders={"Content-Type":"application/json","X-KYERP-Tenant-Slug":tenant,"X-KYERP-Agent-Id":deviceId,"X-KYERP-Office-Instance":instanceId,"X-KYERP-Agent-Token":key};
async function postSend(path,body){const res=await fetch("https://api.kyerp.net/api/isnet/office/"+path,{method:"POST",headers:nativeHeaders,body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(15000)});if(!res.ok)throw Error("OFFICE_SEND_SERVER_UNAVAILABLE");const v=await res.json();if(v?.ok!==true)throw Error("OFFICE_SEND_SERVER_UNAVAILABLE");return v.data}
// Negotiated with the server: older workers must never see a lease-only request.
async function whileKeepingReadLease(op){
 if(!keepAliveSupported)return op();
 const stopRenewal=new AbortController();
 const renew=(async()=>{
  while(!stopRenewal.signal.aborted){
   try{await sleep(25000,undefined,{signal:stopRenewal.signal})}catch{return}
   try{
    const freshProbe=probe&&Date.now()-probe.checkedAt<14*60*1000?probe:null;
    const signal=AbortSignal.any([stopRenewal.signal,AbortSignal.timeout(8000)]);
    const r=await fetch(url,{method:"POST",body:JSON.stringify({leaseOnly:true,liveProbe:freshProbe}),headers:nativeHeaders,redirect:"error",signal});
    if(r.ok)await r.json();
   }catch{/* This never retries the document itself; the active claim remains authoritative. */}
  }
 })();
 try{return await op()}finally{stopRenewal.abort();await renew}
}
async function sendClaimed(task,lease){
 const receipt=await executeClaimedOfficeSend(task,{tenant,deviceId,instanceId,fence:lease?.fence},{consumeClaim:binding=>postSend("send-grant",{draftId:task.draftId,binding})});
 if(receipt.status!=="NOT_DISPATCHED")try{await postSend("send-receipt",{draftId:task.draftId,claimId:task.claimId,receipt})}catch{/* No SOAP retry. D1 dispatched claim remains for reconciliation. */}
 console.info(JSON.stringify({event:"ISNET_OFFICE_SEND",status:receipt.status}));
}
for(const sig of ["SIGINT","SIGTERM"])process.on(sig,()=>{stop=true});
while(!stop){
 let state="OFFLINE";
 try{
  if(authorized&&Date.now()>=LIVE_NOT_BEFORE&&Date.now()-lastProbe>=10*60*1000){probe=await probeLiveWsdl();lastProbe=Date.now()}
  const r=await fetch(url,{method:"POST",body:JSON.stringify({liveProbe:probe&&Date.now()-probe.checkedAt<14*60*1000?probe:null,readProtocol:1,sendProtocol:1,prepareProtocol:1,reconcileProtocol:1,readReport}),headers:{"Content-Type":"application/json","X-KYERP-Tenant-Slug":tenant,"X-KYERP-Agent-Id":deviceId,"X-KYERP-Office-Instance":instanceId,"X-KYERP-Agent-Token":key},redirect:"error",signal:AbortSignal.timeout(10000)});
  if(r.ok){
   const v=await r.json();
   if(v?.ok===true&&["LEADER","STANDBY"].includes(v.data?.role)&&((v.data.sendEnabled===false&&v.data.providerAuthorized===false&&!v.data.sendTask)||(v.data.role==="LEADER"&&v.data.sendEnabled===true&&v.data.providerAuthorized===true&&v.data.sendTask&&v.data.lease))){state=v.data.role;delay=Number.isInteger(v.data.pollAfterMs)?Math.max(1000,Math.min(30000,v.data.pollAfterMs)):30000;authorized=true;keepAliveSupported=v.data.leaseKeepaliveProtocol===1;readReport=null;if(state==="LEADER"&&v.data.sendTask){await sendClaimed(v.data.sendTask,v.data.lease);delay=1000}else if(state==="LEADER"&&v.data.preparationTask){const report=await prepareOfficeDocument(v.data.preparationTask,{tenant,deviceId,instanceId,fence:v.data.lease?.fence});try{await postSend("preparation-receipt",report)}catch{/* Read-only preparation; never infer approval. */}console.info(JSON.stringify({event:"ISNET_OFFICE_PREPARATION",ok:report.report.ok}));delay=1000}else if(state==="LEADER"&&v.data.archiveTask){await whileKeepingReadLease(async()=>{const form=await readOfficeArchiveTask(v.data.archiveTask);if(v.data.archiveTask.reconcile===true||v.data.archiveTask.strictOriginalPair===true)await appendVerifiedPdfQr(form);try{await fetch("https://api.kyerp.net/api/isnet/office/archive-document",{method:"POST",body:form,headers:{"X-KYERP-Tenant-Slug":tenant,"X-KYERP-Agent-Id":deviceId,"X-KYERP-Office-Instance":instanceId,"X-KYERP-Agent-Token":key},redirect:"error",signal:AbortSignal.timeout(75000)})}catch{/* Never infer success. Server claim resolves or requires review. */}});delay=1000}else if(state==="LEADER"&&v.data.readTask){readReport=await whileKeepingReadLease(()=>readOfficeTask(v.data.readTask));console.info(JSON.stringify({event:"ISNET_OFFICE_READ",source:readReport.source,page:readReport.page,ok:readReport.ok,...(readReport.ok?{total:readReport.total,received:readReport.ids?.length}:{error:readReport.error,diagnostic:readReport.diagnostic})}));delay=1000}}
   else {authorized=false;state="PROTOCOL_REVIEW_REQUIRED";delay=60000}
  }else{authorized=false;state=r.status===401||r.status===403?"AUTH_OR_IP_DENIED":"NOT_READY";delay=Math.min(120000,delay*2)}
 }catch{authorized=false;delay=Math.min(120000,delay*2)}
 if(state!==last){console.log(new Date().toISOString()+" "+state+" SEND_CLAIM_ONLY");last=state}
 if(!stop)await sleep(delay);
}

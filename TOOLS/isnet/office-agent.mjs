// Existing KYERP İşNet tools: outbound-only heartbeat for authorized office PCs.
// No inbound port, SOAP document call, document write, browser credential or remote commands.
// Secrets supplied by the approved Windows service account, not by command line or repo.
import {randomUUID} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
import {readOfficeTask,readOfficeArchiveTask} from "./office-live-read.mjs";
import {probeLiveWsdl,LIVE_NOT_BEFORE} from "./live-wsdl-probe.mjs";
const url="https://api.kyerp.net/api/isnet/office/heartbeat";
const tenant=process.env.KYERP_ISNET_TENANT||"",deviceId=process.env.KYERP_ISNET_DEVICE_ID||"",key=process.env.KYERP_ISNET_DEVICE_KEY||"";
if(!/^[A-Za-z0-9_-]{1,100}$/.test(tenant)||!/^[A-Za-z0-9_-]{1,100}$/.test(deviceId)||!/^[A-Za-z0-9_-]{43}$/.test(key)){console.error("OFFICE_AGENT_NOT_CONFIGURED");process.exit(2)}
const instanceId=randomUUID();
let last="",delay=30000,stop=false,probe=null,lastProbe=0,authorized=false,readReport=null;
for(const sig of ["SIGINT","SIGTERM"])process.on(sig,()=>{stop=true});
while(!stop){
 let state="OFFLINE";
 try{
  if(authorized&&Date.now()>=LIVE_NOT_BEFORE&&Date.now()-lastProbe>=10*60*1000){probe=await probeLiveWsdl();lastProbe=Date.now()}
  const r=await fetch(url,{method:"POST",body:JSON.stringify({liveProbe:probe&&Date.now()-probe.checkedAt<14*60*1000?probe:null,readProtocol:1,readReport}),headers:{"Content-Type":"application/json","X-KYERP-Tenant-Slug":tenant,"X-KYERP-Agent-Id":deviceId,"X-KYERP-Office-Instance":instanceId,"X-KYERP-Agent-Token":key},redirect:"error",signal:AbortSignal.timeout(10000)});
  if(r.ok){
   const v=await r.json();
   if(v?.ok===true&&["LEADER","STANDBY"].includes(v.data?.role)&&v.data.sendEnabled===false&&v.data.providerAuthorized===false){state=v.data.role;delay=Number.isInteger(v.data.pollAfterMs)?Math.max(1000,Math.min(30000,v.data.pollAfterMs)):30000;authorized=true;readReport=null;if(state==="LEADER"&&v.data.archiveTask){const form=await readOfficeArchiveTask(v.data.archiveTask);try{await fetch("https://api.kyerp.net/api/isnet/office/archive-document",{method:"POST",body:form,headers:{"X-KYERP-Tenant-Slug":tenant,"X-KYERP-Agent-Id":deviceId,"X-KYERP-Office-Instance":instanceId,"X-KYERP-Agent-Token":key},redirect:"error",signal:AbortSignal.timeout(75000)})}catch{/* Never infer success. Server claim resolves or requires review. */}delay=1000}else if(state==="LEADER"&&v.data.readTask){readReport=await readOfficeTask(v.data.readTask);console.info(JSON.stringify({event:"ISNET_OFFICE_READ",source:readReport.source,page:readReport.page,ok:readReport.ok,...(readReport.ok?{total:readReport.total,received:readReport.ids?.length}:{error:readReport.error,diagnostic:readReport.diagnostic})}));delay=1000}}
   else {authorized=false;state="PROTOCOL_REVIEW_REQUIRED";delay=60000}
  }else{authorized=false;state=r.status===401||r.status===403?"AUTH_OR_IP_DENIED":"NOT_READY";delay=Math.min(120000,delay*2)}
 }catch{authorized=false;delay=Math.min(120000,delay*2)}
 if(state!==last){console.log(new Date().toISOString()+" "+state+" SEND_DISABLED");last=state}
 if(!stop)await sleep(delay);
}

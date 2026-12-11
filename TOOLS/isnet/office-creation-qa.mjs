// Explicit office-only read acceptance. No ERP heartbeat, upload, send or credentials in argv/logs.
import {pathToFileURL} from "node:url";
import {probeOfficeCreationWindow} from "./office-live-read.mjs";
const sources=["INVOICE_IN","DISPATCH_IN"];
const safeCode=value=>typeof value==="string"&&/^[A-Z][A-Z0-9_]{1,79}$/.test(value)?value:"PROBE_FAILED";
export async function runOfficeCreationQa(args,env,{probe=probeOfficeCreationWindow,clock=Date.now}={}){
 const [confirm,fromUtc,toUtc]=args;
 const taxCode=env.KYERP_ISNET_QA_TAX_CODE||"";
 const start=Date.parse(fromUtc),end=Date.parse(toUtc);
 if(args.length!==3||confirm!=="--read-only"||!/^\d{10,11}$/.test(taxCode)||!Number.isFinite(start)||!Number.isFinite(end)||new Date(start).toISOString()!==fromUtc||new Date(end).toISOString()!==toUtc||end<=start||end-start>86400000||end>clock())return {ok:false,state:"INPUT_INVALID",results:[]};
 const results=[];
 for(const source of sources){
  try{
   const r=await probe({taxCode,source,fromUtc,toUtc});
   if(r?.ok!==true){results.push({source,ok:false,error:safeCode(r?.error)});continue}
   if(r.source!==source||r.companyVerified!==true||r.fromUtc!==fromUtc||r.toUtc!==toUtc||!Number.isInteger(r.total)||r.total<0||r.total>100||!Number.isInteger(r.pages)||r.pages<1||r.pages>5||!Number.isInteger(r.olderIssueDates)||r.olderIssueDates<0||r.olderIssueDates>r.total){results.push({source,ok:false,error:"PROBE_RECEIPT_INVALID"});continue}
   results.push({source,ok:true,total:r.total,pages:r.pages,olderIssueDates:r.olderIssueDates});
  }catch{results.push({source,ok:false,error:"PROBE_UNAVAILABLE"})}
 }
 const ok=results.every(r=>r.ok===true);
 return {ok,state:!ok?"REVIEW_REQUIRED":results.some(r=>r.total===0)?"NONEMPTY_SAMPLE_REQUIRED":"CONTRACT_SAMPLE_VERIFIED",fromUtc,toUtc,results,arrivalSemanticsVerified:false,productionSwitchAuthorized:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const r=await runOfficeCreationQa(process.argv.slice(2),process.env);
 console.info(JSON.stringify(r));
 process.exitCode=r.ok?0:2;
}

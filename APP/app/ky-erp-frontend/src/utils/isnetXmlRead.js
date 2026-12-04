// One optional start, then bounded, read-only status recovery. A local pending
// indication is not a server receipt. An ambiguous start is never replayed.
const finalState=q=>q?.state==="VERIFIED"||q?.state==="REVIEW_REQUIRED";
function diagnostic(error, phase){
 const status=Number(error?.status||0), code=String(error?.code||"");
 if(code==="AUTH_SESSION_CHANGED"||status===401||status===403)return {code:"ISNET_XML_STATUS_AUTH_REQUIRED",blocked:true};
 if(["ISNET_ADAPTER_INACTIVE","ISNET_XML_INPUT_INVALID","ISNET_XML_SCOPE_NOT_READY","ISNET_XML_READ_BUSY"].includes(code))return {code,blocked:true};
 if(code==="REQUEST_TIMEOUT"||error?.name==="AbortError")return {code:phase==="START"?"ISNET_XML_RECEIPT_DELAYED":"ISNET_XML_STATUS_TIMEOUT"};
 if(status===404)return {code:"ISNET_XML_STATUS_NOT_AVAILABLE"};
 if(code==="NETWORK_ERROR"||!status||status===408||status===429||status>=500||code==="ISNET_XML_READ_UNAVAILABLE")return {code:phase==="START"?"ISNET_XML_RECEIPT_DELAYED":"ISNET_XML_STATUS_UNAVAILABLE"};
 return {code:phase==="START"?"ISNET_XML_START_REJECTED":"ISNET_XML_STATUS_REJECTED",blocked:true};
}

export async function awaitIsnetXmlRead({start,read,knownJob=null,onProgress,onTransport=()=>{},alive,delay,maxPolls=50,windowMs=90_000,now=Date.now}){
 const deadline=now()+windowMs;
 let job=knownJob, transport=null;
 const show=(next)=>{transport=next;if(alive())onTransport(next)};
 try{if(start)job=await start()}catch(error){
  show(diagnostic(error,"START"));
  if(transport.blocked)return {job,transport};
 }
 if(!alive())return null;
 if(job){show(null);onProgress(job)}
 if(finalState(job))return {job,transport:null};
 for(let n=0;n<maxPolls&&alive()&&now()<deadline;n++){
  if(n>0||job)await delay();
  if(!alive())return null;
  if(now()>=deadline)break;
  try{
   const status=await read();
   if(!alive())return null;
   if(!status)continue;
   job=status;show(null);onProgress(job);
   if(finalState(job))return {job,transport:null};
  }catch(error){
   show(diagnostic(error,"STATUS"));
   if(transport.blocked)return {job,transport};
  }
 }
 if(!alive())return null;
 const latest=transport?.code;
 show({code:job?"ISNET_XML_STATUS_PENDING":"ISNET_XML_RECEIPT_UNCONFIRMED",...(latest?{lastCode:latest}:{})});
 return {job,transport};
}

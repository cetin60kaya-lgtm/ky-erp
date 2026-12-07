export const designOccupations=new Set(["MAKINACI","NUMUNECI","BOYACI"]);
export function designRoleAllowed(occupation){return designOccupations.has(String(occupation||"").trim().toUpperCase().replace(/İ/g,"I"));}
export function designQrPath(value){
  try{
    const url=new URL(String(value||"").trim());
    if(url.origin!=="https://kyerp.net"||url.username||url.password||url.search||url.hash)return "";
    if(!/^\/mobile\/desen\/[A-Za-z0-9_-]{8,80}\/?$/.test(url.pathname))return "";
    return url.pathname.replace(/\/$/,"");
  }catch{return "";}
}
export function designDeviceApproved(account,device){
  if(!account?.accountApproved||account.employeeActive===false||!designRoleAllowed(account.occupation)||!device)return false;
  const registered=account.devices?.find(d=>d.id===device.deviceId);
  if(!registered||registered.status!=="APPROVED"||registered.revoked_at)return false;
  return registered.kind==="MOBILE"?account.mobileEnabled===true:registered.kind==="WORKPLACE"?account.workplaceEnabled===true:false;
}

// A queued request never starts after its caller is cancelled. Active jobs
// retain their slot until the underlying request settles.
export function createDesignImageGate(limit=4){
  if(!Number.isInteger(limit)||limit<1)throw new RangeError("Invalid image concurrency");
  let active=0;
  const queue=[];
  function drain(){
    while(active<limit&&queue.length){
      const entry=queue.shift();
      entry.signal?.removeEventListener("abort",entry.cancel);
      if(entry.signal?.aborted){entry.reject(new DOMException("Aborted","AbortError"));continue;}
      active++;
      Promise.resolve().then(()=>{
        if(entry.signal?.aborted)throw new DOMException("Aborted","AbortError");
        return entry.work();
      }).then(entry.resolve,entry.reject).finally(()=>{active--;drain();});
    }
  }
  return (work,signal)=>new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(new DOMException("Aborted","AbortError"));return;}
    const entry={work,signal,resolve,reject,cancel:()=>{const i=queue.indexOf(entry);if(i>=0){queue.splice(i,1);reject(new DOMException("Aborted","AbortError"));}}};
    queue.push(entry);signal?.addEventListener("abort",entry.cancel,{once:true});drain();
  });
}

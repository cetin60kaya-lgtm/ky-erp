// Keep a bounded queue of private preview requests. Aborted cards must not
// occupy pending slots or start a new request after a filter/page change.
export function createDesenPreviewQueue(limit=4){
  if(!Number.isInteger(limit)||limit<1)throw new Error("Invalid preview concurrency");
  const pending=[];
  let active=0;
  const aborted=()=>new DOMException("Aborted","AbortError");
  function drain(){
    while(active<limit&&pending.length){
      const job=pending.shift();
      job.signal.removeEventListener("abort",job.cancel);
      if(job.signal.aborted){job.reject(aborted());continue;}
      active++;
      Promise.resolve().then(()=>{
        if(job.signal.aborted)throw aborted();
        return job.run();
      }).then(job.resolve,job.reject).finally(()=>{active--;drain();});
    }
  }
  return (signal,run)=>new Promise((resolve,reject)=>{
    if(signal.aborted){reject(aborted());return;}
    const job={signal,run,resolve,reject,cancel:null};
    job.cancel=()=>{
      const index=pending.indexOf(job);
      if(index>=0){pending.splice(index,1);reject(aborted());}
      signal.removeEventListener("abort",job.cancel);
    };
    signal.addEventListener("abort",job.cancel,{once:true});
    pending.push(job);
    drain();
  });
}

// Resume a known read-only request after a lost response; never re-POST it here.
export async function awaitIsnetXmlRead({start,read,onProgress,alive,delay,maxPolls=80}){
 let started=null,error=null;
 try{started=await start()}catch(e){error=e}
 if(started)onProgress(started);
 for(let n=0;n<maxPolls&&alive();n++){
  if(n>0||started)await delay();
  if(!alive())return null;
  try{
   const job=await read();
   if(!job){
    if(error&&n>=3)throw error;
    continue;
   }
   started=job;error=null;onProgress(job);
   if(job.state==="VERIFIED"||job.state==="REVIEW_REQUIRED")return job;
  }catch(e){if(!started&&error&&n>=3)throw e}
 }
 if(!alive())return null;
 if(!started&&error)throw error;
 return started;
}

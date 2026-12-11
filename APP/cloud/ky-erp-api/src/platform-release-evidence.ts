import {readCanonicalReleaseRuns} from './platform-mcp-projection.ts';

const canonical='codex/model-uretim-kontrol-merkezi-final';
const workflowKinds:Readonly<Record<string,string>>=Object.freeze({
  'KY ERP Canonical UI Acceptance':'CI',
  'KY ERP Frontend Canonical Deploy':'FRONTEND',
  'KY ERP Worker Canli Yayin':'WORKER',
  'KY ERP Canli Yayin - Hedefli D1 + Worker + Pages':'BOTH',
});
const row=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
type Evidence={runId:number;kind:string;commit:string;state:'PASSED'|'FAILED'|'CANCELLED'|'PENDING'|'UNVERIFIED';observedAt:number;url:string};
function projectRun(raw:unknown,rejectMalformed=false):Evidence|null{
  if(!row(raw)||raw.head_branch!==canonical||typeof raw.name!=='string'||!Object.prototype.hasOwnProperty.call(workflowKinds,raw.name))return null;
  const kind=workflowKinds[raw.name];
  if(kind==='CI'?!['pull_request','push','workflow_dispatch'].includes(String(raw.event)):!['push','workflow_dispatch'].includes(String(raw.event)))return null;
  if(typeof raw.id!=='number'||!Number.isSafeInteger(raw.id)||raw.id<=0||typeof raw.head_sha!=='string'||!/^[a-f0-9]{40}$/.test(raw.head_sha)){if(rejectMalformed)throw Error('INVALID_RELEASE_SOURCE');return null;}
  const observedAt=Date.parse(String(raw.updated_at||raw.created_at||''));
  if(!Number.isFinite(observedAt)){if(rejectMalformed)throw Error('INVALID_RELEASE_SOURCE');return null;}
  const state=raw.status!=='completed'?'PENDING':raw.conclusion==='success'?'PASSED':raw.conclusion==='failure'?'FAILED':raw.conclusion==='cancelled'?'CANCELLED':'UNVERIFIED';
  return {runId:raw.id,kind,commit:raw.head_sha,state,observedAt,url:'https://github.com/cetin60kaya-lgtm/ky-erp/actions/runs/'+raw.id};
}
/** Historical workflow proof only. Neither a completed job nor old success proves
 * currently deployed Cloudflare versions, candidate approval or rollback safety.
 */
export function projectCanonicalWorkflowRuns(raw:unknown,now=Date.now(),limit=30,rejectMalformed=false){
  if(!Array.isArray(raw)||raw.length>limit)throw Error('INVALID_RELEASE_SOURCE');
  const seen=new Map<number,Evidence>();
  const duplicates=new Set<number>();
  for(const item of raw){
    const proof=projectRun(item,rejectMalformed);
    if(!proof||proof.observedAt>now)continue;
    const old=seen.get(proof.runId);
    if(old&&JSON.stringify(old)!==JSON.stringify(proof)){duplicates.add(proof.runId);continue;}
    seen.set(proof.runId,proof);
  }
  return [...seen.values()].filter(item=>!duplicates.has(item.runId)).sort((a,b)=>b.observedAt-a.observedAt||b.runId-a.runId);
}
export function summarizeReleaseWorkflowWindow(raw:unknown,now=Date.now()){
  const runs=projectCanonicalWorkflowRuns(raw,now);
  const latest=(kind:string)=>{
    const matching=runs.filter(r=>r.kind===kind||(kind!=='CI'&&r.kind==='BOTH'));
    return {kind,latestAttempt:matching[0]??null,lastSuccessful:matching.find(r=>r.state==='PASSED')??null};
  };
  return {basis:'CANONICAL_GITHUB_WORKFLOW_WINDOW',observedAt:now,currentDeployment:'NOT_VERIFIED',rollback:'NOT_VERIFIED',releasePermission:'NOT_EVALUATED',checks:['CI','FRONTEND','WORKER'].map(latest),windowLimit:30,windowMayBeIncomplete:Array.isArray(raw)&&raw.length===30};
}
export async function readPlatformReleaseEvidence(fetcher:typeof fetch=fetch,timeoutMs=4500){
  const abort=new AbortController();
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    const timeout=new Promise<never>((_,reject)=>{timer=setTimeout(()=>{abort.abort();reject(Error('RELEASE_EVIDENCE_TIMEOUT'));},timeoutMs);});
    return summarizeReleaseWorkflowWindow(await Promise.race([readCanonicalReleaseRuns(abort.signal,fetcher),timeout]));
  }finally{if(timer!==undefined)clearTimeout(timer);}
}

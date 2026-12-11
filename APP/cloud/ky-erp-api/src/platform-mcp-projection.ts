import { HEALTH_CHECKS } from './platform-health-control.ts';
import {readMcpJson} from './mcp-bounded-json.ts';
import { SCHEMA_REQUIREMENTS } from './platform-health-readiness.ts';

type Row = Record<string, unknown>;
const object = (v:unknown):v is Row => !!v&&typeof v==='object'&&!Array.isArray(v);
const statuses=new Set(['PASS','FAIL','BLOCKED','NOT_RUN']);
const readinessStates=new Set(['READY','MISSING','UNKNOWN']);
export function projectUnifiedPlatformHealth(payload:unknown,now=Date.now()) {
  if(!object(payload)||payload.ok!==true||!object(payload.data))throw Error('UNVERIFIED_PLATFORM_HEALTH');
  const data=payload.data;
  if(data.scope!=='PLATFORM_READ_ONLY'||typeof data.observedAt!=='number'||!Number.isFinite(data.observedAt)||data.observedAt>now||now-data.observedAt>300000||!Array.isArray(data.checks)||data.checks.length!==HEALTH_CHECKS.length||!Array.isArray(data.readiness)||data.readiness.length!==Object.keys(SCHEMA_REQUIREMENTS).length)throw Error('INVALID_PLATFORM_HEALTH');
  const known=new Set<string>(Object.keys(SCHEMA_REQUIREMENTS));
  if(data.readiness.some(r=>!object(r)||typeof r.id!=='string'||!known.has(r.id)||r.basis!=='D1_SCHEMA_ONLY'||typeof r.state!=='string'||!readinessStates.has(r.state)))throw Error('INVALID_PLATFORM_HEALTH');
  const readiness=new Map(data.readiness.map(r=>[r.id,r.state]));
  if(readiness.size!==data.readiness.length)throw Error('INVALID_PLATFORM_HEALTH');
  const checks=HEALTH_CHECKS.map(([id,,kind])=>{
    const matches=(data.checks as unknown[]).filter(row=>object(row)&&row.id===id);
    const row=matches[0];
    if(matches.length!==1||!object(row)||row.kind!==kind||typeof row.status!=='string'||!statuses.has(row.status))throw Error('INVALID_PLATFORM_HEALTH');
    if(row.status!=='NOT_RUN'&&(typeof row.observedAt!=='number'||!Number.isFinite(row.observedAt)||row.observedAt>now||now-row.observedAt>300000))throw Error('STALE_PLATFORM_CHECK');
    if(kind==='RELEASE'&&row.status==='PASS'&&(typeof data.revision!=='string'||!/^[a-f0-9]{40}$/.test(data.revision)))throw Error('UNVERIFIED_RELEASE_CHECK');
    return {id,kind,status:row.status,schemaReadiness:readiness.get(id)||'NOT_APPLICABLE'};
  });
  const overall=checks.some(c=>c.status==='FAIL'||c.schemaReadiness==='MISSING')?'DEGRADED':checks.some(c=>c.status!=='PASS'||c.schemaReadiness==='UNKNOWN')?'UNKNOWN':'HEALTHY';
  return {overall,checks,observedAt:data.observedAt,scope:'PLATFORM_READ_ONLY',fileHubScope:'SIGNED_SESSION_COMPANY'};
}
// Same public canonical repository as the existing update-history screen; no token forwarding,
// arbitrary URL, provider payload or promise that a workflow means a deployed revision.
export const CANONICAL_RELEASE_RUNS_URL='https://api.github.com/repos/cetin60kaya-lgtm/ky-erp/actions/runs?branch=codex%2Fmodel-uretim-kontrol-merkezi-final&per_page=30';
export async function readCanonicalReleaseRuns(signal:AbortSignal, fetcher:typeof fetch=fetch):Promise<unknown[]> {
  const response=await fetcher(CANONICAL_RELEASE_RUNS_URL,{method:'GET',headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'KYERP-Release-Evidence'},redirect:'error',signal});
  if(!response.ok)throw Error('RELEASE_SOURCE_UNAVAILABLE');
  const data=await readMcpJson(response,524288);
  if(!object(data)||!Array.isArray(data.workflow_runs)||data.workflow_runs.length>30)throw Error('INVALID_RELEASE_SOURCE');
  return data.workflow_runs;
}

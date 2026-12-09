import { summarizeHealth, type CheckId, type CheckStatus, type HealthEvidence } from './platform-health-control.ts';

// Canonical domain tables referenced in the existing Worker routes; existence is NOT functional acceptance.
export const SCHEMA_REQUIREMENTS = {
  security: ['auth_users','auth_user_security','auth_sessions','auth_user_module_permissions'],
  accounting: ['companies','accounting_documents','accounting_document_lines','accounting_document_relations'],
  ebill: ['accounting_documents','accounting_document_lines','accounting_document_relations'],
  hr: ['hr_monthly_employees','hr_salary_contracts','hr_payrolls_v2','hr_monthly_adjustments_v2'],
  daily: ['hr_daily_employees','hr_daily_attendance','hr_daily_period_lock','hr_daily_payments'],
  pdks: ['ik_pdks_work_groups','ik_time_clock_events'],
  design: ['model_records','file_hub_assets','file_hub_relations'],
  dye: ['products','boyahane_lots'],
  production: ['model_records','production_records'],
  mail: ['mail_accounts','mail_account_members','mail_messages','mail_sync_cursors'],
  compliance: ['compliance_profiles','compliance_documents','compliance_requirements'],
  filehub: ['file_hub_connections','file_hub_bindings','file_hub_assets','file_hub_locations','file_hub_relations'],
  sentinel: ['json_store'],
} as const satisfies Partial<Record<CheckId, readonly string[]>>;
export const SCHEMA_TABLES = [...new Set(Object.values(SCHEMA_REQUIREMENTS).flat())];
type Row = Record<string, unknown>;
type Probe<T> = {state:'OK';value:T} | {state:'ERROR'|'TIMEOUT'};
async function bounded<T>(read:()=>Promise<T>, ms:number):Promise<Probe<T>> {
  let timer:ReturnType<typeof setTimeout>|undefined;
  try {
    return await Promise.race([Promise.resolve().then(read).then(value=>({state:'OK' as const,value})),new Promise<Probe<T>>(resolve=>{timer=setTimeout(()=>resolve({state:'TIMEOUT'}),ms);})]);
  } catch { return {state:'ERROR'}; }
  finally { if(timer!==undefined)clearTimeout(timer); }
}
export function schemaReadiness(names:readonly string[]|null) {
  const known=names===null?null:new Set(names);
  return Object.entries(SCHEMA_REQUIREMENTS).map(([id,required])=>({id:id as CheckId,basis:'D1_SCHEMA_ONLY' as const,state:known===null?'UNKNOWN':required.every(t=>known.has(t))?'READY':'MISSING',missingCount:known===null?null:required.filter(t=>!known.has(t)).length}));
}
export function fileHubReadiness(rows:readonly Row[],now:number) {
  if(rows.length>100)return {status:'BLOCKED' as const,receipt:'FILEHUB_SCAN_LIMIT'};
  if(!rows.length)return {status:'BLOCKED' as const,receipt:'FILEHUB_NO_ACTIVE_CONNECTION'};
  if(rows.some(r=>String(r.connection_status||'').toUpperCase()==='ERROR'))return {status:'FAIL' as const,receipt:'FILEHUB_RECORDED_ERROR'};
  const cloud=rows.filter(r=>String(r.sync_mode||'').toUpperCase()==='CLOUD_API');
  if(cloud.some(r=>{const t=Date.parse(String(r.last_sync_at||''));return !Number.isFinite(t)||t>now||now-t>86400000;}))return {status:'BLOCKED' as const,receipt:'FILEHUB_SYNC_STALE_OR_UNKNOWN'};
  // Existing index/sync records are not a physical-provider readback.
  return {status:'NOT_RUN' as const,receipt:'FILEHUB_PROVIDER_READBACK_REQUIRED'};
}
export function sentinelReadiness(rows:readonly Row[],now:number,windowMs:number) {
  if(rows.length>=300)return {status:'BLOCKED' as const,receipt:'SENTINEL_SCAN_LIMIT'};
  const active=rows.filter(r=>r.active!==false);
  if(!active.length)return {status:'BLOCKED' as const,receipt:'SENTINEL_NO_ACTIVE_DEVICE'};
  if(active.some(r=>{const t=Date.parse(String(r.lastSeenAt||''));return !Number.isFinite(t)||t>now||now-t>windowMs;}))return {status:'FAIL' as const,receipt:'SENTINEL_HEARTBEAT_MISSING_OR_STALE'};
  return {status:'PASS' as const,receipt:'SENTINEL_HEARTBEAT_ONLY'};
}
export interface HealthReaders {
  d1():Promise<boolean>;
  r2():Promise<boolean>;
  schema():Promise<readonly string[]>;
  fileHub():Promise<readonly Row[]>;
  sentinel():Promise<{rows:readonly Row[];windowMs:number}>;
}
const probeStatus=(p:Probe<boolean>):CheckStatus=>p.state==='OK'?(p.value===true?'PASS':'FAIL'):p.state==='TIMEOUT'?'BLOCKED':'FAIL';
export async function collectUnifiedHealth(read:HealthReaders, timeoutMs=2000) {
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>10000)throw Error('INVALID_PROBE_TIMEOUT');
  const start=Date.now();
  const [d1,r2]=await Promise.all([bounded(read.d1,timeoutMs),bounded(read.r2,timeoutMs)]);
  const dbReady=probeStatus(d1)==='PASS';
  const [schema,fh,sentinel]=dbReady?await Promise.all([bounded(read.schema,timeoutMs),bounded(read.fileHub,timeoutMs),bounded(read.sentinel,timeoutMs)]):[{state:'ERROR' as const},{state:'ERROR' as const},{state:'ERROR' as const}];
  const now=Date.now();
  const evidence:HealthEvidence[]=[{id:'api',status:'PASS',observedAt:now,receipt:'WORKER_RESPONSE'},{id:'d1',status:probeStatus(d1),observedAt:now,receipt:'D1_SELECT_ONE'},{id:'r2',status:probeStatus(r2),observedAt:now,receipt:'R2_LIST_LIMIT_ONE'}];
  const readiness=schemaReadiness(schema.state==='OK'?schema.value:null);
  const fhResult=fh.state==='OK'?fileHubReadiness(fh.value,now):{status:'BLOCKED' as const,receipt:'FILEHUB_CHECK_UNAVAILABLE'};
  const sentinelResult=sentinel.state==='OK'?sentinelReadiness(sentinel.value.rows,now,sentinel.value.windowMs):{status:'BLOCKED' as const,receipt:'SENTINEL_CHECK_UNAVAILABLE'};
  evidence.push({id:'filehub',...fhResult,observedAt:now},{id:'sentinel',...sentinelResult,observedAt:now});
  const report=summarizeHealth(evidence,now);
  const incidents=report.checks.flatMap(row=>row.status==='FAIL'||row.status==='BLOCKED'?[{id:row.id+'-runtime',module:row.id,severity:row.status==='FAIL'?'HIGH':'REVIEW',code:row.receipt||'CHECK_UNAVAILABLE'}]:[]);
  for(const row of readiness)if(row.state==='MISSING')incidents.push({id:row.id+'-schema',module:row.id,severity:'HIGH',code:'CANONICAL_SCHEMA_MISSING'});
  return {...report,overall:readiness.some(r=>r.state==='MISSING')?'DEGRADED':report.overall,readiness,incidents,durationMs:Math.max(0,now-start),scope:'PLATFORM_READ_ONLY' as const};
}

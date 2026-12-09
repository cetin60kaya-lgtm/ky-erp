/** Shared platform health contract. No business data, provider writes or deployment actions. */
export const HEALTH_CHECKS = [
  ['api','Worker API','RUNTIME'], ['d1','D1 bağlantısı','RUNTIME'],
  ['r2','R2 erişimi','PROVIDER'], ['security','Güvenlik ve oturum','RUNTIME'],
  ['accounting','Muhasebe / Fiyatlandırma','DOMAIN'], ['ebill','e-Belge / İşNet','DOMAIN'],
  ['hr','İK / Bordro','DOMAIN'], ['daily','Günlük Operasyon','DOMAIN'],
  ['pdks','PDKS','FIELD'], ['design','Desen / Model 360 / DTF','DOMAIN'],
  ['dye','Boyahane / LOT','DOMAIN'], ['production','İmalat','DOMAIN'],
  ['mail','Mail / Gmail / Microsoft','PROVIDER'], ['compliance','Denetim','DOMAIN'],
  ['filehub','File Hub / Drive','PROVIDER'], ['sentinel','Sistem Nöbetçisi','FIELD'],
  ['ai','Asistan / MCP','DOMAIN'], ['frontend','Web / mobil arayüz','RUNTIME'],
  ['code','Kod / CI','RELEASE'], ['release','Yayın / geri dönüş','RELEASE'],
] as const;
export type CheckId = typeof HEALTH_CHECKS[number][0];
export type CheckStatus = 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT_RUN';
export type HealthEvidence = Readonly<{id:CheckId; status:CheckStatus; observedAt:number; revision?:string; receipt:string}>;
const validSha = (v:unknown):v is string => typeof v==='string' && /^[a-f0-9]{40}$/.test(v);
const validReceipt = (v:unknown):v is string => typeof v==='string' && /^[a-zA-Z0-9_-]{1,80}$/.test(v);
export function isPlatformHealthOwner(role:unknown) { return role==='SUPER_ADMIN' || role==='ADMIN'; }
/** Input receipts are from trusted server adapters only, never client JSON. */
export function summarizeHealth(evidence:readonly HealthEvidence[], now:number, revision?:string, maxAgeMs=300000) {
  if (!Number.isFinite(now) || !Number.isFinite(maxAgeMs) || maxAgeMs<=0) throw Error('INVALID_HEALTH_CLOCK');
  const checks=HEALTH_CHECKS.map(([id,label,kind])=>{
    const candidates=evidence.filter(e=>e.id===id);
    const e=candidates.length===1?candidates[0]:undefined;
    const fresh=!!e && Number.isFinite(e.observedAt) && e.observedAt<=now && now-e.observedAt<=maxAgeMs;
    const revisionMatches=kind!=='RELEASE' || (validSha(revision) && e?.revision===revision);
    const verified=!!e && fresh && revisionMatches && validReceipt(e.receipt) && ['PASS','FAIL','BLOCKED','NOT_RUN'].includes(e.status);
    return {id,label,kind,status:verified?e.status:'NOT_RUN' as CheckStatus,observedAt:verified?e.observedAt:null,receipt:verified?e.receipt:null};
  });
  const counts={PASS:0,FAIL:0,BLOCKED:0,NOT_RUN:0};
  for(const check of checks) counts[check.status]++;
  return {checks,counts,overall:counts.FAIL?'DEGRADED':counts.BLOCKED||counts.NOT_RUN?'UNKNOWN':'HEALTHY',observedAt:now,revision:validSha(revision)?revision:null};
}
/** An on-demand fixed D1 read. API response proves reachability, not full module health. */
export async function collectPlatformHealth(readD1:()=>Promise<boolean>, timeoutMs=2000) {
  const start=Date.now(); let timer:ReturnType<typeof setTimeout>|undefined;
  let status:CheckStatus='FAIL';
  try {
    const deadline=new Promise<'TIMEOUT'>(resolve=>{timer=setTimeout(()=>resolve('TIMEOUT'),timeoutMs);});
    const outcome=await Promise.race([Promise.resolve().then(readD1),deadline]);
    status=outcome==='TIMEOUT'?'BLOCKED':outcome===true?'PASS':'FAIL';
  } catch { status='FAIL'; }
  finally { if(timer!==undefined) clearTimeout(timer); }
  const now=Date.now();
  return {...summarizeHealth([
    {id:'api',status:'PASS',observedAt:now,receipt:'WORKER_RESPONSE'},
    {id:'d1',status,observedAt:now,receipt:'D1_SELECT_ONE'},
  ],now),durationMs:Math.max(0,now-start),scope:'PLATFORM_READ_ONLY' as const};
}
/** A decision helper only. No deploy, approval or migration is executed here. */
export function evaluateReleaseGate(candidateSha:unknown, receipts:readonly {gate:string;sha:string;status:string}[], requiresMigration:boolean) {
  const required=['CI','SECURITY','SMOKE','OWNER_APPROVAL','ROLLBACK_PLAN',...(requiresMigration?['BACKUP','MIGRATION_PLAN']:[])];
  const missing=required.filter(gate=>{
    const rows=receipts.filter(r=>r.gate===gate);
    return !validSha(candidateSha)||rows.length!==1||rows[0].sha!==candidateSha||rows[0].status!=='PASS';
  });
  return {ready:missing.length===0,missing,execution:'NOT_EXECUTED' as const};
}

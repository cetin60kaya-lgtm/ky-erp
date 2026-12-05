import {readScopeConflictPdfEvidence,type RetirePdfBasis} from "./isnet-scope-conflict-evidence.ts";
import type {RepairSource} from "./isnet-scope-index-repair.ts";
type DB=Cloudflare.Env["DB"];
const TTL=120000, ROOT="MUHASEBE/e-Belgeler";
const uuid=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const SHA=/^[\da-f]{64}$/i;
const expectedRefs=[
 ["file_hub_relations","x.file_asset_id=l.file_asset_id"],
 ["accounting_documents","x.deleted_at IS NULL AND l.file_asset_id IN (x.file_asset_id,x.xml_file_asset_id,x.pdf_file_asset_id)"],
 ["accounting_ledger_entries","x.file_asset_id=l.file_asset_id"],
 ["accounting_bank_import_batches","x.file_asset_id=l.file_asset_id"],
 ["accounting_document_archive_jobs","x.file_asset_id=l.file_asset_id"],
 ["mail_attachments","x.file_asset_id=l.file_asset_id"],
 ["compliance_documents","x.file_asset_id=l.file_asset_id"],
 ["compliance_document_versions","x.file_asset_id=l.file_asset_id"],
 ["compliance_findings","x.evidence_file_asset_id=l.file_asset_id"],
 ["compliance_requirement_applicability","x.evidence_file_asset_id=l.file_asset_id"],
 ["compliance_finding_evidence","x.file_asset_id=l.file_asset_id"],
];
export const RETIRE_GATE=`l.main_company_slug=?1 AND l.storage_connection_id=?2 AND l.id=?3 AND l.file_asset_id=?4 AND
 l.provider_file_id=?5 AND l.relative_path=?6 AND l.updated_at=?7 AND l.location_role=?8 AND l.is_available=1
 AND substr(l.relative_path,1,length(?14)+1)=?14||'/' AND ?14='MUHASEBE/e-Belgeler' AND ?4<>?10 AND ?5<>?11
 AND EXISTS(SELECT 1 FROM file_hub_assets a WHERE a.main_company_slug=?1 AND a.id=?4 AND a.updated_at=?20 AND a.status='AVAILABLE' AND a.mime_type='application/pdf')
 AND EXISTS(SELECT 1 FROM file_hub_locations n JOIN file_hub_assets a ON a.id=n.file_asset_id AND a.main_company_slug=n.main_company_slug
  WHERE n.main_company_slug=?1 AND n.storage_connection_id=?2 AND n.id=?9 AND n.file_asset_id=?10 AND n.provider_file_id=?11 AND n.relative_path=?12 AND n.updated_at=?13
  AND substr(n.relative_path,1,length(?14)+1)=?14||'/' AND n.is_available=1 AND a.status='AVAILABLE' AND a.mime_type='application/pdf' AND a.updated_at=?21)
 AND 1=(SELECT COUNT(*) FROM file_hub_relations n WHERE n.main_company_slug=?1 AND n.file_asset_id=?10)
 AND 1=(SELECT COUNT(*) FROM accounting_documents n WHERE n.main_company_slug=?1 AND n.deleted_at IS NULL AND ?10 IN(n.file_asset_id,n.xml_file_asset_id,n.pdf_file_asset_id))
 AND EXISTS(SELECT 1 FROM file_hub_relations n JOIN accounting_documents d ON d.id=n.entity_id AND d.main_company_slug=n.main_company_slug
  WHERE n.main_company_slug=?1 AND n.file_asset_id=?10 AND n.entity_type='DOCUMENT' AND n.relation_type='PDF' AND d.pdf_file_asset_id=?10 AND d.deleted_at IS NULL)
 AND 1=(SELECT COUNT(*) FROM file_hub_locations n WHERE n.main_company_slug=?1 AND n.storage_connection_id=?2 AND n.provider_file_id=?5 AND substr(n.relative_path,1,length(?14)+1)=?14||'/')
 AND 1=(SELECT COUNT(*) FROM file_hub_locations n WHERE n.main_company_slug=?1 AND n.storage_connection_id=?2 AND n.provider_file_id=?11 AND substr(n.relative_path,1,length(?14)+1)=?14||'/')
 AND NOT EXISTS(SELECT 1 FROM file_hub_locations n WHERE n.main_company_slug=?1 AND n.file_asset_id=l.file_asset_id AND n.id<>l.id AND n.is_available=1)
 ${expectedRefs.map(([table,predicate])=>"AND NOT EXISTS(SELECT 1 FROM "+table+" x WHERE x.main_company_slug=?1 AND "+predicate+")").join(" ")}
 AND EXISTS(SELECT 1 FROM json_store q WHERE q.main_company_slug=?1 AND q.id='ISNET_EBELGE_ROOT_PROOF_V1:'||?1 AND q.scope='ISNET_EBELGE_ROOT_PROOF_V1'
   AND json_extract(q.data,'$.id')=?15 AND json_extract(q.data,'$.checkpoint')=?16
   AND json_extract(q.data,'$.state')='REVIEW_REQUIRED' AND json_extract(q.data,'$.error')='DRIVE_SCOPE_INDEX_MISMATCH'
   AND json_extract(q.data,'$.diff.conflicts')=1 AND json_array_length(q.data,'$.queue')=0 AND coalesce(json_extract(q.data,'$.repair.state'),'')<>'ACTIVE'
   AND json_extract(q.data,'$.config.connectionId')=?2 AND json_extract(q.data,'$.config.root')=?14
   AND json_extract(q.data,'$.config.remoteRootId')=?17 AND json_extract(q.data,'$.config.accountId')=?18
   AND CAST(json_extract(q.data,'$.startedAt') AS INTEGER) BETWEEN ?19-7200000 AND ?19)
 AND 1=(SELECT COUNT(*) FROM file_hub_bindings b JOIN file_hub_connections c ON c.id=b.storage_connection_id AND c.main_company_slug=b.main_company_slug
   WHERE b.main_company_slug=?1 AND b.module_code IN ('E_BELGE','EBELGE') AND b.purpose_code='E_DOCUMENT' AND c.is_active=1 AND c.provider_type='GOOGLE_DRIVE' AND c.sync_mode='CLOUD_API')
 AND EXISTS(SELECT 1 FROM file_hub_bindings b JOIN file_hub_connections c ON c.id=b.storage_connection_id AND c.main_company_slug=b.main_company_slug
   JOIN file_hub_cloud_connection_accounts x ON x.connection_id=c.id AND x.main_company_slug=c.main_company_slug
   WHERE b.main_company_slug=?1 AND b.storage_connection_id=?2 AND b.module_code IN ('E_BELGE','EBELGE') AND b.purpose_code='E_DOCUMENT'
   AND replace(trim(b.root_path,'/'),char(92),'/')=?14 AND b.read_enabled=1 AND b.write_enabled=1 AND b.sync_enabled=1
   AND c.is_active=1 AND c.provider_type='GOOGLE_DRIVE' AND c.sync_mode='CLOUD_API' AND coalesce(nullif(c.remote_root_id,''),'root')=?17 AND x.oauth_account_id=?18)
 AND NOT EXISTS(SELECT 1 FROM json_store j WHERE j.main_company_slug=?1 AND
   ((j.id='ISNET_OFFICE_READ_V1:'||?1 AND j.scope='ISNET_OFFICE_READ_V1' AND json_extract(j.data,'$.state') IN ('QUEUED','RUNNING') AND json_extract(j.data,'$.expiresAt')>?19)
   OR (j.id='ISNET_OFFICE_ARCHIVE_V1:'||?1 AND j.scope='ISNET_OFFICE_ARCHIVE_V1' AND
    (json_extract(j.data,'$.claim.id') IS NOT NULL OR json_extract(j.data,'$.error')='ARCHIVE_RESULT_UNCERTAIN'
    OR (json_extract(j.data,'$.state') IN ('QUEUED','RUNNING') AND json_extract(j.data,'$.expiresAt')>?19)
    OR (json_extract(j.data,'$.recovery.state') IN ('QUEUED','RUNNING') AND json_extract(j.data,'$.recovery.expiresAt')>?19)))))`;
export const RETIRE_UPDATE="UPDATE file_hub_locations AS l SET is_available=0,updated_at=?22 WHERE "+RETIRE_GATE+" AND NOT EXISTS(SELECT 1 FROM file_hub_events e WHERE e.id=?23)";
export const RETIRE_AUDIT="INSERT INTO file_hub_events(id,main_company_slug,storage_connection_id,file_asset_id,event_type,actor_type,actor_id,details,created_at) SELECT ?,?,?,?,'ISNET_STALE_LOCATION_RETIRED','USER',?,?,? WHERE changes()=1";
type Confirmation={nonce:string;expiresAt:number;digest:string};
const digest=async(v:unknown)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(v)))),n=>n.toString(16).padStart(2,"0")).join("");
function pins(tenant:string,b:RetirePdfBasis,time:number){
 const {p,old,candidate}=b;
 return [tenant,p.config.connectionId,old.id,old.asset_id,old.provider_file_id,old.relative_path,old.updated_at,old.location_role,candidate.id,candidate.asset_id,candidate.provider_file_id,candidate.relative_path,candidate.updated_at,p.config.root,p.id,p.checkpoint,p.config.remoteRootId,p.config.accountId,time,old.asset_updated_at,candidate.asset_updated_at];
}
const isReadyBasis=(b:RetirePdfBasis)=>b.p.config.root===ROOT&&uuid.test(b.p.checkpoint||"")&&b.old.relative_path!==b.candidate.relative_path&&b.old.asset_id!==b.candidate.asset_id;
const sign=(args:ReturnType<typeof pins>,b:RetirePdfBasis,actor:string,nonce:string,expiresAt:number)=>digest(["ISNET_RETIRE_LOCATION_V1",args.filter((_,i)=>i!==18),b.oldFingerprint,b.candidateFingerprint,actor,nonce,expiresAt]);
type Runner={db:DB;tenant:string;actor:string;proofId:string;source:()=>Promise<RepairSource>;clock?:()=>number};
async function eligible(v:Runner){
 const clock=v.clock??Date.now,first=clock();let basis:RetirePdfBasis|undefined;
 await readScopeConflictPdfEvidence(v.db,v.tenant,v.proofId,v.source,clock,b=>{basis=b;});
 const time=clock();
 if(!basis||!isReadyBasis(basis)||time<first||time-first>25000)return null;
 const args=pins(v.tenant,basis,time);
 if(args.some(x=>x===null||x===undefined||x===""))return null;
 if(!await v.db.prepare("SELECT 1 AS ok FROM file_hub_locations AS l WHERE "+RETIRE_GATE).bind(...args).first())return null;
 return {basis,args};
}
export async function previewScopeLocationRetirement(v:Runner){
 const ok=await eligible(v);if(!ok)return null;
 const nonce=crypto.randomUUID(),expiresAt=(v.clock??Date.now)()+TTL;
 return {nonce,expiresAt,digest:await sign(ok.args,ok.basis,v.actor,nonce,expiresAt)};
}
export async function retireScopeLocation(v:Runner,input:Confirmation){
 const clock=v.clock??Date.now;
 if(!input||!uuid.test(input.nonce)||!SHA.test(input.digest)||!Number.isSafeInteger(input.expiresAt)||input.expiresAt<=clock()||input.expiresAt-clock()>TTL)throw Error("ISNET_RETIRE_CONFIRMATION_REQUIRED");
 const result=await eligible(v);
 if(!result||input.expiresAt<=clock()||await sign(result.args,result.basis,v.actor,input.nonce,input.expiresAt)!==input.digest)throw Error("ISNET_RETIRE_EVIDENCE_CHANGED");
 const {basis,args}=result,stamp=new Date(clock()).toISOString(),eventId="isnet-stale-location:"+input.nonce;
 const details=JSON.stringify({locationId:basis.old.id,proofId:v.proofId,checkpoint:basis.p.checkpoint,relativePath:basis.old.relative_path,priorAvailability:1,priorUpdatedAt:basis.old.updated_at,priorRole:basis.old.location_role,appliedUpdatedAt:stamp,reason:"PROVIDER_EXPLICITLY_TRASHED"});
 const [update,audit]=await v.db.batch([
  v.db.prepare(RETIRE_UPDATE).bind(...args,stamp,eventId),
  v.db.prepare(RETIRE_AUDIT).bind(eventId,v.tenant,basis.p.config.connectionId,basis.old.asset_id,v.actor,details,stamp),
 ]);
 if(Number(update?.meta?.changes)!==1||Number(audit?.meta?.changes)!==1)throw Error("ISNET_RETIRE_EVIDENCE_CHANGED");
 return {state:"RETIRED" as const,requiresNewScan:true};
}

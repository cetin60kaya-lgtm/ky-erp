// Explicit, owner-authorized repair of existing e-Belge index metadata only.
// No Drive write; no change to a document's XML/PDF pointer or relation.
import {classifyScopeIndex,readScopeIndexRows,loadScopeRecord,replaceScopeRecord,scopeView,assertScopeSnapshotCurrent,stepScopeProof,scopeFailure,expireScopeRepair,repairExpired,type ScopeProof,type ScopeSource,type ScopeCandidate} from "./isnet-archive-scope.ts";
import {validateOfficeArchiveXml} from "./isnet-office-archive-identity.ts";
import {archiveDirectionFolder} from "./e-belge-archive-folders.ts";
import {officeFenceCondition,type OfficeFence} from "./isnet-office-coordinator.ts";
type DB=Cloudflare.Env["DB"];
type Row=Record<string,any>;
export type RepairSource=ScopeSource&{file:(id:string)=>Promise<Row>;bytes:(id:string,size:number)=>Promise<ArrayBuffer>};
const EXACT_ROOT="MUHASEBE/e-Belgeler",PROOF_SCOPE="ISNET_EBELGE_ROOT_PROOF_V1",MAX_REPAIRS=12000,INLINE_REPAIRS=100;
const str=(x:unknown)=>String(x??"");
const hex=(x:unknown,n:number)=>typeof x==="string"&&new RegExp("^[0-9a-f]{"+n+"}$","i").test(x);
const sha=async(b:ArrayBuffer)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join("");
const meta=(x:unknown):Row=>{try{return JSON.parse(str(x)||"{}")}catch{return {}}};
const inRoot=(path:string)=>path.startsWith(EXACT_ROOT+"/");
const xmlType=(mime:string,path:string)=>["application/xml","text/xml"].includes(mime)||/\.xml$/i.test(path);
export function validateScopeRepairMetadata(p:ScopeProof,item:ScopeCandidate,m:Row){
 const [id,path,mime]=item.node,cut=path.lastIndexOf("/"),parentPath=path.slice(0,cut),name=path.slice(cut+1);
 const parentId=parentPath===p.config.root?p.chain.at(-1)?.id:p.nodes.find(n=>n[1]===parentPath&&n[2]==="application/vnd.google-apps.folder")?.[0];
 if(p.config.root!==EXACT_ROOT||!inRoot(path)||!parentId||m.id!==id||m.name!==name||m.mimeType!==mime||m.trashed===true||!Array.isArray(m.parents)||m.parents.length!==1||m.parents[0]!==parentId||!hex(m.sha256Checksum,64)||!Number.isSafeInteger(Number(m.size))||Number(m.size)<1||!m.modifiedTime)throw Error("DRIVE_SCOPE_REPAIR_METADATA_MISMATCH");
 if(item.kind==="PDF_INDEX"&&(mime!=="application/pdf"||!/\.pdf$/i.test(path)))throw Error("DRIVE_SCOPE_REPAIR_NOT_ALLOWED");
 if(item.kind==="PATH_ONLY"&&(!item.oldPath||!inRoot(item.oldPath)))throw Error("DRIVE_SCOPE_REPAIR_NOT_ALLOWED");
 return {id,path,mime,name,size:Number(m.size),sha:String(m.sha256Checksum).toLowerCase(),md5:hex(m.md5Checksum,32)?String(m.md5Checksum).toLowerCase():"",modified:String(m.modifiedTime)};
}
export function assertSameIndexedBytes(row:Row,m:ReturnType<typeof validateScopeRepairMetadata>){
 const old=meta(row.asset_metadata),oldSha=str(old.providerSha256).toLowerCase(),oldMd5=str(old.checksum).toLowerCase();
 if(row.status!=="AVAILABLE"||Number(row.is_available)!==1||row.mime_type!==m.mime||Number(row.size_bytes)!==m.size||str(row.provider_file_id)!==m.id)throw Error("DRIVE_SCOPE_REPAIR_EXISTING_CONFLICT");
 if(hex(oldSha,64)){if(oldSha!==m.sha)throw Error("DRIVE_SCOPE_REPAIR_EXISTING_CONFLICT")}
 else if(xmlType(m.mime,m.path)||!m.md5||!hex(oldMd5,32)||oldMd5!==m.md5)throw Error("DRIVE_SCOPE_REPAIR_EXISTING_CONFLICT");
}
// Recheck exact active binding + failed proof + no active archive/recovery/claim
// inside the same statement as the metadata mutation, not just in application code.
export const REPAIR_GATE="EXISTS(SELECT 1 FROM json_store q WHERE q.id=? AND q.scope=? AND q.main_company_slug=? AND json_extract(q.data,'$.id')=? AND json_extract(q.data,'$.state')='REVIEW_REQUIRED' AND json_array_length(q.data,'$.queue')=0 AND json_extract(q.data,'$.repair.id')=? AND json_extract(q.data,'$.repair.state')='ACTIVE' AND json_extract(q.data,'$.error') IN ('DRIVE_SCOPE_INDEX_MISMATCH','DRIVE_SCOPE_UNLINKED_XML') AND json_extract(q.data,'$.startedAt')>=? AND json_extract(q.data,'$.config.connectionId')=? AND json_extract(q.data,'$.config.root')=?) AND EXISTS(SELECT 1 FROM file_hub_bindings b JOIN file_hub_connections c ON c.id=b.storage_connection_id AND c.main_company_slug=b.main_company_slug JOIN file_hub_cloud_connection_accounts x ON x.connection_id=c.id AND x.main_company_slug=c.main_company_slug WHERE b.main_company_slug=? AND b.storage_connection_id=? AND replace(trim(b.root_path,'/'),char(92),'/')=? AND b.module_code IN ('E_BELGE','EBELGE') AND b.purpose_code='E_DOCUMENT' AND b.read_enabled=1 AND b.write_enabled=1 AND b.sync_enabled=1 AND c.is_active=1 AND c.provider_type='GOOGLE_DRIVE' AND c.sync_mode='CLOUD_API' AND COALESCE(NULLIF(c.remote_root_id,''),'root')=? AND x.oauth_account_id=? AND (SELECT COUNT(*) FROM file_hub_bindings b2 JOIN file_hub_connections c2 ON c2.id=b2.storage_connection_id AND c2.main_company_slug=b2.main_company_slug WHERE b2.main_company_slug=b.main_company_slug AND b2.module_code IN ('E_BELGE','EBELGE') AND b2.purpose_code='E_DOCUMENT' AND c2.is_active=1 AND c2.provider_type='GOOGLE_DRIVE' AND c2.sync_mode='CLOUD_API')=1) AND NOT EXISTS(SELECT 1 FROM json_store a WHERE a.id=? AND a.scope='ISNET_OFFICE_ARCHIVE_V1' AND a.main_company_slug=? AND (json_extract(a.data,'$.claim.id') IS NOT NULL OR json_extract(a.data,'$.error')='ARCHIVE_RESULT_UNCERTAIN' OR (json_extract(a.data,'$.state') IN ('QUEUED','RUNNING') AND json_extract(a.data,'$.expiresAt')>?) OR (json_extract(a.data,'$.recovery.state') IN ('QUEUED','RUNNING') AND json_extract(a.data,'$.recovery.expiresAt')>?))) AND NOT EXISTS(SELECT 1 FROM json_store r WHERE r.id=? AND r.scope='ISNET_OFFICE_READ_V1' AND r.main_company_slug=? AND json_extract(r.data,'$.state') IN ('QUEUED','RUNNING') AND json_extract(r.data,'$.expiresAt')>?)";
export const repairGateArgs=(tenant:string,p:ScopeProof,now:number)=>[PROOF_SCOPE+":"+tenant,PROOF_SCOPE,tenant,p.id,p.repair?.id||"",now-2*60*60*1000,p.config.connectionId,p.config.root,tenant,p.config.connectionId,p.config.root,p.config.remoteRootId,p.config.accountId,"ISNET_OFFICE_ARCHIVE_V1:"+tenant,tenant,now,now,"ISNET_OFFICE_READ_V1:"+tenant,tenant,now];
async function verifyXmlPath(db:DB,tenant:string,p:ScopeProof,source:RepairSource,row:Row,m:ReturnType<typeof validateScopeRepairMetadata>){
 const dir=m.path.slice(p.config.root.length+1).split("/")[0];
 const kinds=["INVOICE_IN","INVOICE_OUT","ARCHIVE_OUT","DISPATCH_IN","DISPATCH_OUT"] as const;
 const kind=kinds.find(k=>archiveDirectionFolder(p.config.root,k)===dir);
 if(!kind)throw Error("DRIVE_SCOPE_REPAIR_XML_REVIEW");
 const docs=(await db.prepare("SELECT d.id,d.uuid,d.document_no,d.issue_date,d.direction,d.document_type FROM file_hub_relations r JOIN accounting_documents d ON d.id=r.entity_id AND d.main_company_slug=r.main_company_slug AND d.deleted_at IS NULL AND d.xml_file_asset_id=r.file_asset_id WHERE r.main_company_slug=? AND r.file_asset_id=? AND r.entity_type='DOCUMENT' AND r.relation_type='XML' LIMIT 2").bind(tenant,row.file_asset_id).all<Row>()).results;
 if(docs.length!==1)throw Error("DRIVE_SCOPE_REPAIR_XML_REVIEW");
 const d=docs[0]!,ettn=str(d.uuid).toLowerCase(),day=str(d.issue_date).slice(0,10),direction=kind.endsWith("_IN")?"INCOMING":"OUTGOING";
 const duplicate=await db.prepare("SELECT COUNT(*) n FROM accounting_documents WHERE main_company_slug=? AND LOWER(uuid)=? AND deleted_at IS NULL").bind(tenant,ettn).first<{n:number}>();
 const company=(await db.prepare("SELECT tax_number FROM main_companies WHERE slug=? AND is_active=1 LIMIT 2").bind(tenant).all<{tax_number:string}>()).results;
 if(Number(duplicate?.n)!==1||company.length!==1||d.direction!==direction||!day)throw Error("DRIVE_SCOPE_REPAIR_XML_REVIEW");
 const bytes=await source.bytes(m.id,m.size);if(await sha(bytes)!==m.sha)throw Error("DRIVE_SCOPE_REPAIR_XML_REVIEW");
 const verified=validateOfficeArchiveXml(bytes,{source:kind,ettn},company[0]!.tax_number,day,day);
 if(verified.no!==d.document_no)throw Error("DRIVE_SCOPE_REPAIR_XML_REVIEW");
 return {id:d.id,ettn,no:d.document_no,date:d.issue_date,direction};
}
async function applyOne(db:DB,tenant:string,p:ScopeProof,source:RepairSource,item:ScopeCandidate,lease?:OfficeFence){
 const first=await source.file(item.node[0]),m=validateScopeRepairMetadata(p,item,first),cid=p.config.connectionId;
 const locations=(await db.prepare("SELECT l.id,l.relative_path,l.provider_file_id,l.file_asset_id,l.is_available,a.status,a.mime_type,a.size_bytes,a.metadata asset_metadata,a.extension,a.file_name asset_file_name FROM file_hub_locations l LEFT JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug WHERE l.main_company_slug=? AND l.storage_connection_id=? AND (l.provider_file_id=? OR lower(l.relative_path)=lower(?)) LIMIT 3").bind(tenant,cid,m.id,m.path).all<Row>()).results;
 let row:Row|undefined,verifiedXml:Awaited<ReturnType<typeof verifyXmlPath>>|undefined;
 if(item.kind==="PDF_INDEX"){if(locations.length)throw Error("DRIVE_SCOPE_REPAIR_EXISTING_CONFLICT")}
 else{
  if(locations.length!==1||locations[0]!.relative_path!==item.oldPath||!locations[0]!.file_asset_id)throw Error("DRIVE_SCOPE_REPAIR_EXISTING_CONFLICT");
  row=locations[0]!;assertSameIndexedBytes(row,m);
  if(xmlType(m.mime,m.path)||str(row.extension).toUpperCase()==="XML")verifiedXml=await verifyXmlPath(db,tenant,p,source,row,m);
 }
 const second=validateScopeRepairMetadata(p,item,await source.file(m.id));
 if(JSON.stringify(second)!==JSON.stringify(m))throw Error("DRIVE_SCOPE_CHANGED");
 await assertScopeSnapshotCurrent(p,source);
 const at=Date.now(),stamp=new Date(at).toISOString(),fence=lease?officeFenceCondition(lease,tenant,at):{sql:"",args:[]},gate=REPAIR_GATE+fence.sql,args=[...repairGateArgs(tenant,p,at),...fence.args];
 const xmlGate=verifiedXml?" AND (SELECT COUNT(*) FROM file_hub_relations r JOIN accounting_documents d ON d.id=r.entity_id AND d.main_company_slug=r.main_company_slug AND d.deleted_at IS NULL AND d.xml_file_asset_id=r.file_asset_id WHERE r.main_company_slug=? AND r.file_asset_id=? AND r.entity_type=\'DOCUMENT\' AND r.relation_type=\'XML\' AND d.id=? AND lower(d.uuid)=? AND d.document_no=? AND d.issue_date=? AND d.direction=?)=1 AND (SELECT COUNT(*) FROM accounting_documents d WHERE d.main_company_slug=? AND lower(d.uuid)=? AND d.deleted_at IS NULL)=1":"";
 const xmlArgs=verifiedXml?[tenant,row?.file_asset_id,verifiedXml.id,verifiedXml.ettn,verifiedXml.no,verifiedXml.date,verifiedXml.direction,tenant,verifiedXml.ettn]:[];
 if(row){
  // The verified provider ID is the same. Keep the asset, document relation and bytes;
  // refresh its canonical name and the location path together in one D1 batch.
  const locationUpdate=db.prepare("UPDATE file_hub_locations SET relative_path=?,provider_modified_at=?,last_seen_at=?,updated_at=? WHERE id=? AND main_company_slug=? AND storage_connection_id=? AND provider_file_id=? AND relative_path=? AND file_asset_id=? AND is_available=1 AND EXISTS(SELECT 1 FROM file_hub_assets a WHERE a.id=? AND a.main_company_slug=? AND a.status='AVAILABLE' AND a.mime_type=? AND a.size_bytes=? AND COALESCE(a.metadata,'')=? AND COALESCE(a.file_name,'')=?) AND NOT EXISTS(SELECT 1 FROM file_hub_locations q WHERE q.main_company_slug=? AND q.storage_connection_id=? AND q.id<>? AND (q.provider_file_id=? OR lower(q.relative_path)=lower(?))) AND "+gate+xmlGate)
   .bind(m.path,m.modified,stamp,stamp,row.id,tenant,cid,m.id,item.oldPath,row.file_asset_id,row.file_asset_id,tenant,m.mime,m.size,str(row.asset_metadata),str(row.asset_file_name),tenant,cid,row.id,m.id,m.path,...args,...xmlArgs);
  const assetUpdate=db.prepare("UPDATE file_hub_assets SET file_name=?,last_seen_at=?,updated_at=? WHERE id=? AND main_company_slug=? AND status='AVAILABLE' AND mime_type=? AND size_bytes=? AND COALESCE(metadata,'')=? AND COALESCE(file_name,'')=? AND EXISTS(SELECT 1 FROM file_hub_locations l WHERE l.id=? AND l.main_company_slug=? AND l.storage_connection_id=? AND l.provider_file_id=? AND l.file_asset_id=? AND l.relative_path=? AND l.is_available=1 AND l.last_seen_at=? AND l.updated_at=?) AND "+gate+xmlGate)
   .bind(m.name,stamp,stamp,row.file_asset_id,tenant,m.mime,m.size,str(row.asset_metadata),str(row.asset_file_name),row.id,tenant,cid,m.id,row.file_asset_id,m.path,stamp,stamp,...args,...xmlArgs);
  const result=await db.batch([locationUpdate,assetUpdate]);
  if(result.length!==2||result.some(x=>Number(x.meta.changes)!==1))throw Error("DRIVE_SCOPE_REPAIR_RACE");
  return;
 }
 const asset=crypto.randomUUID(),location=crypto.randomUUID(),logical="GOOGLE_DRIVE:"+cid+":"+m.id,metadata=JSON.stringify({provider:"GOOGLE_DRIVE",providerFileId:m.id,checksum:m.md5||null,providerSha256:m.sha,providerCreatedAt:str(first.createdTime)||null,webUrl:str(first.webViewLink)||null});
 const result=await db.batch([
  db.prepare("INSERT INTO file_hub_assets(id,main_company_slug,logical_key,file_name,extension,mime_type,size_bytes,status,source_type,preview_status,metadata,first_seen_at,last_seen_at,created_at,updated_at) SELECT ?,?,?,?,?,?,?,'AVAILABLE','CLOUD_API','NONE',?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM file_hub_locations l WHERE l.main_company_slug=? AND l.storage_connection_id=? AND (l.provider_file_id=? OR lower(l.relative_path)=lower(?))) AND NOT EXISTS(SELECT 1 FROM file_hub_assets a WHERE a.main_company_slug=? AND a.logical_key=?) AND "+gate).bind(asset,tenant,logical,m.name,"PDF",m.mime,m.size,metadata,stamp,stamp,stamp,stamp,tenant,cid,m.id,m.path,tenant,logical,...args),
  db.prepare("INSERT INTO file_hub_locations(id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,location_role,is_available,provider_modified_at,last_seen_at,created_at,updated_at) SELECT ?,?,?,?,?,?,'PRIMARY',1,?,?,?,? WHERE EXISTS(SELECT 1 FROM file_hub_assets a WHERE a.id=? AND a.main_company_slug=? AND a.logical_key=?)").bind(location,tenant,asset,cid,m.id,m.path,m.modified,stamp,stamp,stamp,asset,tenant,logical)
 ]);
 if(result.some(x=>Number(x.meta.changes)!==1))throw Error("DRIVE_SCOPE_REPAIR_RACE");
}
// One candidate per verified native leader slice after owner approval. Never invent a new XML asset, change an ERP
// relation, move a Drive original, or silently mark the proof READY.
export type ScopeRepairRequest={proofId:string;expectedMissingPdf?:number;expectedPathDiff?:number;resumeOnly?:boolean;lease?:OfficeFence};
const sameItem=(a:ScopeCandidate,b:ScopeCandidate)=>a.kind===b.kind&&a.oldPath===b.oldPath&&JSON.stringify(a.node)===JSON.stringify(b.node);
// Compact fingerprints retain the exact approved identity and old/new paths.
export async function scopeRepairCandidateKey(x:ScopeCandidate){
 const bytes=new TextEncoder().encode(JSON.stringify([x.kind,x.node,x.oldPath??null]));
 return sha(bytes.buffer as ArrayBuffer);
}
export async function repairScopeIndexStep(db:DB,tenant:string,sourceOrFactory:RepairSource|(()=>Promise<RepairSource>),input:ScopeRepairRequest){
 let record=await loadScopeRecord(db,tenant);
 if(!record)throw Error("DRIVE_SCOPE_NOT_READY");
 const p=JSON.parse(record.data) as ScopeProof;
 if(p.id!==input.proofId||p.config.root!==EXACT_ROOT||p.state!=="REVIEW_REQUIRED"||!["DRIVE_SCOPE_INDEX_MISMATCH","DRIVE_SCOPE_UNLINKED_XML"].includes(p.error||""))throw Error("DRIVE_SCOPE_NOT_READY");
 if(input.resumeOnly&&(!p.repair||!input.lease))throw Error("DRIVE_SCOPE_REPAIR_CONFIRM_REQUIRED");
 if(p.repair?.state==="REVIEW_REQUIRED")throw Error(p.repair.error||"DRIVE_SCOPE_REPAIR_RACE");
 if(repairExpired(p)){await expireScopeRepair(db,tenant);throw Error("DRIVE_SCOPE_REPAIR_EXPIRED")}
 if(p.repair?.retry&&p.repair.retry.nextAt>Date.now())return {scope:scopeView(p),remaining:p.repair.remaining??p.repair.items.length,repaired:0};
 let phase="SNAPSHOT";
 try{
 const source=typeof sourceOrFactory==="function"?await sourceOrFactory():sourceOrFactory;
 await assertScopeSnapshotCurrent(p,source);
 const plan=classifyScopeIndex(p,await readScopeIndexRows(db,tenant,p));
 if(!p.repair){
  // Persist precisely the candidate identities approved by the owner. A later
  // D1 change may block the plan; it cannot expand it without a new proof.
  if(!Number.isSafeInteger(input.expectedMissingPdf)||!Number.isSafeInteger(input.expectedPathDiff)||input.expectedMissingPdf!==plan.diff.missingPdf||input.expectedPathDiff!==plan.diff.pathDiff||plan.candidates.length<1)throw Error("DRIVE_SCOPE_REPAIR_CONFIRM_REQUIRED");
  if(plan.candidates.length>MAX_REPAIRS)throw Error("DRIVE_SCOPE_LIMIT");
  const compact=plan.candidates.length>INLINE_REPAIRS?await Promise.all(plan.candidates.map(scopeRepairCandidateKey)):undefined;
  p.repair={id:crypto.randomUUID(),state:"ACTIVE",items:compact?[]:plan.candidates,...(compact?{approvedKeys:compact}:{}),authorizedAt:Date.now(),lastProgressAt:Date.now(),remaining:plan.candidates.length};
  if(!await replaceScopeRecord(db,tenant,record.data,p,record.updated_at))throw Error("DRIVE_SCOPE_REPAIR_RACE");
  record={data:JSON.stringify(p),updated_at:""};
 }
 if(!input.resumeOnly)return {scope:scopeView(p),remaining:plan.candidates.length,repaired:0};
  if(p.repair.approvedKeys){
   const allowed=new Set(p.repair.approvedKeys),current=await Promise.all(plan.candidates.map(scopeRepairCandidateKey));
   if(current.some(x=>!allowed.has(x)))throw Error("DRIVE_SCOPE_REPAIR_PLAN_CHANGED");
  }else if(plan.candidates.some(x=>!p.repair!.items.some(y=>sameItem(x,y))))throw Error("DRIVE_SCOPE_REPAIR_PLAN_CHANGED");
  const item=plan.candidates[0];
  if(!item){
   // Only a brand-new complete traversal is allowed to establish READY.
   p.repair!.state="REVIEW_REQUIRED";p.repair!.error="DRIVE_SCOPE_REPAIR_COMPLETED";p.repair!.endedAt=Date.now();p.repair!.lastProgressAt=Date.now();p.repair!.remaining=0;delete p.repair!.retry;
    if(!await replaceScopeRecord(db,tenant,record.data,p,record.updated_at))throw Error("DRIVE_SCOPE_REPAIR_RACE");
    const next=await stepScopeProof(db,tenant,source,true);
   return {scope:next,remaining:0,repaired:0};
  }
  phase="ITEM";await applyOne(db,tenant,p,source,item,input.lease);
   phase="CHECKPOINT";
  const next=classifyScopeIndex(p,await readScopeIndexRows(db,tenant,p));p.diff=next.diff;p.repair!.lastProgressAt=Date.now();p.repair!.remaining=next.candidates.length;delete p.repair!.retry;delete p.repair!.error;
  if(!await replaceScopeRecord(db,tenant,record.data,p,record.updated_at)){
   const current=await loadScopeRecord(db,tenant);return {scope:scopeView(current?JSON.parse(current.data):null),remaining:0,repaired:1};
  }
  return {scope:scopeView(p),remaining:next.candidates.length,repaired:1};
 }catch(e){
   if(!p.repair||p.repair.state!=="ACTIVE")throw e;
   const failure=scopeFailure(e,phase),attempts=(p.repair.retry?.attempts||0)+1;
   const now=Date.now();
   if(input.resumeOnly&&phase!=="CHECKPOINT"&&failure.transient&&attempts<=3&&!repairExpired(p,now)){
    p.repair.retry={attempts,nextAt:now+10000*2**(attempts-1),phase,code:failure.code,...(failure.httpStatus?{httpStatus:failure.httpStatus}:{})};
   }else{
    const expired=repairExpired(p,now);p.repair.state="REVIEW_REQUIRED";p.repair.error=expired?"DRIVE_SCOPE_REPAIR_EXPIRED":failure.code;p.repair.endedAt=now;delete p.repair.retry;
   }
   if(!await replaceScopeRecord(db,tenant,record.data,p,record.updated_at))throw Error("DRIVE_SCOPE_REPAIR_RACE");
   console.info(JSON.stringify({event:"ISNET_SCOPE_REPAIR",proofId:p.id,repairId:p.repair.id,state:p.repair.state,phase,code:p.repair.error||failure.code,attempts}));
   if(p.repair.state==="ACTIVE")return {scope:scopeView(p),remaining:p.repair.remaining??p.repair.items.length,repaired:0};
   throw Error(p.repair.error);
 }
}

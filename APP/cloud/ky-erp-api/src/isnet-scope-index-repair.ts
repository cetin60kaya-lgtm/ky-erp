// Explicit, owner-authorized repair of existing e-Belge index metadata only.
// No Drive write; no change to a document's XML/PDF pointer or relation.
import {classifyScopeIndex,readScopeIndexRows,loadScopeRecord,replaceScopeRecord,scopeView,assertScopeSnapshotCurrent,stepScopeProof,scopeFailure,expireScopeRepair,repairExpired,type ScopeProof,type ScopeSource,type ScopeCandidate} from "./isnet-archive-scope.ts";
import {validateOfficeArchiveXml} from "./isnet-office-archive-identity.ts";
import {archiveDirectionFolder} from "./e-belge-archive-folders.ts";
import {officeFenceCondition,type OfficeFence} from "./isnet-office-coordinator.ts";
type DB=Cloudflare.Env["DB"];
type Row=Record<string,any>;
export type RepairSource=ScopeSource&{file:(id:string)=>Promise<Row>;bytes:(id:string,size:number)=>Promise<ArrayBuffer>};
const EXACT_ROOT="MUHASEBE/e-Belgeler",PROOF_SCOPE="ISNET_EBELGE_ROOT_PROOF_V1",MAX_REPAIRS=100,RECEIPT_SCOPE="ISNET_SCOPE_REPAIR_RECEIPT_V1";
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
 return {id,path,mime,name,size:Number(m.size),sha:String(m.sha256Checksum).toLowerCase(),md5:hex(m.md5Checksum,32)?String(m.md5Checksum).toLowerCase():"",modified:String(m.modifiedTime),revision:str(m.headRevisionId)};
}
export function assertSameIndexedBytes(row:Row,m:ReturnType<typeof validateScopeRepairMetadata>,requireRevision=false){
 const old=meta(row.asset_metadata),oldSha=str(old.providerSha256).toLowerCase();
 if(row.status!=="AVAILABLE"||Number(row.is_available)!==1||row.mime_type!==m.mime||Number(row.size_bytes)!==m.size||str(row.provider_file_id)!==m.id)throw Error("DRIVE_SCOPE_REPAIR_EXISTING_CONFLICT");
 if(!hex(oldSha,64)||oldSha!==m.sha||(requireRevision&&(!m.revision||str(old.providerRevision)!==m.revision)))throw Error("DRIVE_SCOPE_REPAIR_EXISTING_CONFLICT");
}
// Recheck exact active binding + failed proof + no active archive/recovery/claim
// inside the same statement as the metadata mutation, not just in application code.
const REPAIR_PROOF_GATE="EXISTS(SELECT 1 FROM json_store q WHERE q.id=? AND q.scope=? AND q.main_company_slug=? AND json_extract(q.data,'$.id')=? AND json_extract(q.data,'$.state')='REVIEW_REQUIRED' AND json_array_length(q.data,'$.queue')=0 AND json_extract(q.data,'$.repair.id')=? AND json_extract(q.data,'$.repair.state')='ACTIVE' AND json_extract(q.data,'$.error') IN ('DRIVE_SCOPE_INDEX_MISMATCH','DRIVE_SCOPE_UNLINKED_XML') AND json_extract(q.data,'$.startedAt')>=? AND json_extract(q.data,'$.config.connectionId')=? AND json_extract(q.data,'$.config.root')=?)";
const BINDING_IDLE_GATE="EXISTS(SELECT 1 FROM file_hub_bindings b JOIN file_hub_connections c ON c.id=b.storage_connection_id AND c.main_company_slug=b.main_company_slug JOIN file_hub_cloud_connection_accounts x ON x.connection_id=c.id AND x.main_company_slug=c.main_company_slug WHERE b.main_company_slug=? AND b.storage_connection_id=? AND replace(trim(b.root_path,'/'),char(92),'/')=? AND b.module_code IN ('E_BELGE','EBELGE') AND b.purpose_code='E_DOCUMENT' AND b.read_enabled=1 AND b.write_enabled=1 AND b.sync_enabled=1 AND c.is_active=1 AND c.provider_type='GOOGLE_DRIVE' AND c.sync_mode='CLOUD_API' AND COALESCE(NULLIF(c.remote_root_id,''),'root')=? AND x.oauth_account_id=? AND (SELECT COUNT(*) FROM file_hub_bindings b2 JOIN file_hub_connections c2 ON c2.id=b2.storage_connection_id AND c2.main_company_slug=b2.main_company_slug WHERE b2.main_company_slug=b.main_company_slug AND b2.module_code IN ('E_BELGE','EBELGE') AND b2.purpose_code='E_DOCUMENT' AND c2.is_active=1 AND c2.provider_type='GOOGLE_DRIVE' AND c2.sync_mode='CLOUD_API')=1) AND NOT EXISTS(SELECT 1 FROM json_store a WHERE a.id=? AND a.scope='ISNET_OFFICE_ARCHIVE_V1' AND a.main_company_slug=? AND (json_extract(a.data,'$.claim.id') IS NOT NULL OR json_extract(a.data,'$.error')='ARCHIVE_RESULT_UNCERTAIN' OR (json_extract(a.data,'$.state') IN ('QUEUED','RUNNING') AND json_extract(a.data,'$.expiresAt')>?) OR (json_extract(a.data,'$.recovery.state') IN ('QUEUED','RUNNING') AND json_extract(a.data,'$.recovery.expiresAt')>?))) AND NOT EXISTS(SELECT 1 FROM json_store r WHERE r.scope='ISNET_OFFICE_READ_V1' AND r.main_company_slug=? AND json_extract(r.data,'$.state') IN ('QUEUED','RUNNING') AND json_extract(r.data,'$.expiresAt')>?) AND NOT EXISTS(SELECT 1 FROM json_store i WHERE i.scope='ISNET_OFFICE_INTAKE_V1' AND i.main_company_slug=? AND (json_extract(i.data,'$.claim.id') IS NOT NULL OR (json_extract(i.data,'$.state') IN ('QUEUED','RUNNING') AND json_extract(i.data,'$.expiresAt')>?)))";
export const REPAIR_GATE=REPAIR_PROOF_GATE+" AND "+BINDING_IDLE_GATE;
const bindingIdleArgs=(tenant:string,p:ScopeProof,now:number)=>[tenant,p.config.connectionId,p.config.root,p.config.remoteRootId,p.config.accountId,"ISNET_OFFICE_ARCHIVE_V1:"+tenant,tenant,now,now,tenant,now,tenant,now];
export const repairGateArgs=(tenant:string,p:ScopeProof,now:number)=>[PROOF_SCOPE+":"+tenant,PROOF_SCOPE,tenant,p.id,p.repair?.id||"",now-2*60*60*1000,p.config.connectionId,p.config.root,...bindingIdleArgs(tenant,p,now)];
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
async function verifyOne(db:DB,tenant:string,p:ScopeProof,source:RepairSource,item:ScopeCandidate){
 const first=await source.file(item.node[0]),m=validateScopeRepairMetadata(p,item,first),cid=p.config.connectionId;
 const locations=(await db.prepare("SELECT l.id,l.relative_path,l.provider_file_id,l.file_asset_id,l.is_available,l.last_seen_at,l.updated_at,a.status,a.mime_type,a.size_bytes,a.metadata asset_metadata,a.updated_at asset_updated_at,a.extension FROM file_hub_locations l LEFT JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug WHERE l.main_company_slug=? AND l.storage_connection_id=? AND (l.provider_file_id=? OR lower(l.relative_path)=lower(?)) LIMIT 3").bind(tenant,cid,m.id,m.path).all<Row>()).results;
 let row:Row|undefined,verifiedXml:Awaited<ReturnType<typeof verifyXmlPath>>|undefined;
 if(item.kind==="PDF_INDEX"){if(locations.length)throw Error("DRIVE_SCOPE_REPAIR_EXISTING_CONFLICT")}
 else{
  if(locations.length!==1||locations[0]!.relative_path!==item.oldPath||!locations[0]!.file_asset_id)throw Error("DRIVE_SCOPE_REPAIR_EXISTING_CONFLICT");
  row=locations[0]!;assertSameIndexedBytes(row,m,true);
  if(xmlType(m.mime,m.path)||str(row.extension).toUpperCase()==="XML")verifiedXml=await verifyXmlPath(db,tenant,p,source,row,m);
 }
 if(!m.revision)throw Error("DRIVE_SCOPE_REPAIR_METADATA_MISMATCH");
 const original=await source.bytes(m.id,m.size);
 if(original.byteLength!==m.size||await sha(original)!==m.sha)throw Error("DRIVE_SCOPE_REPAIR_CONTENT_MISMATCH");
 const second=validateScopeRepairMetadata(p,item,await source.file(m.id));
 if(JSON.stringify(second)!==JSON.stringify(m))throw Error("DRIVE_SCOPE_CHANGED");
 await assertScopeSnapshotCurrent(p,source);
 return {first,m,cid,row,verifiedXml};
}
const digestValue=async(v:unknown)=>sha(new TextEncoder().encode(JSON.stringify(v)).buffer);
const verifiedFingerprint=(v:Awaited<ReturnType<typeof verifyOne>>)=>digestValue({metadata:v.m,index:v.row??null,xml:v.verifiedXml??null});
async function applyOne(db:DB,tenant:string,p:ScopeProof,source:RepairSource,item:ScopeCandidate,lease?:OfficeFence){
 const verified=await verifyOne(db,tenant,p,source,item);
 const {first,m,cid,row,verifiedXml}=verified;
 if(!p.repair?.verifiedFingerprints?.[m.id]||await verifiedFingerprint(verified)!==p.repair.verifiedFingerprints[m.id])throw Error("DRIVE_SCOPE_REPAIR_PREVIEW_CHANGED");
 const at=Date.now(),stamp=new Date(at).toISOString(),fence=lease?officeFenceCondition(lease,tenant,at):{sql:"",args:[]},gate=REPAIR_GATE+fence.sql,args=[...repairGateArgs(tenant,p,at),...fence.args];
 const receiptScope=RECEIPT_SCOPE,receiptId=receiptScope+":"+tenant+":"+p.repair!.id+":"+m.id;
 const receipt=(assetId:string,locationId:string,before:Row|null,assetMetadata:string,assetUpdatedAt:string|null)=>db.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").bind(receiptId,receiptScope,tenant,receiptId,JSON.stringify({state:"APPLIED",proofId:p.id,repairId:p.repair!.id,connectionId:cid,root:p.config.root,remoteRootId:p.config.remoteRootId,accountId:p.config.accountId,kind:item.kind,providerFileId:m.id,revision:m.revision,sha256:m.sha,assetId,locationId,before,after:{relative_path:m.path,updated_at:stamp,last_seen_at:stamp,assetMetadata,assetUpdatedAt},at}),stamp,stamp);
 // Force a failed CAS to abort the entire D1 batch, including the receipt.
 const changedExactlyOne=()=>db.prepare("SELECT CASE WHEN changes()=1 THEN 1 ELSE json('invalid-repair-cas') END ok").bind();
 const xmlGate=verifiedXml?" AND (SELECT COUNT(*) FROM file_hub_relations r JOIN accounting_documents d ON d.id=r.entity_id AND d.main_company_slug=r.main_company_slug AND d.deleted_at IS NULL AND d.xml_file_asset_id=r.file_asset_id WHERE r.main_company_slug=? AND r.file_asset_id=? AND r.entity_type=\'DOCUMENT\' AND r.relation_type=\'XML\' AND d.id=? AND lower(d.uuid)=? AND d.document_no=? AND d.issue_date=? AND d.direction=?)=1 AND (SELECT COUNT(*) FROM accounting_documents d WHERE d.main_company_slug=? AND lower(d.uuid)=? AND d.deleted_at IS NULL)=1":"";
 const xmlArgs=verifiedXml?[tenant,row?.file_asset_id,verifiedXml.id,verifiedXml.ettn,verifiedXml.no,verifiedXml.date,verifiedXml.direction,tenant,verifiedXml.ettn]:[];
 if(row){
  const update=db.prepare("UPDATE file_hub_locations SET relative_path=?,last_seen_at=?,updated_at=? WHERE id=? AND main_company_slug=? AND storage_connection_id=? AND provider_file_id=? AND relative_path=? AND file_asset_id=? AND is_available=1 AND last_seen_at IS ? AND updated_at IS ? AND EXISTS(SELECT 1 FROM file_hub_assets a WHERE a.id=? AND a.main_company_slug=? AND a.status='AVAILABLE' AND a.mime_type=? AND a.size_bytes=? AND COALESCE(a.metadata,'')=? AND a.updated_at IS ?) AND NOT EXISTS(SELECT 1 FROM file_hub_locations q WHERE q.main_company_slug=? AND q.storage_connection_id=? AND q.id<>? AND (q.provider_file_id=? OR lower(q.relative_path)=lower(?))) AND "+gate+xmlGate)
  .bind(m.path,stamp,stamp,row.id,tenant,cid,m.id,item.oldPath,row.file_asset_id,row.last_seen_at??null,row.updated_at??null,row.file_asset_id,tenant,m.mime,m.size,str(row.asset_metadata),row.asset_updated_at??null,tenant,cid,row.id,m.id,m.path,...args,...xmlArgs);
  try{await db.batch([update,changedExactlyOne(),receipt(str(row.file_asset_id),str(row.id),{relative_path:item.oldPath,last_seen_at:row.last_seen_at??null,updated_at:row.updated_at??null},str(row.asset_metadata),row.asset_updated_at??null)])}catch{throw Error("DRIVE_SCOPE_REPAIR_RACE")}
  return;
 }
 const asset=crypto.randomUUID(),location=crypto.randomUUID(),logical="GOOGLE_DRIVE:"+cid+":"+m.id,metadata=JSON.stringify({provider:"GOOGLE_DRIVE",providerFileId:m.id,checksum:m.md5||null,providerSha256:m.sha,providerRevision:m.revision,providerCreatedAt:str(first.createdTime)||null,webUrl:str(first.webViewLink)||null});
 try{await db.batch([
  db.prepare("INSERT INTO file_hub_assets(id,main_company_slug,logical_key,file_name,extension,mime_type,size_bytes,status,source_type,preview_status,metadata,first_seen_at,last_seen_at,created_at,updated_at) SELECT ?,?,?,?,?,?,?,'AVAILABLE','CLOUD_API','NONE',?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM file_hub_locations l WHERE l.main_company_slug=? AND l.storage_connection_id=? AND (l.provider_file_id=? OR lower(l.relative_path)=lower(?))) AND NOT EXISTS(SELECT 1 FROM file_hub_assets a WHERE a.main_company_slug=? AND a.logical_key=?) AND "+gate).bind(asset,tenant,logical,m.name,"PDF",m.mime,m.size,metadata,stamp,stamp,stamp,stamp,tenant,cid,m.id,m.path,tenant,logical,...args),changedExactlyOne(),
  db.prepare("INSERT INTO file_hub_locations(id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,location_role,is_available,provider_modified_at,last_seen_at,created_at,updated_at) SELECT ?,?,?,?,?,?,'PRIMARY',1,?,?,?,? WHERE EXISTS(SELECT 1 FROM file_hub_assets a WHERE a.id=? AND a.main_company_slug=? AND a.logical_key=?)").bind(location,tenant,asset,cid,m.id,m.path,m.modified,stamp,stamp,stamp,asset,tenant,logical),changedExactlyOne(),receipt(asset,location,null,metadata,stamp)
 ])}catch{throw Error("DRIVE_SCOPE_REPAIR_RACE")}
}
// One candidate per verified native leader slice after owner approval. Never invent a new XML asset, change an ERP
// relation, move a Drive original, or silently mark the proof READY.
export type ScopeRepairRequest={proofId:string;expectedMissingPdf?:number;expectedPathDiff?:number;previewDigest?:string;previewLimit?:number;approvedIds?:unknown;previewOnly?:boolean;resumeOnly?:boolean;lease?:OfficeFence};
const candidateFingerprint=async(items:ScopeCandidate[])=>sha(new TextEncoder().encode(JSON.stringify(items)).buffer);
const sameItem=(a:ScopeCandidate,b:ScopeCandidate)=>a.kind===b.kind&&a.oldPath===b.oldPath&&JSON.stringify(a.node)===JSON.stringify(b.node);
// Read-only verification of the exact bounded group. Approval recomputes the
// evidence and each leader slice rechecks its pinned fingerprint before writing.
async function verifiedPreview(db:DB,tenant:string,p:ScopeProof,source:RepairSource,plan:ReturnType<typeof classifyScopeIndex>,limit:number){
 if(!Number.isSafeInteger(limit)||limit<1||limit>MAX_REPAIRS)throw Error("DRIVE_SCOPE_REPAIR_CONFIRM_REQUIRED");
 const items=plan.candidates.slice(0,limit),verifiedFingerprints:Record<string,string>=Object.create(null),evidence=[];
 if(!items.length)throw Error("DRIVE_SCOPE_REPAIR_CONFIRM_REQUIRED");
 for(const item of items){
  const v=await verifyOne(db,tenant,p,source,item);
  verifiedFingerprints[v.m.id]=await verifiedFingerprint(v);
  evidence.push({kind:item.kind,providerFileId:v.m.id,path:v.m.path,oldPath:item.oldPath??null,revision:v.m.revision,sha256:v.m.sha,size:v.m.size});
 }
 const outsideFingerprint=await candidateFingerprint(plan.candidates.slice(items.length));
 const digest=await digestValue({tenant,proofId:p.id,checkpoint:p.checkpoint??null,config:p.config,items,verifiedFingerprints,outsideFingerprint,diff:plan.diff});
 return {items,verifiedFingerprints,outsideFingerprint,preview:{digest,limit,proofId:p.id,items:evidence,total:plan.candidates.length,remainingOutside:plan.candidates.length-items.length}};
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
 if(input.previewOnly){
  if(input.resumeOnly||p.repair)throw Error("DRIVE_SCOPE_REPAIR_CONFIRM_REQUIRED");
  const verified=await verifiedPreview(db,tenant,p,source,plan,input.previewLimit??1);
  const current=await loadScopeRecord(db,tenant);
  if(!current||current.data!==record.data||current.updated_at!==record.updated_at)throw Error("DRIVE_SCOPE_REPAIR_PREVIEW_CHANGED");
  return {scope:scopeView(p),remaining:verified.items.length,repaired:0,preview:verified.preview};
 }
 if(!p.repair){
  // Persist precisely the candidate identities approved by the owner. A later
  // D1 change may block the plan; it cannot expand it without a new proof.
  if(!Number.isSafeInteger(input.expectedMissingPdf)||!Number.isSafeInteger(input.expectedPathDiff)||input.expectedMissingPdf!==plan.diff.missingPdf||input.expectedPathDiff!==plan.diff.pathDiff||plan.candidates.length<1)throw Error("DRIVE_SCOPE_REPAIR_CONFIRM_REQUIRED");
  if(!hex(input.previewDigest,64))throw Error("DRIVE_SCOPE_REPAIR_CONFIRM_REQUIRED");
  const verified=await verifiedPreview(db,tenant,p,source,plan,input.previewLimit??1);
  if(verified.preview.digest!==input.previewDigest)throw Error("DRIVE_SCOPE_REPAIR_PREVIEW_CHANGED");
  const previewIds=verified.items.map(x=>x.node[0]);
  const approved=input.approvedIds===undefined?previewIds:input.approvedIds;
  if(!Array.isArray(approved)||!approved.length||approved.length>previewIds.length||new Set(approved).size!==approved.length||approved.some(id=>typeof id!=="string"||!previewIds.includes(id)))throw Error("DRIVE_SCOPE_REPAIR_CONFIRM_REQUIRED");
  const items=verified.items.filter(x=>approved.includes(x.node[0]));
  const verifiedFingerprints=Object.fromEntries(items.map(x=>[x.node[0],verified.verifiedFingerprints[x.node[0]]!]));
  const outsideFingerprint=await candidateFingerprint(plan.candidates.filter(x=>!items.some(y=>sameItem(x,y))));
  p.repair={id:crypto.randomUUID(),state:"ACTIVE",items,verifiedFingerprints,outsideFingerprint,previewDigest:verified.preview.digest,authorizedAt:Date.now(),lastProgressAt:Date.now(),remaining:items.length};
  if(!await replaceScopeRecord(db,tenant,record.data,p,record.updated_at))throw Error("DRIVE_SCOPE_REPAIR_RACE");
  record={data:JSON.stringify(p),updated_at:""};
 }
 if(!input.resumeOnly){
  if(p.repair.previewDigest!==input.previewDigest||!hex(input.previewDigest,64)||
    (input.approvedIds!==undefined&&(!Array.isArray(input.approvedIds)||input.approvedIds.length!==p.repair.items.length||new Set(input.approvedIds).size!==input.approvedIds.length||p.repair.items.some(x=>!(input.approvedIds as unknown[]).includes(x.node[0])))))throw Error("DRIVE_SCOPE_REPAIR_CONFIRM_REQUIRED");
  return {scope:scopeView(p),remaining:p.repair.remaining??p.repair.items.length,repaired:0};
 }
  const inGroup=plan.candidates.filter(x=>p.repair!.items.some(y=>sameItem(x,y)));
  const outside=plan.candidates.filter(x=>!p.repair!.items.some(y=>sameItem(x,y)));
  if(!p.repair.outsideFingerprint||await candidateFingerprint(outside)!==p.repair.outsideFingerprint)throw Error("DRIVE_SCOPE_REPAIR_PLAN_CHANGED");
  const item=inGroup[0];
  if(!item){
   const receipts=(await db.prepare("SELECT data FROM json_store WHERE scope=? AND main_company_slug=? AND json_extract(data,'$.repairId')=? LIMIT 101").bind(RECEIPT_SCOPE,tenant,p.repair.id).all<{data:string}>()).results.map(x=>meta(x.data));
   if(receipts.length!==p.repair.items.length||p.repair.items.some(x=>!receipts.some(r=>r.state==="APPLIED"&&r.providerFileId===x.node[0]&&r.proofId===p.id)))throw Error("DRIVE_SCOPE_REPAIR_PLAN_CHANGED");
   // Only a brand-new complete traversal is allowed to establish READY.
   p.repair!.state="REVIEW_REQUIRED";p.repair!.error="DRIVE_SCOPE_REPAIR_COMPLETED";p.repair!.endedAt=Date.now();p.repair!.lastProgressAt=Date.now();p.repair!.remaining=0;delete p.repair!.retry;
    if(!await replaceScopeRecord(db,tenant,record.data,p,record.updated_at))throw Error("DRIVE_SCOPE_REPAIR_RACE");
    const next=await stepScopeProof(db,tenant,source,true);
   return {scope:next,remaining:0,repaired:0};
  }
  phase="ITEM";await applyOne(db,tenant,p,source,item,input.lease);
   phase="CHECKPOINT";
  const next=classifyScopeIndex(p,await readScopeIndexRows(db,tenant,p));p.diff=next.diff;p.repair!.lastProgressAt=Date.now();p.repair!.remaining=next.candidates.filter(x=>p.repair!.items.some(y=>sameItem(x,y))).length;delete p.repair!.retry;delete p.repair!.error;
  if(!await replaceScopeRecord(db,tenant,record.data,p,record.updated_at)){
   const current=await loadScopeRecord(db,tenant);return {scope:scopeView(current?JSON.parse(current.data):null),remaining:0,repaired:1};
  }
  return {scope:scopeView(p),remaining:p.repair!.remaining,repaired:1};
 }catch(e){
   if(!input.resumeOnly||!p.repair||p.repair.state!=="ACTIVE")throw e;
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

// Operator rollback is an index-only compensation of one completed receipt.
// Never delete a provider original, existing ERP record, relation or referenced asset.
const undoReferenceGuards=[
 ["file_hub_relations","file_asset_id"],["file_hub_revisions","file_asset_id"],["file_hub_events","file_asset_id"],
 ["accounting_ledger_entries","file_asset_id"],["accounting_bank_import_batches","file_asset_id"],["accounting_document_archive_jobs","file_asset_id"],
 ["mail_attachments","file_asset_id"],["compliance_documents","file_asset_id"],["compliance_document_versions","file_asset_id"],
 ["compliance_findings","evidence_file_asset_id"],["compliance_requirement_applicability","evidence_file_asset_id"],["compliance_finding_evidence","file_asset_id"]
] as const;
const canUndoReceipt=(r:Row)=>r.state==="APPLIED"&&["PATH_ONLY","PDF_INDEX"].includes(r.kind)&&r.root===EXACT_ROOT&&
 typeof r.after?.assetMetadata==="string"&&"assetUpdatedAt" in r.after&&typeof r.after?.updated_at==="string"&&typeof r.after?.last_seen_at==="string"&&
 typeof r.remoteRootId==="string"&&typeof r.accountId==="string"&&
 (r.kind==="PDF_INDEX"?r.before===null:typeof r.before?.relative_path==="string"&&"last_seen_at" in r.before&&"updated_at" in r.before);
export async function listScopeRepairGroups(db:DB,tenant:string){
 const rows=(await db.prepare("SELECT json_extract(data,'$.repairId') repairId,COUNT(*) total,SUM(CASE WHEN json_extract(data,'$.state')='APPLIED' THEN 1 ELSE 0 END) applied,SUM(CASE WHEN json_extract(data,'$.state')='UNDONE' THEN 1 ELSE 0 END) undone,MAX(created_at) createdAt FROM json_store WHERE scope=? AND main_company_slug=? GROUP BY json_extract(data,'$.repairId') ORDER BY createdAt DESC,repairId DESC LIMIT 100").bind(RECEIPT_SCOPE,tenant).all<{repairId:string;total:number;applied:number;undone:number;createdAt:string}>()).results;
 return rows;
}
export async function listScopeRepairReceipts(db:DB,tenant:string,repairId?:string){
 if(repairId!==undefined&&!/^[a-f0-9-]{36}$/i.test(repairId))throw Error("DRIVE_SCOPE_UNDO_CONFIRM_REQUIRED");
 const query="SELECT id,data FROM json_store WHERE scope=? AND main_company_slug=?"+(repairId?" AND json_extract(data,'$.repairId')=?":"")+" ORDER BY created_at DESC,id DESC LIMIT "+(repairId?101:100);
 const rows=(await db.prepare(query).bind(RECEIPT_SCOPE,tenant,...(repairId?[repairId]:[])).all<{id:string;data:string}>()).results;
 if(rows.length>100)throw Error("DRIVE_SCOPE_UNDO_NOT_ALLOWED");
 return rows.map(x=>{const r=meta(x.data);return {receiptId:x.id,repairId:r.repairId,state:r.state,kind:r.kind,providerFileId:r.providerFileId,revision:r.revision,sha256:r.sha256,oldPath:r.before?.relative_path??null,path:r.after?.relative_path??null,at:r.at,undoneAt:r.undoneAt??null,canUndo:canUndoReceipt(r)}})
}
export async function undoScopeIndexRepair(db:DB,tenant:string,actor:string,sourceOrFactory:RepairSource|(()=>Promise<RepairSource>),receiptId:string){
 if(!actor||!receiptId||receiptId.length>1024)throw Error("DRIVE_SCOPE_UNDO_CONFIRM_REQUIRED");
 const stored=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(receiptId,RECEIPT_SCOPE,tenant).first<{data:string}>();
 if(!stored)throw Error("DRIVE_SCOPE_UNDO_NOT_FOUND");
 const r=meta(stored.data);
 if(r.state==="UNDONE")return {state:"UNDONE" as const,receiptId,requiresNewScan:true};
 if(!canUndoReceipt(r))throw Error("DRIVE_SCOPE_UNDO_NOT_ALLOWED");
 const record=await loadScopeRecord(db,tenant);if(!record)throw Error("DRIVE_SCOPE_UNDO_NOT_ALLOWED");
 const p=JSON.parse(record.data) as ScopeProof;
 if(!p.checkpoint||p.state==="SCANNING"||p.repair?.state==="ACTIVE"||p.config.connectionId!==r.connectionId||p.config.root!==r.root||p.config.remoteRootId!==r.remoteRootId||p.config.accountId!==r.accountId)throw Error("DRIVE_SCOPE_UNDO_NOT_ALLOWED");
 const history=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope='ISNET_SCOPE_REPAIR_HISTORY_V1' AND main_company_slug=?").bind("ISNET_SCOPE_REPAIR_HISTORY_V1:"+tenant+":"+r.proofId,tenant).first<{data:string}>();
 const completed=p.id===r.proofId?p:history?meta(history.data):null;
 if(completed?.repair?.id!==r.repairId||completed?.repair?.error!=="DRIVE_SCOPE_REPAIR_COMPLETED"||completed?.repair?.remaining!==0)throw Error("DRIVE_SCOPE_UNDO_NOT_ALLOWED");
 const source=typeof sourceOrFactory==="function"?await sourceOrFactory():sourceOrFactory;
 await assertScopeSnapshotCurrent(p,source);
 const node=p.nodes.find(n=>n[0]===r.providerFileId&&n[1]===r.after.relative_path);
 if(!node)throw Error("DRIVE_SCOPE_UNDO_EVIDENCE_CHANGED");
 const item:ScopeCandidate={kind:r.kind,node,...(r.before?{oldPath:r.before.relative_path}:{})};
 const m=validateScopeRepairMetadata(p,item,await source.file(node[0]));
 if(!m.revision||m.revision!==r.revision||m.sha!==r.sha256)throw Error("DRIVE_SCOPE_UNDO_EVIDENCE_CHANGED");
 const bytes=await source.bytes(m.id,m.size);
 if(bytes.byteLength!==m.size||await sha(bytes)!==m.sha||JSON.stringify(m)!==JSON.stringify(validateScopeRepairMetadata(p,item,await source.file(node[0]))))throw Error("DRIVE_SCOPE_UNDO_EVIDENCE_CHANGED");
 await assertScopeSnapshotCurrent(p,source);
 if(r.before&&p.nodes.some(n=>n[1].normalize("NFC").toLowerCase()===str(r.before.relative_path).normalize("NFC").toLowerCase()))throw Error("DRIVE_SCOPE_UNDO_EVIDENCE_CHANGED");
 const now=Date.now(),stamp=new Date(now).toISOString();
 const proofGuard="EXISTS(SELECT 1 FROM json_store q WHERE q.id=? AND q.scope=? AND q.main_company_slug=? AND json_extract(q.data,'$.id')=? AND json_extract(q.data,'$.checkpoint')=? AND json_extract(q.data,'$.state')<>'SCANNING' AND COALESCE(json_extract(q.data,'$.repair.state'),'')<>'ACTIVE')";
 const receiptGuard="EXISTS(SELECT 1 FROM json_store z WHERE z.id=? AND z.scope=? AND z.main_company_slug=? AND z.data=?)";
 const gate=proofGuard+" AND "+receiptGuard+" AND "+BINDING_IDLE_GATE;
 const args=[PROOF_SCOPE+":"+tenant,PROOF_SCOPE,tenant,p.id,p.checkpoint,receiptId,RECEIPT_SCOPE,tenant,stored.data,...bindingIdleArgs(tenant,p,now)];
 const locationWhere="id=? AND main_company_slug=? AND storage_connection_id=? AND provider_file_id=? AND file_asset_id=? AND relative_path=? AND is_available=1 AND updated_at=? AND last_seen_at=?";
 const locationArgs=[r.locationId,tenant,r.connectionId,r.providerFileId,r.assetId,r.after.relative_path,r.after.updated_at,r.after.last_seen_at];
 const assetWhere="id=? AND main_company_slug=? AND status='AVAILABLE' AND mime_type=? AND size_bytes=? AND COALESCE(metadata,'')=? AND updated_at IS ?";
 const assetArgs=[r.assetId,tenant,m.mime,m.size,r.after.assetMetadata,r.after.assetUpdatedAt];
 const assetGuard="EXISTS(SELECT 1 FROM file_hub_assets WHERE "+assetWhere+")";
 const one=()=>db.prepare("SELECT CASE WHEN changes()=1 THEN 1 ELSE json('invalid-undo-cas') END ok").bind();
 const writes=[];
 if(r.kind==="PATH_ONLY"){
  if(!r.before||!inRoot(r.before.relative_path))throw Error("DRIVE_SCOPE_UNDO_NOT_ALLOWED");
  writes.push(db.prepare("UPDATE file_hub_locations SET relative_path=?,last_seen_at=?,updated_at=? WHERE "+locationWhere+" AND "+assetGuard+" AND NOT EXISTS(SELECT 1 FROM file_hub_locations n WHERE n.main_company_slug=? AND n.storage_connection_id=? AND n.id<>? AND lower(n.relative_path)=lower(?)) AND "+gate)
   .bind(r.before.relative_path,r.before.last_seen_at,r.before.updated_at,...locationArgs,...assetArgs,tenant,r.connectionId,r.locationId,r.before.relative_path,...args),one());
 }else{
  if(m.mime!=="application/pdf"||r.before!==null)throw Error("DRIVE_SCOPE_UNDO_NOT_ALLOWED");
  const refs=undoReferenceGuards.map(([table,column])=>"NOT EXISTS(SELECT 1 FROM "+table+" WHERE main_company_slug=? AND "+column+"=?)").join(" AND ");
  const refArgs=undoReferenceGuards.flatMap(()=>[tenant,r.assetId]);
  const documentGuard="NOT EXISTS(SELECT 1 FROM accounting_documents WHERE main_company_slug=? AND ? IN (file_asset_id,xml_file_asset_id,pdf_file_asset_id))";
  const unused=refs+" AND "+documentGuard+" AND NOT EXISTS(SELECT 1 FROM file_hub_locations WHERE main_company_slug=? AND file_asset_id=? AND id<>?)";
  const unusedArgs=[...refArgs,tenant,r.assetId,tenant,r.assetId,r.locationId];
  writes.push(db.prepare("DELETE FROM file_hub_locations WHERE "+locationWhere+" AND "+assetGuard+" AND "+unused+" AND "+gate).bind(...locationArgs,...assetArgs,...unusedArgs,...args),one());
  writes.push(db.prepare("DELETE FROM file_hub_assets WHERE "+assetWhere+" AND "+unused+" AND "+gate).bind(...assetArgs,...unusedArgs,...args),one());
 }
 // Invalidate admission before this transaction commits; next scan must reclassify.
 writes.push(db.prepare("UPDATE json_store SET data=json_remove(json_set(data,'$.state','REVIEW_REQUIRED','$.error','DRIVE_SCOPE_RESCAN_REQUIRED','$.checkpoint',?,'$.lastProgressAt',?),'$.diff','$.completedAt'),updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND json_extract(data,'$.checkpoint')=?")
  .bind(crypto.randomUUID(),now,stamp,PROOF_SCOPE+":"+tenant,PROOF_SCOPE,tenant,p.checkpoint),one());
 writes.push(db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?")
  .bind(JSON.stringify({...r,state:"UNDONE",undoneAt:now,undoneBy:actor}),stamp,receiptId,RECEIPT_SCOPE,tenant,stored.data),one());
 try{await db.batch(writes)}catch{throw Error("DRIVE_SCOPE_UNDO_EVIDENCE_CHANGED")}
 return {state:"UNDONE" as const,receiptId,requiresNewScan:true};
}

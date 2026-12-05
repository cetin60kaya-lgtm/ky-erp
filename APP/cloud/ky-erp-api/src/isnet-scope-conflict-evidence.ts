// Owner-requested comparison only. This module cannot repair an index, move
// an original, change a relation, or claim that an unavailable original matches.
import {assertScopeSnapshotCurrent,getScopeIndexConflictDetails,loadScopeRecord,type ScopeNode,type ScopeProof} from "./isnet-archive-scope.ts";
import {validateScopeRepairMetadata,type RepairSource} from "./isnet-scope-index-repair.ts";
type DB=Cloudflare.Env["DB"];
type Row=Record<string,any>;
const PDF="application/pdf",MAX_BYTES=8*1024*1024;
const shaPattern=/^[a-f0-9]{64}$/i;
const pdfHeader=(bytes:ArrayBuffer)=>new TextDecoder().decode(bytes.slice(0,5))==="%PDF-";
const digest=async(bytes:ArrayBuffer)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
const basename=(path:string)=>path.split("/").at(-1)||"";
const direction=(path:string)=>path.split("/")[0];
const normalizedName=(path:string)=>basename(path).normalize("NFC").toLocaleLowerCase("en-US");
type ProviderStatus="NOT_CHECKED"|"INSUFFICIENT"|"TRASHED"|"AVAILABLE"|"CONTENT_DIFFERS"|"EXACT_BYTES_MATCH";
type RelationStatus={relations:number;activePointers:number};
function counters(r:Row):RelationStatus{return {relations:Number(r.relations),activePointers:Number(r.active_pointers)}}
async function locations(db:DB,tenant:string,p:ScopeProof,path:string,providerId?:string){
 return (await db.prepare(`SELECT l.id,l.provider_file_id,l.relative_path,l.provider_modified_at,l.updated_at,l.location_role,l.is_available,a.id asset_id,a.mime_type,a.size_bytes,a.status,a.updated_at asset_updated_at,a.sha256,
 CASE WHEN json_valid(a.metadata) THEN json_extract(a.metadata,'$.providerSha256') END indexed_provider_sha,
 (SELECT COUNT(*) FROM file_hub_relations r WHERE r.main_company_slug=l.main_company_slug AND r.file_asset_id=a.id) relations,
 (SELECT COUNT(*) FROM accounting_documents d WHERE d.main_company_slug=l.main_company_slug AND d.deleted_at IS NULL AND (d.file_asset_id=a.id OR d.xml_file_asset_id=a.id OR d.pdf_file_asset_id=a.id)) active_pointers
 FROM file_hub_locations l LEFT JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug
 WHERE l.main_company_slug=? AND l.storage_connection_id=? AND (l.relative_path=?${providerId?" OR (l.provider_file_id=? AND substr(l.relative_path,1,?)=?)":""}) ORDER BY l.id LIMIT 2`).bind(tenant,p.config.connectionId,path,...(providerId?[providerId,p.config.root.length+1,p.config.root+"/"]:[])).all<Row>()).results;
}
const exactId=(id:unknown)=>typeof id==="string"&&/^[A-Za-z0-9_-]{1,250}$/.test(id);
const metadataFingerprint=(f:Row)=>JSON.stringify([f.id,f.name,f.mimeType,f.parents,f.trashed,f.size,f.sha256Checksum,f.modifiedTime,f.headRevisionId]);
function oldMetadata(m:Row,id:string,expectedName:string){
 return m.id===id&&m.name===expectedName&&m.mimeType===PDF&&m.trashed===false&&Array.isArray(m.parents)&&m.parents.length===1&&exactId(m.parents[0])&&typeof m.modifiedTime==="string"&&Boolean(m.modifiedTime)&&typeof m.headRevisionId==="string"&&Boolean(m.headRevisionId)&&shaPattern.test(String(m.sha256Checksum||""))&&Number.isSafeInteger(Number(m.size))&&Number(m.size)>0&&Number(m.size)<=MAX_BYTES;
}
function validRelations(r:Row){const c=counters(r);return Number.isSafeInteger(c.relations)&&c.relations>=0&&Number.isSafeInteger(c.activePointers)&&c.activePointers>=0;}
export type RetirePdfBasis={p:ScopeProof;old:Row;candidate:Row;oldFingerprint:string;candidateFingerprint:string};
export async function readScopeConflictPdfEvidence(db:DB,tenant:string,proofId:string,source:()=>Promise<RepairSource>,clock=Date.now,onRetireBasis?:(value:RetirePdfBasis)=>void){
 const before=await loadScopeRecord(db,tenant);
 const detail=await getScopeIndexConflictDetails(db,tenant,proofId,clock());
 if(!before)throw Error("DRIVE_SCOPE_DIAGNOSTIC_STALE");
 const p=JSON.parse(before.data) as ScopeProof;
 if(p.id!==proofId)throw Error("DRIVE_SCOPE_DIAGNOSTIC_STALE");
 const loadAgain=async()=>{
  const after=await loadScopeRecord(db,tenant);
  if(!after||after.data!==before.data||after.updated_at!==before.updated_at)throw Error("DRIVE_SCOPE_DIAGNOSTIC_STALE");
 };
 await loadAgain();
 const original=detail.items[0];
 const base={proofId,basis:"SINGLE_PDF_READ_ONLY" as const,oldPath:null as string|null,candidatePath:null as string|null,identity:"UNKNOWN" as "UNKNOWN"|"SAME"|"DIFFERENT", indexedSha:"UNKNOWN" as "UNKNOWN"|"MATCH"|"DIFFERS",oldProvider:"NOT_CHECKED" as ProviderStatus,content:"NOT_CHECKED" as ProviderStatus,oldUsage:null as RelationStatus|null,candidateUsage:null as RelationStatus|null};
 if(detail.total!==1||original?.code!=="INDEX_FILE_NOT_IN_PROOF"||!original.path||!/\.pdf$/i.test(original.path))return {...base,status:"NOT_SINGLE_PDF"};
 const originalRelative=original.path;
 base.oldPath=originalRelative;
 const oldPath=p.config.root+"/"+originalRelative,oldRows=await locations(db,tenant,p,oldPath),old=oldRows[0];
 if(oldRows.length!==1||!old||Number(old.is_available)!==1||!exactId(old.provider_file_id)||old.status!=="AVAILABLE"||!old.asset_id||old.mime_type!==PDF||!validRelations(old)||p.nodes.some(n=>n[0]===old.provider_file_id))return {...base,status:"INDEX_AMBIGUOUS"};
 base.oldUsage=counters(old);
 const sameName=p.nodes.filter(n=>n[1].startsWith(p.config.root+"/")&&direction(n[1].slice(p.config.root.length+1))===direction(originalRelative)&&normalizedName(n[1])===normalizedName(originalRelative));
 if(sameName.length!==1)return {...base,status:sameName.length?"MULTIPLE_CANDIDATES":"NO_CANDIDATE"};
 const [candidate]=sameName as [ScopeNode];
 if(!exactId(candidate[0])||candidate[2]!==PDF||basename(candidate[1])!==basename(originalRelative)||candidate[1]===oldPath)return {...base,status:"CANDIDATE_UNSUPPORTED"};
 const relativeCandidate=candidate[1].slice(p.config.root.length+1);
 if(relativeCandidate.length>1024||relativeCandidate.split("/").some(n=>!n||n==="."||n===".."||/[\\\x00-\x1f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(n)))return {...base,status:"CANDIDATE_UNSUPPORTED"};
 base.candidatePath=relativeCandidate;
 base.identity=candidate[0]===old.provider_file_id?"SAME":"DIFFERENT";
 const currentRows=await locations(db,tenant,p,candidate[1],candidate[0]),current=currentRows[0];
 if(currentRows.length>1||current&&(current.provider_file_id!==candidate[0]||!current.asset_id||Number(current.is_available)!==1||current.status!=="AVAILABLE"||!validRelations(current)))return {...base,status:"INDEX_AMBIGUOUS"};
 if(current)base.candidateUsage=counters(current);
 const verifyRows=async()=>{
  await loadAgain();
  const [prev,next]=await Promise.all([locations(db,tenant,p,oldPath),locations(db,tenant,p,candidate[1],candidate[0])]);
  if(JSON.stringify(prev)!==JSON.stringify(oldRows)||JSON.stringify(next)!==JSON.stringify(currentRows))throw Error("DRIVE_SCOPE_DIAGNOSTIC_STALE");
  await loadAgain();
 };
 let pinned:RetirePdfBasis|undefined;
 try{
  const provider=await source();
  if((["connectionId","root","remoteRootId","accountId","baseId","driveId"] as const).some(key=>provider.config[key]!==p.config[key]))throw Error("DRIVE_SCOPE_DIAGNOSTIC_STALE");
  const [candidateMeta,oldMeta]=await Promise.all([provider.file(candidate[0]),provider.file(old.provider_file_id).catch(()=>null)]);
  const cm=validateScopeRepairMetadata(p,{kind:"PDF_INDEX",node:candidate},candidateMeta);
  if(cm.size<20||cm.size>MAX_BYTES||candidateMeta.trashed!==false||typeof candidateMeta.headRevisionId!=="string"||!candidateMeta.headRevisionId)throw Error("PDF_EVIDENCE_UNAVAILABLE");
  const newBytes=await provider.bytes(candidate[0],cm.size);
  const newSha=await digest(newBytes);
  if(newBytes.byteLength!==cm.size||newSha!==cm.sha||!pdfHeader(newBytes))throw Error("PDF_EVIDENCE_UNAVAILABLE");
  const indexed=String(old.indexed_provider_sha||"");
  if(shaPattern.test(indexed))base.indexedSha=indexed.toLowerCase()===newSha?"MATCH":"DIFFERS";
  if(!oldMeta)base.oldProvider="INSUFFICIENT";
  else if(oldMeta.id===old.provider_file_id&&oldMeta.trashed===true)base.oldProvider="TRASHED";
  else if(oldMetadata(oldMeta,old.provider_file_id,basename(originalRelative))){
   base.oldProvider="AVAILABLE";
   // Outside-scope originals are never downloaded, even to look for matches.
   const oldFolder=p.nodes.find(n=>n[1]===oldPath.slice(0,oldPath.lastIndexOf("/"))&&n[2]==="application/vnd.google-apps.folder");
   const oldParent=oldFolder?.[0]||(oldPath.slice(0,oldPath.lastIndexOf("/"))===p.config.root?p.chain.at(-1)?.id:null);
   if(oldParent&&oldMeta.parents[0]===oldParent){
    const bytes=await provider.bytes(old.provider_file_id,Number(oldMeta.size)),hash=await digest(bytes);
    if(bytes.byteLength!==Number(oldMeta.size)||hash!==String(oldMeta.sha256Checksum).toLowerCase()||!pdfHeader(bytes))throw Error("PDF_EVIDENCE_UNAVAILABLE");
    const oldAgain=await provider.file(old.provider_file_id);
    if(metadataFingerprint(oldAgain)!==metadataFingerprint(oldMeta))throw Error("DRIVE_SCOPE_DIAGNOSTIC_STALE");
    base.content=hash===newSha?"EXACT_BYTES_MATCH":"CONTENT_DIFFERS";
   }
  }else base.oldProvider="INSUFFICIENT";
  const candidateAgain=await provider.file(candidate[0]);
  if(metadataFingerprint(candidateAgain)!==metadataFingerprint(candidateMeta))throw Error("DRIVE_SCOPE_DIAGNOSTIC_STALE");
  await assertScopeSnapshotCurrent(p,provider,clock);
  if(onRetireBasis&&base.oldProvider==="TRASHED"&&oldMeta&&counters(old).relations===0&&counters(old).activePointers===0&&
     current&&current.relative_path===candidate[1]&&current.asset_id!==old.asset_id&&current.mime_type===PDF&&base.identity==="DIFFERENT"){
   const trashAgain=await provider.file(old.provider_file_id);
   if(trashAgain.trashed!==true||trashAgain.id!==old.provider_file_id||metadataFingerprint(trashAgain)!==metadataFingerprint(oldMeta))throw Error("DRIVE_SCOPE_DIAGNOSTIC_STALE");
   pinned={p,old,candidate:current,oldFingerprint:metadataFingerprint(trashAgain),candidateFingerprint:metadataFingerprint(candidateAgain)};
  }
 }catch(e){
  if(["DRIVE_SCOPE_DIAGNOSTIC_STALE","DRIVE_SCOPE_CHANGED","DRIVE_SCOPE_NOT_READY"].includes((e as Error).message))throw Error("DRIVE_SCOPE_DIAGNOSTIC_STALE");
  base.oldProvider="INSUFFICIENT";base.content="INSUFFICIENT";base.indexedSha="UNKNOWN";
 }
 await verifyRows();
 if(pinned)onRetireBasis?.(pinned);
 // Even an indexed SHA hint is not two unavailable originals. No replacement
 // consent, relation plan, READY implication or action is produced here.
 return {...base,status:base.content==="EXACT_BYTES_MATCH"?"EXACT_BYTES_ONLY":base.content==="CONTENT_DIFFERS"?"CONTENT_DIFFERS":"INSUFFICIENT"};
}

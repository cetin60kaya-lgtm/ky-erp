// Independent, read-only inventory proof of exactly the server-owned e-Belge root.
// The shared File Hub cursor, global error, provider files and relations are untouched.
type DB=Cloudflare.Env["DB"];
type Row=Record<string,any>;
export const SCOPE_PROOF="ISNET_EBELGE_ROOT_PROOF_V1";
const TTL=30*60*1000,SCAN_TTL=2*60*60*1000,MAX_NODES=12000,MAX_BYTES=1500000;
export const GOOGLE_FOLDER="application/vnd.google-apps.folder";
export type ScopeConfig={connectionId:string;root:string;remoteRootId:string;accountId:string;baseId:string;driveId:string};
export type ScopeNode=[id:string,path:string,mime:string];
type Node=ScopeNode;
export type ScopeDiff={missingPdf:number;pathDiff:number;missingOther:number;conflicts:number;unlinkedXml:number};
export type ScopeCandidate={kind:"PDF_INDEX"|"PATH_ONLY";node:ScopeNode;oldPath?:string};
type Folder={id:string;path:string;token:string};
type Chain={id:string;parentId:string;name:string};
export type ScopeProof={id:string;config:ScopeConfig;state:"SCANNING"|"READY"|"REVIEW_REQUIRED";startedAt:number;completedAt?:number;queue:Folder[];nodes:Node[];chain:Chain[];changeToken:string;pages:number;error?:string;diff?:ScopeDiff;checkpoint?:string;requestId?:string;lastProgressAt?:number;retry?:{attempts:number;nextAt:number;phase:string;code:string;httpStatus?:number};repair?:{id:string;state:"ACTIVE"|"REVIEW_REQUIRED";items:ScopeCandidate[];approvedKeys?:string[];authorizedAt:number;error?:string;lastProgressAt?:number;endedAt?:number;remaining?:number;retry?:ScopeProof["retry"]}};
export type ScopeSource={config:ScopeConfig;file?:(id:string)=>Promise<Row>;resolve:()=>Promise<{chain:Chain[];token:string}>;children:(id:string,token:string)=>Promise<{files:Row[];nextPageToken?:string;incompleteSearch?:boolean}>;changes:(token:string)=>Promise<{changes:Row[];nextPageToken?:string;newStartPageToken?:string}>};
const key=(tenant:string)=>SCOPE_PROOF+":"+tenant;
const fold=(s:string)=>s.normalize("NFC").toLocaleLowerCase("en-US");
const part=(s:unknown):s is string=>typeof s==="string"&&s.length>0&&s.length<=250&&s===s.trim()&&!/[\\/\x00-\x1f]/.test(s)&&s!=="."&&s!=="..";
const same=(a:ScopeConfig,b:ScopeConfig)=>a.connectionId===b.connectionId&&a.root===b.root&&a.remoteRootId===b.remoteRootId&&a.accountId===b.accountId&&a.baseId===b.baseId&&a.driveId===b.driveId;
const isFolder=(n:Node)=>n[2]===GOOGLE_FOLDER;
export const SCOPE_REPAIR_HISTORY="ISNET_SCOPE_REPAIR_HISTORY_V1";
export const repairExpired=(p:ScopeProof,now=Date.now())=>p.repair?.state==="ACTIVE"&&(!Number.isSafeInteger(p.startedAt)||p.startedAt>now||now-p.startedAt>=SCAN_TTL);
const repairView=(p:ScopeProof)=>p.repair?{id:p.repair.id,state:p.repair.state,error:p.repair.error||null,lastProgressAt:p.repair.lastProgressAt||p.repair.authorizedAt,endedAt:p.repair.endedAt||null,remaining:p.repair.remaining??null,retry:p.repair.retry||null,expired:repairExpired(p)}:null;
export const scopeView=(p:ScopeProof|null)=>p?{state:p.state,root:p.config.root,files:p.nodes.filter(n=>!isFolder(n)).length,folders:p.nodes.filter(isFolder).length,pages:p.pages,pendingFolders:p.queue.length,completedAt:p.completedAt||null,error:p.error||null,unlinkedXml:p.state==="READY"?0:p.diff?.unlinkedXml??null,proofId:p.id,diff:p.diff??null,requestId:p.requestId||null,retry:p.retry||null,lastProgressAt:p.lastProgressAt||p.startedAt,repair:repairView(p)}:null;
export function addScopePage(p:ScopeProof,raw:{files:Row[];nextPageToken?:string;incompleteSearch?:boolean}){
 const folder=p.queue[0];if(!folder||raw.incompleteSearch||!Array.isArray(raw.files))throw Error("DRIVE_SCOPE_INCOMPLETE");
 const paths=new Set(p.nodes.map(n=>fold(n[1]))),ids=new Set([p.config.baseId,...p.chain.map(x=>x.id),...p.nodes.map(n=>n[0])]);
 for(const file of raw.files){
  if(!part(file.name)||typeof file.id!=="string"||!file.id||typeof file.mimeType!=="string"||!file.mimeType||file.trashed===true||!Array.isArray(file.parents)||file.parents.length!==1||file.parents[0]!==folder.id)throw Error("DRIVE_SCOPE_INCOMPLETE");
  if(file.mimeType==="application/vnd.google-apps.shortcut")throw Error("DRIVE_SCOPE_UNSUPPORTED_SHORTCUT");
  const path=folder.path+"/"+file.name;
  if(paths.has(fold(path))||ids.has(file.id))throw Error("DRIVE_SCOPE_PATH_IDENTITY_CONFLICT");
  paths.add(fold(path));ids.add(file.id);
  p.nodes.push([file.id,path,file.mimeType]);
  if(file.mimeType===GOOGLE_FOLDER)p.queue.push({id:file.id,path,token:""});
  if(p.nodes.length>MAX_NODES)throw Error("DRIVE_SCOPE_LIMIT");
 }
 const next=raw.nextPageToken||"";if(next&&next===folder.token)throw Error("DRIVE_SCOPE_INCOMPLETE");
 if(next)folder.token=next;else p.queue.shift();p.pages++;
}
// Ignore changes demonstrably outside the scope, not errors or missing evidence.
// Existing subtree nodes, any child of its folders, and replacement ancestors matter.
export function scopeChangeRelevant(p:ScopeProof,change:Row){
 const id=String(change.fileId||change.file?.id||""),file=change.file;
 if(!id)return true;
 if(id===p.config.baseId||p.chain.some(x=>x.id===id)||p.nodes.some(n=>n[0]===id))return true;
 if(change.removed||file?.trashed)return false;
 if(!file||!Array.isArray(file.parents)||file.parents.some((v:unknown)=>typeof v!=="string"||!v))return true;
 const parents=new Set<string>(file.parents as string[]);
 const folders=new Set([p.chain.at(-1)?.id,...p.nodes.filter(isFolder).map(n=>n[0])]);
 if([...parents].some(x=>folders.has(x)))return true;
 return p.chain.some(x=>parents.has(x.parentId)&&fold(String(file.name||""))===fold(x.name));
}
export function assertScopeIndex(p:ScopeProof,rows:Row[]){
 if(p.queue.length||!p.chain.length||!p.pages)throw Error("DRIVE_SCOPE_INCOMPLETE");
 const files=p.nodes.filter(n=>!isFolder(n)),byPath=new Map(files.map(n=>[fold(n[1]),n])),byId=new Map(files.map(n=>[n[0],n]));
 const allPaths=new Set(p.nodes.map(n=>fold(n[1]))),found=new Set<string>();
 for(const row of rows){
  const expected=byPath.get(fold(String(row.relative_path||""))),identity=byId.get(String(row.provider_file_id||""));
  if(Number(row.is_available)!==1){if(expected||identity||allPaths.has(fold(String(row.relative_path||""))))throw Error("DRIVE_SCOPE_PATH_IDENTITY_CONFLICT");continue}
  if(!expected||expected!==identity||expected[1]!==row.relative_path||("asset_file_name" in row&&String(row.asset_file_name||"")!==expected[1].split("/").at(-1))||found.has(expected[0])||row.status!=="AVAILABLE"||!row.file_asset_id||row.asset_id!==row.file_asset_id)throw Error("DRIVE_SCOPE_INDEX_MISMATCH");
  found.add(expected[0]);
  const rest=expected[1].slice(p.config.root.length+1);
  const officialXml=(/\.xml$/i.test(expected[1])||String(row.extension||"").toUpperCase()==="XML")&&!/(?:^|\/)(?:_inceleme|_durum|_uygulama)(?:\/|$)/i.test(rest);
  if(officialXml&&Number(row.xml_links)!==1)throw Error("DRIVE_SCOPE_UNLINKED_XML");
 }
 if(found.size!==files.length)throw Error("DRIVE_SCOPE_INDEX_MISMATCH");
}
// Classification is read-only. An ambiguous path/identity never becomes a
// repair candidate. A missing XML or missing XML relation remains a blocker.
type IndexConflictCode="MULTIPLE_AT_PATH"|"MULTIPLE_FOR_IDENTITY"|"PATH_POINTS_TO_OTHER_FILE"|"INDEX_UNAVAILABLE"|"INDEX_ASSET_MISMATCH"|"INDEX_PATH_OUTSIDE_SCOPE"|"INDEX_PATH_OCCUPIED"|"INDEX_FILE_NOT_IN_PROOF";
type IndexConflict={code:IndexConflictCode;path:string|null};
const CONFLICT_DETAIL_LIMIT=10,CONFLICT_PATH_LIMIT=1024,EXACT_DIAGNOSTIC_ROOT="MUHASEBE/e-Belgeler";
export function classifyScopeIndex(p:ScopeProof,rows:Row[],includeConflictDetails=false){
 const diff:ScopeDiff={missingPdf:0,pathDiff:0,missingOther:0,conflicts:0,unlinkedXml:0};
 const candidates:ScopeCandidate[]=[], unlinkedXmlNodes:ScopeNode[]=[], conflicts:IndexConflict[]=[];
 const conflict=(code:IndexConflictCode,path:unknown)=>{
  diff.conflicts++;
  if(!includeConflictDetails||conflicts.length>=CONFLICT_DETAIL_LIMIT)return;
  const prefix=p.config.root+"/";
  const relative=typeof path==="string"&&path.startsWith(prefix)?path.slice(prefix.length):"";
  conflicts.push({code,path:relative.length<=CONFLICT_PATH_LIMIT&&!/[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(relative)&&relative.split("/").every(part)?relative:null});
 };
 const files=p.nodes.filter(n=>!isFolder(n)),pathNodes=new Map(p.nodes.map(n=>[fold(n[1]),n]));
 const byPath=new Map<string,Row[]>(),byId=new Map<string,Row[]>();
 const add=(map:Map<string,Row[]>,k:string,row:Row)=>{const found=map.get(k)||[];found.push(row);map.set(k,found)};
 for(const row of rows){add(byPath,fold(String(row.relative_path||"")),row);add(byId,String(row.provider_file_id||""),row)}
 const ids=new Set(files.map(n=>n[0]));
 for(const n of files){
  const [id,path,mime]=n,at=byPath.get(fold(path))||[],sameId=byId.get(id)||[];
  const xml=(/\.xml$/i.test(path)||mime==="application/xml"||mime==="text/xml"||String(sameId[0]?.extension||"").toUpperCase()==="XML")&&!/(?:^|\/)(?:_inceleme|_durum|_uygulama)(?:\/|$)/i.test(path.slice(p.config.root.length+1));
  if(xml&&(sameId.length!==1||Number(sameId[0]?.xml_links)!==1)){diff.unlinkedXml++;unlinkedXmlNodes.push(n);}
  if(at.length>1){conflict("MULTIPLE_AT_PATH",path);continue}
  if(sameId.length>1){conflict("MULTIPLE_FOR_IDENTITY",path);continue}
  if(at.some(x=>x.provider_file_id!==id)){conflict("PATH_POINTS_TO_OTHER_FILE",path);continue}
  if(sameId.length===1){
   const old=sameId[0]!;
   if(Number(old.is_available)!==1||old.status!=="AVAILABLE"){conflict("INDEX_UNAVAILABLE",path);continue}
   if(!old.file_asset_id||old.asset_id!==old.file_asset_id){conflict("INDEX_ASSET_MISMATCH",path);continue}
   if(old.relative_path===path&&(!("asset_file_name" in old)||String(old.asset_file_name||"")===path.split("/").at(-1)))continue;
   const other=pathNodes.get(fold(String(old.relative_path||"")));
   if(!String(old.relative_path||"").startsWith(p.config.root+"/")){conflict("INDEX_PATH_OUTSIDE_SCOPE",path);continue}
   if(other&&other[0]!==id){conflict("INDEX_PATH_OCCUPIED",path);continue}
   diff.pathDiff++;candidates.push({kind:"PATH_ONLY",node:n,oldPath:String(old.relative_path)});continue;
  }
  if(mime==="application/pdf"&&/\.pdf$/i.test(path)){diff.missingPdf++;candidates.push({kind:"PDF_INDEX",node:n})}
  else diff.missingOther++;
 }
 for(const row of rows)if(Number(row.is_available)===1&&!ids.has(String(row.provider_file_id||"")))conflict("INDEX_FILE_NOT_IN_PROOF",row.relative_path);
 candidates.sort((a,b)=>(a.kind==="PDF_INDEX"?0:1)-(b.kind==="PDF_INDEX"?0:1)||a.node[1].localeCompare(b.node[1]));
 return {diff,candidates,unlinkedXmlNodes,conflicts};
}
export async function readScopeIndexRows(db:DB,tenant:string,p:ScopeProof){
 const prefix=p.config.root+"/";
 const rows=await db.prepare("SELECT l.relative_path,l.provider_file_id,l.file_asset_id,l.is_available,a.id asset_id,a.status,a.extension,a.file_name asset_file_name, CASE WHEN UPPER(a.extension)='XML' OR LOWER(l.relative_path) LIKE '%.xml' THEN (SELECT COUNT(*) FROM file_hub_relations r JOIN accounting_documents d ON d.main_company_slug=r.main_company_slug AND d.id=r.entity_id AND d.deleted_at IS NULL AND d.xml_file_asset_id=l.file_asset_id WHERE r.main_company_slug=l.main_company_slug AND r.file_asset_id=l.file_asset_id AND r.entity_type='DOCUMENT' AND r.relation_type='XML') ELSE 0 END xml_links FROM file_hub_locations l LEFT JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.relative_path>=? AND l.relative_path<? LIMIT 24001").bind(tenant,p.config.connectionId,prefix,p.config.root+"0").all<Row>();
 if(rows.results.length>=24001)throw Error("DRIVE_SCOPE_LIMIT");
 return rows.results;
}
// Explicit diagnostic only: compare the stored Drive checkpoint with the
// current index. This does not reopen Drive or establish a new READY proof.
export async function getScopeIndexConflictDetails(db:DB,tenant:string,proofId:string,now=Date.now()){
 if(!/^[a-f0-9-]{36}$/i.test(proofId))throw Error("DRIVE_SCOPE_DIAGNOSTIC_INPUT_INVALID");
 const before=await loadScopeRecord(db,tenant);
 if(!before)throw Error("DRIVE_SCOPE_DIAGNOSTIC_STALE");
 const p=JSON.parse(before.data) as ScopeProof;
 if(p.id!==proofId||p.config.root!==EXACT_DIAGNOSTIC_ROOT||p.state!=="REVIEW_REQUIRED"||
    p.error!=="DRIVE_SCOPE_INDEX_MISMATCH"||p.queue.length||!p.chain.length||!p.pages||
    !p.diff?.conflicts||p.repair?.state==="ACTIVE"||p.retry||
    !Number.isSafeInteger(p.startedAt)||p.startedAt>now||now-p.startedAt>SCAN_TTL)throw Error("DRIVE_SCOPE_DIAGNOSTIC_STALE");
 const result=classifyScopeIndex(p,await readScopeIndexRows(db,tenant,p),true);
 const after=await loadScopeRecord(db,tenant);
 if(!after||after.data!==before.data||after.updated_at!==before.updated_at||
    (Object.keys(result.diff) as (keyof ScopeDiff)[]).some(k=>result.diff[k]!==p.diff![k]))throw Error("DRIVE_SCOPE_DIAGNOSTIC_STALE");
 return {proofId,total:result.diff.conflicts,items:result.conflicts,truncated:result.diff.conflicts>result.conflicts.length,basis:"STORED_SCOPE_CHECKPOINT" as const};
}
async function inventory(db:DB,tenant:string,p:ScopeProof){
 const rows=await readScopeIndexRows(db,tenant,p);p.diff=classifyScopeIndex(p,rows).diff;
 if(Object.values(p.diff).some(n=>n>0)){
  if(p.diff.conflicts)throw Error("DRIVE_SCOPE_INDEX_MISMATCH");
  if(p.diff.missingPdf||p.diff.pathDiff||p.diff.missingOther)throw Error("DRIVE_SCOPE_INDEX_MISMATCH");
  throw Error("DRIVE_SCOPE_UNLINKED_XML");
 }
 assertScopeIndex(p,rows);
}
export const safeScopeError=(e:unknown)=>{const message=String((e as Error)?.message||"");return /^DRIVE_SCOPE_[A-Z_]{1,55}$/.test(message)?message:"DRIVE_SCOPE_PROVIDER_UNAVAILABLE"};
export async function loadScopeRecord(db:DB,tenant:string){return db.prepare("SELECT data,updated_at FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(key(tenant),SCOPE_PROOF,tenant).first<{data:string;updated_at:string}>()}
// A compact CAS receipt avoids binding the entire old JSON inventory together
// with the new one. The legacy row is adopted using its observed D1 timestamp
// and proof identity; every later write is fenced by a fresh checkpoint UUID.
export async function replaceScopeRecord(db:DB,tenant:string,before:string|null,p:ScopeProof,legacyUpdatedAt?:string){
 const previous=before===null?null:JSON.parse(before) as ScopeProof;
 const checkpoint=crypto.randomUUID(),data=JSON.stringify({...p,checkpoint});
 if(new TextEncoder().encode(data).byteLength>MAX_BYTES)throw Error("DRIVE_SCOPE_LIMIT");
 const stamp=new Date().toISOString(),id=key(tenant);
 if(previous&&!previous.checkpoint&&legacyUpdatedAt===undefined)throw Error("DRIVE_SCOPE_CHECKPOINT_REQUIRED");
 // Preserve the full previous proof in a separate tenant-scoped row atomically.
 if(previous?.repair&&previous.id!==p.id){
  if(previous.repair.state==="ACTIVE")throw Error("DRIVE_SCOPE_REFRESH_REQUIRED");
  const guard="id=? AND scope=? AND main_company_slug=? AND json_extract(data,'$.id')=? AND COALESCE(json_extract(data,'$.checkpoint'),'')=? AND (?<>'' OR updated_at=?)";
  const args=[id,SCOPE_PROOF,tenant,previous.id,previous.checkpoint||"",previous.checkpoint||"",legacyUpdatedAt??""];
  const historyId=SCOPE_REPAIR_HISTORY+":"+tenant+":"+previous.id;
  const results=await db.batch([
   db.prepare("INSERT OR IGNORE INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) SELECT ?,?,main_company_slug,?,data,?,? FROM json_store WHERE "+guard).bind(historyId,SCOPE_REPAIR_HISTORY,historyId,stamp,stamp,...args),
   db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE "+guard+" AND EXISTS(SELECT 1 FROM json_store h WHERE h.id=? AND h.scope=? AND h.main_company_slug=? AND json_extract(h.data,'$.id')=? AND COALESCE(json_extract(h.data,'$.checkpoint'),'')=?)").bind(data,stamp,...args,historyId,SCOPE_REPAIR_HISTORY,tenant,previous.id,previous.checkpoint||"")
  ]);
  const changed=Number(results[1]?.meta.changes)===1;if(changed)p.checkpoint=checkpoint;return changed;
 }
 const q=before===null?await db.prepare("INSERT OR IGNORE INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").bind(id,SCOPE_PROOF,tenant,id,data,stamp,stamp).run():
 await db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND json_extract(data,'$.id')=? AND COALESCE(json_extract(data,'$.checkpoint'),'')=? AND (?<>'' OR updated_at=?)").bind(data,stamp,id,SCOPE_PROOF,tenant,previous!.id,previous!.checkpoint||"",previous!.checkpoint||"",legacyUpdatedAt??"").run();
 const changed=Number(q.meta.changes)===1;if(changed)p.checkpoint=checkpoint;return changed;
}
export async function expireScopeRepair(db:DB,tenant:string,now=Date.now()){
 const record=await loadScopeRecord(db,tenant);if(!record)return false;
 const p=JSON.parse(record.data) as ScopeProof;
 if(!repairExpired(p,now))return false;
 p.repair!.state="REVIEW_REQUIRED";p.repair!.error="DRIVE_SCOPE_REPAIR_EXPIRED";p.repair!.endedAt=now;delete p.repair!.retry;
 const changed=await replaceScopeRecord(db,tenant,record.data,p,record.updated_at);
 if(changed)scopeTrace(p,"REPAIR_REVIEW_REQUIRED",{code:p.repair!.error});
 return changed;
}
export function scopeFailure(e:unknown,phase:string){
 const err=e as {message?:string;name?:string;code?:string;status?:number}|null;
 const http=Number(err?.status),httpStatus=Number.isInteger(http)&&http>=100&&http<=599?http:undefined;
 const transient=err?.name==="AbortError"||err?.name==="TimeoutError"||err?.name==="TypeError"||http===429||http>=500&&http<=599;
 const code=transient?(err?.name==="AbortError"||err?.name==="TimeoutError"?"DRIVE_SCOPE_TIMEOUT":httpStatus?"DRIVE_SCOPE_HTTP_RETRY":"DRIVE_SCOPE_PROVIDER_UNAVAILABLE"):safeScopeError(e);
 return {code,transient,phase,httpStatus};
}
function scopeTrace(p:ScopeProof,phase:string,extra:Record<string,unknown>={}){
 console.info(JSON.stringify({event:"ISNET_SCOPE_STEP",proofId:p.id,requestId:p.requestId||null,phase,pages:p.pages,pending:p.queue.length,files:p.nodes.filter(n=>!isFolder(n)).length,...extra}));
}
async function advanceChanges(p:ScopeProof,source:ScopeSource){
 const raw=await source.changes(p.changeToken);
 if(!Array.isArray(raw.changes)||raw.changes.some(x=>scopeChangeRelevant(p,x)))throw Error("DRIVE_SCOPE_CHANGED");
 if(raw.nextPageToken){if(raw.nextPageToken===p.changeToken)throw Error("DRIVE_SCOPE_INCOMPLETE");p.changeToken=raw.nextPageToken;return false}
 if(!raw.newStartPageToken)throw Error("DRIVE_SCOPE_INCOMPLETE");
 p.changeToken=raw.newStartPageToken;return true;
}
// Status is a small projection. A multi-megabyte inventory is never sent
// through the D1 response just to render the control screen.
export async function getScopeProofView(db:DB,tenant:string){
 const row=await db.prepare("SELECT json_extract(data,'$.id') proofId,json_extract(data,'$.state') state,json_extract(data,'$.config.root') root,json_array_length(data,'$.nodes') nodes,(SELECT COUNT(*) FROM json_each(json_store.data,'$.nodes') WHERE json_extract(value,'$[2]')=?) folders,json_extract(data,'$.pages') pages,json_array_length(data,'$.queue') pendingFolders,json_extract(data,'$.completedAt') completedAt,json_extract(data,'$.error') error,json_extract(data,'$.diff') diff,json_extract(data,'$.requestId') requestId,json_extract(data,'$.retry') retry,json_extract(data,'$.lastProgressAt') lastProgressAt,json_extract(data,'$.startedAt') startedAt,json_extract(data,'$.repair.state') repairState,json_extract(data,'$.repair.error') repairError,json_extract(data,'$.repair.id') repairId,json_extract(data,'$.repair.authorizedAt') repairAuthorizedAt,json_extract(data,'$.repair.lastProgressAt') repairLastProgressAt,json_extract(data,'$.repair.endedAt') repairEndedAt,json_extract(data,'$.repair.remaining') repairRemaining,json_extract(data,'$.repair.retry') repairRetry FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(GOOGLE_FOLDER,key(tenant),SCOPE_PROOF,tenant).first<Row>();
 if(!row)return null;
 if(!row.proofId||!["SCANNING","READY","REVIEW_REQUIRED"].includes(row.state)||typeof row.nodes!=="number"||typeof row.pendingFolders!=="number")throw Error("DRIVE_SCOPE_STATUS_INVALID");
 const diff=row.diff?JSON.parse(row.diff):null;
 return {proofId:row.proofId,state:row.state,root:row.root,files:row.nodes-Number(row.folders),folders:Number(row.folders),pages:Number(row.pages||0),pendingFolders:row.pendingFolders,completedAt:row.completedAt||null,error:row.error||null,diff,unlinkedXml:row.state==="READY"?0:diff?.unlinkedXml??null,requestId:row.requestId||null,retry:row.retry?JSON.parse(row.retry):null,lastProgressAt:row.lastProgressAt||row.startedAt,repair:row.repairState?{id:row.repairId,state:row.repairState,error:row.repairError||null,lastProgressAt:row.repairLastProgressAt||row.repairAuthorizedAt,endedAt:row.repairEndedAt||null,remaining:row.repairRemaining??null,retry:row.repairRetry?JSON.parse(row.repairRetry):null,expired:row.repairState==="ACTIVE"&&Date.now()-Number(row.startedAt)>=SCAN_TTL}:null};
}
type BindingConfig=Omit<ScopeConfig,"baseId"|"driveId">;
const sameBinding=(a:BindingConfig,b:BindingConfig)=>a.connectionId===b.connectionId&&a.root===b.root&&a.remoteRootId===b.remoteRootId&&a.accountId===b.accountId;
const uuid=(v:unknown)=>typeof v==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
// Durable, idempotent request. No Drive request is executed in the POST.
// Active traversals are never replaced by a lost or repeated response.
export async function queueScopeVerification(db:DB,tenant:string,config:BindingConfig,input:{requestId:string;expectedProofId:string|null;restart:boolean},now=Date.now()){
 if(!uuid(input.requestId))throw Error("DRIVE_SCOPE_REQUEST_REQUIRED");
 await expireScopeRepair(db,tenant,now);
 const before=await loadScopeRecord(db,tenant),p=before?JSON.parse(before.data) as ScopeProof:null;
 if(p&&p.requestId===input.requestId)return scopeView(p);
 if(p&&p.state==="SCANNING"&&now-p.startedAt<=SCAN_TTL){
  if(!sameBinding(p.config,config))throw Error("DRIVE_SCOPE_ROOT_UNVERIFIED");
  return scopeView(p);
 }
 if(input.expectedProofId!==(p?.id??null)||p?.repair?.state==="ACTIVE")throw Error("DRIVE_SCOPE_REFRESH_REQUIRED");
 if(p&&p.state==="REVIEW_REQUIRED"&&!p.repair&&p.chain.length&&p.queue.length&&now-p.startedAt<=SCAN_TTL&&sameBinding(p.config,config)&&["DRIVE_SCOPE_TIMEOUT","DRIVE_SCOPE_HTTP_RETRY","DRIVE_SCOPE_PROVIDER_UNAVAILABLE"].includes(p.error||"")){
  p.state="SCANNING";p.requestId=input.requestId;delete p.retry;delete p.error;
  if(!await replaceScopeRecord(db,tenant,before!.data,p,before!.updated_at))return getScopeProofView(db,tenant);
  scopeTrace(p,"RESUME_COMMITTED");return scopeView(p);
 }
 if(!input.restart)throw Error("DRIVE_SCOPE_REFRESH_REQUIRED");
 const next:ScopeProof={id:crypto.randomUUID(),requestId:input.requestId,config:{...config,baseId:"",driveId:""},state:"SCANNING",startedAt:now,lastProgressAt:now,queue:[],nodes:[],chain:[],changeToken:"",pages:0};
 if(!await replaceScopeRecord(db,tenant,before?.data??null,next,before?.updated_at))return getScopeProofView(db,tenant);
 scopeTrace(next,"REQUEST_COMMITTED");return scopeView(next);
}
// A native leader may finish an already authorized traversal or renew an expired
// proof. An index/identity mismatch is never automatically waived or repaired.
export function scopeRefreshDecision(p:ScopeProof|null,now:number,archiveCompletedAt=0){
 if(!p)return "NONE";
 if(p.repair?.state==="ACTIVE")return "NONE";
 if(p.state==="SCANNING")return now-p.startedAt>SCAN_TTL?"RESTART":p.retry&&p.retry.nextAt>now?"NONE":"CONTINUE";
 if(p.state==="READY"&&(!p.completedAt||now-p.completedAt>TTL-5*60000||archiveCompletedAt>p.completedAt))return "REFRESH";
 if(p.state==="REVIEW_REQUIRED"&&!p.repair&&!p.diff&&["DRIVE_SCOPE_INDEX_MISMATCH","DRIVE_SCOPE_UNLINKED_XML"].includes(p.error||"")&&now-p.startedAt>5*60000)return "RESTART";
 if(p.state==="REVIEW_REQUIRED"&&!p.repair&&["DRIVE_SCOPE_CHANGED","DRIVE_SCOPE_INCOMPLETE"].includes(p.error||"")&&now-p.startedAt>5*60000)return "RESTART";
 return "NONE";
}
// Keep the independently established inventory when the scoped change feed
// proves nothing relevant changed. Cursor checkpoints do not extend READY.
// A single PDF can advance the existing inventory only when the trusted
// index matches its exact provider identity, path, size and SHA-256.
// This path never creates an asset, modifies an original or links an XML.
async function verifySinglePdfDelta(db:DB,tenant:string,p:ScopeProof,source:ScopeSource,change:Row){
 const fail=()=>{throw Error("DRIVE_SCOPE_DELTA_REVIEW")};
 const id=change.fileId,event=change.file;
 if(typeof id!=="string"||!id||!event||event.id!==id||change.removed||event.trashed||!source.file)return fail();
 if(p.config.root!=="MUHASEBE/e-Belgeler"||id===p.config.baseId||p.chain.some(n=>n.id===id))return fail();
 const old=p.nodes.filter(n=>n[0]===id);
 if(old.length>1||old.some(isFolder))return fail();
 const read=async()=>{
  const m=await source.file!(id);
  if(m.id!==id||m.trashed===true||m.mimeType!=="application/pdf"||!part(m.name)||!/\.pdf$/i.test(m.name)||!Array.isArray(m.parents)||m.parents.length!==1||typeof m.parents[0]!=="string"||!m.parents[0]||!Number.isSafeInteger(Number(m.size))||Number(m.size)<1||typeof m.sha256Checksum!=="string"||!/^[a-f0-9]{64}$/i.test(m.sha256Checksum)||typeof m.modifiedTime!=="string"||!m.modifiedTime)return fail();
  const parent=m.parents[0],folders=p.nodes.filter(n=>isFolder(n)&&n[0]===parent);
  if(folders.length>1)return fail();
  const dir=parent===p.chain.at(-1)?.id?p.config.root:folders[0]?.[1];
  if(!dir||!(dir===p.config.root||dir.startsWith(p.config.root+"/")))return fail();
  const path=dir+"/"+m.name;
  if(event.name!==m.name||!Array.isArray(event.parents)||event.parents.length!==1||event.parents[0]!==parent||old.some(n=>n[1]!==path||n[2]!==m.mimeType)||p.nodes.some(n=>n[0]!==id&&fold(n[1])===fold(path)))return fail();
  return {id,path,mime:m.mimeType,size:Number(m.size),sha:m.sha256Checksum.toLowerCase(),modified:m.modifiedTime,revision:String(m.headRevisionId||"")};
 };
 const m=await read();
 const rows=(await db.prepare("SELECT l.provider_file_id,l.relative_path,l.file_asset_id,l.is_available,a.id asset_id,a.status,a.mime_type,a.size_bytes,a.metadata FROM file_hub_locations l LEFT JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug WHERE l.main_company_slug=? AND l.storage_connection_id=? AND (l.provider_file_id=? OR lower(l.relative_path)=lower(?)) LIMIT 3").bind(tenant,p.config.connectionId,id,m.path).all<Row>()).results;
 const row=rows[0];let meta:Row={};try{meta=JSON.parse(String(row?.metadata||"{}"))}catch{return fail()}
 if(rows.length!==1||!row||row.provider_file_id!==id||row.relative_path!==m.path||!row.file_asset_id||row.asset_id!==row.file_asset_id||Number(row.is_available)!==1||row.status!=="AVAILABLE"||row.mime_type!==m.mime||Number(row.size_bytes)!==m.size||typeof meta?.providerSha256!=="string"||meta.providerSha256.toLowerCase()!==m.sha)return fail();
 if(JSON.stringify(await read())!==JSON.stringify(m))return fail();
 if(!old.length){if(p.nodes.length>=MAX_NODES)return fail();p.nodes.push([id,m.path,m.mime])}
 return old.length?"UPDATED":"NEW";
}
export async function refreshReadyScopeProof(db:DB,tenant:string,source:ScopeSource,clock=Date.now){
 const record=await loadScopeRecord(db,tenant);if(!record)return "UNCHANGED";
 const p=JSON.parse(record.data) as ScopeProof;
 if(p.state!=="READY"||p.repair)return "UNCHANGED";
 const started=clock(),previousToken=p.changeToken;
 // Keep the prior inventory and cursor on failure. No partial delta can
 // establish READY. Only an explicit independent verification can restart.
 const review=async(code:string)=>{
  const old=JSON.parse(record.data) as ScopeProof;old.state="REVIEW_REQUIRED";old.error=code;old.lastProgressAt=clock();
  delete old.retry;
  return await replaceScopeRecord(db,tenant,record.data,old,record.updated_at)?"REVIEW_REQUIRED":"UNCHANGED";
 };
 if(!same(p.config,source.config)||p.queue.length||!p.chain.length||!p.pages||!previousToken||!p.completedAt||p.completedAt>started)return review("DRIVE_SCOPE_DELTA_ROOT_REVIEW");
 let relevantSeen=false;
 try{
  for(let i=0;i<4&&clock()-started<4500;i++){
   const raw=await source.changes(p.changeToken);
   if(!Array.isArray(raw.changes))return review("DRIVE_SCOPE_DELTA_REVIEW");
   const relevant=raw.changes.filter(x=>scopeChangeRelevant(p,x));
   if(relevant.length){
    relevantSeen=true;
    if(relevant.length!==1||raw.nextPageToken||!raw.newStartPageToken||raw.newStartPageToken===p.changeToken)return review("DRIVE_SCOPE_DELTA_REVIEW");
    await verifySinglePdfDelta(db,tenant,p,source,relevant[0]!);
    p.changeToken=raw.newStartPageToken;
    const after=await source.changes(p.changeToken);
    if(!Array.isArray(after.changes)||after.changes.some(x=>scopeChangeRelevant(p,x))||after.nextPageToken||!after.newStartPageToken)return review("DRIVE_SCOPE_DELTA_REVIEW");
    p.changeToken=after.newStartPageToken;
    await inventory(db,tenant,p);
    // Fence in-flight admissions against the previous proof identity.
    p.id=crypto.randomUUID();p.completedAt=clock();p.lastProgressAt=p.completedAt;
    return await replaceScopeRecord(db,tenant,record.data,p,record.updated_at)?"RENEWED":"UNCHANGED";
   }
   if(raw.nextPageToken){
    if(raw.nextPageToken===p.changeToken)return review("DRIVE_SCOPE_DELTA_CURSOR_REVIEW");
    p.changeToken=raw.nextPageToken;continue;
   }
   if(!raw.newStartPageToken)return review("DRIVE_SCOPE_DELTA_CURSOR_REVIEW");
   p.changeToken=raw.newStartPageToken;
   await inventory(db,tenant,p);
   p.completedAt=clock();p.lastProgressAt=p.completedAt;
   return await replaceScopeRecord(db,tenant,record.data,p,record.updated_at)?"RENEWED":"UNCHANGED";
  }
  if(p.changeToken!==previousToken)await replaceScopeRecord(db,tenant,record.data,p,record.updated_at);
  return "PENDING";
 }catch(e){
  const code=safeScopeError(e);
  if(Number((e as {status?:number})?.status)===410)return review("DRIVE_SCOPE_DELTA_CURSOR_REVIEW");
  if(relevantSeen||["DRIVE_SCOPE_CHANGED","DRIVE_SCOPE_INDEX_MISMATCH","DRIVE_SCOPE_UNLINKED_XML","DRIVE_SCOPE_PATH_IDENTITY_CONFLICT","DRIVE_SCOPE_INCOMPLETE"].includes(code))return review("DRIVE_SCOPE_DELTA_REVIEW");
  throw e;
 }
}
export async function assertScopeSnapshotCurrent(p:ScopeProof,source:ScopeSource,clock=Date.now){
 const now=clock();
 if(!same(p.config,source.config)||p.queue.length||!p.chain.length||!p.pages||!p.changeToken||now<p.startedAt||now-p.startedAt>SCAN_TTL)throw Error("DRIVE_SCOPE_NOT_READY");
 const copy:ScopeProof=JSON.parse(JSON.stringify(p));
 for(let i=0;i<4&&clock()-now<4500;i++)if(await advanceChanges(copy,source))return;
 throw Error("DRIVE_SCOPE_INCOMPLETE");
}
export async function stepScopeProof(db:DB,tenant:string,source:ScopeSource,restart:boolean,clock=Date.now){
 let before=await loadScopeRecord(db,tenant),p=before?JSON.parse(before.data) as ScopeProof:null;
 const started=clock();
 if(p?.repair?.state==="ACTIVE"){await expireScopeRepair(db,tenant,started);return getScopeProofView(db,tenant)}
 const currentView=async()=>getScopeProofView(db,tenant);
 const pending=p&&p.state==="SCANNING"&&!p.config.baseId&&!p.pages&&!p.chain.length&&sameBinding(p.config,source.config);
 if(!p||(!same(p.config,source.config)&&!pending)||p.state!=="SCANNING"||started-p.startedAt>SCAN_TTL){
  if(!restart)return scopeView(p);
  p={id:crypto.randomUUID(),config:source.config,state:"SCANNING",startedAt:started,lastProgressAt:started,queue:[],nodes:[],chain:[],changeToken:"",pages:0};
  if(!await replaceScopeRecord(db,tenant,before?.data??null,p,before?.updated_at))return currentView();
  before={data:JSON.stringify(p),updated_at:""};
 }
 if(p.retry&&p.retry.nextAt>started)return scopeView(p);
 let phase="ROOT";
 const commit=async()=>{
  let ok:boolean;try{ok=await replaceScopeRecord(db,tenant,before?.data??null,p!,before?.updated_at)}catch(e){if(safeScopeError(e)==="DRIVE_SCOPE_LIMIT")throw e;scopeTrace(p!,"D1_CHECKPOINT_FAILED",{code:"DRIVE_SCOPE_STORAGE_UNAVAILABLE"});throw Error("DRIVE_SCOPE_STORAGE_UNAVAILABLE")}if(!ok)return false;
  before={data:JSON.stringify(p),updated_at:""};
  scopeTrace(p!,"CHECKPOINT_COMMITTED",{step:phase});
  return true;
 };
 try{
  if(!p.chain.length){
   const root=await source.resolve();
   if(!root.chain.length||!root.token||!root.chain.at(-1)?.id)throw Error("DRIVE_SCOPE_ROOT_UNVERIFIED");
   p.config=source.config;p.chain=root.chain;p.changeToken=root.token;p.queue=[{id:root.chain.at(-1)!.id,path:source.config.root,token:""}];
   p.lastProgressAt=clock();delete p.retry;delete p.error;
   if(!await commit())return currentView();
  }
  // Persist EACH successfully validated page; a timeout on the next page
  // cannot discard earlier progress. The full previous JSON is not a bind.
  phase="DRIVE_PAGE";
  for(let i=0;i<3&&p.queue.length;i++){
   if(clock()-started>3500)break;
   const folder=p.queue[0]!,next:ScopeProof=JSON.parse(JSON.stringify(p));
   addScopePage(next,await source.children(folder.id,folder.token));
   next.lastProgressAt=clock();delete next.retry;delete next.error;p=next;
   if(!await commit())return currentView();
  }
  if(!p.queue.length&&clock()-started<=6000){
   phase="DRIVE_CHANGES";
   const done=await advanceChanges(p,source);p.lastProgressAt=clock();delete p.retry;delete p.error;
   if(!await commit())return currentView();
   if(done){phase="D1_INVENTORY";await inventory(db,tenant,p);p.state="READY";p.completedAt=clock();delete p.error;if(!await commit())return currentView()}
  }
 }catch(e){
  // A storage exception is not a provider error. Do not claim that the
  // uncommitted page is durable; read the last committed cursor instead.
  if((e as Error)?.message==="DRIVE_SCOPE_STORAGE_UNAVAILABLE")throw e;
  if(phase==="D1_INVENTORY"){
   const code=safeScopeError(e);
   if(code==="DRIVE_SCOPE_PROVIDER_UNAVAILABLE"){
    scopeTrace(p,"D1_INVENTORY_FAILED",{code:"DRIVE_SCOPE_STORAGE_UNAVAILABLE"});
    throw Error("DRIVE_SCOPE_STORAGE_UNAVAILABLE");
   }
  }
  const failure=scopeFailure(e,phase);
  // Restore the last durable state if a page or checkpoint write failed.
  const durable=await loadScopeRecord(db,tenant);
  if(durable&&durable.data!==before?.data)return currentView();
  if(durable&&phase!=="D1_INVENTORY")p=JSON.parse(durable.data) as ScopeProof;
  const attempts=(p.retry?.attempts||0)+1;
  if(failure.transient&&attempts<=4){
   p.retry={attempts,nextAt:clock()+Math.min(120000,10000*2**(attempts-1)),phase,code:failure.code,...(failure.httpStatus?{httpStatus:failure.httpStatus}:{})};
   p.error=failure.code;p.state="SCANNING";
  }else{p.state="REVIEW_REQUIRED";p.error=failure.code;delete p.retry}
  scopeTrace(p,"STEP_FAILED",{...failure,attempts});
  if(!await replaceScopeRecord(db,tenant,durable?.data??before?.data??null,p,durable?.updated_at??before?.updated_at))return currentView();
 }
 return scopeView(p);
}
// In the SAME SQL statement as archive admission, fence the proof against
// concurrent restart/invalidation, including the healthy-legacy/no-proof race.
export const SCOPE_QUEUE_SQL="((? IS NULL AND NOT EXISTS(SELECT 1 FROM json_store q WHERE q.id=? AND q.scope=? AND q.main_company_slug=?)) OR EXISTS(SELECT 1 FROM json_store q WHERE q.id=? AND q.scope=? AND q.main_company_slug=? AND json_extract(q.data,\'$.id\')=? AND json_extract(q.data,\'$.state\')=\'READY\' AND json_array_length(q.data,\'$.queue\')=0 AND COALESCE(json_extract(q.data,\'$.diff.unlinkedXml\'),0)=0 AND json_extract(q.data,\'$.config.connectionId\')=? AND json_extract(q.data,\'$.config.root\')=? AND CAST(json_extract(q.data,\'$.completedAt\') AS INTEGER) BETWEEN ? AND ?))";
export const scopeQueueArgs=(tenant:string,proofId:string|null,binding:{connectionId:string;root:string},now:number)=>[proofId,key(tenant),SCOPE_PROOF,tenant,key(tenant),SCOPE_PROOF,tenant,proofId,binding.connectionId,binding.root,now-TTL,now];
export async function requireScopeProof(db:DB,tenant:string,source:ScopeSource,globalReady:boolean,clock=Date.now):Promise<string|null>{
 const row=await loadScopeRecord(db,tenant);
 if(!row){if(globalReady)return null;throw Error("DRIVE_INDEX_NOT_READY")}
 const p=JSON.parse(row.data) as ScopeProof;
 if(!same(p.config,source.config)||p.state!=="READY"||p.queue.length||!p.completedAt||clock()-p.completedAt>TTL||clock()<p.completedAt)throw Error("DRIVE_SCOPE_NOT_READY");
 try{
  await inventory(db,tenant,p);
  const started=clock();for(let i=0;i<4&&clock()-started<5000;i++)if(await advanceChanges(p,source))return p.id;
  throw Error("DRIVE_SCOPE_INCOMPLETE");
 }catch(e){
  const code=safeScopeError(e);
  // An admission can observe a single new file before the maintenance tick.
  // Reuse the exact same bounded delta proof, never bypass the SQL READY fence.
  if(source.file&&["DRIVE_SCOPE_CHANGED","DRIVE_SCOPE_INDEX_MISMATCH"].includes(code)){
   const result=await refreshReadyScopeProof(db,tenant,source,clock);
   if(result==="RENEWED"){
    const current=await loadScopeRecord(db,tenant),next=current?JSON.parse(current.data) as ScopeProof:null;
    if(next&&same(next.config,source.config)&&next.state==="READY"&&!next.queue.length&&next.completedAt&&clock()-next.completedAt<=TTL&&clock()>=next.completedAt)return next.id;
    throw Error("DRIVE_SCOPE_NOT_READY");
   }
   // A concurrent winner or partial cursor must not be treated as admission.
   if(result==="UNCHANGED"||result==="PENDING")throw Error("DRIVE_SCOPE_NOT_READY");
  }
  p.state="REVIEW_REQUIRED";p.error=code;await replaceScopeRecord(db,tenant,row.data,p,row.updated_at).catch(()=>false);throw Error(code);
 }
}

// Independent, read-only inventory proof of exactly the server-owned e-Belge root.
// The shared File Hub cursor, global error, provider files and relations are untouched.
type DB=Cloudflare.Env["DB"];
type Row=Record<string,any>;
export const SCOPE_PROOF="ISNET_EBELGE_ROOT_PROOF_V1";
const TTL=30*60*1000,SCAN_TTL=2*60*60*1000,MAX_NODES=12000,MAX_BYTES=1500000;
export const GOOGLE_FOLDER="application/vnd.google-apps.folder";
export type ScopeConfig={connectionId:string;root:string;remoteRootId:string;accountId:string;baseId:string;driveId:string};
type Node=[id:string,path:string,mime:string];
type Folder={id:string;path:string;token:string};
type Chain={id:string;parentId:string;name:string};
export type ScopeProof={id:string;config:ScopeConfig;state:"SCANNING"|"READY"|"REVIEW_REQUIRED";startedAt:number;completedAt?:number;queue:Folder[];nodes:Node[];chain:Chain[];changeToken:string;pages:number;error?:string};
export type ScopeSource={config:ScopeConfig;resolve:()=>Promise<{chain:Chain[];token:string}>;children:(id:string,token:string)=>Promise<{files:Row[];nextPageToken?:string;incompleteSearch?:boolean}>;changes:(token:string)=>Promise<{changes:Row[];nextPageToken?:string;newStartPageToken?:string}>};
const key=(tenant:string)=>SCOPE_PROOF+":"+tenant;
const fold=(s:string)=>s.normalize("NFC").toLocaleLowerCase("en-US");
const part=(s:unknown):s is string=>typeof s==="string"&&s.length>0&&s.length<=250&&s===s.trim()&&!/[\\/\x00-\x1f]/.test(s)&&s!=="."&&s!=="..";
const same=(a:ScopeConfig,b:ScopeConfig)=>a.connectionId===b.connectionId&&a.root===b.root&&a.remoteRootId===b.remoteRootId&&a.accountId===b.accountId&&a.baseId===b.baseId&&a.driveId===b.driveId;
const isFolder=(n:Node)=>n[2]===GOOGLE_FOLDER;
export const scopeView=(p:ScopeProof|null)=>p?{state:p.state,root:p.config.root,files:p.nodes.filter(n=>!isFolder(n)).length,folders:p.nodes.filter(isFolder).length,pages:p.pages,pendingFolders:p.queue.length,completedAt:p.completedAt||null,error:p.error||null,unlinkedXml:p.state==="READY"?0:null}:null;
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
  if(!expected||expected!==identity||expected[1]!==row.relative_path||found.has(expected[0])||row.status!=="AVAILABLE"||!row.file_asset_id||row.asset_id!==row.file_asset_id)throw Error("DRIVE_SCOPE_INDEX_MISMATCH");
  found.add(expected[0]);
  const rest=expected[1].slice(p.config.root.length+1);
  const officialXml=(/\.xml$/i.test(expected[1])||String(row.extension||"").toUpperCase()==="XML")&&!/(?:^|\/)(?:_inceleme|_durum|_uygulama)(?:\/|$)/i.test(rest);
  if(officialXml&&Number(row.xml_links)!==1)throw Error("DRIVE_SCOPE_UNLINKED_XML");
 }
 if(found.size!==files.length)throw Error("DRIVE_SCOPE_INDEX_MISMATCH");
}
async function inventory(db:DB,tenant:string,p:ScopeProof){
 const prefix=p.config.root+"/";
 const rows=await db.prepare("SELECT l.relative_path,l.provider_file_id,l.file_asset_id,l.is_available,a.id asset_id,a.status,a.extension, CASE WHEN UPPER(a.extension)='XML' OR LOWER(l.relative_path) LIKE '%.xml' THEN (SELECT COUNT(*) FROM file_hub_relations r JOIN accounting_documents d ON d.main_company_slug=r.main_company_slug AND d.id=r.entity_id AND d.deleted_at IS NULL AND d.xml_file_asset_id=l.file_asset_id WHERE r.main_company_slug=l.main_company_slug AND r.file_asset_id=l.file_asset_id AND r.entity_type='DOCUMENT' AND r.relation_type='XML') ELSE 0 END xml_links FROM file_hub_locations l LEFT JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug WHERE l.main_company_slug=? AND l.storage_connection_id=? AND substr(l.relative_path,1,?)=? LIMIT 24001").bind(tenant,p.config.connectionId,prefix.length,prefix).all<Row>();
 if(rows.results.length>=24001)throw Error("DRIVE_SCOPE_LIMIT");
 assertScopeIndex(p,rows.results);
}
const safeError=(e:unknown)=>{const message=String((e as Error)?.message||"");return /^DRIVE_SCOPE_[A-Z_]{1,55}$/.test(message)?message:"DRIVE_SCOPE_PROVIDER_UNAVAILABLE"};
async function load(db:DB,tenant:string){return db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(key(tenant),SCOPE_PROOF,tenant).first<{data:string}>()}
async function replace(db:DB,tenant:string,before:string|null,p:ScopeProof){
 const data=JSON.stringify(p);if(new TextEncoder().encode(data).byteLength>MAX_BYTES)throw Error("DRIVE_SCOPE_LIMIT");
 const stamp=new Date().toISOString(),id=key(tenant);
 const q=before===null?await db.prepare("INSERT OR IGNORE INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").bind(id,SCOPE_PROOF,tenant,id,data,stamp,stamp).run():
 await db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?").bind(data,stamp,id,SCOPE_PROOF,tenant,before).run();
 return Number(q.meta.changes)===1;
}
async function advanceChanges(p:ScopeProof,source:ScopeSource){
 const raw=await source.changes(p.changeToken);
 if(!Array.isArray(raw.changes)||raw.changes.some(x=>scopeChangeRelevant(p,x)))throw Error("DRIVE_SCOPE_CHANGED");
 if(raw.nextPageToken){if(raw.nextPageToken===p.changeToken)throw Error("DRIVE_SCOPE_INCOMPLETE");p.changeToken=raw.nextPageToken;return false}
 if(!raw.newStartPageToken)throw Error("DRIVE_SCOPE_INCOMPLETE");
 p.changeToken=raw.newStartPageToken;return true;
}
export async function stepScopeProof(db:DB,tenant:string,source:ScopeSource,restart:boolean,clock=Date.now){
 let before=await load(db,tenant),p=before?JSON.parse(before.data) as ScopeProof:null;
 const started=clock();
 const currentView=async()=>{const row=await load(db,tenant);return scopeView(row?JSON.parse(row.data):null)};
 if(!p||!same(p.config,source.config)||p.state!=="SCANNING"||started-p.startedAt>SCAN_TTL){
  if(!restart)return scopeView(p);
  p={id:crypto.randomUUID(),config:source.config,state:"SCANNING",startedAt:started,queue:[],nodes:[],chain:[],changeToken:"",pages:0};
  // Invalidate any earlier proof BEFORE starting provider work, even if it fails.
  if(!await replace(db,tenant,before?.data??null,p))return currentView();
  before={data:JSON.stringify(p)};
 }
 try{
  if(!p.chain.length){
   const root=await source.resolve();
   if(!root.chain.length||!root.token||!root.chain.at(-1)?.id)throw Error("DRIVE_SCOPE_ROOT_UNVERIFIED");
   p.chain=root.chain;p.changeToken=root.token;p.queue=[{id:root.chain.at(-1)!.id,path:source.config.root,token:""}];
  }
  for(let i=0;i<6&&p.queue.length;i++){
   if(clock()-started>3500)break;
   const folder=p.queue[0]!;addScopePage(p,await source.children(folder.id,folder.token));
  }
  if(!p.queue.length&&clock()-started<=6000){
   // All pages complete; the provider change feed must confirm the snapshot.
   if(await advanceChanges(p,source)){
    await inventory(db,tenant,p);p.state="READY";p.completedAt=clock();delete p.error;
   }
  }
  if(new TextEncoder().encode(JSON.stringify(p)).byteLength>MAX_BYTES)throw Error("DRIVE_SCOPE_LIMIT");
 }catch(e){p.state="REVIEW_REQUIRED";p.error=safeError(e);if(p.error==="DRIVE_SCOPE_LIMIT"){p.nodes=[];p.queue=[]}}
 if(!await replace(db,tenant,before?.data??null,p))return currentView();
 return scopeView(p);
}
// In the SAME SQL statement as archive admission, fence the proof against
// concurrent restart/invalidation, including the healthy-legacy/no-proof race.
export const SCOPE_QUEUE_SQL="((? IS NULL AND NOT EXISTS(SELECT 1 FROM json_store q WHERE q.id=? AND q.scope=? AND q.main_company_slug=?)) OR EXISTS(SELECT 1 FROM json_store q WHERE q.id=? AND q.scope=? AND q.main_company_slug=? AND json_extract(q.data,\'$.id\')=? AND json_extract(q.data,\'$.state\')=\'READY\' AND json_extract(q.data,\'$.config.connectionId\')=? AND json_extract(q.data,\'$.config.root\')=? AND CAST(json_extract(q.data,\'$.completedAt\') AS INTEGER) BETWEEN ? AND ?))";
export const scopeQueueArgs=(tenant:string,proofId:string|null,binding:{connectionId:string;root:string},now:number)=>[proofId,key(tenant),SCOPE_PROOF,tenant,key(tenant),SCOPE_PROOF,tenant,proofId,binding.connectionId,binding.root,now-TTL,now];
export async function requireScopeProof(db:DB,tenant:string,source:ScopeSource,globalReady:boolean,clock=Date.now):Promise<string|null>{
 const row=await load(db,tenant);
 if(!row){if(globalReady)return null;throw Error("DRIVE_INDEX_NOT_READY")}
 const p=JSON.parse(row.data) as ScopeProof;
 if(!same(p.config,source.config)||p.state!=="READY"||p.queue.length||!p.completedAt||clock()-p.completedAt>TTL||clock()<p.completedAt)throw Error("DRIVE_SCOPE_NOT_READY");
 try{
  await inventory(db,tenant,p);
  const started=clock();for(let i=0;i<4&&clock()-started<5000;i++)if(await advanceChanges(p,source))return p.id;
  throw Error("DRIVE_SCOPE_INCOMPLETE");
 }catch(e){
  const code=safeError(e);p.state="REVIEW_REQUIRED";p.error=code;await replace(db,tenant,row.data,p).catch(()=>false);throw Error(code);
 }
}

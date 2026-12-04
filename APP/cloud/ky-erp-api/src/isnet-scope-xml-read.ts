import {getScopeProofView,SCOPE_PROOF} from "./isnet-archive-scope.ts";
import type {XmlSelection,XmlDriveEvidence} from "./isnet-scope-xml-link.ts";

type DB=Cloudflare.Env["DB"];
type Stage="SCOPE_CANDIDATE"|"DRIVE_ORIGINAL"|"ERP_STAGING";
type Verified={documentNo:string;sha256:string;sizeBytes:number;proofDigest:string};
type Job={id:string;actor:string;proofId:string;stage:Stage;state:"QUEUED"|"RUNNING"|"VERIFIED"|"REVIEW_REQUIRED";createdAt:number;
 attempts:number;leaseUntil?:number;selection?:XmlSelection;drive?:XmlDriveEvidence;result?:Verified;code?:string};
export type XmlReadSteps={
 beforeStage?:()=>Promise<void>;
 select:(proofId:string)=>Promise<XmlSelection>;
 drive:(proofId:string,sel:XmlSelection)=>Promise<XmlDriveEvidence>;
 finish:(proofId:string,sel:XmlSelection,drive:XmlDriveEvidence)=>Promise<Verified>;
};
const SC="ISNET_SCOPE_XML_READ_V1";
export const isInternalScopeXmlRead=(scope:string)=>scope.trim().toUpperCase()===SC;
const TTL=8*60_000, LEASE=35_000, MAX_ATTEMPTS=3;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const key=(tenant:string)=>SC+":"+tenant;
const stages=["SCOPE_CANDIDATE","DRIVE_ORIGINAL","ERP_STAGING"];
const busy=(q:Job)=>q.state==="QUEUED"||q.state==="RUNNING";
const terminal=new Set([
 "ISNET_ADAPTER_INACTIVE",
 "ISNET_XML_SCOPE_NOT_READY","ISNET_XML_UNSUPPORTED_SOURCE","ISNET_XML_UNSUPPORTED_DOCUMENT","ISNET_XML_BYTES_MISMATCH",
 "ISNET_XML_STAGING_UNAVAILABLE","ISNET_XML_UBL_IDENTITY","ISNET_XML_PROOF_CHANGED","ISNET_XML_CONFLICT","ISNET_XML_SOURCE_CHANGED",
 "DRIVE_SCOPE_NOT_READY","DRIVE_SCOPE_CHANGED","DRIVE_SCOPE_INCOMPLETE","DRIVE_SCOPE_REPAIR_METADATA_MISMATCH","DRIVE_SCOPE_REPAIR_EXISTING_CONFLICT",
 "UBL_IDENTITY_INVALID","UBL_TENANT_MISMATCH","UBL_KIND_MISMATCH",
]);
const isScoped=(x:unknown):x is XmlDriveEvidence=>{
 const a=x as XmlDriveEvidence;
 return !!a&&uuid.test(a.ettn)&&typeof a.first?.name==="string"&&typeof a.first?.path==="string"
  &&a.first.path.startsWith("MUHASEBE/e-Belgeler/")&&a.first.name.length<=255&&a.first.path.length<=1000
  &&!/[\u0000-\u001f\u007f]/.test(a.first.path+" "+a.first.name);
};
function view(q:Job){
 return {id:q.id,proofId:q.proofId,state:q.state,stage:q.stage,...(q.code?{code:q.code}:{}),
  ...(q.result?{result:q.result}:{}),
  ...(q.state==="REVIEW_REQUIRED"&&isScoped(q.drive)?{candidate:{name:q.drive.first.name,path:q.drive.first.path,ettn:q.drive.ettn}}:{})};
}
async function read(db:DB,tenant:string){
 const r=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(key(tenant),SC,tenant).first<{data:string}>();
 if(!r)return null;
 const q=JSON.parse(r.data) as Job;
 if(!uuid.test(q.id)||!uuid.test(q.proofId)||!q.actor||!stages.includes(q.stage))throw Error("ISNET_XML_READ_STATE_INVALID");
 return {raw:r.data,q};
}
async function cas(db:DB,tenant:string,before:string|null,q:Job){
 const now=new Date().toISOString(),data=JSON.stringify(q);
 const result=before===null?
  await db.prepare("INSERT OR IGNORE INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").bind(key(tenant),SC,tenant,"xml-read",data,now,now).run():
  await db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?").bind(data,now,key(tenant),SC,tenant,before).run();
 return Number(result.meta.changes)===1;
}
export async function queueScopeXmlRead(db:DB,tenant:string,actor:string,proofId:string,requestId:string,now=Date.now()){
 if(!uuid.test(proofId)||!uuid.test(requestId))throw Error("ISNET_XML_INPUT_INVALID");
 for(let attempt=0;attempt<3;attempt++){
  const old=await read(db,tenant);
  if(old&&old.q.createdAt+TTL>now){
   if(old.q.actor===actor&&old.q.proofId===proofId&&(old.q.id===requestId||busy(old.q)))return view(old.q);
   if(busy(old.q))throw Error("ISNET_XML_READ_BUSY");
  }
  const proof=await getScopeProofView(db,tenant);
  if(!proof||proof.proofId!==proofId||proof.state!=="REVIEW_REQUIRED"||proof.root!=="MUHASEBE/e-Belgeler"
    ||proof.error!=="DRIVE_SCOPE_UNLINKED_XML"||proof.repair?.state==="ACTIVE"||proof.pendingFolders!==0
    ||proof.diff?.unlinkedXml!==1||proof.diff.missingPdf||proof.diff.pathDiff||proof.diff.missingOther||proof.diff.conflicts)throw Error("ISNET_XML_SCOPE_NOT_READY");
  const q:Job={id:requestId,actor,proofId,createdAt:now,state:"QUEUED",stage:"SCOPE_CANDIDATE",attempts:0};
  if(await cas(db,tenant,old?.raw??null,q))return view(q);
 }
 throw Error("ISNET_XML_READ_BUSY");
}
export async function getScopeXmlRead(db:DB,tenant:string,actor:string,proofId:string,now=Date.now()){
 if(!uuid.test(proofId))throw Error("ISNET_XML_INPUT_INVALID");
 const rec=await read(db,tenant);
 if(!rec||rec.q.actor!==actor||rec.q.proofId!==proofId)return null;
 const q=rec.q;
 if(q.createdAt+TTL<=now)return view({...q,state:"REVIEW_REQUIRED",code:"ISNET_XML_READ_EXPIRED",drive:undefined,result:undefined});
 if(q.state==="VERIFIED"||q.state==="REVIEW_REQUIRED"&&q.drive){
  const current=await db.prepare("SELECT updated_at,json_extract(data,'$.id') proof_id FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(SCOPE_PROOF+":"+tenant,SCOPE_PROOF,tenant).first<{updated_at:string;proof_id:string}>();
  if(current?.proof_id!==q.proofId||current.updated_at!==q.selection?.at)return view({...q,state:"REVIEW_REQUIRED",code:"ISNET_XML_PROOF_CHANGED",drive:undefined,result:undefined});
 }

 return view(q);
}

// A bounded stage per poll. Losing a Worker invocation leaves a leased
// read-only stage recoverable; no stage can write the document or the files.
export async function stepScopeXmlRead(db:DB,tenant:string,actor:string,id:string,steps:XmlReadSteps,now=Date.now()){
 const old=await read(db,tenant);
 if(!old||old.q.id!==id||old.q.actor!==actor||!busy(old.q)||old.q.createdAt+TTL<=now||(old.q.leaseUntil??0)>now)return;
 if(old.q.attempts>=MAX_ATTEMPTS){await cas(db,tenant,old.raw,{...old.q,state:"REVIEW_REQUIRED",code:"ISNET_XML_READ_TIMEOUT"});return}
 const q:Job={...old.q,state:"RUNNING",attempts:old.q.attempts+1,leaseUntil:now+LEASE};
 if(!await cas(db,tenant,old.raw,q))return;
 const next:Job={...q,state:"QUEUED",attempts:0,leaseUntil:undefined,code:undefined};
 try{
  await steps.beforeStage?.();
  if(q.stage==="SCOPE_CANDIDATE"){next.selection=await steps.select(q.proofId);next.stage="DRIVE_ORIGINAL"}
  else if(q.stage==="DRIVE_ORIGINAL"&&q.selection){next.drive=await steps.drive(q.proofId,q.selection);next.stage="ERP_STAGING"}
  else if(q.stage==="ERP_STAGING"&&q.selection&&q.drive){next.result=await steps.finish(q.proofId,q.selection,q.drive);next.state="VERIFIED"}
  else throw Error("ISNET_XML_PROOF_CHANGED");
 }catch(e){
  const raw=String((e as Error)?.message||"");
  const code=terminal.has(raw)?raw:"ISNET_XML_READ_UNAVAILABLE";
  next.code=code;next.attempts=q.attempts;
  if(terminal.has(raw)||q.attempts>=MAX_ATTEMPTS)next.state="REVIEW_REQUIRED";
 }
 if(q.createdAt+TTL>Date.now())await cas(db,tenant,JSON.stringify(q),next);
}

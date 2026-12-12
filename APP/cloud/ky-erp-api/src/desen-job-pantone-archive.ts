// A durable operation receipt in the existing json_store, not an image index.
import {previewDigest} from "./file-hub-preview-revision.ts";
import {revisionStatus,type Row} from "./desen-print-jobs-core.ts";
export const PANTONE_RECEIPT_SCOPE="DESEN_JOB_PANTONE_RECEIPT";
const text=(v:unknown)=>String(v??"").trim();
const fail=(code:string)=>Object.assign(Error(code),{code,status:409});
export function pantoneArchiveFileName(modelName:string,modelId:string,jobId:string,type:string,revision:number){
 if(!/^[A-Za-z0-9_-]{8,80}$/.test(modelId)||!/^desen-job:[a-f0-9]{64}$/.test(jobId)||!["EMP","DTF"].includes(type)||!Number.isSafeInteger(revision)||revision<1||revision>1000)throw fail("PANTONE_IDENTITY_INVALID");
 const name=modelName.normalize("NFC").replace(/[\\/:*?"<>|\x00-\x1f]+/g," ").replace(/\s+/g," ").replace(/^\.+/,"").trim().slice(0,28)||modelId.slice(0,28);
 // Full job digest, not a mutable display name alone. Never matches a raw MODEL.jpg cover.
 return name+" "+type+" R"+revision+" "+jobId.slice(10)+" PANTONE ONIZLEME.jpg";
}
export function pantoneRootPath(path:unknown){
 const raw=text(path).replace(/\\/g,"/").replace(/^\/+|\/+$/g,""),parts=raw.split("/");
 if(!raw||parts.length>12||parts.some(p=>!p||p==="."||p===".."||/[\x00-\x1f]/.test(p))||parts.at(-1)?.toLocaleLowerCase("tr-TR")!=="görseller")throw fail("PANTONE_GORSELLER_BINDING_REQUIRED");
 return raw;
}
export function jpegCanvasSize(bytes:Uint8Array){
 if(bytes.length<20||bytes.length>8*1024*1024||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)return null;
 let i=2;
 while(i+4<bytes.length){
  if(bytes[i++]!==255)return null;
  while(bytes[i]===255)i++;
  const marker=bytes[i++];
  if(marker===218||marker===217)return null;
  if(marker>=208&&marker<=215)continue;
  const size=(bytes[i]<<8)|bytes[i+1];if(size<2||i+size>bytes.length)return null;
  if([192,193,194,195].includes(marker)){
   if(size<8)return null;
   return {height:(bytes[i+3]<<8)|bytes[i+4],width:(bytes[i+5]<<8)|bytes[i+6]};
  }
  i+=size;
 }
 return null;
}
export async function preparePantoneArchive(slug:string,model:Row,revision:Row,options:Row[],binding:Row,bytes:Uint8Array){
 if(revision.modelId!==model.id||revision.companyId!==text(model.company_id||model.customer_id)||revision.withdrawn||revisionStatus(revision,options)==="SOURCE_CHANGED_REVIEW"||!revision.evidence?.some((e:Row)=>e.kind==="JPEG"&&e.mime==="image/jpeg"))throw fail("PANTONE_SOURCE_CHANGED");
 const dims=jpegCanvasSize(bytes),expectedHeight=1500+Math.max(1,Math.ceil((revision.pantone?.codes||[]).length/3))*130;
 if(dims?.width!==1800||dims.height!==expectedHeight)throw fail("PANTONE_JPEG_DIMENSIONS_INVALID");
 const fileName=pantoneArchiveFileName(text(model.model_name),model.id,revision.jobId,revision.fields.type,revision.revision);
 const rootPath=pantoneRootPath(binding.rootPath);
 if(!text(binding.connectionId))throw fail("PANTONE_GORSELLER_BINDING_REQUIRED");
 return {id:"desen-pantone:"+revision.jobId+":"+revision.revision,slug,modelId:model.id,jobId:revision.jobId,revision:revision.revision,printType:revision.fields.type,
  fileName,rootPath,connectionId:binding.connectionId,sha256:await previewDigest(bytes),size:bytes.length,
  sourceHashes:(revision.evidence||[]).map((e:Row)=>({kind:e.kind,assetId:e.assetId,sha256:e.sha256})),pantoneStatus:revision.pantone?.status||"PENDING"};
}
export async function executePantoneArchive(db:D1Database,input:Row,perform:()=>Promise<Row>){
 const now=new Date().toISOString(),claim={...input,status:"CLAIMED",at:now},serialized=JSON.stringify(claim);
 const inserted=await db.prepare("INSERT OR IGNORE INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").bind(input.id,PANTONE_RECEIPT_SCOPE,input.slug,input.id,serialized,now,now).run();
 if(Number(inserted.meta.changes||0)!==1){
  const old=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(input.id,PANTONE_RECEIPT_SCOPE,input.slug).first<Row>();
  const prior=JSON.parse(old?.data||"{}");
  if(prior.status==="VERIFIED"&&prior.modelId===input.modelId&&prior.jobId===input.jobId&&prior.revision===input.revision&&prior.sha256===input.sha256&&prior.assetId)return prior;
  // No blind replay after a crash, lost result, concurrent claim or different rendering.
  throw fail("PANTONE_ARCHIVE_REVIEW_REQUIRED");
 }
 const update=async(value:Row)=>{
  const result=await db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?").bind(JSON.stringify(value),new Date().toISOString(),input.id,PANTONE_RECEIPT_SCOPE,input.slug,serialized).run();
  if(Number(result.meta.changes||0)!==1)throw fail("PANTONE_RECEIPT_CHANGED");
 };
 try{
  const verified=await perform();
  if(!verified.assetId||verified.sha256!==input.sha256||verified.size!==input.size)throw fail("PANTONE_ARCHIVE_READBACK_FAILED");
  const complete={...claim,status:"VERIFIED",assetId:verified.assetId,verifiedAt:new Date().toISOString()};
  await update(complete);
  const row=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(input.id,PANTONE_RECEIPT_SCOPE,input.slug).first<Row>();
  if(row?.data!==JSON.stringify(complete))throw fail("PANTONE_RECEIPT_READBACK_FAILED");
  return complete;
 }catch(e){
  await update({...claim,status:"REVIEW",reason:"ARCHIVE_RESULT_UNVERIFIED"}).catch(()=>{});
  throw e;
 }
}
export function publicPantoneArchive(row:Row){
 return {status:row.status,fileName:row.fileName,sha256:row.sha256,assetId:row.status==="VERIFIED"?row.assetId:"",verifiedAt:row.verifiedAt||null};
}

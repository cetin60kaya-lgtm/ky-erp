import type {Context,Hono} from "hono";
import {originalPresentSql} from "./e-belge-document-integrity.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Actor={tenant:string;userId:string;role:string};
type Authorize=(c:Context<Env>,method:string,body?:Record<string,any>)=>Promise<Actor|null>;
type DB=Cloudflare.Env["DB"];
type Row=Record<string,any>;
const SCOPE="EBELGE_INCOMING_DISPATCH_APPROVAL_V1";
const validId=(x:unknown):x is string=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const validVersion=(x:unknown):x is string=>typeof x==="string"&&x.length>0&&x.length<=80;
const key=(tenant:string,id:string)=>SCOPE+":"+tenant+":"+id;
const eligibility="d.direction='INCOMING' AND UPPER(d.document_type) IN ('GELEN_IRSALIYE','INCOMING_DISPATCH','INCOMING_DESPATCH') AND d.deleted_at IS NULL AND COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL'";
const ready="d.status IN ('INGESTED','REVIEW_REQUIRED','READY_FOR_APPROVAL','APPROVED','POSTED') AND COALESCE(json_extract(CASE WHEN json_valid(d.raw_metadata) THEN d.raw_metadata ELSE '{}' END,'$.ublVerified'),0)=1 AND "+originalPresentSql("XML");
function state(row:Row|undefined){
 if(!row)return {state:"NOT_FOUND"};
 if(row.receipt!=null){
  try{
   const r=JSON.parse(row.receipt);
   if(r.documentId!==row.id||r.version!==row.updated_at||r.tenant!==row.main_company_slug||r.state!=="APPROVED_INTERNAL"||!r.approvedAt||!r.approvedBy||!row.ready)return {state:"REVIEW_REQUIRED",version:row.updated_at};
   return {state:"APPROVED_INTERNAL",version:row.updated_at,approvedAt:r.approvedAt};
  }catch{return {state:"REVIEW_REQUIRED",version:row.updated_at}}
 }
 return {state:row.ready&&validVersion(row.updated_at)?"PENDING":"REVIEW_REQUIRED",version:row.updated_at};
}
async function documents(db:DB,tenant:string,ids:string[]){
 if(!ids.length)return new Map<string,Row>();
 const rows=(await db.prepare("SELECT d.id,d.main_company_slug,d.updated_at,CASE WHEN "+ready+" THEN 1 ELSE 0 END ready,j.data receipt FROM accounting_documents d LEFT JOIN json_store j ON j.id=?||d.id AND j.scope=? AND j.main_company_slug=d.main_company_slug AND j.file_name=d.id WHERE d.main_company_slug=? AND "+eligibility+" AND d.id IN ("+ids.map(()=>"?").join(",")+")").bind(SCOPE+":"+tenant+":",SCOPE,tenant,...ids).all<Row>()).results;
 return new Map(rows.map(r=>[r.id,r]));
}
export async function incomingDispatchApprovalStatus(db:DB,tenant:string,ids:string[]){
 const rows=await documents(db,tenant,ids);
 return Object.fromEntries(ids.map(id=>[id,state(rows.get(id))]));
}
export async function approveIncomingDispatches(db:DB,actor:Actor,items:{id:string;version:string}[]){
 const results:Row[]=[];
 for(const item of items){
  try{
   const before=(await documents(db,actor.tenant,[item.id])).get(item.id);
   const old=state(before);
   if(!before){results.push({id:item.id,state:"NOT_FOUND"});continue;}
   if(before.updated_at!==item.version||!before.ready||old.state==="REVIEW_REQUIRED"){results.push({id:item.id,state:"REVIEW_REQUIRED"});continue;}
   if(old.state==="APPROVED_INTERNAL"){results.push({id:item.id,...old,replayed:true});continue;}
   const now=new Date().toISOString(),receipt={state:"APPROVED_INTERNAL",tenant:actor.tenant,documentId:item.id,version:item.version,approvedBy:actor.userId,approvedAt:now};
   const inserted=await db.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM accounting_documents d WHERE d.main_company_slug=? AND d.id=? AND d.updated_at=? AND "+eligibility+" AND "+ready+") ON CONFLICT(id) DO NOTHING").bind(key(actor.tenant,item.id),SCOPE,actor.tenant,item.id,JSON.stringify(receipt),now,now,actor.tenant,item.id,item.version).run();
   const after=state((await documents(db,actor.tenant,[item.id])).get(item.id));
   if(after.state!=="APPROVED_INTERNAL"||after.version!==item.version){results.push({id:item.id,state:"REVIEW_REQUIRED"});continue;}
   results.push({id:item.id,...after,replayed:inserted.meta.changes!==1});
  }catch{results.push({id:item.id,state:"UNCERTAIN"});} // No automatic retry. Other selected items are independent.
 }
 return results;
}
export function registerIncomingDispatchApprovalRoutes(app:Hono<Env>,authorize:Authorize){
 const path="/api/e-belge/incoming-dispatches/approve";
 const fail=(code:string,message:string)=>({ok:false,error:{code,message}});
 app.get(path,async c=>{
  const actor=await authorize(c,"GET");if(!actor)return c.json(fail("FORBIDDEN","Firma yetkisi doğrulanamadı."),403);
  const ids=String(c.req.query("ids")||"").split(",");
  if(ids.length>50||ids.some(id=>!validId(id))||new Set(ids).size!==ids.length)return c.json(fail("INVALID_SELECTION","Belge seçimi geçersiz."),400);
  const approver=await authorize(c,"POST");
  c.header("Cache-Control","private, no-store");
  try{return c.json({ok:true,data:{mainCompanySlug:actor.tenant,canApprove:approver?.tenant===actor.tenant,statuses:await incomingDispatchApprovalStatus(c.env.DB,actor.tenant,ids)}});}
  catch{return c.json(fail("APPROVAL_UNAVAILABLE","İrsaliye iç onayı okunamadı."),503);}
 });
 app.post(path,async c=>{
  const body=await c.req.json<Row>().catch(()=>null);
  if(!body||body.confirmInternalApproval!==true||!Array.isArray(body.items)||!body.items.length||body.items.length>20||body.items.some((x:any)=>!x||!validId(x.id)||!validVersion(x.version))||new Set(body.items.map((x:any)=>x.id)).size!==body.items.length)return c.json(fail("INVALID_SELECTION","Açık iç onay ve geçerli belge seçimi gerekli."),400);
  const actor=await authorize(c,"POST",body);if(!actor)return c.json(fail("FORBIDDEN","Firma veya onay yetkisi doğrulanamadı."),403);
  const results=await approveIncomingDispatches(c.env.DB,actor,body.items);
  c.header("Cache-Control","private, no-store");
  return c.json({ok:true,data:{mainCompanySlug:actor.tenant,internalOnly:true,results}});
 });
}

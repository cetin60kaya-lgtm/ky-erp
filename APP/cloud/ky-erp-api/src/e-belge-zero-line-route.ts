import type {Context,Hono} from "hono";
import {getAuthenticatedUser} from "./auth-cloud";
import {operatorAccess} from "./e-belge-draft-routes";
import {canManageOwnCompanyStorage} from "./file-hub-company-owner-access.ts";
import {accountingAccess} from "./accounting-access-policy";
import {readEBelgeRepairDriveRevision} from "./file-hub-cloud-oauth";
import {buildAdminZeroLinePreview,confirmAdminZeroLinePreview} from "./e-belge-zero-line-admin-preview.ts";
import {guardedRepairReceipt,readWrittenRepair} from "./e-belge-zero-line-commit.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,any>;
const route="/api/e-belge/documents/:id/source-line-repair";
const err=(code:string,message:string)=>({ok:false,error:{code,message}});
const validId=(id:string)=>/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
export function mayOfferZeroLineRepair(document:Row,lineCount:number,user:Row|null,tenant:string){
 return lineCount===0&&document.direction==="OUTGOING"&&document.record_scope==="OFFICIAL"&&["GIDEN_FATURA","GIDEN_IRSALIYE"].includes(document.document_type)&&
  ["INGESTED","REVIEW_REQUIRED","MATCHED","PARSED","UNMATCHED"].includes(document.status)&&!document.approved_at&&!document.posted_at&&!document.deleted_at&&!document.duplicate_of_id&&
  Boolean(document.xml_file_asset_id&&document.pdf_file_asset_id)&&canManageOwnCompanyStorage(user,tenant)&&accountingAccess(user!,"PUT",route);
}
async function admin(c:Context<Env>,body:Row){
 const [gate,user]=await Promise.all([operatorAccess(c,c.req.method,body),getAuthenticatedUser(c)]);
 if(!gate||!user?.id||!canManageOwnCompanyStorage(user,gate.tenant)||!accountingAccess(user,"PUT",c.req.path))return null;
 return {tenant:gate.tenant,actorId:String(user.id),isCompanyOwner:true,canAccountingEdit:true,user};
}
const readAssetSql=`SELECT a.*,r.id relation_id,r.relation_type,l.id location_id,l.relative_path,l.storage_connection_id,l.provider_file_id,l.provider_modified_at,l.is_available,c.provider_type
 FROM file_hub_assets a
 JOIN file_hub_relations r ON r.file_asset_id=a.id AND r.main_company_slug=a.main_company_slug AND r.entity_type='DOCUMENT'
 JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug
 JOIN file_hub_connections c ON c.id=l.storage_connection_id AND c.main_company_slug=l.main_company_slug
 JOIN file_hub_bindings b ON b.main_company_slug=c.main_company_slug AND b.storage_connection_id=c.id
 WHERE a.main_company_slug=? AND a.id=? AND r.entity_id=? AND r.relation_type=? AND a.status='AVAILABLE' AND l.is_available=1 AND c.is_active=1
 AND c.provider_type='GOOGLE_DRIVE' AND c.sync_mode='CLOUD_API'
 AND b.read_enabled=1 AND b.module_code IN ('E_BELGE','EBELGE') AND b.purpose_code='E_DOCUMENT'
 AND trim(b.root_path,'/')<>'' AND instr(l.relative_path,trim(b.root_path,'/')||'/')=1 LIMIT 2`;
async function snapshot(c:Context<Env>,gate:NonNullable<Awaited<ReturnType<typeof admin>>>,id:string){
 const {tenant}=gate,db=c.env.DB;
 const [document,count,owner]=await Promise.all([
   db.prepare("SELECT * FROM accounting_documents WHERE main_company_slug=? AND id=? AND deleted_at IS NULL").bind(tenant,id).first<Row>(),
   db.prepare("SELECT COUNT(*) n FROM accounting_document_lines WHERE main_company_slug=? AND document_id=?").bind(tenant,id).first<Row>(),
   db.prepare("SELECT tax_number FROM main_companies WHERE slug=? LIMIT 1").bind(tenant).first<Row>(),
 ]);
 const lineCount=Number(count?.n);
 if(!document||!mayOfferZeroLineRepair(document,lineCount,gate.user,tenant))throw Error("OFFICIAL_ZERO_LINE_SCOPE");
 const party=await db.prepare("SELECT tax_no FROM companies WHERE id=? AND main_company_slug=? AND is_active=1 AND deleted_at IS NULL").bind(document.party_company_id,tenant).first<Row>();
 const tax=(v:unknown)=>String(v??"").replace(/[^0-9]/g,"");
 if(!party||!/^\d{10,11}$/.test(tax(party.tax_no))||tax(party.tax_no)!==tax(document.party_tax_no)||tax(party.tax_no)===tax(owner?.tax_number))
   throw Error("SOURCE_DOCUMENT_CONFLICT");
 const read=async(kind:"XML"|"PDF")=>{
   const idKey=kind==="XML"?"xml_file_asset_id":"pdf_file_asset_id";
   const list=(await db.prepare(readAssetSql).bind(tenant,document[idKey],id,kind).all<Row>()).results;
   if(list.length!==1)throw Error("SOURCE_ORIGINAL_RELATION_UNVERIFIED");
   const a=list[0];
   const fetched=await readEBelgeRepairDriveRevision(c,tenant,a.storage_connection_id,a.provider_file_id,Number(a.size_bytes));
   if(String(fetched.provider.name||"").trim()!==String(a.file_name||"").trim())throw Error("SOURCE_ORIGINAL_FILE_INVALID");
   return {asset:a,relation:{id:a.relation_id,entity_id:id,entity_type:"DOCUMENT",relation_type:kind,main_company_slug:tenant,file_asset_id:a.id},
     location:{id:a.location_id,relative_path:a.relative_path,storage_connection_id:a.storage_connection_id,provider_file_id:a.provider_file_id,
       provider_modified_at:a.provider_modified_at,is_available:a.is_available,provider_type:a.provider_type,main_company_slug:tenant,file_asset_id:a.id},...fetched};
 };
 const [xml,pdf]=await Promise.all([read("XML"),read("PDF")]);
 return {document,lineCount,ownerTaxNos:[tax(owner?.tax_number)].filter(Boolean),xml,pdf};
}

function safeFailure(c:Context<Env>,error:unknown){
 const code=String((error as Error)?.message||"");
 const allowed=/^(OFFICIAL_(REPAIR|ZERO_LINE)|SOURCE_|ORIGINAL_ASSET_)[A-Z0-9_]+$/.test(code)?code:"OFFICIAL_REPAIR_NOT_VERIFIED";
 const texts:Record<string,string>={
   OFFICIAL_ZERO_LINE_SCOPE:"Bu belge, sıfır kalemli açık resmî belge onarımına uygun değil.",
   OFFICIAL_REPAIR_PREVIEW_CHANGED:"Belge veya kaynak değişti. Yeniden önizleyin.",
   OFFICIAL_REPAIR_CONFIRM_EXPIRED:"Onay süresi doldu. Yeniden önizleyin.",
   OFFICIAL_REPAIR_NOT_VERIFIED:"Onarım makbuzu doğrulanamadı. Belgeyi yeniden kontrol edin.",
   SOURCE_ORIGINAL_RELATION_UNVERIFIED:"ERP’ye bağlı özgün XML/PDF tekil değil veya bulunamadı.",
   SOURCE_EXPECTED_HASH_MISSING:"Özgün dosyanın değişmediği bağımsız olarak doğrulanamadı.",
   ORIGINAL_ASSET_RELATION_OR_REVISION_CONFLICT:"Bağlı dosyanın arşiv kimliği veya Drive revizyonu uyuşmadı.",
 };
 return c.json(err(allowed,texts[allowed]||"Belge veya kaynak kanıtı doğrulanamadı; kalem yazılmadı."),409);
}

export function registerOfficialZeroLineRepairRoutes(app:Hono<Env>){
 app.get(route,async c=>{
   c.header("Cache-Control","private, no-store");
   const id=c.req.param("id"),gate=await admin(c,{});
   if(!gate)return c.json(err("FORBIDDEN","Bu işlem kendi firmasının yetkili yöneticisine açıktır."),403);
   if(!validId(id))return c.json(err("BAD_DOCUMENT","Belge kimliği geçersiz."),400);
   try {
     const t=Date.now(),result=await buildAdminZeroLinePreview(gate,await snapshot(c,gate,id),t);
     return c.json({ok:true,data:result.preview});
   } catch (e){return safeFailure(c,e);}
 });
 app.put(route,async c=>{
   c.header("Cache-Control","private, no-store");
   const body=await c.req.json().catch(()=>null) as Row|null;
   if(!body||body.confirm!==true||!/^[a-f0-9]{64}$/.test(String(body.digest||""))||!Number.isSafeInteger(body.issuedAt))
     return c.json(err("OFFICIAL_REPAIR_CONFIRM_REQUIRED","Güncel önizlemeyi açıkça onaylayın."),400);
   const id=c.req.param("id"),gate=await admin(c,body);
   if(!gate)return c.json(err("FORBIDDEN","Bu işlem kendi firmasının yetkili yöneticisine açıktır."),403);
   if(!validId(id))return c.json(err("BAD_DOCUMENT","Belge kimliği geçersiz."),400);
   const db=c.env.DB,read=()=>readWrittenRepair(db,gate.tenant,id,gate.actorId,String(body.digest));
   try {
     const prior=await read();
     if(prior)return c.json({ok:true,data:{...prior,alreadyApplied:true}});
     const approved=await confirmAdminZeroLinePreview(gate,await snapshot(c,gate,id),body);
     const pair=guardedRepairReceipt(db,gate.tenant,gate.actorId,approved,new Date().toISOString());
     const [saved,receipt]=await db.batch([pair.prepare,pair.receipt]);
     if(Number(saved.meta?.changes)!==pair.expected||Number(receipt.meta?.changes)!==1)throw Error("OFFICIAL_REPAIR_NOT_VERIFIED");
     const verified=await read();
     if(!verified)throw Error("OFFICIAL_REPAIR_NOT_VERIFIED");
     return c.json({ok:true,data:verified});
   } catch(e){
     const prior=await read().catch(()=>null);
     if(prior)return c.json({ok:true,data:{...prior,alreadyApplied:true}});
     return safeFailure(c,e);
   }
 });
}

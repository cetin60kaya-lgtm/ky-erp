import type {Context,Hono} from "hono";
import {validDocumentModelLineId,recoveredOfficialModelLineGuard} from "./e-belge-recovered-line-identity.ts";
import {getAuthenticatedUser} from "./auth-cloud";
import {operatorAccess} from "./e-belge-draft-routes";
import {registerProductionModelLinkRoutes} from "./e-belge-production-model-link-routes";
import {canonicalModelKey} from "./canonical-model-identity";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,any>;
const value=(v:unknown)=>String(v??"").trim();
const norm=(v:unknown)=>canonicalModelKey(value(v));
const validId=(v:unknown)=>/^[A-Za-z0-9_-]{1,160}$/.test(value(v));
const modelBase="/api/e-belge/documents/:id/lines/:lineId/model";
const activeStatus="UPPER(COALESCE(m.status,'')) NOT IN ('ARCHIVE','ARCHIVED','CANCELLED','CANCELED','IPTAL','PASIF')";
export const modelLinkDocumentScope="((d.direction='OUTGOING' AND d.document_type IN ('GIDEN_FATURA','GIDEN_IRSALIYE')) OR (d.direction='INCOMING' AND d.document_type='GELEN_IRSALIYE')) AND UPPER(TRIM(COALESCE(NULLIF(co.company_type,''),co.type,''))) IN ('CUSTOMER','MUSTERI','MÜŞTERİ') AND (COALESCE(trim(d.party_tax_no),'')='' OR COALESCE(trim(co.tax_no),'')='' OR trim(d.party_tax_no)=trim(co.tax_no)) AND COALESCE(trim(d.duplicate_of_id),'')='' AND d.record_scope='OFFICIAL' AND d.deleted_at IS NULL AND UPPER(COALESCE(d.status,'')) NOT IN ('CANCELLED','CANCELED','IPTAL','REJECTED','DRAFT','FINALIZING','FINALIZE_RETRY') AND d.xml_file_asset_id IS NOT NULL AND CASE WHEN json_valid(d.raw_metadata) THEN json_extract(d.raw_metadata,'$.ublVerified') ELSE 0 END=1";
export function invoiceModelDesenPermission(u:Row|null|undefined,key:"view"|"create"){
 if(!u)return false;
 if(["SUPER_ADMIN","ADMIN"].includes(value(u.role).toUpperCase()))return true;
 const p=(Array.isArray(u.permissions)?u.permissions:[]).find((q:Row)=>value(q.moduleKey||q.module_key).toUpperCase()==="DESEN");
 return [true,1,"1"].includes(p?.[key==="view"?"canView":"canCreate"]??p?.["can_"+key]);
}
const err=(code:string,message:string)=>({ok:false,error:{code,message}});
export async function modelLinkDocumentForDetail(db:D1Database,tenant:string,documentId:string){
 const row=await db.prepare("SELECT 1 eligible FROM accounting_documents d JOIN companies co ON co.id=d.party_company_id AND co.main_company_slug=d.main_company_slug AND co.deleted_at IS NULL AND COALESCE(co.is_active,1)=1 WHERE d.main_company_slug=? AND d.id=? AND "+modelLinkDocumentScope+" LIMIT 1").bind(tenant,documentId).first<Row>();
 return row?.eligible===1;
}
function explicitModel(raw:unknown){try{
 const j=typeof raw==="string"?JSON.parse(raw):raw as Row;
 return [...new Set([value(j?.modelId),value(j?.model_id),value(j?.modelRecordId)].filter(Boolean))];
}catch{return []}}
async function source(c:Context<Env>,tenant:string,id:string,lineId:string){
 return c.env.DB.prepare("SELECT d.main_company_slug,d.party_company_id,d.party_name,d.document_no,l.description,l.product_code,l.supplier_product_code,l.raw_metadata,l.updated_at FROM accounting_document_lines l JOIN accounting_documents d ON d.main_company_slug=l.main_company_slug AND d.id=l.document_id JOIN companies co ON co.id=d.party_company_id AND co.main_company_slug=d.main_company_slug AND co.deleted_at IS NULL AND COALESCE(co.is_active,1)=1 WHERE d.main_company_slug=? AND d.id=? AND l.id=? AND "+modelLinkDocumentScope+" AND "+recoveredOfficialModelLineGuard+" LIMIT 1").bind(tenant,id,lineId).first<Row>();
}
async function readLinks(c:Context<Env>,tenant:string,id:string,lineId:string,raw:unknown){
 const rows=await c.env.DB.prepare("SELECT DISTINCT model_id FROM accounting_document_model_links WHERE main_company_slug=? AND document_id=? AND document_line_id=? LIMIT 4").bind(tenant,id,lineId).all<Row>();
 return [...new Set([...(rows.results||[]).map(r=>value(r.model_id)),...explicitModel(raw)].filter(Boolean))];
}
export async function invoiceModelLineSummary(db:D1Database,tenant:string,docId:string,lines:Row[]){
 const list=(await db.prepare("SELECT DISTINCT document_line_id,model_id FROM accounting_document_model_links WHERE main_company_slug=? AND document_id=? AND document_line_id IS NOT NULL LIMIT 2401").bind(tenant,docId).all<Row>()).results||[];
 if(list.length>2400)return new Map<string,string[]>();
 const by=new Map<string,string[]>();
 for(const link of list){const id=value(link.document_line_id),m=value(link.model_id);if(id&&m)by.set(id,[...(by.get(id)||[]),m]);}
 return new Map(lines.map(line=>[value(line.id),[...new Set([...(by.get(value(line.id))||[]),...explicitModel(line.raw_metadata)])]]));
}
export function suggestedInvoiceModels(rows:Row[],line:Row,search:string){
 const q=norm(search),desc=" "+norm(line.description)+" ",codes=new Set([norm(line.product_code),norm(line.supplier_product_code)].filter(Boolean));
 return rows.map(row=>{
  const name=norm(row.model_name),code=norm(row.model_code),exact=Boolean(code&&codes.has(code)||name&&codes.has(name));
  const appears=Boolean(name.length>=4&&desc.includes(" "+name+" ")||code.length>=4&&desc.includes(" "+code+" "));
  return {id:value(row.id),name:value(row.model_name),code:value(row.model_code),hasImage:Boolean(value(row.image_url)),rank:exact?2:appears?1:0,match:exact?"Ürün kodu aynı":appears?"Açıklamada geçiyor":""};
 }).filter(x=>!q||norm(x.name).includes(q)||norm(x.code).includes(q)).sort((a,b)=>b.rank-a.rank||a.name.localeCompare(b.name,"tr")).slice(0,35);
}
export function registerInvoiceLineModelRoutes(app:Hono<Env>){
 registerProductionModelLinkRoutes(app,invoiceModelDesenPermission);
 app.get(modelBase,async c=>{
  const [gate,actor]=await Promise.all([operatorAccess(c,"GET"),getAuthenticatedUser(c)]);
  if(!gate||!invoiceModelDesenPermission(actor,"view"))return c.json(err("MODEL_LINK_FORBIDDEN","Muhasebe ve Desen görüntüleme yetkisi gerekli."),403);
  const id=c.req.param("id"),lineId=c.req.param("lineId"),q=value(c.req.query("q")).slice(0,160);
  if(!validDocumentModelLineId(id,lineId))return c.json(err("BAD_LINE","Belge veya kalem kimliği geçersiz."),400);
  const line=await source(c,gate.tenant,id,lineId);
  if(!line)return c.json(err("MODEL_SOURCE_UNVERIFIED","Yalnız doğrulanmış müşteri irsaliyesi veya giden fatura kalemi eşlenebilir."),409);
  const [rows,linked]=await Promise.all([c.env.DB.prepare("SELECT m.id,m.model_name,m.model_code,m.image_url FROM model_records m WHERE m.main_company_slug=? AND COALESCE(NULLIF(m.company_id,''),m.customer_id)=? AND m.deleted_at IS NULL AND "+activeStatus+" ORDER BY m.model_name,m.id LIMIT 1201").bind(gate.tenant,line.party_company_id).all<Row>(),readLinks(c,gate.tenant,id,lineId,line.raw_metadata)]);
  if((rows.results||[]).length>1200)return c.json(err("MODEL_SCOPE_TOO_LARGE","Bu carinin model listesi güvenli sorgu sınırını aştı."),409);
  return c.json({ok:true,data:{companyId:value(line.party_company_id),companyName:value(line.party_name),documentNo:value(line.document_no),lineVersion:value(line.updated_at),description:value(line.description),linked,canCreate:invoiceModelDesenPermission(actor,"create"),candidates:suggestedInvoiceModels(rows.results||[],line,q)}});
 });
 app.put(modelBase,async c=>{
  const body=await c.req.json().catch(()=>null) as Row|null;
  if(!body||body.confirm!==true||!validId(body.modelId)||!value(body.lineVersion))return c.json(err("BAD_MODEL_LINK","Modeli ve güncel satırı doğrulayın."),400);
  const [gate,actor]=await Promise.all([operatorAccess(c,"PUT",body),getAuthenticatedUser(c)]);
  if(!gate||!invoiceModelDesenPermission(actor,"view"))return c.json(err("MODEL_LINK_FORBIDDEN","Muhasebe düzenleme ve Desen görüntüleme yetkisi gerekli."),403);
  const id=c.req.param("id"),lineId=c.req.param("lineId"),modelId=value(body.modelId),version=value(body.lineVersion);
  if(!validDocumentModelLineId(id,lineId))return c.json(err("BAD_LINE","Belge veya kalem kimliği geçersiz."),400);
  const line=await source(c,gate.tenant,id,lineId);
  if(!line||value(line.updated_at)!==version)return c.json(err("MODEL_SOURCE_CHANGED","Belge ya da satır değişti; kalemi yeniden açın."),409);
  const existing=await readLinks(c,gate.tenant,id,lineId,line.raw_metadata);
  if(existing.length&&!(existing.length===1&&existing[0]===modelId))return c.json(err("MODEL_LINK_CONFLICT","Kalemde farklı model bağı var; üzerine yazılmadı."),409);
  const model=await c.env.DB.prepare("SELECT m.id,m.model_name FROM model_records m WHERE m.main_company_slug=? AND m.id=? AND COALESCE(NULLIF(m.company_id,''),m.customer_id)=? AND m.deleted_at IS NULL AND "+activeStatus+" LIMIT 1").bind(gate.tenant,modelId,line.party_company_id).first<Row>();
  if(!model)return c.json(err("MODEL_FIRM_MISMATCH","Yalnız belgenin müşteri carisine ait aktif Desen kartı bağlanabilir."),409);
  if(!existing.length)await c.env.DB.prepare("INSERT INTO accounting_document_model_links(id,main_company_slug,document_id,document_line_id,model_id,created_at) SELECT ?,d.main_company_slug,d.id,l.id,m.id,? FROM accounting_document_lines l JOIN accounting_documents d ON d.id=l.document_id AND d.main_company_slug=l.main_company_slug JOIN model_records m ON m.id=? AND m.main_company_slug=d.main_company_slug AND COALESCE(NULLIF(m.company_id,''),m.customer_id)=d.party_company_id AND m.deleted_at IS NULL JOIN companies co ON co.id=d.party_company_id AND co.main_company_slug=d.main_company_slug AND co.deleted_at IS NULL AND COALESCE(co.is_active,1)=1 WHERE d.main_company_slug=? AND d.id=? AND l.id=? AND l.updated_at=? AND "+modelLinkDocumentScope+" AND "+recoveredOfficialModelLineGuard+" AND "+activeStatus+" AND NOT EXISTS(SELECT 1 FROM accounting_document_model_links x WHERE x.main_company_slug=d.main_company_slug AND x.document_id=d.id AND x.document_line_id=l.id) AND NOT EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(l.raw_metadata) THEN l.raw_metadata ELSE '{}' END) j WHERE j.key IN ('modelId','model_id','modelRecordId') AND length(trim(COALESCE(j.value,'')))>0)").bind(crypto.randomUUID(),new Date().toISOString(),modelId,gate.tenant,id,lineId,version).run();
  const after=await source(c,gate.tenant,id,lineId);
  const verified=after&&value(after.updated_at)===version?await readLinks(c,gate.tenant,id,lineId,after.raw_metadata):[];
  if(verified.length!==1||verified[0]!==modelId)return c.json(err("MODEL_LINK_NOT_VERIFIED","Bağ doğrulanamadı; satırı yeniden açın."),409);
  return c.json({ok:true,data:{modelId,modelName:value(model.model_name),alreadyLinked:existing.length===1}});
 });
}

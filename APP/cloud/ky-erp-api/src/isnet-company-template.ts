import {templateSettings} from "./isnet-company-template-core";
import type {Context,Hono} from "hono";
import {getAuthenticatedUser} from "./auth-cloud";
import {accountingAccess,accountingTenantReadAllowed,accountingTenantCandidates} from "./accounting-access-policy";
import {readFileHubAssetForMail} from "./file-hub-cloud-oauth";
import {parseCanonicalEBelgeUbl} from "./e-belge-ubl";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,any>;
const SCOPE="EBELGE_ISNET_COMPANY_TEMPLATE_V1",MAX=20*1024*1024;
const clean=(v:unknown)=>String(v??"").trim(),kindOk=(v:unknown)=>v==="INVOICE"||v==="DISPATCH",uuidOk=(v:unknown)=>/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(clean(v));
const failure=(message:string)=>({ok:false,error:{code:"ISNET_TEMPLATE_REVIEW_REQUIRED",message}});
const id=(tenant:string,kind:string)=>SCOPE+":"+tenant+":"+kind;
const hash=async(bytes:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new Uint8Array(bytes).buffer)),v=>v.toString(16).padStart(2,"0")).join("");
async function permit(c:Context<Env>,method:string){
 const user=await getAuthenticatedUser(c),tenants=accountingTenantCandidates(c.req.query("mainCompanySlug")||"",c.req.header("X-KYERP-Tenant-Slug")||"",{});
 if(tenants.length!==1||!user?.id||!accountingTenantReadAllowed(user,tenants[0]!)||!accountingAccess(user,method,c.req.path))return null;
 // Template and payment destination changes are company administration, not ordinary invoice entry.
 if(method!=="GET"&&!["ADMIN","SUPER_ADMIN","COMPANY_ADMIN","COMPANY_OWNER"].includes(clean(user.role).toUpperCase()))return null;
 const tenant=tenants[0]!,row=await c.env.DB.prepare("SELECT tax_number FROM main_companies WHERE slug=? AND is_active=1 LIMIT 1").bind(tenant).first<Row>();
 const issuer=clean(row?.tax_number);if(!/^\d{10,11}$/.test(issuer))return null;
 return {tenant,issuer,actor:clean(user.id)}
}
async function state(c:Context<Env>,tenant:string,kind:string){
 const row=await c.env.DB.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=? LIMIT 1").bind(id(tenant,kind),SCOPE,tenant).first<Row>();
 const raw=row?.data?String(row.data):null;
 return{raw,value:raw?JSON.parse(raw):{revision:0,active:null,pending:null,history:[]}};
}
async function save(c:Context<Env>,tenant:string,kind:string,prior:{raw:string|null;value:Row},value:Row){
 const ts=new Date().toISOString(),data=JSON.stringify(value);
 const q=prior.raw===null?c.env.DB.prepare("INSERT OR IGNORE INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").bind(id(tenant,kind),SCOPE,tenant,kind,data,ts,ts):c.env.DB.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?").bind(data,ts,id(tenant,kind),SCOPE,tenant,prior.raw);
 if(Number((await q.run()).meta.changes)!==1)throw Error("Şablon başka oturumda değişmiş; yeniden açın.");
}
const visible=(p:Row|null)=>p?{revision:p.revision,source:p.source,documentNo:p.documentNo,issueDate:p.issueDate,issuerTaxNo:p.issuerTaxNo,recipientTaxNo:p.recipientTaxNo,ettn:p.ettn,xmlHash:p.xmlHash,settings:p.settings,createdAt:p.createdAt,approvedAt:p.approvedAt}:null;
const publicState=(s:Row)=>({revision:s.revision,active:visible(s.active),pending:visible(s.pending),history:(s.history||[]).map((x:Row)=>({revision:x.revision,documentNo:x.documentNo,approvedAt:x.approvedAt}))});
function validateXml(bytes:Uint8Array,issuer:string,kind:string){
 if(!bytes.length||bytes.length>MAX)throw Error("XML boyutu geçersiz.");
 const xml=new TextDecoder("utf-8",{fatal:true}).decode(bytes),p=parseCanonicalEBelgeUbl(xml,"OUTGOING");
 const meta=p.rawMetadata||{},root=kind==="INVOICE"?"Invoice":"DespatchAdvice";
 if(!new RegExp("^\\uFEFF?\\s*(?:<\\?xml[^>]*\\?>\\s*)?<(?:[\\w.-]+:)?"+root+"\\b").test(xml)||p.supplierTaxNo!==issuer||!uuidOk(p.uuid)||meta.ublVerified!==true||!p.documentNo)throw Error("XML düzenleyen firma, tür veya UBL kimliği doğrulanamadı.");
 if(kind==="INVOICE"&&!["TEMELFATURA","TICARIFATURA"].includes(meta.profileId)||kind==="DISPATCH"&&meta.profileId!=="TEMELIRSALIYE")throw Error("Bu şablon türünün e-Belge senaryosu desteklenmiyor.");
 const embeds=Array.from(xml.matchAll(/<(?:[\w.-]+:)?EmbeddedDocumentBinaryObject\b([^>]*)>([\s\S]*?)<\/(?:[\w.-]+:)?EmbeddedDocumentBinaryObject\s*>/gi)).filter(m=>/\bmimeCode\s*=\s*["']application\/xml["']/i.test(m[1]||""));
 if(embeds.length!==1)throw Error("XML içinde tek özgün XSLT şablonu bulunamadı.");
 const xsl=atob((embeds[0]![2]||"").replace(/\s/g,""));
 if(xsl.length>2*1024*1024||/<!DOCTYPE|<!ENTITY/i.test(xsl)||!/<(?:[\w.-]+:)?(?:stylesheet|transform)\b/.test(xsl))throw Error("Gömülü XSLT yapısı geçersiz.");
 return{documentNo:p.documentNo,issueDate:p.issueDate,issuerTaxNo:issuer,recipientTaxNo:p.customerTaxNo,ettn:p.uuid,scenario:meta.profileId}
}
async function archiveCandidates(c:Context<Env>,tenant:string,issuer:string,kind:string,documentId=""){
 const meta="CASE WHEN json_valid(d.raw_metadata) THEN d.raw_metadata ELSE '{}' END",family=kind==="DISPATCH"?"(d.document_type LIKE '%IRSALIYE%' OR d.document_type LIKE '%DISPATCH%' OR d.document_type LIKE '%DESPATCH%')":"(d.document_type LIKE '%FATURA%' OR d.document_type LIKE '%INVOICE%') AND d.document_type NOT LIKE '%ARSIV%'";
 return (await c.env.DB.prepare(`SELECT d.id,d.document_no documentNo,d.issue_date issueDate,d.uuid ettn,d.xml_file_asset_id xmlAssetId,d.pdf_file_asset_id pdfAssetId,d.source_type sourceType,d.provider_type providerType
 FROM accounting_documents d JOIN file_hub_assets x ON x.id=d.xml_file_asset_id AND x.main_company_slug=d.main_company_slug AND UPPER(x.extension)='XML' AND x.status='AVAILABLE'
 JOIN file_hub_assets p ON p.id=d.pdf_file_asset_id AND p.main_company_slug=d.main_company_slug AND UPPER(p.extension)='PDF' AND p.status='AVAILABLE'
 WHERE d.main_company_slug=? AND d.direction='OUTGOING' AND d.deleted_at IS NULL AND COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL'
 AND (UPPER(d.provider_type)='ISNET' OR (UPPER(d.provider_type)='MANUAL' AND d.source_type='FILE_HUB_XML')) AND ${family} AND json_extract(${meta},'$.supplierTaxNo')=? AND json_extract(${meta},'$.ublVerified')=1
 AND UPPER(COALESCE(d.status,'')) NOT IN ('CANCELLED','CANCELED','REJECTED','IPTAL','REDDEDILDI') AND d.xml_file_asset_id<>d.pdf_file_asset_id
 AND (?='' OR d.id=?) ORDER BY d.issue_date DESC,d.document_no DESC LIMIT 20`).bind(tenant,issuer,documentId,documentId).all<Row>()).results||[]
}
async function profileBytes(c:Context<Env>,tenant:string,p:Row){
 if(p.source==="ARCHIVE"){const file=await readFileHubAssetForMail(c,tenant,p.xmlAssetId,MAX);return new Uint8Array(file.bytes)}
 const key=clean(p.storageKey);
 if(p.source!=="XML_UPLOAD"||!key.startsWith("e-belge/isnet-company-template/"+tenant+"/"))throw Error("Şablon kaynak kapsamı geçersiz.");
 const blob=await c.env.FILES.get(key);if(!blob||blob.size>MAX)throw Error("Kayıtlı XML okunamadı.");return new Uint8Array(await blob.arrayBuffer())
}
// Private, replaceable preview acceleration only. The original archive is still the authority
// during setup and approval. A cache hit must match the already approved immutable XML digest.
async function approvedPreviewBytes(c:Context<Env>,tenant:string,kind:string,p:Row){
 if(p.source!=="ARCHIVE"||!p.approvedAt)return profileBytes(c,tenant,p);
 if(!kindOk(kind)||p.kind!==kind||!/^([a-f0-9]{64})$/.test(clean(p.xmlHash)))throw Error("Onaylı şablon önizleme kimliği geçersiz.");
 const key="e-belge/isnet-preview-cache/"+encodeURIComponent(tenant)+"/"+kind+".xml";
 try{
  const cached=await c.env.FILES.get(key);
  if(cached&&cached.size>0&&cached.size<=MAX&&cached.customMetadata?.xmlHash===p.xmlHash){
   const bytes=new Uint8Array(await cached.arrayBuffer());
   if(await hash(bytes)===p.xmlHash)return bytes;
  }
 }catch{/* A cache outage must not block the verified original archive. */}
 const bytes=await profileBytes(c,tenant,p);
 if(await hash(bytes)!==p.xmlHash)throw Error("Şablon XML içeriği değişmiş.");
 validateXml(bytes,p.issuerTaxNo,kind);
 // One replaceable object per tenant and kind; never create an independent archive.
 try{await c.env.FILES.put(key,new Uint8Array(bytes),{httpMetadata:{contentType:"application/xml",cacheControl:"private, no-store"},customMetadata:{xmlHash:p.xmlHash}})}catch{/* Preview still works from the verified source. */}
 return bytes
}
export async function activeIsnetTemplate(c:Context<Env>,tenant:string,issuer:string,kind:string){
 const s=(await state(c,tenant,kind)).value,p=s.active;
 if(!p)return null;
 if(p.issuerTaxNo!==issuer||p.kind!==kind||!p.approvedAt)throw Error("Onaylı şablon kimliği değişmiş.");
 return visible(p)
}
export function registerIsnetCompanyTemplateRoutes(app:Hono<Env>){
 app.get("/api/e-belge/visual-profiles/isnet/:kind",async c=>{
  const a=await permit(c,"GET"),kind=c.req.param("kind");if(!a||!kindOk(kind))return c.json(failure("Firma/şablon yetkisi gerekli."),403);
  try{const [s,candidates]=await Promise.all([state(c,a.tenant,kind),archiveCandidates(c,a.tenant,a.issuer,kind)]);c.header("Cache-Control","private, no-store");return c.json({ok:true,data:{mainCompanySlug:a.tenant,issuerTaxNo:a.issuer,kind,...publicState(s.value),candidates}})}catch{return c.json(failure("Firma şablonu okunamadı."),503)}
 });
 app.post("/api/e-belge/visual-profiles/isnet/:kind/setup",async c=>{
  const a=await permit(c,"POST"),kind=c.req.param("kind");if(!a||!kindOk(kind))return c.json(failure("Firma sahibi/yönetici şablon yetkisi gerekli."),403);
  try{
   const body=await c.req.parseBody(),prior=await state(c,a.tenant,kind),rev=Number(body.expectedRevision);
   if(rev!==prior.value.revision)throw Error("Şablon sürümü değişmiş; tekrar açın.");
   const settings=templateSettings(JSON.parse(clean(body.settings)||"{}"));
   let bytes:Uint8Array,source:Row;
   if(body.sampleXml instanceof File){
    if(body.sampleXml.size>MAX)throw Error("XML 20 MB sınırını aşıyor.");
    bytes=new Uint8Array(await body.sampleXml.arrayBuffer());source={source:"XML_UPLOAD"};
   }else if(clean(body.documentId)){
    if(!uuidOk(body.documentId))throw Error("Arşiv belge kimliği geçersiz.");
    const [row]=await archiveCandidates(c,a.tenant,a.issuer,kind,clean(body.documentId));if(!row)throw Error("Doğrulanmış özgün XML/PDF arşiv çifti bulunamadı.");
    bytes=new Uint8Array((await readFileHubAssetForMail(c,a.tenant,row.xmlAssetId,MAX)).bytes);source={source:"ARCHIVE",xmlAssetId:row.xmlAssetId,documentId:row.id,pdfAssetId:row.pdfAssetId,expected:row};
   }else{
    const prev=prior.value.pending||prior.value.active;if(!prev)throw Error("Önce XML veya İşNet arşiv kaynağı seçin.");
    bytes=await profileBytes(c,a.tenant,prev);if(await hash(bytes)!==prev.xmlHash)throw Error("Şablon XML içeriği değişmiş.");
    source={source:prev.source,xmlAssetId:prev.xmlAssetId,documentId:prev.documentId,pdfAssetId:prev.pdfAssetId,storageKey:prev.storageKey};
   }
   const identity=validateXml(bytes,a.issuer,kind),xmlHash=await hash(bytes);
   if(source.expected&&(source.expected.documentNo!==identity.documentNo||clean(source.expected.ettn).toLowerCase()!==clean(identity.ettn).toLowerCase()||source.expected.issueDate!==identity.issueDate))throw Error("XML ile ERP arşiv kimliği uyuşmuyor.");
   delete source.expected;
   if(source.source==="XML_UPLOAD"&&!source.storageKey){source.storageKey="e-belge/isnet-company-template/"+a.tenant+"/"+kind+"/"+crypto.randomUUID()+".xml";await c.env.FILES.put(source.storageKey,new Uint8Array(bytes),{httpMetadata:{contentType:"application/xml"}})}
   const revision=rev+1,pending={...source,...identity,xmlHash,settings,kind,revision,createdAt:new Date().toISOString(),createdBy:a.actor};
   const next={...prior.value,revision,pending};await save(c,a.tenant,kind,prior,next);return c.json({ok:true,data:publicState(next)},201)
  }catch(e){return c.json(failure((e as Error).message||"Şablon kaydı hazırlanamadı."),409)}
 });
 app.post("/api/e-belge/visual-profiles/isnet/:kind/approve",async c=>{
  const a=await permit(c,"POST"),kind=c.req.param("kind");if(!a||!kindOk(kind))return c.json(failure("Şablon kabul yetkisi gerekli."),403);
  try{
   const b=await c.req.json<Row>(),prior=await state(c,a.tenant,kind),p=prior.value.pending;
   if(!p||p.issuerTaxNo!==a.issuer||b.visualChecked!==true||b.bankChecked!==true||b.expectedRevision!==prior.value.revision||b.xmlHash!==p.xmlHash)throw Error("Güncel XML ve banka bilgisi için açık onay gerekli.");
   const bytes=await profileBytes(c,a.tenant,p);if(await hash(bytes)!==p.xmlHash)throw Error("Onaylanan XML değişmiş.");validateXml(bytes,a.issuer,kind);
   const next={revision:prior.value.revision+1,pending:null,active:{...p,approvedAt:new Date().toISOString(),approvedBy:a.actor},history:[...(prior.value.active?[prior.value.active]:[]),...(prior.value.history||[])].slice(0,3)};
   await save(c,a.tenant,kind,prior,next);return c.json({ok:true,data:publicState(next)})
  }catch(e){return c.json(failure((e as Error).message||"Şablon onaylanamadı."),409)}
 });
 app.get("/api/e-belge/visual-profiles/isnet/:kind/xml",async c=>{
  const a=await permit(c,"GET"),kind=c.req.param("kind");if(!a||!kindOk(kind))return c.json(failure("Şablon okuma yetkisi gerekli."),403);
  try{const s=(await state(c,a.tenant,kind)).value,p=c.req.query("pending")==="1"?s.pending:s.active;if(!p||p.issuerTaxNo!==a.issuer||Number(c.req.query("revision"))!==p.revision)throw Error("Şablon sürümü veya kimliği uyuşmuyor.");
   const bytes=c.req.query("pending")==="1"?await profileBytes(c,a.tenant,p):await approvedPreviewBytes(c,a.tenant,kind,p);if(await hash(bytes)!==p.xmlHash)throw Error("Şablon XML içeriği değişmiş.");validateXml(bytes,a.issuer,kind);
   return new Response(new Uint8Array(bytes),{headers:{"Content-Type":"application/xml","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Disposition":"attachment; filename=sample.xml"}})
  }catch(e){return c.json(failure((e as Error).message||"Şablon XML okunamadı."),409)}
 });
}

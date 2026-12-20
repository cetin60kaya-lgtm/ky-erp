import type {Context,Hono} from "hono";
import {getAuthenticatedUser} from "./auth-cloud.ts";
import {operatorAccess} from "./e-belge-draft-routes.ts";
import {canManageOwnCompanyStorage} from "./file-hub-company-owner-access.ts";
import {readEBelgeRepairDriveRevision,readFileHubAssetForMail} from "./file-hub-cloud-oauth.ts";
import {officePairSha} from "./isnet-office-strict-pair.ts";
import {KOZBEY,kozIdentity,readKozbeyXml,matchKozbeySourceItem,sameKozbeyItem,selectKozbeyCatalog,type KozItem} from "./kozbey-xml-catalog-core.ts";
import {exactProductKey} from "./e-belge-exact-product.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,any>;
const st=(x:unknown)=>String(x??"").trim(),idOk=(x:unknown)=>/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(st(x)),dispatchNoOk=(x:unknown)=>/^[A-Z0-9][A-Z0-9-]{7,23}$/.test(st(x)),shaOk=(x:unknown)=>/^[a-f0-9]{64}$/.test(st(x));
const tenant=KOZBEY.tenant,route="/api/e-belge/kozbey-xml-catalog";
const tableGuard="main_company_slug=? AND id=? AND updated_at=?";
const sha=async(value:unknown)=>officePairSha(Uint8Array.from(new TextEncoder().encode(JSON.stringify(value))).buffer);
const json=(v:unknown):Row=>JSON.parse(st(v)||"{}");
const names=(v:unknown)=>st(v).replace(/\s+/g," ");
const proofKey=(item:KozItem)=>`${KOZBEY.scope}:${tenant}:${KOZBEY.companyId}:${item.catalogCode}`;
function stop(code:string):never{throw Object.assign(Error(code),{code});}
function statusEditable(d:Row){return !d.posted_at&&["INGESTED","REVIEW_REQUIRED","READY_FOR_APPROVAL"].includes(d.status);}
const xmlIndex=`FROM file_hub_assets a JOIN file_hub_relations r ON r.main_company_slug=a.main_company_slug AND r.file_asset_id=a.id AND r.entity_type='DOCUMENT' AND r.relation_type='XML'
 WHERE a.main_company_slug=? AND a.id=? AND r.entity_id=? AND a.status='AVAILABLE' AND a.extension='XML'
 AND NOT EXISTS(SELECT 1 FROM file_hub_relations z WHERE z.main_company_slug=a.main_company_slug AND z.file_asset_id=a.id AND z.entity_type='DOCUMENT' AND z.entity_id<>r.entity_id)`;
const locIndex=`FROM file_hub_locations l JOIN file_hub_connections c ON c.id=l.storage_connection_id AND c.main_company_slug=l.main_company_slug
 WHERE l.main_company_slug=? AND l.file_asset_id=? AND l.is_available=1 AND c.provider_type='GOOGLE_DRIVE' AND c.is_active=1 AND c.sync_mode='CLOUD_API'`;
// Provider and ERP intentionally use different names for some canonical İşNet archives.
 // The bounded skew exception is an indexed-byte proof, never a filename lookup.
export function sameKozbeyDriveRevision(d:Row,a:Row,l:Row,provider:Row){
 const actualSha=st(provider.sha256Checksum).toLowerCase(),indexedSha=st(a.sha256).toLowerCase();
 if(!shaOk(actualSha)||!st(provider.headRevisionId)||st(provider.id)!==st(l.provider_file_id)||
  provider.trashed!==false||Number(provider.size)!==Number(a.size_bytes)||indexedSha&&indexedSha!==actualSha)return false;
 const file=st(provider.name),indexedName=st(a.file_name),modified=st(provider.modifiedTime),indexedModified=st(l.provider_modified_at);
 if(file===indexedName&&modified===indexedModified)return true;
 const docNo=st(d.document_no),ettn=st(d.uuid).toLowerCase(),mime=st(a.mime_type).toLowerCase();
 const lag=Date.parse(indexedModified)-Date.parse(modified);
 return a.source_type==="GOOGLE_DRIVE"&&shaOk(indexedSha)&&indexedSha===actualSha&&
  /^[A-Z0-9]{3}[0-9]{13}$/.test(docNo)&&idOk(ettn)&&indexedName===docNo+".xml"&&file===docNo+"_"+ettn+".xml"&&
  ["application/xml","text/xml"].includes(mime)&&st(provider.mimeType).toLowerCase()===mime&&
  Number.isFinite(lag)&&lag>=0&&lag<=5000;
}
async function fromDocument(c:Context<Env>,docId:string,ownTax:string){
 const db=c.env.DB;
 const d=await db.prepare(`SELECT * FROM accounting_documents WHERE main_company_slug=? AND id=? AND deleted_at IS NULL AND duplicate_of_id IS NULL`).bind(tenant,docId).first<Row>();
 if(!d||!kozIdentity(d)||!d.xml_file_asset_id||json(d.raw_metadata).ublVerified!==true)stop("KOZBEY_DOCUMENT_REQUIRED");
 const [assets,ls]=await Promise.all([
  db.prepare("SELECT a.*,r.id relId "+xmlIndex+" LIMIT 2").bind(tenant,d!.xml_file_asset_id,docId).all<Row>(),
  db.prepare("SELECT * FROM accounting_document_lines WHERE main_company_slug=? AND document_id=? ORDER BY line_no LIMIT 21").bind(tenant,docId).all<Row>()
 ]);
 if(assets.results.length!==1||!ls.results.length||ls.results.length>20)stop("KOZBEY_SOURCE_REQUIRED");
 const a=assets.results[0]!,size=Number(a.size_bytes);
 if(!Number.isSafeInteger(size)||size<20||size>8*1024*1024)stop("KOZBEY_SOURCE_SIZE");
 let bytes:ArrayBuffer,providerSha:string,location:Row|null=null,revision:string|null=null,providerStamp:{name:string;modifiedAt:string}|null=null;
 if(a.source_type==="ACCOUNTING_STAGING"&&a.preview_storage_key&&shaOk(a.sha256)){
  providerSha=a.sha256;bytes=Uint8Array.from((await readFileHubAssetForMail(c,tenant,a.id,8*1024*1024)).bytes).buffer;
 }else{
  const loc=(await db.prepare("SELECT l.* "+locIndex+" LIMIT 2").bind(tenant,a.id).all<Row>()).results;
  if(loc.length!==1)stop("KOZBEY_DRIVE_SOURCE_REQUIRED");
  location=loc[0]!;
  const result=await readEBelgeRepairDriveRevision(c,tenant,location.storage_connection_id,location.provider_file_id,size);
  const provider=result.provider;providerSha=st(provider.sha256Checksum).toLowerCase();revision=st(provider.headRevisionId);
  if(!sameKozbeyDriveRevision(d,a,location,provider))stop("KOZBEY_DRIVE_REVISION");
  providerStamp={name:st(provider.name),modifiedAt:st(provider.modifiedTime)};
  bytes=Uint8Array.from(result.bytes).buffer;
 }
 if(bytes.byteLength!==size||await officePairSha(bytes)!==providerSha)stop("KOZBEY_SOURCE_SHA");
 const {items,references}=readKozbeyXml(bytes,d!,ownTax);
 if(items.length!==ls.results.length||items.some((v,i)=>!ls.results[i]||!matchKozbeySourceItem(ls.results[i]!,v)))stop("KOZBEY_CANONICAL_LINES_CHANGED");
 return {d:d!,a,ls:ls.results,items,references,location,revision,providerStamp,sourceSha:providerSha};
}
async function productCandidates(c:Context<Env>,item:KozItem){
 const db=c.env.DB,key=exactProductKey(item.name);
 const [ordinary,approved]=await Promise.all([
 db.prepare("SELECT * FROM products WHERE main_company_slug=? AND (legacy_id=? OR normalized_name=?) LIMIT 4").bind(tenant,item.catalogCode,key).all<Row>(),
 db.prepare("SELECT id,scope,main_company_slug,file_name,data,updated_at FROM json_store WHERE scope='BOYAHANE_APPROVED_PRODUCT' AND (main_company_slug=? OR main_company_slug IS NULL) AND json_valid(data) AND upper(COALESCE(json_extract(data,'$.code'),''))=? LIMIT 4").bind(tenant,item.catalogCode).all<Row>()
 ]);
 return [
  ...ordinary.results.map(r=>{const raw=json(r.raw);return {source:"PRODUCTS",id:r.id,name:r.name,code:r.legacy_id,unit:r.unit,active:r.is_active===1,lotPolicy:raw.lotPolicy,supplierTax:raw.supplierTax,packKg:Number(raw.packageWeightKg||0),index:r};}),
  ...approved.results.map(r=>{const raw=json(r.data);return {source:"BOYAHANE",id:st(raw.id||r.file_name),name:raw.name||raw.productName,code:raw.code,unit:raw.unit,active:raw.isActive===true||raw.isActive===1,approvalStatus:raw.approvalStatus,lotPolicy:raw.lotPolicy,supplierTax:raw.supplierTax,supplierName:raw.supplierName,packKg:Number(raw.packageWeightKg||0),index:r};})
 ];
}
async function prepare(c:Context<Env>,invoiceId:string,dispatchId:string){
 const db=c.env.DB;
 const [owners,companies]=await Promise.all([
 db.prepare("SELECT tax_number FROM main_companies WHERE slug=? AND is_active=1 LIMIT 2").bind(tenant).all<Row>(),
 db.prepare("SELECT id FROM companies WHERE main_company_slug=? AND tax_no=? AND deleted_at IS NULL AND is_active=1 AND UPPER(COALESCE(NULLIF(company_type,''),type,''))='SUPPLIER' LIMIT 2").bind(tenant,KOZBEY.tax).all<Row>()]);
 if(owners.results.length!==1||companies.results.length!==1||companies.results[0]?.id!==KOZBEY.companyId)stop("KOZBEY_COMPANY_NOT_UNIQUE");
 const ownTax=st(owners.results[0]?.tax_number);
 const [invoice,dispatch]=await Promise.all([fromDocument(c,invoiceId,ownTax),fromDocument(c,dispatchId,ownTax)]);
 if(invoice.d.document_type!=="GELEN_FATURA"||dispatch.d.document_type!=="GELEN_IRSALIYE"||invoice.items.length!==dispatch.items.length||!invoice.items.length||invoice.references.length!==1||invoice.references[0]?.no!==dispatch.d.document_no||invoice.references[0]?.date!==dispatch.d.issue_date)stop("KOZBEY_INVOICE_DISPATCH_REQUIRED");
 const items=[];
 for(const item of dispatch.items){
  const other=invoice.items.find(v=>sameKozbeyItem(item,v));
  if(!other||item.quantity!==other.quantity)stop("KOZBEY_PAIR_ITEM_MISMATCH");
  const candidates=await productCandidates(c,item);
  const choice=selectKozbeyCatalog(item,candidates,other.vatRate);
  const refs=[{doc:dispatch,line:dispatch.ls[item.lineNo-1]!},{doc:invoice,line:invoice.ls[other.lineNo-1]!}];
  const proposal="productId" in choice?choice.productId:"";
  const opposing=refs.some(x=>st(x.line.product_id)&&st(x.line.product_id)!==proposal);
  const offer=opposing?{action:"REVIEW_EXISTING_LINE_PRODUCT" as const}:choice;
  items.push({item,vatRate:other.vatRate,choice:offer,candidate:candidates.find(v=>v.id===proposal),refs});
 }
 const snapshot=async(s:typeof invoice)=>({id:s.d.id,version:s.d.updated_at,xml:s.a.id,xmlVersion:s.a.updated_at,sourceSha:s.sourceSha,revision:s.revision,providerStamp:s.providerStamp,location:s.location?.id??null,locationVersion:s.location?.updated_at??null});
 const fingerprint=await sha({invoice:await snapshot(invoice),dispatch:await snapshot(dispatch),items:items.map(({item,choice,candidate,refs,vatRate})=>({item,choice,vatRate,candidateVersion:candidate?.index.updated_at,refs:refs.map(x=>[x.line.id,x.line.updated_at,x.line.product_id])}))});
 return{fingerprint,invoice,dispatch,items,ownTax};
}
function assertion(db:D1Database,condition:string,...args:unknown[]){return db.prepare("SELECT CASE WHEN "+condition+" THEN 1 ELSE abs(-9223372036854775808) END AS ok").bind(...args);}
async function apply(c:Context<Env>,plan:Awaited<ReturnType<typeof prepare>>,actor:string){
 const db=c.env.DB,ts=new Date().toISOString(),checks:D1PreparedStatement[]=[],writes:D1PreparedStatement[]=[];
 checks.push(assertion(db,`(SELECT COUNT(*) FROM companies WHERE main_company_slug=? AND tax_no=? AND deleted_at IS NULL AND is_active=1)=1 AND EXISTS(SELECT 1 FROM companies WHERE main_company_slug=? AND id=? AND tax_no=? AND deleted_at IS NULL AND is_active=1 AND UPPER(COALESCE(NULLIF(company_type,''),type,''))='SUPPLIER') AND EXISTS(SELECT 1 FROM main_companies WHERE slug=? AND is_active=1 AND tax_number=?)`,tenant,KOZBEY.tax,tenant,KOZBEY.companyId,KOZBEY.tax,tenant,plan.ownTax));
 for(const source of [plan.invoice,plan.dispatch]){
  checks.push(assertion(db,`EXISTS(SELECT 1 FROM accounting_documents WHERE ${tableGuard} AND deleted_at IS NULL AND duplicate_of_id IS NULL AND status=? AND posted_at IS ? AND direction='INCOMING' AND party_company_id=? AND party_tax_no=? AND xml_file_asset_id=? AND uuid=? AND raw_metadata=?)
  AND EXISTS(SELECT 1 ${xmlIndex} AND r.id=? AND a.updated_at=? AND a.sha256 IS ? AND a.preview_storage_key IS ?)
  AND (SELECT COUNT(*) FROM accounting_document_lines WHERE main_company_slug=? AND document_id=?)=?`,
   tenant,source.d.id,source.d.updated_at,source.d.status,source.d.posted_at??null,KOZBEY.companyId,KOZBEY.tax,source.a.id,source.d.uuid,source.d.raw_metadata,
   tenant,source.a.id,source.d.id,source.a.relId,source.a.updated_at,source.a.sha256??null,source.a.preview_storage_key??null,
   tenant,source.d.id,source.ls.length));
  if(source.location)checks.push(assertion(db,`(SELECT COUNT(*) ${locIndex})=1 AND EXISTS(SELECT 1 ${locIndex} AND l.id=? AND l.updated_at=? AND l.provider_file_id=? AND l.provider_modified_at=?)`,
   tenant,source.a.id,tenant,source.a.id,source.location.id,source.location.updated_at,source.location.provider_file_id,source.location.provider_modified_at));
 }
 for(const v of plan.items){
  if(!("productId" in v.choice))continue;
  const code=v.item.catalogCode,product=v.choice.productId,action=v.choice.action,key=proofKey(v.item);
  if(v.candidate){
   // A concurrently created competing card invalidates the entire batch.
   checks.push(assertion(db,"(SELECT COUNT(*) FROM products WHERE main_company_slug=? AND (legacy_id=? OR normalized_name=?))+(SELECT COUNT(*) FROM json_store WHERE (main_company_slug=? OR main_company_slug IS NULL) AND scope='BOYAHANE_APPROVED_PRODUCT' AND json_valid(data) AND upper(json_extract(data,'$.code'))=?)=1",
    tenant,code,exactProductKey(v.item.name),tenant,code));
   const p=v.candidate.index;
   if(v.candidate.source==="PRODUCTS")checks.push(assertion(db,`EXISTS(SELECT 1 FROM products WHERE ${tableGuard} AND is_active=1 AND legacy_id=? AND raw IS ?)`,tenant,p.id,p.updated_at,code,p.raw??null));
   else checks.push(assertion(db,"EXISTS(SELECT 1 FROM json_store WHERE id=? AND scope='BOYAHANE_APPROVED_PRODUCT' AND main_company_slug IS ? AND updated_at=? AND data=?)",p.id,p.main_company_slug??null,p.updated_at,p.data));
  }else if(action==="CREATE_AMB"){
   checks.push(assertion(db,"NOT EXISTS(SELECT 1 FROM products WHERE main_company_slug=? AND (id=? OR legacy_id=? OR normalized_name=?)) AND NOT EXISTS(SELECT 1 FROM json_store WHERE (main_company_slug=? OR main_company_slug IS NULL) AND scope='BOYAHANE_APPROVED_PRODUCT' AND json_valid(data) AND upper(json_extract(data,'$.code'))=?)",
    tenant,product,code,exactProductKey(v.item.name),tenant,code));
   writes.push(db.prepare(`INSERT INTO products(id,main_company_slug,legacy_id,name,normalized_name,unit,default_vat_rate,is_active,raw,created_at,updated_at)
    VALUES(?,?,?,?,?,'ADET',?,1,?,?,?)`).bind(product,tenant,code,v.item.name,exactProductKey(v.item.name),v.vatRate,
      JSON.stringify({lotPolicy:"NONE",supplierTax:KOZBEY.tax,supplierCompanyId:KOZBEY.companyId,packageWeightKg:v.item.packKg,supplierItemCode:v.item.sellerCode,source:KOZBEY.scope}),ts,ts));
  }
  checks.push(assertion(db,`NOT EXISTS(SELECT 1 FROM json_store WHERE id=? AND (scope IS NOT ? OR main_company_slug IS NOT ? OR CASE WHEN json_valid(data) THEN json_extract(data,'$.productId') IS NOT ? OR json_extract(data,'$.supplierCode') IS NOT ? OR json_extract(data,'$.unit') IS NOT ? OR json_extract(data,'$.packKg') IS NOT ? ELSE 1 END))`,key,KOZBEY.scope,tenant,product,v.item.sellerCode,v.item.unit,v.item.packKg));
  const evidence={productId:product,productSource:v.choice.source,status:action==="REFERENCE_PENDING"?"PENDING_BOYAHANE_APPROVAL":"CATALOG_VERIFIED",lotPolicy:"NONE",catalogCode:code,supplierCode:v.item.sellerCode,unit:v.item.unit,packKg:v.item.packKg,sourceInvoice:plan.invoice.d.id,sourceDispatch:plan.dispatch.d.id,invoiceSha:plan.invoice.sourceSha,dispatchSha:plan.dispatch.sourceSha,actor,verifiedAt:ts};
  writes.push(db.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING")
   .bind(key,KOZBEY.scope,tenant,key,JSON.stringify(evidence),ts,ts));
  for(const ref of v.refs){
   const line=ref.line;
   checks.push(assertion(db,`EXISTS(SELECT 1 FROM accounting_document_lines WHERE ${tableGuard} AND document_id=? AND product_id IS ? AND raw_metadata IS ? AND quantity=? AND unit_code=?)`,
    tenant,line.id,line.updated_at,ref.doc.d.id,line.product_id??null,line.raw_metadata??null,line.quantity,v.item.unit));
   if(!statusEditable(ref.doc.d))continue;
   if(action==="REFERENCE_PENDING"){
    const pending=json(line.raw_metadata);
    if(pending.kozbeyCatalogProof!==key||pending.lotRequired!==false||pending.lotPolicy!=="NONE")
     writes.push(db.prepare("UPDATE accounting_document_lines SET raw_metadata=?,updated_at=? WHERE main_company_slug=? AND id=?")
       .bind(JSON.stringify({...pending,lotPolicy:"NONE",lotRequired:false,routingType:"EXPENSE",chemicalComplianceReview:true,kozbeyCatalogProof:key}),ts,tenant,line.id));
    continue;
   }
   if(v.choice.source!=="PRODUCTS")continue;
   const raw=json(line.raw_metadata);
   if(line.product_id===product&&raw.kozbeyCatalogProof===key)continue;
   // Do not rewrite source quantity/unit or routing/stock state.
   writes.push(db.prepare("UPDATE accounting_document_lines SET product_id=?,raw_metadata=?,updated_at=? WHERE main_company_slug=? AND id=?")
    .bind(product,JSON.stringify({...raw,lotPolicy:"NONE",lotRequired:false,kozbeyCatalogProof:key}),ts,tenant,line.id));
  }
 }
 for(const d of [plan.invoice.d,plan.dispatch.d].filter(statusEditable)){
  if(plan.items.some(v=>v.choice.action==="REFERENCE_PENDING"))writes.push(db.prepare(`UPDATE accounting_document_issues SET is_resolved=1,resolved_at=?
   WHERE main_company_slug=? AND document_id=? AND issue_code='LOT_REQUIRED' AND is_resolved=0 AND NOT EXISTS(
     SELECT 1 FROM accounting_document_lines l WHERE l.main_company_slug=? AND l.document_id=? AND (json_extract(l.raw_metadata,'$.lotRequired')=1 OR upper(COALESCE(json_extract(l.raw_metadata,'$.lotPolicy'),''))='REQUIRED')
   )`).bind(ts,tenant,d.id,tenant,d.id));
 }
 const results=writes.length?await db.batch([...checks,...writes]):[];
 return {wroteCatalog:results.slice(checks.length).some(r=>Number(r.meta?.changes)>0),stockWrites:false,financialPosting:false};
}
export function registerKozbeyXmlCatalogRoutes(app:Hono<Env>){
 app.put(route,async c=>{
  const input=await c.req.json<Row>().catch(()=>null);
  if(!input||!idOk(input.invoiceId)||(input.dispatchId&&!idOk(input.dispatchId))||(input.dispatchNumber&&!dispatchNoOk(input.dispatchNumber))||(input.dispatchId&&input.dispatchNumber)||(input.confirm===true&&!input.dispatchId&&!input.dispatchNumber)||st(input.invoiceId).toLowerCase()===st(input.dispatchId).toLowerCase())return c.json({ok:false,error:{code:"KOZBEY_DOCUMENT_PAIR_REQUIRED"}},400);
  const [gate,user]=await Promise.all([operatorAccess(c,"PUT",input),getAuthenticatedUser(c)]);
  if(gate?.tenant!==tenant||!user?.id||!canManageOwnCompanyStorage(user,tenant))return c.json({ok:false,error:{code:"KOZBEY_OWNER_REQUIRED"}},403);
  try{
   let dispatchId=st(input.dispatchId);
   if(!dispatchId&&input.dispatchNumber){
    const matches=(await c.env.DB.prepare(`SELECT id FROM accounting_documents WHERE main_company_slug=? AND party_company_id=? AND party_tax_no=? AND document_no=? AND direction='INCOMING' AND document_type='GELEN_IRSALIYE' AND record_scope='OFFICIAL' AND deleted_at IS NULL AND duplicate_of_id IS NULL LIMIT 2`).bind(tenant,KOZBEY.companyId,KOZBEY.tax,st(input.dispatchNumber)).all<Row>()).results;
    if(matches.length!==1||st(matches[0]!.id).toLowerCase()===st(input.invoiceId).toLowerCase())stop("KOZBEY_DISPATCH_NOT_UNIQUE");
    dispatchId=st(matches[0]!.id);
   }
   if(!dispatchId){
    const owner=await c.env.DB.prepare("SELECT tax_number FROM main_companies WHERE slug=? AND is_active=1").bind(tenant).first<Row>();
    const invoice=await fromDocument(c,input.invoiceId,st(owner?.tax_number));
    if(invoice.d.document_type!=="GELEN_FATURA"||invoice.references.length!==1)stop("KOZBEY_DISPATCH_REFERENCE_REQUIRED");
    const ref=invoice.references[0]!;
    const matches=(await c.env.DB.prepare(`SELECT id FROM accounting_documents WHERE main_company_slug=? AND party_company_id=? AND party_tax_no=? AND document_no=? AND issue_date=? AND direction='INCOMING' AND document_type='GELEN_IRSALIYE' AND record_scope='OFFICIAL' AND deleted_at IS NULL AND duplicate_of_id IS NULL LIMIT 2`).bind(tenant,KOZBEY.companyId,KOZBEY.tax,ref.no,ref.date).all<Row>()).results;
    if(matches.length!==1)stop("KOZBEY_DISPATCH_NOT_UNIQUE");
    dispatchId=st(matches[0]!.id);
   }
   const plan=await prepare(c,input.invoiceId,dispatchId);
   if(input.confirm===true&&input.fingerprint!==plan.fingerprint)return c.json({ok:false,error:{code:"KOZBEY_PREVIEW_STALE"}},409);
   const status=input.confirm===true?await apply(c,plan,user.id):{wroteCatalog:false,stockWrites:false,financialPosting:false};
   return c.json({ok:true,data:{...status,status:input.confirm===true?"CATALOG_APPLIED":"PREVIEW_READY",fingerprint:plan.fingerprint,invoiceNo:plan.invoice.d.document_no,dispatchId,dispatchNo:plan.dispatch.d.document_no,rows:plan.items.map(v=>({code:v.item.catalogCode,sellerCode:v.item.sellerCode,name:v.item.name,unit:v.item.unit,packKg:v.item.packKg,action:v.choice.action,productId:"productId" in v.choice?v.choice.productId:null}))}});
  }catch{return c.json({ok:false,error:{code:"KOZBEY_SOURCE_OR_CATALOG_REVIEW"}},409);}
 });
}

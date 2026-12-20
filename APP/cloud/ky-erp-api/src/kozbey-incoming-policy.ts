import type {Context} from "hono";
import {KOZBEY,readKozbeyXml,type KozItem} from "./kozbey-xml-catalog-core.ts";
import {readFileHubAssetForMail} from "./file-hub-cloud-oauth.ts";
import {officePairSha} from "./isnet-office-strict-pair.ts";
import {exactProductKey} from "./e-belge-exact-product.ts";
type Row=Record<string,any>;
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
const text=(v:unknown)=>String(v??"").trim();
// This hook runs only on an incoming invoice backed by a fresh canonical R2 XML hash.
// No PDF/OCR, manual metadata, dispatch-only guess, payment, receipt, or auto-post.
export async function readKozbeyAutoInvoiceItems(c:Context<Env>,slug:string,p:Row,asset:Row,companyId:string){
 if(slug!==KOZBEY.tenant||companyId!==KOZBEY.companyId||p.partyTaxNo!==KOZBEY.tax||p.direction!=="INCOMING"||p.documentType!=="GELEN_FATURA"||
  p.rawMetadata?.ublVerified!==true||asset.ext!=="XML"||p.directionNeedsReview===true||(p.recordScope&&p.recordScope!=="OFFICIAL"))return null;
 try{
  const assetRow=await c.env.DB.prepare("SELECT id,size_bytes,sha256,updated_at FROM file_hub_assets WHERE main_company_slug=? AND id=? AND source_type='ACCOUNTING_STAGING' AND status='AVAILABLE' AND extension='XML' AND preview_storage_key IS NOT NULL").bind(slug,asset.id).first<Row>();
  if(!assetRow||!/^[a-f0-9]{64}$/.test(text(assetRow.sha256))||Number(assetRow.size_bytes)<=0||Number(assetRow.size_bytes)>8*1024*1024)return null;
  const own=await c.env.DB.prepare("SELECT tax_number FROM main_companies WHERE slug=? AND is_active=1").bind(slug).first<Row>();
  const bytes=Uint8Array.from((await readFileHubAssetForMail(c,slug,assetRow.id,8*1024*1024)).bytes).buffer;
  if(bytes.byteLength!==Number(assetRow.size_bytes)||await officePairSha(bytes)!==assetRow.sha256)return null;
  const proof=readKozbeyXml(bytes,{main_company_slug:slug,party_company_id:companyId,party_tax_no:p.partyTaxNo,direction:p.direction,record_scope:"OFFICIAL",document_type:p.documentType,uuid:p.uuid,document_no:p.documentNo,issue_date:p.issueDate},text(own?.tax_number));
  return {asset:assetRow,items:proof.items};
 }catch{return null;}
}
export async function createVerifiedKozbeyAmb(c:Context<Env>,slug:string,source:{asset:Row;items:KozItem[]}|null,line:Row){
 if(!source||slug!==KOZBEY.tenant)return false;
 const item=source.items.find(x=>x.lineNo===line.lineNo);
 if(!item||!item.catalogCode.startsWith("AMB.")||item.unit!=="C62"||typeof item.vatRate!=="number"||
  item.catalogCode!==line.productCode||item.sellerCode!==line.supplierProductCode||item.name!==line.description||item.quantity!==line.quantity||item.unit!==line.unitCode)return false;
 const key=exactProductKey(item.name),id=`kozbey-xml:${item.catalogCode}`,ts=new Date().toISOString();
 try{
 const result=await c.env.DB.prepare(`INSERT INTO products(id,main_company_slug,legacy_id,name,normalized_name,unit,default_vat_rate,is_active,raw,created_at,updated_at)
  SELECT ?,?,?,?,?,'ADET',?,1,?,?,?
 WHERE EXISTS(SELECT 1 FROM companies WHERE main_company_slug=? AND id=? AND tax_no=? AND is_active=1 AND deleted_at IS NULL AND UPPER(COALESCE(NULLIF(company_type,''),type,''))='SUPPLIER')
 AND EXISTS(SELECT 1 FROM file_hub_assets WHERE main_company_slug=? AND id=? AND sha256=? AND updated_at=? AND extension='XML' AND status='AVAILABLE' AND source_type='ACCOUNTING_STAGING')
 AND NOT EXISTS(SELECT 1 FROM products WHERE main_company_slug=? AND (legacy_id=? OR normalized_name=? OR id=?))
 AND NOT EXISTS(SELECT 1 FROM json_store WHERE (main_company_slug=? OR main_company_slug IS NULL) AND scope='BOYAHANE_APPROVED_PRODUCT' AND json_valid(data) AND upper(json_extract(data,'$.code'))=?)
 ON CONFLICT(id) DO NOTHING`).bind(id,slug,item.catalogCode,item.name,key,item.vatRate,
  JSON.stringify({lotPolicy:"NONE",supplierTax:KOZBEY.tax,supplierCompanyId:KOZBEY.companyId,packageWeightKg:item.packKg,supplierItemCode:item.sellerCode,source:KOZBEY.scope,sourceXmlSha:source.asset.sha256}),ts,ts,
  slug,KOZBEY.companyId,KOZBEY.tax,slug,source.asset.id,source.asset.sha256,source.asset.updated_at,slug,item.catalogCode,key,id,slug,item.catalogCode).run();
 return Number(result.meta.changes)===1;
 }catch{return false;}
}

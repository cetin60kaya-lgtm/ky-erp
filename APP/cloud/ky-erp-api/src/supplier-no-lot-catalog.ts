import type { Context } from "hono";
import { exactProductKey,exactPackageKg } from "./e-belge-exact-product.ts";
import { parseCanonicalEBelgeUbl } from "./e-belge-ubl.ts";
import { parseSoapXml } from "./isnet-soap-read.ts";
import { validateOfficeArchiveXml } from "./isnet-office-archive-identity.ts";
import { officePairSha } from "./isnet-office-strict-pair.ts";
import { readFileHubAssetForMail } from "./file-hub-cloud-oauth.ts";
import { activeSupplierRole } from "./supplier-lot-preference.ts";
type Row=Record<string,any>;
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Node={local:string;uri:string;text:string;children:Node[]};
const U="urn:oasis:names:specification:ubl:schema:xsd:",A=U+"CommonAggregateComponents-2",B=U+"CommonBasicComponents-2";
const text=(v:unknown)=>String(v??"").trim();
const scalar=(a:Node[],name:string)=>a.length===1&&a[0]?.local===name&&!a[0].children.length?text(a[0].text):"";
const children=(n:Node,uri:string,local:string)=>n.children.filter(x=>x.uri===uri&&x.local===local);
const smallSku=/^[A-Z0-9][A-Z0-9._/-]{1,63}$/;
export function verifiedSupplierCatalogItems(bytes:ArrayBuffer,source:Row,taxNumber:string){
 const xml=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
 const identity=validateOfficeArchiveXml(bytes,{source:"INVOICE_IN",ettn:text(source.uuid).toLowerCase()},taxNumber,source.issueDate,source.issueDate);
 const parsed=parseCanonicalEBelgeUbl(xml,"INCOMING");
 if(identity.no!==source.documentNo||identity.direction!=="INCOMING"||parsed.rawMetadata?.ublVerified!==true||parsed.supplierTaxNo!==source.partyTaxNo||parsed.customerTaxNo!==taxNumber)return [];
 const root:Node=parseSoapXml(xml);
 const originals=children(root,A,"InvoiceLine");
 if(!originals.length||originals.length>24||originals.length!==parsed.lines.length)return [];
 const out=[];
 for(const [i,n] of originals.entries()){
  const line=parsed.lines[i],name=text(line.description),unit=text(line.unitCode),seller=text(line.supplierProductCode),qty=Number(line.quantity);
  const items=children(n,A,"Item"),ids=items.flatMap(item=>children(item,A,"SellersItemIdentification")).flatMap(x=>children(x,B,"ID"));
  const taxes=children(n,A,"TaxTotal").flatMap(x=>children(x,A,"TaxSubtotal")).filter(t=>children(t,A,"TaxCategory").flatMap(x=>children(x,A,"TaxScheme")).flatMap(x=>children(x,B,"TaxTypeCode")).some(x=>scalar([x],"TaxTypeCode")==="0015"));
  const vat=scalar(taxes.flatMap(x=>children(x,B,"Percent")),"Percent");
  const pack=exactPackageKg(name),packHits=[...name.matchAll(/(?<![\d.,])\d+(?:[.,]\d+)?\s*(?:KG|KILOGRAM|KİLOGRAM|KILO|KİLO)\b/gi)].length;
  if(!smallSku.test(seller)||items.length!==1||scalar(ids,"ID")!==seller||!["C62","KGM"].includes(unit)||!Number.isFinite(qty)||qty<=0||
   unit==="C62"&&!Number.isSafeInteger(qty)||!name||name.length>180||packHits>1||pack>1000||unit==="KGM"&&pack||line.lotNo||!/^\d{1,3}(?:\.0+)?$/.test(vat)||Number(vat)>100)continue;
  out.push({lineNo:i+1,name,seller,qty,unit,pack,vatRate:Number(vat)});
 }
 return out.filter(v=>parsed.lines.filter((p:Row)=>text(p.supplierProductCode)===v.seller).length===1);
}
type Evidence=Awaited<ReturnType<typeof readSupplierCatalogSource>>;
export async function readSupplierCatalogSource(c:Context<Env>,slug:string,doc:Row,asset:Row,companyId:string){
 if(doc.direction!=="INCOMING"||doc.documentType!=="GELEN_FATURA"||doc.rawMetadata?.ublVerified!==true||doc.directionNeedsReview===true||
   asset.ext!=="XML"||!/^\d{10,11}$/.test(text(doc.partyTaxNo))||doc.recordScope&&doc.recordScope!=="OFFICIAL")return null;
 try{
  const [row,owner,supplier]=await Promise.all([
   c.env.DB.prepare("SELECT id,size_bytes,sha256,updated_at FROM file_hub_assets WHERE main_company_slug=? AND id=? AND source_type='ACCOUNTING_STAGING' AND extension='XML' AND status='AVAILABLE' AND preview_storage_key IS NOT NULL").bind(slug,asset.id).first<Row>(),
   c.env.DB.prepare("SELECT tax_number FROM main_companies WHERE slug=? AND is_active=1").bind(slug).first<Row>(),
   c.env.DB.prepare("SELECT id,tax_no,company_type,type,is_active,deleted_at FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL").bind(slug,companyId).first<Row>()
  ]);
  if(!row||!owner||!supplier||!activeSupplierRole(supplier)||supplier.tax_no!==doc.partyTaxNo||
    !/^[a-f0-9]{64}$/.test(text(row.sha256))||Number(row.size_bytes)<=0||Number(row.size_bytes)>8*1024*1024)return null;
  const bytes=Uint8Array.from((await readFileHubAssetForMail(c,slug,row.id,8*1024*1024)).bytes).buffer;
  if(bytes.byteLength!==Number(row.size_bytes)||await officePairSha(bytes)!==row.sha256)return null;
  return {asset:row,items:verifiedSupplierCatalogItems(bytes,doc,text(owner.tax_number)),companyId,supplierTax:supplier.tax_no};
 }catch{return null;}
}
export async function createNoLotSupplierCatalogItem(c:Context<Env>,slug:string,evidence:Evidence,line:Row){
 const item=evidence?.items.find(x=>x.lineNo===line.lineNo);
 if(!evidence||!item||item.name!==line.description||item.seller!==line.supplierProductCode||item.qty!==line.quantity||item.unit!==line.unitCode)return false;
 // A supplier CODE, not a description or price, defines the durable product identity.
 const id="supplier-xml:"+await officePairSha(Uint8Array.from(new TextEncoder().encode(JSON.stringify([slug,evidence.companyId,item.seller]))).buffer);
 const now=new Date().toISOString(),key=exactProductKey(item.name);
 try{
  const res=await c.env.DB.prepare(`INSERT INTO products(id,main_company_slug,legacy_id,name,normalized_name,unit,default_vat_rate,is_active,raw,created_at,updated_at)
   SELECT ?,?,?,?,?,?,?,1,?,?,?
   WHERE EXISTS(SELECT 1 FROM file_hub_assets WHERE main_company_slug=? AND id=? AND sha256=? AND updated_at=? AND status='AVAILABLE' AND source_type='ACCOUNTING_STAGING')
   AND EXISTS(SELECT 1 FROM companies WHERE id=? AND main_company_slug=? AND tax_no=? AND is_active=1 AND deleted_at IS NULL AND UPPER(COALESCE(NULLIF(company_type,''),type,'')) IN ('SUPPLIER','BOTH','TEDARIKCI','TEDARİKÇİ'))
   AND NOT EXISTS(SELECT 1 FROM products WHERE main_company_slug=? AND (id=? OR legacy_id=? OR normalized_name=?))
   AND NOT EXISTS(SELECT 1 FROM json_store WHERE scope='BOYAHANE_APPROVED_PRODUCT' AND (main_company_slug=? OR main_company_slug IS NULL) AND json_valid(data) AND upper(COALESCE(json_extract(data,'$.code'),''))=?)
   ON CONFLICT(id) DO NOTHING`).bind(id,slug,item.seller,item.name,key,item.unit==="C62"?"ADET":"KG",item.vatRate,
    JSON.stringify({supplierCatalogCompanyId:evidence.companyId,supplierCatalogTax:evidence.supplierTax,supplierItemCode:item.seller,supplierItemUnit:item.unit,
      packageWeightKg:item.pack,lotPolicy:"NONE",catalogSource:"VERIFIED_XML_NO_LOT_V1",sourceXmlSha:evidence.asset.sha256}),now,now,
    slug,evidence.asset.id,evidence.asset.sha256,evidence.asset.updated_at,evidence.companyId,slug,evidence.supplierTax,slug,id,item.seller,key,slug,item.seller).run();
  return Number(res.meta?.changes)===1;
 }catch{return false;}
}

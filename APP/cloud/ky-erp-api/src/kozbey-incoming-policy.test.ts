import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {build} from "esbuild";
import {resolve} from "node:path";
import {eBelgeProductRouting,getEBelgeSupplierProfile} from "./e-belge-product-store.ts";
import {KOZBEY,verifiedKozbeySupplier} from "./kozbey-xml-catalog-core.ts";
const active={id:KOZBEY.companyId,tax_no:KOZBEY.tax,is_active:1,company_type:"SUPPLIER"};
test("only the exact same-tenant active Kozbey supplier profile receives no-LOT eligibility",async()=>{
 const p=await getEBelgeSupplierProfile({env:{DB:{prepare:(sql:string)=>({bind:()=>({first:async()=>sql.startsWith("SELECT id,name")?active:null})})}}} as any,KOZBEY.tenant,KOZBEY.companyId);
 assert.equal(p.kozbeyNoLotVerified,true);assert.equal(p.requireLot,false);
 assert.equal(verifiedKozbeySupplier("other",active),false);
 assert.equal(verifiedKozbeySupplier(KOZBEY.tenant,{...active,tax_no:"0000000000"}),false);
 assert.equal(verifiedKozbeySupplier(KOZBEY.tenant,{...active,company_type:"CUSTOMER"}),false);
 assert.equal(verifiedKozbeySupplier(KOZBEY.tenant,{...active,is_active:0}),false);
});
test("WHITE and SIM at verified Kozbey are not LOT receipts; other suppliers and outgoing rules stay unchanged",()=>{
 const scoped={kozbeyNoLotVerified:true,requireLot:false};
 for(const description of ["POLAR WHITE","SİM TUTKALI"]){
  const line={description,documentDirection:"INCOMING",documentPartyTaxNo:KOZBEY.tax,product_code:"TKB.100235",unit_code:"C62"};
  const safe=eBelgeProductRouting(null,line,scoped);
  assert.equal(safe.routing,"EXPENSE");assert.equal(safe.lotRequired,false);assert.equal(safe.chemicalComplianceReview,true);
  assert.equal(eBelgeProductRouting(null,line,{isChemicalSupplier:true,requireLot:false}).lotRequired,true);
  assert.equal(eBelgeProductRouting(null,{...line,documentPartyTaxNo:"different"},scoped).lotRequired,true);
  assert.equal(eBelgeProductRouting(null,{...line,documentDirection:"OUTGOING"},scoped).kozbeyNoLot,undefined);
 }
});
test("only exact Kozbey-owned packaging goes to CONSUMABLE, never Boyahane; no inferred C62/KGM",()=>{
 const product={id:"kozbey-xml:AMB.100307",code:"AMB.100307",name:"KOZBEY POŞET (25 KG)",raw:{supplierCompanyId:KOZBEY.companyId,supplierTax:KOZBEY.tax,lotPolicy:"NONE",supplierItemCode:"309",packageWeightKg:25}};
 const line={description:product.name,product_code:product.code,supplier_product_code:"309",unit_code:"C62",documentDirection:"INCOMING",documentPartyTaxNo:KOZBEY.tax};
 const p={kozbeyNoLotVerified:true};
 assert.equal(eBelgeProductRouting(product,line,p).routing,"CONSUMABLE");
 assert.equal(eBelgeProductRouting(product,line,p).defaultUnit,null);
 for(const x of [{...line,unit_code:"KGM"},{...line,supplier_product_code:"310"},{...line,description:"KOZBEY POŞET (30 KG)"}])
  assert.equal(eBelgeProductRouting(product,x,p).routing,"EXPENSE");
});

test("automatic current invoice card requires exact scoped SKU and unchanged XML evidence; duplicate replay is a no-op",async()=>{
 const result=await build({entryPoints:[resolve("src/kozbey-incoming-policy.ts")],bundle:true,platform:"node",format:"esm",write:false,plugins:[{name:"offline-proof",setup(p){
  p.onResolve({filter:/file-hub-cloud-oauth/},()=>({path:"none",namespace:"qa"}));
  p.onLoad({filter:/none/,namespace:"qa"},()=>({contents:"export function readFileHubAssetForMail(){throw Error('offline')};"}));
 }}]});
 const mod=await import("data:text/javascript;base64,"+Buffer.from(result.outputFiles[0]!.contents).toString("base64"));
 const db=new DatabaseSync(":memory:");
 try{
  db.exec(`CREATE TABLE products(id PRIMARY KEY,main_company_slug,legacy_id,name,normalized_name,unit,default_vat_rate,is_active,raw,created_at,updated_at);
   CREATE TABLE companies(main_company_slug,id,tax_no,is_active,deleted_at,company_type,type);
   CREATE TABLE file_hub_assets(main_company_slug,id,sha256,updated_at,extension,status,source_type);
   CREATE TABLE json_store(id,main_company_slug,scope,data);CREATE TABLE stock_movements(id);CREATE TABLE accounting_ledger_entries(id);`);
  const h="f".repeat(64),source={asset:{id:"qa-xml",sha256:h,updated_at:"v1"},items:[{lineNo:1,catalogCode:"AMB.100307",sellerCode:"309",name:"KOZBEY POŞET (25 KG)",quantity:2,unit:"C62",packKg:25,vatRate:20}]};
  const row={lineNo:1,productCode:"AMB.100307",supplierProductCode:"309",description:"KOZBEY POŞET (25 KG)",quantity:2,unitCode:"C62"};
  db.prepare("INSERT INTO companies VALUES(?,?,?,1,NULL,'SUPPLIER','SUPPLIER')").run(KOZBEY.tenant,KOZBEY.companyId,KOZBEY.tax);
  db.prepare("INSERT INTO file_hub_assets VALUES(?,'qa-xml',?,'wrong','XML','AVAILABLE','ACCOUNTING_STAGING')").run(KOZBEY.tenant,h);
  const c={env:{DB:{prepare:(q:string)=>({bind:(...v:any[])=>({run:async()=>({meta:db.prepare(q).run(...v)})})})}}};
  assert.equal(await mod.createVerifiedKozbeyAmb(c,KOZBEY.tenant,source,row),false);
  db.exec("UPDATE file_hub_assets SET updated_at='v1'");
  assert.equal(await mod.createVerifiedKozbeyAmb(c,"foreign",source,row),false);
  assert.equal(await mod.createVerifiedKozbeyAmb(c,KOZBEY.tenant,source,{...row,supplierProductCode:"310"}),false);
  assert.equal(await mod.createVerifiedKozbeyAmb(c,KOZBEY.tenant,source,{...row,unitCode:"KGM"}),false);
  assert.equal(await mod.createVerifiedKozbeyAmb(c,KOZBEY.tenant,source,row),true);
  assert.equal(await mod.createVerifiedKozbeyAmb(c,KOZBEY.tenant,source,row),false);
  const product=db.prepare("SELECT * FROM products").all();
  assert.equal(product.length,1);assert.equal(product[0]!.unit,"ADET");assert.equal(product[0]!.default_vat_rate,20);
  assert.equal(JSON.parse(String(product[0]!.raw)).lotPolicy,"NONE");
  assert.equal(db.prepare("SELECT * FROM stock_movements").all().length,0);
  assert.equal(db.prepare("SELECT * FROM accounting_ledger_entries").all().length,0);
 }finally{db.close();}
});

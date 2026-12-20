import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {build} from "esbuild";
import {resolve} from "node:path";

test("explicit NO_TRACK current supplier XML keeps same stable seller code and never duplicates or reinterprets quantity",async()=>{
 const r=await build({entryPoints:[resolve("src/supplier-no-lot-catalog.ts")],bundle:true,platform:"node",format:"esm",write:false,plugins:[{name:"offline",setup(p){
   p.onResolve({filter:/file-hub-cloud-oauth/},()=>({path:"off",namespace:"local"}));
   p.onLoad({filter:/off/,namespace:"local"},()=>({contents:'export function readFileHubAssetForMail(){throw Error("OFFLINE")};'}));
 }}]});
 const m=await import("data:text/javascript;base64,"+Buffer.from(r.outputFiles[0]!.contents).toString("base64"));
 const doc={uuid:"9abc1122-1212-4141-aaba-000000000001",issueDate:"2026-12-21",documentNo:"QAF2026000000123",partyTaxNo:"1234567890"};
 const owner="23456789012",N="urn:oasis:names:specification:ubl:schema:xsd:";
 const xml=(sell="PCK.102",qty="2",unit="C62")=>Uint8Array.from(new TextEncoder().encode(`<?xml version="1.0"?><Invoice xmlns="${N}Invoice-2" xmlns:a="${N}CommonAggregateComponents-2" xmlns:b="${N}CommonBasicComponents-2">
 <b:ID>${doc.documentNo}</b:ID><b:UUID>${doc.uuid}</b:UUID><b:IssueDate>${doc.issueDate}</b:IssueDate>
 <a:AccountingSupplierParty><a:Party><a:PartyIdentification><b:ID schemeID="VKN">${doc.partyTaxNo}</b:ID></a:PartyIdentification></a:Party></a:AccountingSupplierParty>
 <a:AccountingCustomerParty><a:Party><a:PartyIdentification><b:ID schemeID="TCKN">${owner}</b:ID></a:PartyIdentification></a:Party></a:AccountingCustomerParty>
 <a:InvoiceLine><b:ID>1</b:ID><b:InvoicedQuantity unitCode="${unit}">${qty}</b:InvoicedQuantity><a:TaxTotal><a:TaxSubtotal><b:Percent>20</b:Percent><a:TaxCategory><a:TaxScheme><b:TaxTypeCode>0015</b:TaxTypeCode></a:TaxScheme></a:TaxCategory></a:TaxSubtotal></a:TaxTotal><a:Item><b:Name>Ambalaj 25 KG</b:Name><a:SellersItemIdentification><b:ID>${sell}</b:ID></a:SellersItemIdentification></a:Item></a:InvoiceLine></Invoice>`)).buffer;
 const items=m.verifiedSupplierCatalogItems(xml(),doc,owner);
 assert.equal(items.length,1);
 assert.equal(items[0].qty,2);assert.equal(items[0].pack,25);assert.equal(items[0].vatRate,20);
 assert.equal(m.verifiedSupplierCatalogItems(xml(""),doc,owner).length,0);
 assert.equal(m.verifiedSupplierCatalogItems(xml("PCK.102","2","KGM"),doc,owner).length,0);
 assert.equal(m.verifiedSupplierCatalogItems(xml(),{...doc,partyTaxNo:"1010101010"},owner).length,0);
 const db=new DatabaseSync(":memory:");
 try{
  db.exec(`CREATE TABLE products(id PRIMARY KEY,main_company_slug,legacy_id,name,normalized_name,unit,default_vat_rate,is_active,raw,created_at,updated_at);
   CREATE TABLE file_hub_assets(main_company_slug,id,sha256,updated_at,status,source_type);
   CREATE TABLE companies(id,main_company_slug,tax_no,is_active,deleted_at,company_type,type);
   CREATE TABLE json_store(id,main_company_slug,scope,data);
   CREATE TABLE stock_movements(id);`);
  const sha="f".repeat(64),c={env:{DB:{prepare:(q:string)=>({bind:(...v:any[])=>({run:async()=>({meta:db.prepare(q).run(...v)})})})}}};
  db.prepare("INSERT INTO file_hub_assets VALUES('tenant','source',?,'version','AVAILABLE','ACCOUNTING_STAGING')").run(sha);
  db.prepare("INSERT INTO companies VALUES('supplier','tenant',?,1,NULL,'SUPPLIER','SUPPLIER')").run(doc.partyTaxNo);
  const source={asset:{id:"source",sha256:sha,updated_at:"version"},companyId:"supplier",supplierTax:doc.partyTaxNo,items};
  const line={lineNo:1,description:"Ambalaj 25 KG",supplierProductCode:"PCK.102",unitCode:"C62",quantity:2};
  assert.equal(await m.createNoLotSupplierCatalogItem(c,"tenant",source,{...line,supplierProductCode:"PCK.103"}),false);
  assert.equal(await m.createNoLotSupplierCatalogItem(c,"tenant",source,{...line,quantity:50}),false);
  assert.equal(await m.createNoLotSupplierCatalogItem(c,"tenant",source,line),true);
  assert.equal(await m.createNoLotSupplierCatalogItem(c,"tenant",source,line),false);
  const products=db.prepare("SELECT * FROM products").all();
  assert.equal(products.length,1);
  assert.equal(products[0]!.unit,"ADET");
  assert.equal(JSON.parse(String(products[0]!.raw)).lotPolicy,"NONE");
  assert.equal(db.prepare("SELECT * FROM stock_movements").all().length,0);
 }finally{db.close();}
});

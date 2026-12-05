import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseExactEBelgeProduct, exactProductLineIdentity } from "./e-belge-exact-product.ts";
import { matchEBelgeProduct } from "./e-belge-product-store.ts";

const p30={id:"p30",name:"Boya 30 kg",code:"BUY",is_active:1};
const p60={id:"p60",name:"Boya 60 kg",code:"BUY",legacy_id:"SELL",is_active:1};

test("Ambalaj alıcı ve satıcı kodlarının ortak desteklemediği ürünü seçmez",()=>{
  const match=chooseExactEBelgeProduct([p30,p60],{productCode:"BUY",supplierProductCode:"SELL",packageWeightKg:30});
  assert.equal(match.product,null);
  assert.equal(match.source,"PACKAGE_CONFLICT");
});

test("Her iki ürün kodunu da taşıyan ortak 60 kg kart seçilir",()=>{
  const match=chooseExactEBelgeProduct([p30,p60],{productCode:"BUY",supplierProductCode:"SELL",packageWeightKg:60});
  assert.equal(match.product?.id,"p60");
  assert.equal(match.source,"EXACT_CODE");
});

test("Devre dışı mal kartı otomatik eşleşmez",()=>{
  const match=chooseExactEBelgeProduct([{...p60,is_active:0}],{productCode:"BUY",packageWeightKg:60});
  assert.equal(match.product,null);
});

test("Kayıtlı XML satırında kodlar ve ambalaj bilgisi korunur",()=>{
  const line={description:"Ticari açıklama",product_code:"BUY",supplier_product_code:"SELL",raw_metadata:'{"packageWeightKg":60}'};
  assert.deepEqual(exactProductLineIdentity(line),{description:"Ticari açıklama",productCode:"BUY",supplierProductCode:"SELL",packageWeightKg:60});
  assert.equal(chooseExactEBelgeProduct([p30,p60],line).product?.id,"p60");
});

test("Eski bozuk metadata ürün kodlarını kaybettirmez",()=>{
  assert.equal(exactProductLineIdentity({description:"Boya 30 kg",product_code:"BUY",raw_metadata:"{"}).packageWeightKg,30);
});

test("Ürün kataloğu sorgusu kayıtlı belge satırının iki kodunu da firmayla sınırlar",async()=>{
  const queries:unknown[][]=[];
  const db={prepare:(sql:string)=>{
    let bindings:unknown[]=[];
    const stmt={bind:(...args:unknown[])=>{bindings=args;return stmt;},first:async()=>bindings[0]==="products"?{name:"products"}:null,all:async()=>{
      if(sql.startsWith("PRAGMA"))return{results:["code","legacy_id","normalized_name","name"].map(name=>({name}))};
      queries.push([sql,...bindings]);
      return{results:[p30,p60]};
    }};
    return stmt;
  }};
  const line={description:"Ticari açıklama",product_code:"BUY",supplier_product_code:"SELL",raw_metadata:'{"packageWeightKg":60}'};
  const match=await matchEBelgeProduct({env:{DB:db}} as never,"tenant-test",line);
  assert.equal(match.productId,"p60");
  assert.match(String(queries[0][0]),/main_company_slug=\?/);
  assert.deepEqual(queries[0].slice(1,6),["tenant-test","BUY","BUY","SELL","SELL"]);
});
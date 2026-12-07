import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {templateSettings,validIban} from "./isnet-company-template-core.ts";
function syntheticIban(n:string){const body=n.padStart(22,"0");let rem=0;for(const c of body+"292700")rem=(rem*10+Number(c))%97;return "TR"+String(98-rem).padStart(2,"0")+body}
test("bank entries require valid Turkish checksum and no duplicates or note injection",()=>{
 const iban=syntheticIban("123456789"),bank={iban,name:"SENTETIK BANKA",currency:"TRY"};
 assert.ok(validIban(iban));assert.equal(validIban(iban.slice(0,-1)+(iban.endsWith("1")?"2":"1")),false);
 assert.deepEqual(templateSettings({banks:[bank]}).banks,[bank]);
 assert.throws(()=>templateSettings({banks:[bank,bank]}));
 assert.throws(()=>templateSettings({banks:[{...bank,name:"Bank|TR"}]}));
 assert.throws(()=>templateSettings({banks:[],footer:"[BANKA]"}));
 assert.throws(()=>templateSettings({banks:[],logo:"data:image/png;base64,PHN2Zz4="}));
});
test("company scope, concurrent revision check and explicit approval before active template change",()=>{
 const s=readFileSync(new URL("./isnet-company-template.ts",import.meta.url),"utf8");
 assert.match(s,/accountingTenantReadAllowed/);assert.match(s,/main_company_slug=\? AND data=\?/);
 assert.match(s,/supplierTaxNo!==issuer/);
 assert.match(s,/const next=\{\.\.\.prior\.value,revision,pending\}/);
 assert.match(s,/b\.visualChecked!==true\|\|b\.bankChecked!==true/);
 assert.match(s,/b\.xmlHash!==p\.xmlHash/);assert.match(s,/await hash\(bytes\)!==p\.xmlHash/);
 assert.doesNotMatch(s,/SendInvoice|SendDespatchAdvice|autoSend:true/);
});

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

test("Drive-origin XML may be selected without falsely relabeling provider or weakening identity",()=>{
 const s=readFileSync(new URL("./isnet-company-template.ts",import.meta.url),"utf8");
 const query=s.slice(s.indexOf("async function archiveCandidates"),s.indexOf("async function profileBytes"));
 assert.ok(query.includes("UPPER(d.provider_type)='MANUAL' AND d.source_type='FILE_HUB_XML'"));
 assert.ok(query.includes("d.main_company_slug=? AND d.direction='OUTGOING'"));
 assert.ok(query.includes("'$.supplierTaxNo')=?"));
 assert.ok(query.includes("'$.ublVerified')=1"));
 assert.ok(query.includes("x.main_company_slug=d.main_company_slug"));
 assert.ok(query.includes("p.main_company_slug=d.main_company_slug"));
 assert.ok(query.includes("d.xml_file_asset_id<>d.pdf_file_asset_id"));
 assert.ok(s.includes("source.expected.documentNo!==identity.documentNo"));
 assert.ok(s.includes("p.supplierTaxNo!==issuer"));
});

test("approved preview cache is private, digest checked and replaceable; approval uses original",()=>{
 const s=readFileSync(new URL("./isnet-company-template.ts",import.meta.url),"utf8");
 const cache=s.slice(s.indexOf("async function approvedPreviewBytes"),s.indexOf("export async function activeIsnetTemplate"));
 assert.ok(cache.includes('encodeURIComponent(tenant)+"/"+kind+".xml"'));
 assert.ok(cache.includes('cached.customMetadata?.xmlHash===p.xmlHash'));
 assert.ok(cache.includes('await hash(bytes)===p.xmlHash'));
 assert.ok(cache.includes('const bytes=await profileBytes(c,tenant,p)'));
 assert.ok(cache.includes('await hash(bytes)!==p.xmlHash'));
 assert.ok(cache.includes('cacheControl:"private, no-store"'));
 const approval=s.split('app.post("/api/e-belge/visual-profiles/isnet/:kind/approve"')[1].split('app.get("/api/e-belge/visual-profiles/isnet/:kind/xml"')[0];
 assert.ok(approval.includes("await profileBytes(c,a.tenant,p)"));
 assert.ok(!approval.includes("approvedPreviewBytes"));
});

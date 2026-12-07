import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const page=readFileSync(new URL("./EBelgeCenterPage.jsx",import.meta.url),"utf8");
const print=readFileSync(new URL("./EBelgeAccountingPrint.jsx",import.meta.url),"utf8");
const nav=readFileSync(new URL("../../../app/moduleRegistry.js",import.meta.url),"utf8");
const base=readFileSync(new URL("../../../app/moduleRegistryBase.js",import.meta.url),"utf8");
const app=readFileSync(new URL("../../../AppV3.jsx",import.meta.url),"utf8");
test("Günlük listelerde dört ayrı sekme, canonical havuzda dört filtre",()=>{
 for(const key of ["gelen-faturalar","gelen-irsaliyeler","giden-faturalar","giden-irsaliyeler"]){
  assert.ok(nav.includes(key),key);
  assert.ok(base.includes(key),key);
  assert.ok(app.includes(key),key);
 }
 for(const key of ["INCOMING_INVOICE","OUTGOING_INVOICE","INCOMING_DISPATCH","OUTGOING_DISPATCH"])
  assert.ok(page.includes(key),key);
 assert.match(page,/getEBelgePool\(params,\{forceFresh:true\}\)/);
 assert.match(page,/\(documentNavFamily\?\.tabs \|\| FOUR_DOCUMENT_VIEWS\)\.map/);
 assert.match(page,/DOCUMENT_NAV_FAMILIES\.find/);
 for(const k of ["okunmamis-faturalar","okunmamis-irsaliyeler","earchive-out","muhasebe-onayi","eksik-orijinaller"]) assert.ok(page.includes(k),k);
 assert.match(page,/setSelectedId\(row\.id\)/);
});
test("Gelen faturada muhasebe çıktısı bekleyenler sunucuda filtrelenir ve listede gösterilir",()=>{
 assert.match(page,/printStatus:"PENDING"/);
 assert.match(page,/getEBelgeAccountingPrintStatuses/);
 assert.match(page,/printStatuses\[row\.id\]/);
 assert.match(page,/Yalnız Çıktı Bekleyenler/);
 assert.match(page,/EBelgeAccountingPrint/);
});
test("PDF görüntüleme kendiliğinden çıktı alındı sayılmaz",()=>{
 assert.match(print,/MARK_PRINTED/);
 assert.match(print,/RESET_PENDING/);
 assert.match(print,/onPdf/);
 assert.match(print,/Gerçek Çıktıyı Aldım/);
 assert.match(print,/printedBy/);
  assert.ok(print.includes('onClick={()=>void setStatus("MARK_PRINTED")}'));
});
test("Firma+fatura şablonu yoksa başka bir PDF uydurulmaz",()=>{
 assert.match(page,/parseUblForVisualOutput\(xml\)/);
 assert.match(page,/document\.kind\s*!==\s*"INVOICE"\s*\|\|\s*String\(detail\.document_no\)\s*!==\s*document\.number/);
 assert.match(page,/p\.issuerTaxNo\s*===\s*document\.supplier\?\.tax/);
 assert.match(page,/p\.kind\s*===\s*"INVOICE"\s*&&\s*p\.approved\s*===\s*true/);
 assert.match(page,/renderUblOutput\(xml,\s*profile\?\.layout\s*\|\|\s*\{\},\s*"PDF"\)/);
 assert.match(page,/showPdfInPlace\(output\.blob,\s*`\$\{detail\.document_no\}-KONTROL\.pdf`\)/);
 assert.match(page,/showPdfInPlace\(await getEBelgeFilePreview\(pdfFile\.id\), pdfFile\.file_name\)/);
});

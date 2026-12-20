// Optional isolated browser acceptance. Run with KY_QA_PLAYWRIGHT and KY_QA_CHROMIUM set.
// No live network, login session, or production writes are used.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync, unlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "vite";
const require=createRequire(import.meta.url),{chromium}=require(process.env.KY_QA_PLAYWRIGHT || "playwright-core");
const suffix=".company-preview-fixture-"+process.pid, file=suffix+".html", entry=suffix+".jsx";
writeFileSync(file,'<!doctype html><div id="app"></div><script type="module" src="/'+entry+'"></script>');
writeFileSync(entry,`import React from "react";
import {createRoot} from "react-dom/client";
import Window from "./src/pages/modules/muhasebe/CompaniesCurrentWorkspace.jsx";
import {setApiActiveMainCompany} from "./src/utils/api.js";
const tenant={slug:"fixture-tenant",id:"fixture-tenant"};
setApiActiveMainCompany(tenant);
window.qaNav=[];
createRoot(document.querySelector("#app")).render(<Window activeMainCompany={tenant} openModule={(...args)=>window.qaNav.push(args)}/>);`);
function onePagePdf(){
 const stream="BT /F1 16 Tf 50 700 Td (QA original invoice) Tj ET";
 const objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
  "<< /Length "+stream.length+" >>\nstream\n"+stream+"\nendstream","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
 let bytes="%PDF-1.4\n", offsets=[];
 objects.forEach((obj,i)=>{offsets.push(Buffer.byteLength(bytes));bytes+=(i+1)+" 0 obj\n"+obj+"\nendobj\n";});
 const xref=Buffer.byteLength(bytes);
 bytes+="xref\n0 6\n0000000000 65535 f \n"+offsets.map(x=>String(x).padStart(10,"0")+" 00000 n \n").join("")+
  "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n";
 return Buffer.from(bytes);
}

let browser,server;
try{
 server=await createServer({server:{host:"127.0.0.1",port:0},clearScreen:false});await server.listen();
 const port=server.httpServer.address().port,origin="http://127.0.0.1:"+port;
 browser=await chromium.launch({executablePath:process.env.KY_QA_CHROMIUM,headless:true});
 const page=await browser.newPage({ viewport:{width:1400,height:900} });
 const account={id:"fixture-company",firmaAdi:"QA Firma",companyName:"QA Firma",taxNo:"1234567890",isActive:true,supplierDebtTracking:true};
 const header=(id,document_no,direction="INCOMING",document_type="GELEN_FATURA")=>({id,document_no,direction,document_type,issue_date:"2026-12-22",payable_total:1,status:"REVIEW_REQUIRED"});
 const docs=[header("pdf-doc","QA-PDF"),header("xml-doc","QA-XML","INCOMING","GELEN_IRSALIYE"),header("bad-doc","QA-WRONG"),header("none-doc","QA-NONE")];
 const fixturePdf=onePagePdf();
 const ettn="fd9152c8-884f-4a1d-8f6b-888db763cf0a";
 const xml=Buffer.from(`<?xml version="1.0"?>
<DespatchAdvice xmlns="urn:oasis:names:specification:ubl:schema:xsd:DespatchAdvice-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"><cbc:ID>QA-XML</cbc:ID><cbc:UUID>${ettn}</cbc:UUID><cbc:IssueDate>2026-12-22</cbc:IssueDate>
<cac:DespatchSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">1234567890</cbc:ID></cac:PartyIdentification></cac:Party></cac:DespatchSupplierParty>
<cac:DespatchLine><cbc:ID>1</cbc:ID><cbc:DeliveredQuantity unitCode="C62">3</cbc:DeliveredQuantity><cac:Item><cbc:Name>QA kaynak satırı</cbc:Name></cac:Item></cac:DespatchLine></DespatchAdvice>`);
 const hash=b=>createHash("sha256").update(b).digest("hex");
 const source=(id,kind,b)=>({id,file_name:id+"."+kind.toLowerCase(),extension:kind,relation_type:kind,status:"AVAILABLE",size_bytes:b.length,sha256:hash(b)});
 const pdfAsset=source("good-pdf","PDF",fixturePdf),xmlAsset=source("good-xml","XML",xml);
 const reqs=[];
 await page.route("**/*",async route=>{
  const url=new URL(route.request().url()),pathname=url.pathname;
  if(url.origin===origin&&!pathname.startsWith("/api/"))return route.continue();
  if(!pathname.startsWith("/api/"))return route.abort("blockedbyclient");
  const method=route.request().method(),cors={"access-control-allow-origin":"*","access-control-allow-methods":"GET, OPTIONS","access-control-allow-headers":"*"};
  if(method==="OPTIONS")return route.fulfill({status:204,headers:cors});
  reqs.push({pathname,method});
  if(method!=="GET")return route.abort("blockedbyclient");
  const reply=data=>route.fulfill({json:{ok:true,data},headers:cors});
  if(pathname==="/api/muhasebe/firmalar")return reply([account]);
  if(pathname==="/api/muhasebe/firma-profilleri")return reply([]);
  if(pathname==="/api/muhasebe/firma-profilleri/fixture-company")return reply(account);
  if(pathname==="/api/muhasebe/firmalar/fixture-company/belgeler")return reply({companyId:account.id,items:docs,total:docs.length,matchedByUniqueTax:true});
  if(pathname.startsWith("/api/e-belge/documents/")){
   const id=pathname.split("/").at(-1),doc=docs.find(d=>d.id===id);
   if(!doc)return route.abort("blockedbyclient");
   const result={...doc,main_company_slug:"fixture-tenant",party_company_id:id==="bad-doc"?"another-company":account.id,
    party_tax_no:account.taxNo,uuid:ettn,files:[]};
   if(id==="pdf-doc"||id==="bad-doc"){result.files=[pdfAsset];result.pdf_file_asset_id=pdfAsset.id;}
   if(id==="xml-doc"){result.files=[xmlAsset];result.xml_file_asset_id=xmlAsset.id;}
   return reply(result);
  }
  if(pathname==="/api/file-hub/files/good-pdf/preview")return route.fulfill({headers:{...cors,"content-type":"application/pdf"},body:fixturePdf});
  if(pathname==="/api/file-hub/files/good-xml/preview")return route.fulfill({headers:{...cors,"content-type":"application/xml"},body:xml});
  return reply([]);
 });
 await page.goto(origin+"/"+file);
 const dialog=page.getByRole("dialog"), action=name=>page.getByRole("row",{name:new RegExp(name)}).getByRole("button",{name:"Belgeyi Göster"});
 await action("QA-PDF").click();
 await dialog.getByTitle("Orijinal belge PDF").waitFor();
 assert.match(await dialog.getByTitle("Orijinal belge PDF").getAttribute("src"),/^blob:/);
 assert.deepEqual(await page.evaluate(()=>window.qaNav),[]);
 await dialog.getByRole("button",{name:"Belge önizlemeyi kapat"}).click();
 await dialog.waitFor({state:"detached"});
 assert.equal(await action("QA-PDF").evaluate(el=>document.activeElement===el),true);
 assert.equal(await page.getByRole("heading",{name:"QA Firma"}).count(),1);
 await action("QA-XML").click();
 await dialog.getByRole("heading",{name:"Orijinal XML bilgileri"}).waitFor();
 assert.equal(await dialog.getByRole("row",{name:/QA kaynak satırı/}).count(),1);
 await page.keyboard.press("Escape");
 await dialog.waitFor({state:"detached"});
 const before=reqs.filter(q=>q.pathname.includes("/good-pdf/")).length;
 await action("QA-WRONG").click();
 await dialog.getByRole("alert").filter({hasText:"Belge seçili firmaya doğrulanmış kimlikle bağlı değil."}).waitFor();
 assert.equal(reqs.filter(q=>q.pathname.includes("/good-pdf/")).length,before);
 assert.equal(await dialog.getByRole("button",{name:/e-Belge Merkezi/}).count(),0);
 await page.keyboard.press("Escape");
 await dialog.waitFor({state:"detached"});
 await action("QA-NONE").click();
 await dialog.getByText("Belgeye bağlı orijinal XML de yok.").waitFor();
 await dialog.getByRole("button",{name:"e-Belge Merkezi’nde aç"}).click();
 assert.deepEqual(await page.evaluate(()=>window.qaNav),[["e-belge",{tabKey:"gelen-faturalar",actionContext:{documentId:"none-doc"}}]]);
 assert.equal(reqs.some(r=>r.method!=="GET"),false);
 console.log("PASS Firmalar & Cari: click stays, original PDF, XML fallback, wrong supplier blocked, separate center action, GET only");
}finally{
 await browser?.close();await server?.close();
 unlinkSync(entry);unlinkSync(file);
}

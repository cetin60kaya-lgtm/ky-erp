import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {planOfficialOutgoingZeroLineRepair as plan} from "./e-belge-zero-line-evidence-repair.ts";

const doc={id:"document-existing",main_company_slug:"org",uuid:"36181a83-74da-460d-989b-2f52956a0926",document_no:"DDM2026000000001",
 direction:"OUTGOING",document_type:"GIDEN_IRSALIYE",record_scope:"OFFICIAL",status:"INGESTED",party_company_id:"company",party_name:"Buyer",party_tax_no:"7890123456",
 issue_date:"2026-11-17",updated_at:"2026-11-18T07:00:00Z",currency:"TRY",subtotal:0,tax_total:0,discount_total:0,payable_total:0,xml_file_asset_id:"xml",pdf_file_asset_id:"pdf"};
const sha=(b:Uint8Array)=>createHash("sha256").update(b).digest("hex");
const time="2026-12-20T15:00:00.000Z",owner=["1234567890"];
const line=(id:number,quantity:number)=>`<cac:DespatchLine><cbc:ID>${id}</cbc:ID><cbc:DeliveredQuantity unitCode="C62">${quantity}</cbc:DeliveredQuantity><cac:Item><cbc:Name>Model ${id}</cbc:Name></cac:Item></cac:DespatchLine>`;
const xmlDoc=(first=1)=>Buffer.from(`<DespatchAdvice xmlns="urn:oasis:names:specification:ubl:schema:xsd:DespatchAdvice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
<cbc:ID>${doc.document_no}</cbc:ID><cbc:UUID>${doc.uuid}</cbc:UUID><cbc:IssueDate>${doc.issue_date}</cbc:IssueDate><cbc:LineCountNumeric>2</cbc:LineCountNumeric>
<cac:DespatchSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">1234567890</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>Owner</cbc:Name></cac:PartyName></cac:Party></cac:DespatchSupplierParty>
<cac:DeliveryCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">7890123456</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>Buyer</cbc:Name></cac:PartyName></cac:Party></cac:DeliveryCustomerParty>${line(first,3906)}${line(2,4452)}</DespatchAdvice>`);
const xml=xmlDoc(),pdf=Buffer.from("%PDF-1.7\nsynthetic test bytes only");
const receipt={xmlAssetId:"xml",pdfAssetId:"pdf",xmlSha256:sha(xml),pdfSha256:sha(pdf)};
const fixture=()=>{
 const db=new DatabaseSync(":memory:");
 db.exec(readFileSync(new URL("../migrations/0034_accounting_document_core.sql",import.meta.url),"utf8"));
 db.exec("CREATE TABLE file_hub_assets(id TEXT PRIMARY KEY,main_company_slug TEXT,sha256 TEXT,size_bytes INTEGER,status TEXT);");
 const insert=db.prepare("INSERT INTO file_hub_assets VALUES (?,'org',?,?,'AVAILABLE')");
 insert.run("xml",receipt.xmlSha256,xml.length);insert.run("pdf",receipt.pdfSha256,pdf.length);
 db.prepare("INSERT INTO accounting_documents(created_at,"+Object.keys(doc).join(",")+") VALUES ("+Array(Object.keys(doc).length+1).fill("?").join(",")+")").run(time,...Object.values(doc));
 return db;
};
test("mounts source rows on the same existing UUID exactly once without writes outside the lines table",async()=>{
 const db=fixture();
 try {
   const p=await plan(doc,receipt,xml,pdf,owner,time), orig=db.prepare("SELECT * FROM accounting_documents").all();
   const sql=db.prepare(p.sql); assert.equal(Number(sql.run(...p.bindings).changes),2);
   const rows=db.prepare("SELECT document_id,line_no,quantity,unit_code,product_id,raw_metadata FROM accounting_document_lines ORDER BY line_no").all();
   assert.deepEqual(rows.map(x=>[x.document_id,x.line_no,x.quantity,x.unit_code,x.product_id]),[[doc.id,1,3906,"C62",null],[doc.id,2,4452,"C62",null]]);
   assert.equal(JSON.parse(String(rows[0].raw_metadata)).sourceXmlSha256,receipt.xmlSha256);
   assert.equal(Number(sql.run(...p.bindings).changes),0);
   assert.deepEqual(db.prepare("SELECT * FROM accounting_documents").all(),orig);
   for(const table of ["accounting_document_taxes","accounting_document_relations"])assert.equal(db.prepare("SELECT count(*) n FROM "+table).get()?.n,0);
 } finally {db.close();}
});
test("wrong PDF or XML, swapped asset, owner, post status, totals, ETTN and source line number fail closed",async()=>{
 await assert.rejects(plan(doc,receipt,xml,Buffer.from("%PDF-other"),owner,time),/SOURCE_HASH_CONFLICT/);
 await assert.rejects(plan(doc,receipt,xmlDoc(2),pdf,owner,time),/SOURCE_HASH_CONFLICT/);
 await assert.rejects(plan(doc,{...receipt,xmlSha256:sha(xmlDoc(2))},xmlDoc(2),pdf,owner,time),/SOURCE_LINE_IDENTITY_CONFLICT/);
 await assert.rejects(plan({...doc,xml_file_asset_id:"foreign"},receipt,xml,pdf,owner,time),/SOURCE_RECEIPT_REQUIRED/);
 await assert.rejects(plan({...doc,posted_at:time},receipt,xml,pdf,owner,time),/OFFICIAL_ZERO_LINE_SCOPE/);
 for(const variant of [{...doc,payable_total:20},{...doc,uuid:"36181a83-74da-460d-989b-2f52956a0927"}])await assert.rejects(plan(variant,receipt,xml,pdf,owner,time),/SOURCE_DOCUMENT_CONFLICT/);
 await assert.rejects(plan(doc,receipt,xml,pdf,["0000000000"],time),/SOURCE_DOCUMENT_CONFLICT/);
});
test("write-time guards reject stale changes, duplicate document, wrong asset registry and partial lines",async()=>{
 const p=await plan(doc,receipt,xml,pdf,owner,time);
 for(const mutate of [
  "UPDATE accounting_documents SET updated_at='new'",
  "UPDATE accounting_documents SET approved_at='new'",
  "UPDATE file_hub_assets SET sha256='wrong' WHERE id='pdf'",
  "INSERT INTO accounting_documents (id,main_company_slug,document_no,document_type,direction,created_at,updated_at) SELECT 'duplicate',main_company_slug,document_no,document_type,direction,created_at,updated_at FROM accounting_documents",
  "INSERT INTO accounting_document_lines (id,document_id,main_company_slug,created_at,updated_at) VALUES ('existing','document-existing','org','t','t')",
 ]) {
   const db=fixture();
   try {db.exec(mutate);assert.equal(Number(db.prepare(p.sql).run(...p.bindings).changes),0);}
   finally {db.close();}
 }
});


test("preview proof pins the actor and both original versions; confirm only returns the guarded plan",async()=>{
  const {buildAdminZeroLinePreview,confirmAdminZeroLinePreview}=await import("./e-belge-zero-line-admin-preview.ts");
  const proof=(kind:string,bytes:Buffer)=>{
   const id=kind.toLowerCase(),providerId="provider-"+id,modified="2026-11-17T07:00:00Z",mime=kind==="PDF"?"application/pdf":"application/xml";
   return {asset:{id,main_company_slug:"org",status:"AVAILABLE",extension:kind,logical_key:"GOOGLE_DRIVE:conn:"+providerId,sha256:sha(bytes),size_bytes:bytes.length},
     relation:{main_company_slug:"org",file_asset_id:id,entity_type:"DOCUMENT",entity_id:doc.id,relation_type:kind},
     location:{id:"loc-"+id,file_asset_id:id,main_company_slug:"org",is_available:1,storage_connection_id:"conn",provider_type:"GOOGLE_DRIVE",provider_file_id:providerId,provider_modified_at:modified},
     provider:{id:providerId,trashed:false,modifiedTime:modified,headRevisionId:"rev-"+id,sha256Checksum:sha(bytes),size:bytes.length,mimeType:mime},bytes};
  };
  const s={document:doc,lineCount:0,ownerTaxNos:owner,xml:proof("XML",xml),pdf:proof("PDF",pdf)};
  const user={tenant:"org",actorId:"approved-admin",isCompanyOwner:true,canAccountingEdit:true};
  const now=Date.parse(time), {preview}=await buildAdminZeroLinePreview(user,s,now,now);
  const confirm={digest:preview.digest,confirm:true,issuedAt:now};
  const approved=await confirmAdminZeroLinePreview(user,s,confirm,now+300);
  assert.equal(approved.preview.digest,preview.digest);
  assert.equal(approved.preview.rows.length,2);
  await assert.rejects(confirmAdminZeroLinePreview({...user,actorId:"different"},s,confirm,now+300),/OFFICIAL_REPAIR_PREVIEW_CHANGED/);
  await assert.rejects(confirmAdminZeroLinePreview(user,{...s,pdf:{...s.pdf,provider:{...s.pdf.provider,headRevisionId:"different"}}},confirm,now+300),/OFFICIAL_REPAIR_PREVIEW_CHANGED/);
});
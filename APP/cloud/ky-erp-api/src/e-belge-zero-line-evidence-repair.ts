import {recoveredOfficialLineId} from "./e-belge-recovered-line-identity.ts";
import {parseCanonicalEBelgeUbl} from "./e-belge-ubl.ts";
import {parseSoapXml} from "./isnet-soap-read.ts";
import {verifiedXmlPartyRecoveryDecision} from "./e-belge-xml-party-recovery.ts";

type Row = Record<string, any>;
type RepairLine = {id:string,lineNo:number,description:string,quantity:number,unitCode:string,productCode:string|null,supplierProductCode:string|null,unitPrice:number,discountTotal:number,taxRate:number,taxAmount:number,lineTotal:number,raw:string};
type Receipt = {xmlSha256:string,pdfSha256:string,xmlAssetId:string,pdfAssetId:string};
const text=(v:unknown)=>String(v??"").trim();
const sha=(v:unknown)=>text(v).toLowerCase();
const uuid=(v:unknown)=>text(v).toLowerCase();
const validSha=(v:string)=>/^[a-f0-9]{64}$/.test(v);
const validUuid=(v:string)=>/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v);
const tax=(v:unknown)=>text(v).replace(/[^0-9]/g,"");
const money=(a:unknown,b:unknown)=>a!=null&&b!=null&&Number.isFinite(Number(a))&&Number.isFinite(Number(b))&&Math.abs(Number(a)-Number(b))<0.005;
const digest=async (bytes:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",Uint8Array.from(bytes))),n=>n.toString(16).padStart(2,"0")).join("");
const stop=(code:string):never=>{throw Object.assign(Error(code),{code});};

// Input comes only from a separately verified archive receipt and the two
// original asset bytes. This builder has no route, DB handle, or write side effects.
export async function planOfficialOutgoingZeroLineRepair(doc:Row, receipt:Receipt, xml:Uint8Array, pdf:Uint8Array, ownerTaxNos:string[], ts:string){
 const tenant=text(doc.main_company_slug),id=text(doc.id),ett=uuid(doc.uuid);
 const xmlSha=sha(receipt.xmlSha256),pdfSha=sha(receipt.pdfSha256);
 if(!tenant||!id||!validUuid(ett)||!text(doc.updated_at)||!text(doc.party_company_id)||!text(ts)||
   !["GIDEN_FATURA","GIDEN_IRSALIYE"].includes(doc.document_type)||doc.direction!=="OUTGOING"||doc.record_scope!=="OFFICIAL"||
   doc.deleted_at||doc.posted_at||doc.approved_at||doc.duplicate_of_id||
   !doc.status||["POSTED","FINALIZING","FINALIZE_RETRY","APPROVED","DRAFT","REJECTED","CANCELLED","CANCELED","IPTAL"].includes(text(doc.status).toUpperCase()))
  stop("OFFICIAL_ZERO_LINE_SCOPE");
 if(!validSha(xmlSha)||!validSha(pdfSha)||!receipt.xmlAssetId||!receipt.pdfAssetId||receipt.xmlAssetId===receipt.pdfAssetId||
   doc.xml_file_asset_id!==receipt.xmlAssetId||doc.pdf_file_asset_id!==receipt.pdfAssetId||
   xml.length<5||pdf.length<5||xml.length>20_971_520||pdf.length>20_971_520||new TextDecoder().decode(pdf.subarray(0,5))!=="%PDF-")
  stop("SOURCE_RECEIPT_REQUIRED");
 const [observedXml,observedPdf]=await Promise.all([digest(xml),digest(pdf)]);
 if(observedXml!==xmlSha||observedPdf!==pdfSha)stop("SOURCE_HASH_CONFLICT");
 const source=new TextDecoder("utf-8",{fatal:true}).decode(xml);
 const parsed=parseCanonicalEBelgeUbl(source,"OUTGOING");
 const decision=verifiedXmlPartyRecoveryDecision({...doc,party_company_id:null},parsed);
 if(!decision.ok||uuid(parsed.uuid)!==ett||!ownerTaxNos.map(tax).includes(tax(parsed.supplierTaxNo))||
   text(doc.currency)!==text(parsed.currency)||
   !money(doc.subtotal,parsed.subtotal)||!money(doc.tax_total,parsed.taxTotal)||
   !money(doc.discount_total,parsed.discountTotal)||!money(doc.payable_total,parsed.payableTotal)||
   (doc.document_type==="GIDEN_FATURA"&&parsed.rawMetadata.invoiceAmountsPresent!==true))stop("SOURCE_DOCUMENT_CONFLICT");

 const root:Row=parseSoapXml(source), lineName=doc.document_type==="GIDEN_FATURA"?"InvoiceLine":"DespatchLine";
 const a="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2";
 const b="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2";
 const nodes=root.children.filter((n:Row)=>n.uri===a&&n.local===lineName);
 const declared=root.children.filter((n:Row)=>n.uri===b&&n.local==="LineCountNumeric");
 if(nodes.length!==parsed.lines.length||nodes.length<1||nodes.length>30||declared.length!==1||
   text(declared[0].text)!==String(nodes.length))stop("SOURCE_LINE_COUNT_CONFLICT");
 const rows:RepairLine[]=parsed.lines.map((line:Row,n:number)=>{
   const field=(name:string)=>nodes[n].children.filter((node:Row)=>node.uri===b&&node.local===name);
   const lineIds=field("ID"),qty=field(lineName==="InvoiceLine"?"InvoicedQuantity":"DeliveredQuantity");
   const lineId=text(lineIds[0]?.text);
   if(lineIds.length!==1||lineId!==String(n+1)||line.lineNo!==n+1||!text(line.description)||
      qty.length!==1||!/^\d+(?:\.\d+)?$/.test(text(qty[0].text))||!Number.isFinite(line.quantity)||line.quantity<=0||
      Number(qty[0].text)!==line.quantity||!line.unitCode||qty[0].attrs.unitCode!==line.unitCode||
      !["unitPrice","discountTotal","taxRate","taxAmount","lineTotal"].every(k=>Number.isFinite(line[k])&&line[k]>=0))
    stop("SOURCE_LINE_IDENTITY_CONFLICT");
   return {id:recoveredOfficialLineId(id,lineId),lineNo:n+1,description:line.description,quantity:line.quantity,unitCode:line.unitCode,
     productCode:text(line.productCode)||null,supplierProductCode:text(line.supplierProductCode)||null,
     unitPrice:line.unitPrice,discountTotal:line.discountTotal,taxRate:line.taxRate,taxAmount:line.taxAmount,lineTotal:line.lineTotal,
     raw:JSON.stringify({itemName:text(line.itemName),itemDescription:text(line.itemDescription),lineNote:text(line.lineNote),
       sourceLineId:lineId,sourceRepair:"OFFICIAL_ZERO_LINE_XML_V1",sourceXmlSha256:xmlSha,sourcePdfSha256:pdfSha})};
 });
 return {sql:repairSql,bindings:[JSON.stringify(rows),tenant,id,ett,doc.document_no,doc.issue_date,doc.document_type,doc.party_company_id,doc.party_tax_no,
   doc.status,doc.updated_at,doc.currency,doc.subtotal,doc.tax_total,doc.discount_total,doc.payable_total,receipt.xmlAssetId,xmlSha,xml.length,receipt.pdfAssetId,pdfSha,pdf.length,ts,ts],rows};
}

export const repairSql=`
 WITH proven_rows AS MATERIALIZED (SELECT value AS r FROM json_each(?)),
 target AS MATERIALIZED (
   SELECT d.id,d.main_company_slug FROM accounting_documents d
   JOIN file_hub_assets x ON x.id=d.xml_file_asset_id AND x.main_company_slug=d.main_company_slug
   JOIN file_hub_assets p ON p.id=d.pdf_file_asset_id AND p.main_company_slug=d.main_company_slug
   WHERE d.main_company_slug=? AND d.id=? AND lower(trim(d.uuid))=? AND d.document_no=? AND d.issue_date=?
     AND d.direction='OUTGOING' AND d.document_type=? AND d.record_scope='OFFICIAL'
     AND d.party_company_id=? AND d.party_tax_no=? AND d.status=? AND d.updated_at=? AND d.currency=?
     AND d.subtotal=? AND d.tax_total=? AND d.discount_total=? AND d.payable_total=?
     AND d.deleted_at IS NULL AND d.approved_at IS NULL AND d.posted_at IS NULL AND coalesce(trim(d.duplicate_of_id),'')=''
     AND x.id=? AND lower(x.sha256)=? AND x.size_bytes=? AND x.status='AVAILABLE'
     AND p.id=? AND lower(p.sha256)=? AND p.size_bytes=? AND p.status='AVAILABLE'
     AND NOT EXISTS (SELECT 1 FROM accounting_document_lines l WHERE l.main_company_slug=d.main_company_slug AND l.document_id=d.id)
     AND NOT EXISTS (SELECT 1 FROM accounting_documents dup WHERE dup.main_company_slug=d.main_company_slug AND dup.id<>d.id AND dup.deleted_at IS NULL
       AND (lower(trim(dup.uuid))=lower(trim(d.uuid)) OR (upper(trim(dup.document_no))=upper(trim(d.document_no)) AND dup.direction=d.direction AND dup.document_type=d.document_type)))
 )
 INSERT INTO accounting_document_lines(id,main_company_slug,document_id,line_no,product_id,product_code,supplier_product_code,
   description,quantity,unit_code,unit_price,discount_total,tax_rate,tax_amount,line_total,match_status,match_confidence,raw_metadata,created_at,updated_at)
 SELECT json_extract(r,'$.id'),main_company_slug,id,json_extract(r,'$.lineNo'),NULL,json_extract(r,'$.productCode'),json_extract(r,'$.supplierProductCode'),
   json_extract(r,'$.description'),json_extract(r,'$.quantity'),json_extract(r,'$.unitCode'),json_extract(r,'$.unitPrice'),json_extract(r,'$.discountTotal'),
   json_extract(r,'$.taxRate'),json_extract(r,'$.taxAmount'),json_extract(r,'$.lineTotal'),'UNMATCHED',0,json_extract(r,'$.raw'),?,?
 FROM target CROSS JOIN proven_rows`;

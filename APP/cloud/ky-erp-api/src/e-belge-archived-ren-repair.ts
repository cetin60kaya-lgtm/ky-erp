import type {Context} from "hono";
import {readPinnedDriveOriginal} from "./file-hub-cloud-oauth.ts";
import {parseCanonicalEBelgeUbl} from "./e-belge-ubl.ts";
import {validateOfficeArchiveXml} from "./isnet-office-archive-identity.ts";
import {parseSoapXml} from "./isnet-soap-read.ts";

type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,any>;
type UblNode={local:string;uri:string;text:string;attrs:Record<string,string>;children:UblNode[]};
const tenant="mecit-hakan",id="26989e52-99ba-41ec-af87-4e5d1b7aa6c5",no="RF02026000000749",ettn="4129268d-beba-43dc-8af7-569fb2347ef7";
const tax="7342365160",legacyTax="3583005",legacyKind="TICARETSICILNO",date="2026-11-16",amount=9724,description="ESMES BASKI";
const caseCompany="78311f4b-72de-4bb6-af6b-f7e716d80076";
const pin=(extension:"XML"|"PDF",assetId:string,providerId:string,modifiedAt:string,size:number,sha:string)=>({extension,assetId,providerId,modifiedAt,size,sha,fileName:no+"."+extension.toLowerCase(),mime:extension==="XML"?"application/xml":"application/pdf"});
export const REN_ORIGINAL_PINS=[
 pin("XML","0d572927-451b-4c42-b598-ae78476cb83c","1wo0j8yf8BW8pKJlEykg2XJhLP2bRd2zS","2026-11-21T17:52:06.119Z",97773,"7840a25128d0efa407565639a5878ebfefbe7821783ada2ec226439246795048"),
 pin("PDF","27ab6f3f-bf3f-46fb-b191-2c1a859e9561","1CfGJBqQggS1gFkPpqC7My2whPlZPUcRF","2026-11-21T17:52:08.940Z",102167,"351676cf7b9e2a398aa0d02423a840ddaaac1bc4415d7bfe366d505144db922b"),
] as const;
type Pin=(typeof REN_ORIGINAL_PINS)[number];
export const archivedRenTarget=(slug:string,docId:string)=>slug===tenant&&docId===id;
const need=(v:unknown,msg:string)=>{if(!v)throw Error(msg);};
const str=(v:unknown)=>String(v??"").trim();
const sameName=(a:unknown,b:unknown)=>str(a).normalize("NFKC").toLocaleUpperCase("tr-TR")===str(b).normalize("NFKC").toLocaleUpperCase("tr-TR");
const A="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",B="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2";
export function checkRenOriginalXml(bytes:ArrayBuffer,ownerTax:string){
 const xml=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
 need(!/<!DOCTYPE\b|<!ENTITY\b/i.test(xml),"REN_XML_DECLARATION");
 const identity=validateOfficeArchiveXml(bytes,{source:"DISPATCH_IN",ettn},ownerTax,date,date);
 need(identity.no===no&&identity.direction==="INCOMING","REN_XML_IDENTITY");
 const root:UblNode=parseSoapXml(xml),seller=root.children.find(n=>n.uri===A&&n.local==="DespatchSupplierParty");
 const legacy=(seller?.children??[]).filter(n=>n.uri===A&&n.local==="Party").flatMap(n=>n.children.filter(v=>v.uri===A&&v.local==="PartyIdentification")).flatMap(n=>n.children.filter(v=>v.uri===B&&v.local==="ID"&&v.attrs.schemeID===legacyKind));
 const parsed=parseCanonicalEBelgeUbl(xml,"INCOMING"),line=parsed.lines?.[0];
 need(legacy.length===1&&!legacy[0]?.children.length&&str(legacy[0]?.text).replace(/\D/g,"")===legacyTax&&parsed.partyTaxNo===tax&&parsed.supplierTaxNo===tax&&
  parsed.customerTaxNo===ownerTax&&parsed.rawMetadata?.ublVerified===true&&parsed.documentType==="GELEN_IRSALIYE"&&parsed.lines?.length===1&&line?.lineNo===1&&line.description===description&&line.quantity===amount&&line.unitCode==="C62","REN_XML_PARTY_OR_LINE_CONFLICT");
 return parsed;
}
const assetSql=`FROM file_hub_assets a JOIN file_hub_locations l ON l.main_company_slug=a.main_company_slug AND l.file_asset_id=a.id AND l.is_available=1
 JOIN file_hub_relations r ON r.main_company_slug=a.main_company_slug AND r.file_asset_id=a.id AND r.entity_type='DOCUMENT'
 WHERE a.main_company_slug=? AND a.id=? AND a.file_name=? AND a.extension=? AND a.source_type='CLOUD_API' AND a.status='AVAILABLE' AND a.size_bytes=?
 AND (a.sha256 IS NULL OR lower(a.sha256)=?) AND l.provider_file_id=? AND l.provider_modified_at=? AND r.entity_id=? AND r.relation_type=a.extension
 AND NOT EXISTS(SELECT 1 FROM file_hub_relations x WHERE x.main_company_slug=a.main_company_slug AND x.file_asset_id=a.id AND x.entity_type='DOCUMENT' AND x.entity_id<>r.entity_id)`;
const aArgs=(p:Pin)=>[tenant,p.assetId,p.fileName,p.extension,p.size,p.sha,p.providerId,p.modifiedAt,id];
const documentSql=`FROM accounting_documents WHERE main_company_slug=? AND id=? AND document_no=? AND lower(uuid)=? AND issue_date=? AND status='REVIEW_REQUIRED'
 AND provider_type='MANUAL' AND source_type='FILE_HUB_XML' AND direction='INCOMING' AND document_type='GELEN_IRSALIYE' AND record_scope='OFFICIAL'
 AND duplicate_of_id IS NULL AND deleted_at IS NULL AND posted_at IS NULL AND xml_file_asset_id=? AND pdf_file_asset_id=?`;
const dArgs=[tenant,id,no,ettn,date,REN_ORIGINAL_PINS[0].assetId,REN_ORIGINAL_PINS[1].assetId];
const partySql=`FROM companies WHERE main_company_slug=? AND tax_no=? AND deleted_at IS NULL AND is_active=1 AND UPPER(COALESCE(NULLIF(company_type,''),type,''))='CUSTOMER'`;
const lineSql="FROM accounting_document_lines WHERE main_company_slug=? AND document_id=?";
const issueSql="FROM accounting_document_issues WHERE main_company_slug=? AND document_id=? AND issue_code='PARTY_UNMATCHED' AND field_name='party_company_id' AND severity='ERROR' AND is_resolved=0";
const issueArgs=[tenant,id];
const ownersql="FROM main_companies WHERE slug=? AND is_active=1";
export async function repairArchivedRenOriginal(c:Context<Env>,slug:string,docId:string,actor:string){
 need(archivedRenTarget(slug,docId)&&str(actor),"REN_REPAIR_SCOPE");
 const db=c.env.DB;
 const doc=await db.prepare("SELECT * "+documentSql).bind(...dArgs).first<Row>();
 if(!doc)throw Error("REN_REPAIR_DOCUMENT");
 const metadata=JSON.parse(doc.raw_metadata||"{}");
 if(doc.party_company_id===caseCompany&&doc.party_tax_no===tax&&metadata.ublVerified===true&&metadata.archivedOriginalPartyRepair?.xmlSha===REN_ORIGINAL_PINS[0].sha)
   return{documentId:id,status:"ARCHIVED_ORIGINAL_ALREADY_VERIFIED",idempotent:true,financialPosting:false};
 need(!doc.party_company_id&&doc.party_tax_no===legacyTax&&metadata.ublVerified===false&&JSON.stringify(metadata.ublQualityIssues)==='["SUPPLIER_TAX_REVIEW"]',"REN_REPAIR_LEGACY_STATE");
 const [company,owner,lines,issues,occurrences,...assets]=await Promise.all([
  db.prepare("SELECT id,name "+partySql+" LIMIT 2").bind(tenant,tax).all<Row>(),
  db.prepare("SELECT tax_number "+ownersql).bind(tenant).first<Row>(),
  db.prepare("SELECT id,line_no,description,quantity,unit_code,updated_at "+lineSql+" LIMIT 2").bind(...issueArgs).all<Row>(),
  db.prepare("SELECT id "+issueSql+" LIMIT 2").bind(...issueArgs).all<Row>(),
  db.prepare("SELECT COUNT(*) n FROM accounting_documents WHERE main_company_slug=? AND deleted_at IS NULL AND (document_no=? OR lower(uuid)=?)").bind(tenant,no,ettn).first<Row>(),
  ...REN_ORIGINAL_PINS.map(p=>db.prepare("SELECT a.updated_at assetVersion,l.id locationId,l.updated_at locationVersion,l.storage_connection_id connectionId,r.id relationId "+assetSql+" LIMIT 2").bind(...aArgs(p)).all<Row>())
 ]);
 const card=company.results[0],line=lines.results[0],issue=issues.results[0];
 if(!card||!line||!issue||!owner||company.results.length!==1||card.id!==caseCompany||lines.results.length!==1||issues.results.length!==1||
  occurrences?.n!==1||line.line_no!==1||line.description!==description||line.quantity!==amount||line.unit_code!=="C62"||
  assets.some(r=>r.results.length!==1))throw Error("REN_REPAIR_LOCAL_STATE");
 const [xml,pdf]=await Promise.all(REN_ORIGINAL_PINS.map((p,i)=>readPinnedDriveOriginal(c,tenant,str(assets[i]?.results[0]?.connectionId),p)));
 if(!xml||!pdf)throw Error("REN_REPAIR_SOURCE");
 const source=checkRenOriginalXml(xml.bytes,str(owner.tax_number));
 need(sameName(doc.party_name,source.partyName)&&sameName(card.name,source.partyName)&&
  new TextDecoder().decode(new Uint8Array(pdf.bytes,0,5))==="%PDF-","REN_REPAIR_PDF_OR_COMPANY");
 const stamp=new Date().toISOString(),evidence={version:1,actor,verifiedAt:stamp,legacyTax,
  previousSupplierTaxNo:metadata.supplierTaxNo??null,previousQualityIssues:metadata.ublQualityIssues,
  ettn,xmlSha:REN_ORIGINAL_PINS[0].sha,pdfSha:REN_ORIGINAL_PINS[1].sha,xmlRevision:xml.revision,pdfRevision:pdf.revision};
 const after=JSON.stringify({...metadata,supplierTaxNo:tax,customerTaxNo:source.customerTaxNo,ublVerified:true,ublQualityIssues:[],archivedOriginalPartyRepair:evidence});
 // Assert every read dependency inside the same D1 transaction before writing.
 const assertions=`EXISTS(SELECT 1 ${documentSql} AND party_company_id IS NULL AND party_tax_no=? AND updated_at=? AND raw_metadata=? AND party_name=?)
 AND (SELECT COUNT(*) FROM accounting_documents WHERE main_company_slug=? AND deleted_at IS NULL AND (document_no=? OR lower(uuid)=?))=1
 AND EXISTS(SELECT 1 ${ownersql} AND tax_number=?)
 AND (SELECT COUNT(*) ${partySql})=1 AND EXISTS(SELECT 1 ${partySql} AND id=? AND name=?)
 AND (SELECT COUNT(*) ${lineSql})=1 AND EXISTS(SELECT 1 ${lineSql} AND id=? AND line_no=1 AND description=? AND quantity=? AND unit_code='C62' AND updated_at=?)
 AND (SELECT COUNT(*) ${issueSql})=1 AND EXISTS(SELECT 1 ${issueSql} AND id=?)
 ${assets.map(()=>`AND (SELECT COUNT(*) ${assetSql})=1 AND EXISTS(SELECT 1 ${assetSql} AND a.updated_at=? AND l.id=? AND l.updated_at=? AND l.storage_connection_id=? AND r.id=?)`).join(" ")}`;
 const guard=db.prepare("SELECT CASE WHEN "+assertions+" THEN 1 ELSE abs(-9223372036854775808) END AS ok").bind(
  ...dArgs,legacyTax,doc.updated_at,doc.raw_metadata,doc.party_name,tenant,no,ettn,tenant,owner.tax_number,
  tenant,tax,tenant,tax,caseCompany,card.name,...issueArgs,...issueArgs,line.id,description,amount,line.updated_at,...issueArgs,...issueArgs,issue.id,
  ...REN_ORIGINAL_PINS.flatMap((p,i)=>{const row=assets[i]!.results[0]!;return [...aArgs(p),...aArgs(p),row.assetVersion,row.locationId,row.locationVersion,row.connectionId,row.relationId]})
 );
 const results=await db.batch([
  guard,
  db.prepare("UPDATE accounting_documents SET party_company_id=?,party_tax_no=?,raw_metadata=?,updated_at=? WHERE main_company_slug=? AND id=?").bind(caseCompany,tax,after,stamp,tenant,id),
  db.prepare("UPDATE accounting_document_issues SET is_resolved=1,resolved_at=? WHERE main_company_slug=? AND document_id=? AND id=?").bind(stamp,tenant,id,issue.id)
 ]);
 need(results[1]?.meta.changes===1&&results[2]?.meta.changes===1,"REN_REPAIR_READBACK");
 return{documentId:id,status:"ARCHIVED_ORIGINAL_REVERIFIED",partyCompanyId:caseCompany,ublVerified:true,financialPosting:false};
}

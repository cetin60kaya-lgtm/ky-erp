// Read-only canonical naming evidence for HKN/DDM. Never changes an official document or model.
import {chooseCanonicalDocumentModels} from "./e-belge-document-automation.ts";
import {parseCanonicalEBelgeUbl} from "./e-belge-ubl.ts";
import {archiveDirectionFolder,type ArchiveDirection} from "./e-belge-archive-folders.ts";
import {usesOutgoingModelArchiveName} from "./e-belge-model-archive-path.ts";
type DB=Cloudflare.Env["DB"];
type Row=Record<string,any>;
const txt=(v:unknown)=>String(v??"").trim();
const metadata=(v:unknown):Row=>{try{const p=typeof v==="string"?JSON.parse(v):v;return p&&typeof p==="object"&&!Array.isArray(p)?p as Row:{}}catch{return {}}};
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

async function modelNames(db:DB,tenant:string,companyId:string,lines:Row[],explicitModelName="",documentNote="",fileName="",documentNo=""){
 if(!companyId||!lines.length)return [];
 const models=(await db.prepare("SELECT id,model_name,model_code,company_id,customer_id,deleted_at FROM model_records WHERE main_company_slug=? AND deleted_at IS NULL AND COALESCE(NULLIF(company_id,''),customer_id)=? LIMIT 10001").bind(tenant,companyId).all<Row>()).results;
 if(models.length>10000)return [];
 const result=chooseCanonicalDocumentModels({models,lines,companyId,explicitModelName,documentNote,fileName,documentNo});
 if(["CONFLICT","AMBIGUOUS"].includes(result.status))return [];
 // Both documents use the same stable order for the same set of canonical model IDs.
 return [...new Set(result.models.filter(x=>x.id&&x.name).map(x=>x.name))].sort((a,b)=>a.localeCompare(b,"tr-TR"));
}
export async function outgoingNamesFromCanonicalDocument(db:DB,tenant:string,documentId:string,no:string,ettn:string,fileName:string){
 const doc=await db.prepare("SELECT id,uuid,document_no,direction,party_company_id,raw_metadata FROM accounting_documents WHERE main_company_slug=? AND id=? AND deleted_at IS NULL LIMIT 1").bind(tenant,documentId).first<Row>();
 if(!doc||doc.direction!=="OUTGOING"||txt(doc.document_no)!==no||txt(doc.uuid).toLowerCase()!==ettn.toLowerCase()||!UUID.test(ettn))return [];
 const lines=(await db.prepare("SELECT description,raw_metadata FROM accounting_document_lines WHERE main_company_slug=? AND document_id=? ORDER BY line_no LIMIT 10001").bind(tenant,documentId).all<Row>()).results;
 if(lines.length>10000)return [];
 const raw=metadata(doc.raw_metadata);
 if(["CONFLICT","AMBIGUOUS"].includes(txt(raw.modelMatchStatus)))return [];
 return modelNames(db,tenant,txt(doc.party_company_id),lines,raw.modelMatchStatus==="MATCHED"?txt(raw.modelName):"",txt(raw.documentNote),fileName,no);
}
export async function outgoingNamesFromVerifiedXml(db:DB,tenant:string,bytes:ArrayBuffer,no:string,ettn:string){
 // Called only after the office original XML identity, issuer and date are verified.
 const parsed=parseCanonicalEBelgeUbl(new TextDecoder("utf-8",{fatal:true}).decode(bytes),"OUTGOING");
 if(txt(parsed.documentNo)!==no||txt(parsed.uuid).toLowerCase()!==ettn.toLowerCase())throw Error("ARCHIVE_DOCUMENT_ID_CONFLICT");
 const tax=txt(parsed.partyTaxNo);
 if(!/^\d{10,11}$/.test(tax))return [];
 const firms=(await db.prepare("SELECT id FROM companies WHERE main_company_slug=? AND tax_no=? AND deleted_at IS NULL AND is_active=1 LIMIT 2").bind(tenant,tax).all<Row>()).results;
 if(firms.length!==1)return [];
 return modelNames(db,tenant,txt(firms[0].id),parsed.lines||[],"",txt(parsed.rawMetadata?.documentNote),"",no);
}
// On an unpinned NEW HKN/DDM original, do not create another physical archive
// beside a legacy file of the same official number. Existing sibling/pinned
// paths are resolved by the caller before entering this guard.
export async function assertOutgoingArchiveNumberAvailable(db:DB,tenant:string,connectionId:string,root:string,source:ArchiveDirection,no:string,ettn:string,documentId=""){
 if(!usesOutgoingModelArchiveName(root,source,no))return;
 if(!UUID.test(ettn))throw Error("ARCHIVE_DOCUMENT_ID_REQUIRED");
 const docs=(await db.prepare("SELECT id,uuid,direction FROM accounting_documents WHERE main_company_slug=? AND document_no=? AND deleted_at IS NULL LIMIT 3").bind(tenant,no).all<Row>()).results;
 if(docs.length>1||docs.some(d=>d.direction!=="OUTGOING"||txt(d.uuid).toLowerCase()!==ettn.toLowerCase()||(documentId&&txt(d.id)!==documentId)))throw Error("ARCHIVE_DOCUMENT_NUMBER_CONFLICT");
 const prefix=root+"/"+archiveDirectionFolder(root,source)+"/"+no;
 const paths=(await db.prepare("SELECT relative_path FROM file_hub_locations WHERE main_company_slug=? AND storage_connection_id=? AND relative_path>=? AND relative_path<? AND is_available=1 LIMIT 100").bind(tenant,connectionId,prefix,prefix+"\uffff").all<Row>()).results;
 if(paths.length>=100||paths.some(r=>/^[ ._]/.test(txt(r.relative_path).slice(prefix.length))&&/\.(xml|pdf)$/i.test(txt(r.relative_path))))throw Error("ARCHIVE_EXISTING_NUMBER_REVIEW");
}

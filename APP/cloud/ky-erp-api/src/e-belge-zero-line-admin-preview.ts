import {planOfficialOutgoingZeroLineRepair} from "./e-belge-zero-line-evidence-repair.ts";

type Row=Record<string,any>;
type Admin={tenant:string,actorId:string,isCompanyOwner:boolean,canAccountingEdit:boolean};
type LinkedOriginal={asset:Row,relation:Row,location:Row,provider:Row,history?:Row,bytes:Uint8Array};
type ReadSnapshot={document:Row,lineCount:number,ownerTaxNos:string[],xml:LinkedOriginal,pdf:LinkedOriginal};
const text=(v:unknown)=>String(v??"").trim();
const sha=(v:unknown)=>text(v).toLowerCase();
const validSha=(v:string)=>/^[0-9a-f]{64}$/.test(v);
const reject=(reason:string):never=>{throw Object.assign(Error(reason),{code:reason});};
const hash=async(v:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v))),n=>n.toString(16).padStart(2,"0")).join("");
export const previewLifetime=300_000;

// Use loaded ERP relationship, indexed cloud identity and expected digest,
// never a file search/name match or a client-posted digest.
export function originalEvidence(document:Row,input:LinkedOriginal,kind:"XML"|"PDF"){
 const {asset,relation,location,provider,bytes}=input, tenant=document.main_company_slug;
 const id=kind==="XML"?document.xml_file_asset_id:document.pdf_file_asset_id;
 const metadata:Row=typeof asset.metadata==="string"?(()=>{try{return JSON.parse(asset.metadata)||{}}catch{return {}}})():(asset.metadata||{});
 const storedSha=sha(asset.sha256), indexedSha=sha(metadata.providerSha256);
 if((storedSha&&!validSha(storedSha))||(indexedSha&&!validSha(indexedSha))||(storedSha&&indexedSha&&storedSha!==indexedSha))reject("SOURCE_EXPECTED_HASH_CONFLICT");
 const stored=storedSha||indexedSha, observed=sha(provider.sha256Checksum);
 const history=input.history;
 const revision=Array.isArray(history?.revisions)&&history.revisions.length===1&&!history.nextPageToken?history.revisions[0]:null;
 const preserved=Boolean(revision&&revision.id===provider.headRevisionId&&revision.mimeType===provider.mimeType&&
   revision.modifiedTime===provider.modifiedTime&&Number(revision.size)===Number(provider.size));
 const expected=stored||(preserved?observed:"");
 if(!validSha(expected))reject("SOURCE_EXPECTED_HASH_MISSING");
 if(!id||asset.id!==id||asset.main_company_slug!==tenant||asset.status!=="AVAILABLE"||text(asset.extension).toUpperCase()!==kind||
   relation.main_company_slug!==tenant||relation.file_asset_id!==id||relation.entity_type!=="DOCUMENT"||relation.relation_type!==kind||relation.entity_id!==document.id||
   !location.id||!location.storage_connection_id||location.main_company_slug!==tenant||location.file_asset_id!==id||Number(location.is_available)!==1||
   location.provider_type!=="GOOGLE_DRIVE"||asset.logical_key!=="GOOGLE_DRIVE:"+location.storage_connection_id+":"+location.provider_file_id||
   !text(location.provider_modified_at)||!text(location.provider_file_id)||provider.id!==location.provider_file_id||provider.trashed!==false||
   provider.modifiedTime!==location.provider_modified_at||!text(provider.headRevisionId)||sha(provider.sha256Checksum)!==expected||
   Number(provider.size)!==Number(asset.size_bytes)||bytes.length!==Number(asset.size_bytes)||
   (kind==="PDF"?provider.mimeType!=="application/pdf":!["application/xml","text/xml"].includes(provider.mimeType)))reject("ORIGINAL_ASSET_RELATION_OR_REVISION_CONFLICT");
 return {id,sha:expected,proofSource:storedSha?"ASSET_SHA256":indexedSha?"INDEXED_PROVIDER_SHA256":"UNCHANGED_INDEXED_DRIVE_REVISION",
   relationId:relation.id,locationId:location.id,storageId:location.storage_connection_id,relativePath:location.relative_path,providerId:provider.id,revisionId:provider.headRevisionId,providerModifiedAt:provider.modifiedTime,size:bytes.length};
}

function checkAdmin(admin:Admin,document:Row){
 if(!admin.actorId||!admin.tenant||document.main_company_slug!==admin.tenant||!admin.isCompanyOwner||!admin.canAccountingEdit)
   reject("OFFICIAL_REPAIR_FORBIDDEN");
}
export async function buildAdminZeroLinePreview(admin:Admin,snapshot:ReadSnapshot,issuedAt:number,now=Date.now()){
 const {document:d}=snapshot;
 checkAdmin(admin,d);
 if(snapshot.lineCount!==0)reject("OFFICIAL_ZERO_LINE_NO_LONGER_EMPTY");
 if(!Number.isSafeInteger(issuedAt)||issuedAt>now||now-issuedAt>=previewLifetime)reject("OFFICIAL_REPAIR_CONFIRM_EXPIRED");
 const xml=originalEvidence(d,snapshot.xml,"XML"),pdf=originalEvidence(d,snapshot.pdf,"PDF");
 const plan=await planOfficialOutgoingZeroLineRepair(d,{xmlSha256:xml.sha,pdfSha256:pdf.sha,xmlAssetId:xml.id,pdfAssetId:pdf.id},snapshot.xml.bytes,snapshot.pdf.bytes,snapshot.ownerTaxNos,new Date(now).toISOString());
 const rows=plan.rows.map(r=>({id:r.id,lineNo:r.lineNo,description:r.description,quantity:r.quantity,unitCode:r.unitCode}));
 const digest=await hash(JSON.stringify(["OFFICIAL_ZERO_LINE_V1",admin.tenant,admin.actorId,d.id,d.uuid,d.updated_at,d.status,xml,pdf,issuedAt,plan.rows]));
 const preview={documentId:d.id,documentNo:d.document_no,uuid:d.uuid,companyName:d.party_name,xml,pdf,rows,issuedAt,expiresAt:issuedAt+previewLifetime,digest};
 return {preview,plan};
}
export async function confirmAdminZeroLinePreview(admin:Admin,snapshot:ReadSnapshot,body:{confirm?:boolean,issuedAt?:number,digest?:string},now=Date.now()){
 if(body.confirm!==true||!validSha(text(body.digest))||!Number.isSafeInteger(body.issuedAt))reject("OFFICIAL_REPAIR_CONFIRM_REQUIRED");
 const result=await buildAdminZeroLinePreview(admin,snapshot,body.issuedAt!,now);
 if(result.preview.digest!==body.digest)reject("OFFICIAL_REPAIR_PREVIEW_CHANGED");
 return result;
}

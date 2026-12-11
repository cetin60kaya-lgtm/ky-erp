// Shared viewer file contract. No private Drive IDs or URLs are returned.
import {viewerPsdProof,psdMetadata} from "./file-hub-psd-proof.ts";
import {hasDtfImageSuffix} from "./desen-dtf-image-hint.ts";
import {technicalPreviewName} from "./desen-cover-policy.ts";
import {readyDrivePreview} from "./desen-drive-ready-preview.ts";
type Row=Record<string,any>;
const text=(v:unknown)=>v==null?"":String(v).trim();
const upper=(v:unknown)=>text(v).toUpperCase();
export const viewerId=(v:unknown)=>/^[A-Za-z0-9_-]{8,80}$/.test(text(v));
export const viewerOccupations=new Set(["MAKINACI","NUMUNECI","BOYACI"]);
export function viewerFileGroup(role:unknown,extension:unknown){
  const r=upper(role),e=upper(extension);
  if(r==="MODEL_IMAGE"&&["JPG","JPEG","PNG","WEBP"].includes(e))return "IMAGE";
  if(r==="PLACEMENT"&&["PDF","AI","PSD","PSB","EPS"].includes(e))return "PLACEMENT";
  if(["MODEL_SOURCE","OUTGOING_DESIGN","RIP_PDF"].includes(r)&&["PDF","PSD","PSB","AI","EPS","TIF","TIFF","JPG","JPEG","PNG","WEBP"].includes(e))return "DESIGN";
  return "";
}
export function viewerFileView(row:Row,canonicalImageUrl:unknown){
  const id=text(row.asset_id),group=viewerFileGroup(row.relation_type,row.extension);
  if(!viewerId(id)||!group||!row.provider_modified_at||!row.publication_modified_at||
     text(row.publication_modified_at)!==text(row.provider_modified_at)||!/^([0-9a-f]{64})$/.test(text(row.publication_sha256)))return null;
  const extraImage=group==="IMAGE"&&text(canonicalImageUrl)!=="/api/file-hub/files/"+encodeURIComponent(id)+"/preview";
  if(extraImage&&row.archive_image_reviewed!==1)return null;
  if(group==="IMAGE"&&(hasDtfImageSuffix(row.file_name)||(!extraImage&&technicalPreviewName(row.file_name))))return null;
  const extension=upper(row.extension);
  // Source JPG duplicate is kept in Drive, not shown twice in the staff view.
  if(group==="DESIGN"&&/^MODEL\.(?:JPE?G|PNG|WEBP)$/i.test(text(row.file_name)))return null;
  const psd=["PSD","PSB"].includes(extension),drive=psd&&row.relation_type==="OUTGOING_DESIGN"?readyDrivePreview(row):null,proof=psd&&!psdMetadata(row.relation_metadata).viewerReadyPng?viewerPsdProof(row):null;
  const ready=drive||proof;
  const previewable=Boolean(ready)||["PDF","JPG","JPEG","PNG","WEBP"].includes(extension);
  // Existing manually assigned variants are usable only for the same source
  // hash. Otherwise rely on the independently reviewed publication event.
  const meta=psdMetadata(row.relation_metadata),review=psdMetadata(row.viewer_review);
  const rawVariants=meta.sha256===row.publication_sha256||meta.archiveSha256===row.publication_sha256?(Array.isArray(meta.variants)?meta.variants:[]):[];
  const candidates=[...rawVariants,...(review.part?[{boy:review.boy,printArea:review.part,revision:review.designRevision}]:[])];
  const variants=[...new Map(candidates.slice(0,32).map(v=>{
    const safe=(x:unknown)=>text(x).slice(0,80);
    const item={boy:safe(v?.boy),printArea:safe(v?.printArea),revision:safe(v?.revision)};
    return [JSON.stringify(item),item] as const;
  })).values()].filter(v=>v.boy||v.printArea||v.revision);
  return {id,name:text(row.file_name),group:extraImage?"ARCHIVE_IMAGE":group,role:upper(row.relation_type),extension,sizeBytes:Number(row.size_bytes||0),modifiedAt:text(row.publication_modified_at),
    previewable,...(variants.length?{variants}:{}),...(psd?{previewStatus:ready?"READY":"UNVERIFIED",previewAvailable:Boolean(ready),servedExtension:ready?"PNG":"",previewBytes:ready?.bytes||0,displayFileName:ready?text(row.file_name).replace(/\.(?:psd|psb)$/i,"")+"_ONIZLEME.png":""}:{})};
}
export function viewerContentType(extension:unknown){
  return ({PDF:"application/pdf",JPG:"image/jpeg",JPEG:"image/jpeg",PNG:"image/png",WEBP:"image/webp"} as Record<string,string>)[upper(extension)]||"application/octet-stream";
}

// 50 MB decimal: shared download limit, no separate catalog/QR limit.
export const VIEWER_MAX_BYTES=50_000_000;
export const viewerSizeAllowed=(value:unknown)=>Number.isSafeInteger(Number(value))&&Number(value)>0&&Number(value)<=VIEWER_MAX_BYTES;
// PSD source limit belongs to the streaming renderer, not to the staff PNG.
export const viewerSourceSizeAllowed=(extension:unknown,value:unknown)=>["PSD","PSB"].includes(upper(extension))?Number.isSafeInteger(Number(value))&&Number(value)>0&&Number(value)<=1024*1024*1024:viewerSizeAllowed(value);

// SQL fragment: only read in queries with scoped relation, asset and location aliases.
export const reviewedArchiveImageSql = `EXISTS (
 SELECT 1 FROM file_hub_events ev
 JOIN model_records am ON am.id=r.entity_id AND am.main_company_slug=r.main_company_slug AND am.deleted_at IS NULL
 WHERE r.relation_type='MODEL_IMAGE'
 AND ev.id=json_extract(CASE WHEN json_valid(r.metadata) THEN r.metadata ELSE '{}' END,'$.viewerArchiveReviewId')
 AND ev.main_company_slug=r.main_company_slug AND ev.file_asset_id=a.id
 AND ev.event_type='DESEN_ARCHIVE_OPERATOR_REVIEW' AND ev.actor_type='USER'
 AND json_valid(ev.details)
 AND json_extract(CASE WHEN json_valid(ev.details) THEN ev.details ELSE '{}' END,'$.proof.role')='MODEL_IMAGE'
 AND json_extract(CASE WHEN json_valid(ev.details) THEN ev.details ELSE '{}' END,'$.proof.assetId')=a.id
 AND json_extract(CASE WHEN json_valid(ev.details) THEN ev.details ELSE '{}' END,'$.proof.modelId')=r.entity_id
 AND json_extract(CASE WHEN json_valid(ev.details) THEN ev.details ELSE '{}' END,'$.proof.companyId')=COALESCE(NULLIF(am.company_id,''),am.customer_id,'')
 AND (COALESCE(am.company_id,'')='' OR COALESCE(am.customer_id,'')='' OR am.company_id=am.customer_id)
 AND json_extract(CASE WHEN json_valid(ev.details) THEN ev.details ELSE '{}' END,'$.proof.providerFileId')=l.provider_file_id
 AND json_extract(CASE WHEN json_valid(ev.details) THEN ev.details ELSE '{}' END,'$.proof.connectionId')=l.storage_connection_id
 AND json_extract(CASE WHEN json_valid(ev.details) THEN ev.details ELSE '{}' END,'$.proof.providerModifiedAt')=l.provider_modified_at
 AND json_extract(CASE WHEN json_valid(ev.details) THEN ev.details ELSE '{}' END,'$.proof.sha256')=json_extract(CASE WHEN json_valid(r.metadata) THEN r.metadata ELSE '{}' END,'$.viewerSha256')
)`;

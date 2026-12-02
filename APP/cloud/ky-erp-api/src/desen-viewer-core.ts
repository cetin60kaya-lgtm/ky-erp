// Shared viewer file contract. No private Drive IDs or URLs are returned.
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
  if(group==="IMAGE"&&text(canonicalImageUrl)!=="/api/file-hub/files/"+encodeURIComponent(id)+"/preview")return null;
  const extension=upper(row.extension);
  // Source JPG duplicate is kept in Drive, not shown twice in the staff view.
  if(group==="DESIGN"&&/^MODEL\.(?:JPE?G|PNG|WEBP)$/i.test(text(row.file_name)))return null;
  return {id,name:text(row.file_name),group,role:upper(row.relation_type),extension,sizeBytes:Number(row.size_bytes||0),modifiedAt:text(row.publication_modified_at),
    previewable:["PDF","JPG","JPEG","PNG","WEBP"].includes(extension)};
}
export function viewerContentType(extension:unknown){
  return ({PDF:"application/pdf",JPG:"image/jpeg",JPEG:"image/jpeg",PNG:"image/png",WEBP:"image/webp"} as Record<string,string>)[upper(extension)]||"application/octet-stream";
}

// 50 MB decimal: shared download limit, no separate catalog/QR limit.
export const VIEWER_MAX_BYTES=50_000_000;
export const viewerSizeAllowed=(value:unknown)=>Number.isSafeInteger(Number(value))&&Number(value)>0&&Number(value)<=VIEWER_MAX_BYTES;

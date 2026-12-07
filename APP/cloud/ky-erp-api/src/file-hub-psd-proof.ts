// Versioned full-canvas proof. Legacy thumbnails and unbound renders never
// qualify for a staff download. No provider IDs are exposed in the staff DTO.
type Row=Record<string,any>;
export type PsdClaim={version:1,claimId:string,sourceSha256:string,providerFileId:string,connectionId:string,providerModifiedAt:string};
export type PsdProof=PsdClaim&{previewSha256:string,bytes:number,width:number,height:number};
export const PSD_PREVIEW_MAX_BYTES=12_000_000;
export const PSD_PREVIEW_MAX_EDGE=2400;
export const isSha256=(value:unknown)=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
export function psdMetadata(value:unknown):Row {
  try{const m=typeof value==="string"?JSON.parse(value):value;return m&&typeof m==="object"&&!Array.isArray(m)?m as Row:{};}catch{return {};}
}
export function parsePsdClaim(value:unknown):PsdClaim|null {
  const p=psdMetadata(value);
  if(p.version!==1||typeof p.claimId!=="string"||!/^[a-f0-9-]{36}$/.test(p.claimId)||!isSha256(p.sourceSha256))return null;
  if(![p.providerFileId,p.connectionId,p.providerModifiedAt].every(v=>typeof v==="string"&&v.length>0&&v.length<=300))return null;
  return {version:1,claimId:p.claimId,sourceSha256:p.sourceSha256,providerFileId:p.providerFileId,connectionId:p.connectionId,providerModifiedAt:p.providerModifiedAt};
}
export function parsePsdProof(value:unknown):PsdProof|null {
  const p=psdMetadata(value),claim=parsePsdClaim(p);
  if(!claim||!isSha256(p.previewSha256)||!Number.isSafeInteger(p.bytes)||p.bytes<33||p.bytes>PSD_PREVIEW_MAX_BYTES)return null;
  if(![p.width,p.height].every(v=>Number.isSafeInteger(v)&&v>=1&&v<=PSD_PREVIEW_MAX_EDGE))return null;
  return {...claim,previewSha256:p.previewSha256,bytes:p.bytes,width:p.width,height:p.height};
}
export function fullCanvasKey(slug:string,assetId:string,claim:PsdClaim){
  return "file-hub/previews/"+encodeURIComponent(slug)+"/"+encodeURIComponent(assetId)+"/"+claim.sourceSha256+"/"+claim.claimId+"/full-canvas.png";
}
export function samePsdSource(claim:PsdClaim,source:{sourceSha256:unknown,providerFileId:unknown,connectionId:unknown,providerModifiedAt:unknown}){
  return claim.sourceSha256===source.sourceSha256&&claim.providerFileId===source.providerFileId&&claim.connectionId===source.connectionId&&claim.providerModifiedAt===source.providerModifiedAt;
}
export function pngCanvasInfo(bytes:Uint8Array){
  if(bytes.byteLength<33||Array.from(bytes.slice(0,8)).join(",")!=="137,80,78,71,13,10,26,10")return null;
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(v.getUint32(8)!==13||v.getUint32(12)!==0x49484452)return null;
  const width=v.getUint32(16),height=v.getUint32(20);
  return width>=1&&height>=1&&width<=PSD_PREVIEW_MAX_EDGE&&height<=PSD_PREVIEW_MAX_EDGE?{width,height}:null;
}
export async function psdSha256(bytes:ArrayBuffer){
  const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  return Array.from(hash,v=>v.toString(16).padStart(2,"0")).join("");
}
export function viewerPsdProof(row:Row):PsdProof|null {
  if(!["PSD","PSB"].includes(String(row.extension||"").toUpperCase())||row.preview_status!=="READY")return null;
  const meta=psdMetadata(row.asset_metadata),proof=parsePsdProof(meta.psdPreviewProof);
  if(!proof||meta.providerSha256!==proof.sourceSha256||!row.main_company_slug||!row.asset_id)return null;
  if(!samePsdSource(proof,{sourceSha256:row.publication_sha256,providerFileId:row.provider_file_id,connectionId:row.storage_connection_id,providerModifiedAt:row.provider_modified_at}))return null;
  return row.preview_storage_key===fullCanvasKey(row.main_company_slug,row.asset_id,proof)?proof:null;
}

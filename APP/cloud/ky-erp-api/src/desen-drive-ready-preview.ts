// Existing Drive sidecar only. Source PSD never leaves the provider.
import {isSha256,psdMetadata,PSD_PREVIEW_MAX_BYTES} from "./file-hub-psd-proof.ts";
type Row=Record<string,any>;
export const DESIGN_PREVIEW_FOLDER="PSD Önizleme";
export const isDesignPreviewPath=(path:unknown)=>String(path||"").replace(/\\/g,"/").split("/").slice(0,-1).some(part=>part.normalize("NFC").toLocaleLowerCase("tr-TR")===DESIGN_PREVIEW_FOLDER.toLocaleLowerCase("tr-TR"));
export function designPreviewName(name:unknown){
 const value=String(name||"");
 return /^[^/\\\x00-\x1f]+\.(psd|psb)$/i.test(value)?value.replace(/\.(psd|psb)$/i,".png"):"";
}
export type ReadyDrivePreview={version:1,sourceSha256:string,sourceFileId:string,sourceModifiedAt:string,connectionId:string,previewFileId:string,previewFolderId:string,previewSha256:string,previewModifiedAt:string,bytes:number,name:string};
export function readyDrivePreview(row:Row):ReadyDrivePreview|null{
 const p=psdMetadata(psdMetadata(row.relation_metadata).viewerReadyPng);
 if(p.version!==1||p.sourceSha256!==row.publication_sha256||p.sourceFileId!==row.provider_file_id||p.sourceModifiedAt!==row.provider_modified_at||p.connectionId!==row.storage_connection_id||p.name!==designPreviewName(row.file_name)||!p.name||!isSha256(p.sourceSha256)||!isSha256(p.previewSha256))return null;
 if(![p.previewFileId,p.previewFolderId,p.previewModifiedAt].every(v=>typeof v==="string"&&v.length>0&&v.length<=300)||!Number.isSafeInteger(p.bytes)||p.bytes<33||p.bytes>PSD_PREVIEW_MAX_BYTES)return null;
 if(!Number.isFinite(Date.parse(p.sourceModifiedAt))||!Number.isFinite(Date.parse(p.previewModifiedAt))||Date.parse(p.previewModifiedAt)<Date.parse(p.sourceModifiedAt))return null;
 return {version:1,sourceSha256:p.sourceSha256,sourceFileId:p.sourceFileId,sourceModifiedAt:p.sourceModifiedAt,connectionId:p.connectionId,previewFileId:p.previewFileId,previewFolderId:p.previewFolderId,previewSha256:p.previewSha256,previewModifiedAt:p.previewModifiedAt,bytes:p.bytes,name:p.name};
}

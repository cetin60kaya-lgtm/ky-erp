// One bounded card payload; the original stays at its provider.
// Reuse the existing File Hub D1 preview pointer and private R2 object.
// A card cache miss must never trigger a full-resolution source download.
export const DESEN_SMALL_PREVIEW_MAX_BYTES=160_000;
export function smallPreviewExtensionAllowed(extension:unknown):boolean{
  return ["JPG","JPEG","PNG","WEBP"].includes(String(extension??"").trim().toUpperCase());
}
export function smallPreviewSizeAllowed(size:unknown):boolean{
  return typeof size==="number"&&Number.isInteger(size)&&size>0&&size<=DESEN_SMALL_PREVIEW_MAX_BYTES;
}

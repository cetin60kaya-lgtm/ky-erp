// Only list thumbnails take the bounded private File Hub path. Detail stays unchanged.
export function smallDesignPreviewUrl(value){
 const url=String(value||"").trim();
 return /^\/api\/file-hub\/files\/[A-Za-z0-9_-]+\/preview$/.test(url)?url+"?variant=small":url;
}

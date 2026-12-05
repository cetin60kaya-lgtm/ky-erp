// Accept only the exact server-issued official URL; never build one from a draft
// ID, model name, Drive link, or browser origin.
export function canonicalModelQr(identity, requestedId) {
  if (typeof requestedId !== "string" || !/^[A-Za-z0-9_-]{8,80}$/.test(requestedId)
    || identity?.source !== "CANONICAL_MODEL_RECORDS" || identity?.id !== requestedId) return "";
  const qr = identity.qrUrl;
  return qr === "https://kyerp.net/mobile/desen/" + encodeURIComponent(requestedId) ? qr : "";
}

export function renderLocalModelQr(element, url, renderer, size=120) {
  if (typeof renderer !== "function") return false;
  new renderer(element, {text:url,width:size,height:size,colorDark:"#111827",colorLight:"#ffffff",correctLevel:renderer.CorrectLevel?.M});
  return Boolean(element.firstChild);
}

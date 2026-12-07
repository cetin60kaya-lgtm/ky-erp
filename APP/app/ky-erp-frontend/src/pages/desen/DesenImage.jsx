import { useEffect, useRef, useState } from "react";
import { API_BASE, apiFetch, apiUrl } from "../../utils/api";

// Limit authenticated preview fan-out; an unmounted card never starts a queued request.
const previewQueue=[];
let previewActive=0;
function drainPreviews(){
  while(previewActive<4&&previewQueue.length){
    const job=previewQueue.shift();
    if(job.signal.aborted){job.reject(new DOMException("Aborted","AbortError"));continue;}
    previewActive++;
    Promise.resolve().then(job.run).then(job.resolve,job.reject).finally(()=>{previewActive--;drainPreviews();});
  }
}
function boundedPreview(signal,run){
  return new Promise((resolve,reject)=>{previewQueue.push({signal,run,resolve,reject});drainPreviews();});
}

// A private File Hub/R2 preview needs the same bearer/tenant headers as every ERP API
// request. Keep tokens out of image URLs and release temporary object URLs on unmount.
export default function DesenImage({ src, alt = "", className = "", style, mainCompanySlug, onPreviewError, ...props }) {
  const rawSource = String(src || "").trim();
  const [state, setState] = useState({ source: "", ready: false, failed: false });
  const [attempt,setAttempt]=useState(0);
  const target=useRef(null);
  const failureHandler=useRef(onPreviewError);failureHandler.current=onPreviewError;
  const [visible,setVisible]=useState(typeof IntersectionObserver==="undefined");
  useEffect(()=>{if(visible||!target.current)return;const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){setVisible(true);observer.disconnect();}},{rootMargin:"120px"});observer.observe(target.current);return()=>observer.disconnect();},[visible]);

  useEffect(() => {
    if(!visible)return undefined;
    let active = true;
    let objectUrl = "";
    const controller=new AbortController();
    if (!rawSource) {
      setState({ source: "", ready: false, failed: false });
      return undefined;
    }

    const isDirectMedia = /^(blob:|data:|http:\/\/)/i.test(rawSource);
    const sourceUrl = isDirectMedia ? rawSource : apiUrl(rawSource);
    const isInternal = !isDirectMedia && (sourceUrl.startsWith(`${API_BASE}/`) || sourceUrl === API_BASE);
    if (!isInternal) {
      setState({ source: sourceUrl, ready: true, failed: false });
      return undefined;
    }

    setState({ source: "", ready: false, failed: false });
    const requestPath = sourceUrl.startsWith(`${API_BASE}/`)
      ? sourceUrl.slice(API_BASE.length)
      : rawSource;
    boundedPreview(controller.signal,()=>apiFetch(requestPath, {
      method: "GET",
      responseType: "blob",
      timeoutMs: 15000,
      signal:controller.signal,
      ...(mainCompanySlug?{params:{mainCompanySlug}}:{}),
      headers: { Accept: "image/*" },
    })).then((blob) => {
      if (!blob?.type?.toLowerCase().startsWith("image/")) {
        throw new Error("Bu dosya için resim önizlemesi henüz hazır değil.");
      }
      objectUrl = URL.createObjectURL(blob);
      if (active) setState({ source: objectUrl, ready: true, failed: false });
      else URL.revokeObjectURL(objectUrl);
    }).catch((error) => {
      if (active) {setState({ source: "", ready: false, failed: true, reason:error?.status===403?"Erişim yetkisi yok":error?.status===404?"Kayıtlı görsel okunamadı":error?.status===401?"Oturum doğrulanamadı":"Görsel kaynağı yanıt vermedi" });failureHandler.current?.();}
    });

    return () => {
      active = false;controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [rawSource,attempt,visible,mainCompanySlug]);

  if (!rawSource || state.failed || !state.ready) {
    return (
      <span ref={target} className={`dsg-image-placeholder ${className}`} style={style} role="img" aria-label={alt || "Desen görseli"}>
        {!rawSource ? "Görsel bekleniyor" : state.failed ? (state.reason||"Önizleme açılamadı") : "Görsel yükleniyor"}
      </span>
    );
  }

  return <img ref={target} src={state.source} alt={alt} className={className} style={style} loading="lazy" {...props} onError={(event)=>{props.onError?.(event);if(attempt===0)setAttempt(1);else {setState({source:"",ready:false,failed:true,reason:"Görsel biçimi okunamadı"});failureHandler.current?.();}}} />;
}

import { useEffect, useRef, useState } from "react";
import { API_BASE, apiFetch, apiUrl } from "../../utils/api";

import {createDesenPreviewQueue} from "./desenPreviewQueue";

const boundedPreview=createDesenPreviewQueue(4);

// A private File Hub/R2 preview needs the same bearer/tenant headers as every ERP API
// request. Keep tokens out of image URLs and release temporary object URLs on unmount.
export default function DesenImage({ src, alt = "", className = "", style, mainCompanySlug, onPreviewError, ...props }) {
  const rawSource = String(src || "").trim();
  const requestKey=JSON.stringify([rawSource,String(mainCompanySlug||"")]);
  const [state, setState] = useState({ key:"",source: "", ready: false, failed: false });
  const [retry,setRetry]=useState({key:"",count:0});
  const attempt=retry.key===requestKey?retry.count:0;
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
      setState({ key:requestKey, source: "", ready: false, failed: false });
      return undefined;
    }

    const isDirectMedia = /^(blob:|data:|http:\/\/)/i.test(rawSource);
    const sourceUrl = isDirectMedia ? rawSource : apiUrl(rawSource);
    const isInternal = !isDirectMedia && (sourceUrl.startsWith(`${API_BASE}/`) || sourceUrl === API_BASE);
    if (!isInternal) {
      setState({ key:requestKey, source: sourceUrl, ready: true, failed: false });
      return undefined;
    }

    setState({ key:requestKey, source: "", ready: false, failed: false });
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
      if (active) setState({ key:requestKey, source: objectUrl, ready: true, failed: false });
      else URL.revokeObjectURL(objectUrl);
    }).catch((error) => {
      if (active) {setState({ key:requestKey, source: "", ready: false, failed: true, reason:error?.status===403?"Erişim yetkisi yok":error?.status===404?"Kayıtlı görsel okunamadı":error?.status===401?"Oturum doğrulanamadı":"Görsel kaynağı yanıt vermedi" });failureHandler.current?.();}
    });

    return () => {
      active = false;controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [rawSource,attempt,visible,mainCompanySlug,requestKey]);

  const current=state.key===requestKey;
  if (!rawSource || !current || state.failed || !state.ready) {
    return (
      <span ref={target} className={`dsg-image-placeholder ${className}`} style={style} role="img" aria-label={alt || "Desen görseli"}>
        {!rawSource ? "Görsel bekleniyor" : current&&state.failed ? (state.reason||"Önizleme açılamadı") : "Görsel yükleniyor"}
      </span>
    );
  }

  return <img ref={target} src={state.source} alt={alt} className={className} style={style} loading="lazy" {...props} onError={(event)=>{props.onError?.(event);if(attempt===0)setRetry({key:requestKey,count:1});else {setState({key:requestKey,source:"",ready:false,failed:true,reason:"Görsel biçimi okunamadı"});failureHandler.current?.();}}} />;
}

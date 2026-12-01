import {lazy, Suspense, useEffect, useState} from "react";
import {MODEL_360_OPEN_EVENT} from "./model360Bridge";
import {apiGet} from "../../utils/api";

const Model360Modal = lazy(() => import("./Model360Modal"));
const qrQuery = () => {
  const values = new URLSearchParams(window.location.search).getAll("modelId");
  if (!values.length) return null;
  return values.length === 1 && /^[A-Za-z0-9_-]{8,80}$/.test(values[0]) ? values[0] : "";
};
function removeQrQuery() {
  const url = new URL(window.location.href);
  url.searchParams.delete("modelId");
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}

export default function Model360Host({activeMainCompany, openModule}) {
  const [request, setRequest] = useState(null);
  const [qr, setQr] = useState(qrQuery);
  const [failure, setFailure] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const tenant = String(activeMainCompany?.slug || activeMainCompany?.id || "");
  const closeQr = () => {
    removeQrQuery();
    setQr(null);
    setFailure(null);
    setRequest(null);
  };
  useEffect(() => {
    const onOpen = (event) => {
      const modelId = String(event.detail?.modelId || "").trim();
      if (!modelId) return;
      removeQrQuery();
      setQr(null);
      setFailure(null);
      setRequest({modelId, tab: event.detail?.tab || "general", source: event.detail?.source || "", tenant});
    };
    const onPop = () => { setRequest(null); setQr(qrQuery()); setFailure(null); };
    window.addEventListener(MODEL_360_OPEN_EVENT, onOpen);
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener(MODEL_360_OPEN_EVENT, onOpen);
      window.removeEventListener("popstate", onPop);
    };
  }, [tenant]);
  useEffect(() => {
    if (request && request.tenant !== tenant) setRequest(null);
  }, [tenant, request]);
  useEffect(() => {
    if (qr === null || !tenant) return;
    let cancelled = false;
    // Wait one task so the ActiveCompanyProvider has applied the API tenant.
    const timer = window.setTimeout(async () => {
      if (cancelled) return;
      setFailure(null);
      if (!qr) {setFailure({tenant,qr,message:"Model QR kimliği geçersiz."});return;}
      try {
        const payload = await apiGet("/model-360/" + encodeURIComponent(qr) + "/identity", {mainCompanySlug:tenant}, {forceFresh:true});
        if (cancelled) return;
        if (payload?.ok !== true || String(payload?.data?.id || "") !== qr) throw Error("Model kimliği doğrulanamadı.");
        setRequest({modelId:qr,tab:"general",source:"QR",tenant});
      } catch {
        if (!cancelled) setFailure({tenant,qr,message:"Model bulunamadı veya bu ana firmada erişim yetkiniz yok. Yetkili ana firmayı seçip tekrar deneyin."});
      }
    }, 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [tenant, qr, attempt]);
  if (failure?.tenant === tenant && failure?.qr === qr && qr !== null) return <div className="m360-loading" role="alert">
    <p>{failure.message}</p>
    <button type="button" onClick={()=>setAttempt(value=>value+1)}>Tekrar dene</button>
    <button type="button" onClick={closeQr}>Kapat</button>
  </div>;
  if (!request || request.tenant !== tenant) {
    return qr !== null ? <div className="m360-loading" role="status">Model kimliği doğrulanıyor… <button type="button" onClick={closeQr}>Vazgeç</button></div> : null;
  }
  return <Suspense fallback={<div className="m360-loading" role="status">Model kartı açılıyor…</div>}>
    <Model360Modal key={tenant + ":" + request.modelId} modelId={request.modelId}
      initialTab={request.tab} activeMainCompany={activeMainCompany} openModule={openModule}
      onClose={closeQr}/>
  </Suspense>;
}

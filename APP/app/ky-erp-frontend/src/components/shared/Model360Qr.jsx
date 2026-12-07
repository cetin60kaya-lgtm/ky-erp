import {useEffect,useRef,useState} from "react";
import {canonicalModelQr,renderLocalModelQr} from "./model360Qr.js";

export default function Model360Qr({identity,modelId}) {
  const url = canonicalModelQr(identity, modelId);
  const target = useRef(null);
  const [failedUrl, setFailedUrl] = useState("");
  useEffect(() => {
    const element = target.current;
    if (!url || !element) return;
    element.replaceChildren();
    try {
      setFailedUrl(renderLocalModelQr(element,url,window.QRCode) ? "" : url);
    } catch {
      element.replaceChildren();
      setFailedUrl(url);
    }
    return () => element.replaceChildren();
  }, [url]);
  if (!url) return <small className="m360-info-note">Model QR’ı için kayıt kimliği doğrulanamadı.</small>;
  return <section className="m360-qr" aria-label="Personel model QR kodu">
    <div className="m360-qr-image" role="img" aria-label="Personel model QR kodu" ref={target} hidden={failedUrl===url}/>
    <div><strong>Personel Model QR’ı</strong>
      <a href={url} target="_blank" rel="noreferrer">KY DESEN’de aç</a>
      {failedUrl===url ? <small role="status">QR çizilemedi; bağlantıyı kullanabilirsiniz.</small> : null}
      <small>QR erişim izni vermez. Onaylı personel ve cihaz gerekir; yalnız yayımlanan dosyalar görünür.</small>
    </div>
  </section>;
}

import { useEffect, useRef, useState } from "react";
import { apiGet, apiPatch } from "../../../utils/api";

const readable = {
  KOZBEY_FIXED: "Kozbey için sabit LOT’suz kural",
  COMPANY_CARD: "Firma kartına kaydedilen tercih",
  EXISTING_PROFILE: "Mevcut kimya tedarikçisi kuralı",
  INFERRED_CHEMICAL: "Firma adına göre mevcut kimya varsayımı",
  CURRENT_DEFAULT: "Mevcut ürün ve belge kuralı"
};
const labels = { TRACK: "LOT takibi", NO_TRACK: "LOT’suz", BY_PRODUCT: "Ürün ve belgeye göre" };

export default function CompanySupplierLotSection({ activeMainCompany, company }) {
  const slug = activeMainCompany?.slug || activeMainCompany?.id;
  const id = company?.id;
  const key = slug && id ? "/muhasebe/firma-profilleri/" + encodeURIComponent(id) + "/lot-takibi" : "";
  const [policy, setPolicy] = useState(null);
  const [draft, setDraft] = useState("DEFAULT");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => {
    if (!key) return;
    let current = true;
    async function load() {
      try {
        const result = await apiGet(key, { mainCompanySlug: slug }, { cache: false });
        if (!current) return;
        if (!result?.ok || !result.data) throw new Error("LOT tercihi okunamadı.");
        setPolicy(result.data);
        setDraft(result.data.preference);
      } catch (failure) {
        if (current) setError(failure?.message || "LOT tercihi okunamadı.");
      }
    }
    void load();
    return () => { current = false; };
  }, [key, slug]);
  async function save() {
    if (!policy || policy.locked || company.canEdit !== true || draft === policy.preference || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setMessage("");
    try {
      const response = await apiPatch(key, {mainCompanySlug:slug,preference:draft,expectedVersion:policy.version,confirm:true});
      if (!response?.ok || !response.data) throw new Error("LOT tercihi kaydedilemedi.");
      setPolicy(response.data);
      setDraft(response.data.preference);
      setMessage("LOT tercihi kaydedildi. Eski belgeler ve stok kayıtları değiştirilmedi.");
    } catch (failure) { setError(failure?.message || "LOT tercihi kaydedilemedi."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  if (!key) return null;
  return <section className="ccw-section" aria-label="Tedarikçi LOT takibi">
    <header><div><h3>Tedarikçi LOT Takibi</h3><span>Yeni, doğrulanmış gelen e-Belgeler</span></div></header>
    {policy && <>
      <p>Uygulanan: <strong>{labels[policy.effective]}</strong> · {readable[policy.source] || "Mevcut kural"}</p>
      {!policy.overrideStored && !policy.locked && <p>Firma kartında ayrı LOT tercihi kaydedilmedi.</p>}
      <label>LOT tercihi<select value={draft} disabled={busy || policy.locked || company.canEdit !== true} onChange={event => {setDraft(event.target.value);setMessage("");}}>
        <option value="DEFAULT">Mevcut kuralı kullan</option>
        <option value="TRACK">LOT takibi yap</option>
        <option value="NO_TRACK">LOT takibi yapma</option>
      </select></label>
      <p>Takipli malzeme için kesin ürün ve gerçek LOT gerekir. Zorunlu kimyasal ürün kuralları ve onayları korunur.</p>
      {!policy.locked && <button type="button" className="primary" disabled={busy || draft === policy.preference || company.canEdit !== true} onClick={() => void save()}>LOT Tercihini Kaydet</button>}
    </>}
    {!policy && !error && <p role="status">Mevcut LOT tercihi okunuyor…</p>}
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
  </section>;
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiGet } from "../../utils/api";
import {
  getOwnerRecoveryConfig,
  listActiveSessions,
  listLoginApprovals,
  listSecurityAuditLog,
  listUsers,
} from "../../services/adminApi";
import AdminLoginApprovals from "./AdminLoginApprovals";
import AdminMailApprovals from "./AdminMailApprovals";
import PlatformMcpReleasePanel from "./PlatformMcpReleasePanel";
import "./AdminManagement.css";

function rowsOf(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.items)) return value.items;
  return [];
}

function formatDate(value) {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("tr-TR");
}

function browserKey(row = {}) {
  const device = String(row.deviceLabel || "").trim();
  if (!device.startsWith("BROWSER:")) return "";
  return `${row.userId || row.user_id || row.username || "?"}|${device}`;
}

export default function AdminSystemOverview({ activeMainCompany }) {
  const [state, setState] = useState({ system: null, users: [], sessions: [], approvals: [], audit: [], recovery: null, storage: null, delivery: null });
  const [health, setHealth] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sourceReady, setSourceReady] = useState({ system: false, users: false, sessions: false, approvals: false, recovery: false, storage: false, delivery: false });
  const [message, setMessage] = useState("Yönetim merkezi hazırlanıyor...");

  const loadSeq=useRef(0);
  const load = useCallback(async () => {
    const seq=++loadSeq.current;
    setBusy(true);
    setHealth(null);
    setSourceReady({ system: false, users: false, sessions: false, approvals: false, recovery: false, storage: false, delivery: false });
    const companyParams = { mainCompanyId: activeMainCompany?.id || "", mainCompanySlug: activeMainCompany?.slug || "" };
    const jobs = await Promise.allSettled([
      apiGet("/system/status", { _ts: Date.now() }),
      listUsers(),
      listActiveSessions(),
      listLoginApprovals(),
      listSecurityAuditLog(80),
      getOwnerRecoveryConfig(),
      apiGet("/admin/file-storage/status", companyParams),
      apiGet("/admin/security/delivery-capabilities", { _ts: Date.now() }),
      apiGet("/platform-health/overview", { _ts: Date.now() }),
    ]);
    if(seq!==loadSeq.current)return;
    const report = jobs[8].status === "fulfilled" ? jobs[8].value?.data || jobs[8].value : null;
    setHealth(Array.isArray(report?.checks) ? report : null);
    setState((current) => ({
      ...current,
      system: jobs[0].status === "fulfilled" ? jobs[0].value : current.system,
      users: jobs[1].status === "fulfilled" ? rowsOf(jobs[1].value) : current.users,
      sessions: jobs[2].status === "fulfilled" ? rowsOf(jobs[2].value) : current.sessions,
      approvals: jobs[3].status === "fulfilled" ? rowsOf(jobs[3].value) : current.approvals,
      audit: jobs[4].status === "fulfilled" ? rowsOf(jobs[4].value) : current.audit,
      recovery: jobs[5].status === "fulfilled" ? jobs[5].value : current.recovery,
      storage: jobs[6].status === "fulfilled" ? jobs[6].value : null,
      delivery: jobs[7].status === "fulfilled" ? jobs[7].value : current.delivery,
    }));
    setSourceReady({ system: jobs[0].status === "fulfilled", users: jobs[1].status === "fulfilled", sessions: jobs[2].status === "fulfilled", approvals: jobs[3].status === "fulfilled", recovery: jobs[5].status === "fulfilled", storage: jobs[6].status === "fulfilled", delivery: jobs[7].status === "fulfilled" });
    const failed = jobs.filter((job) => job.status === "rejected").length;
    setMessage(failed ? `${failed} kontrol yanıt vermedi; çalışan kontroller gösteriliyor.` : "Tüm yönetim kontrolleri güncel.");
    setBusy(false);
  }, [activeMainCompany?.id, activeMainCompany?.slug]);

  useEffect(() => { load(); return()=>{loadSeq.current+=1}; }, [load]);

  const metrics = useMemo(() => {
    const activeUsers = state.users.filter((row) => row.isActive !== false).length;
    const unverified = state.users.filter((row) => row.email && row.emailVerified !== true).length;
    const keys = new Map();
    state.sessions.forEach((row) => { const key = browserKey(row); if (key) keys.set(key, (keys.get(key) || 0) + 1); });
    const duplicateBrowserSessions = [...keys.values()].filter((count) => count > 1).reduce((sum, count) => sum + count - 1, 0);
    return { activeUsers, unverified, duplicateBrowserSessions };
  }, [state.sessions, state.users]);

  const system = state.system?.data || state.system || {};
  const storage = state.storage?.data || state.storage || {};
  const delivery = state.delivery?.data || state.delivery || {};
  const recovery = state.recovery?.data || state.recovery || {};

  const recommendations = useMemo(() => {
    const result = [];
    if (metrics.duplicateBrowserSessions) result.push({ severity: "critical", title: "Aynı tarayıcıda birden fazla aktif oturum", detail: `${metrics.duplicateBrowserSessions} fazla oturum bulundu. Oturumları kontrol edin.`, action: "Oturumları incele", href: "/admin/admin-guvenlik" });
    if (state.approvals.length) result.push({ severity: "warn", title: "Bekleyen giriş onayları", detail: `${state.approvals.length} giriş isteği karar bekliyor.`, action: "Karar Merkezinde İncele", href: "/admin/giris-onaylari" });
    if (metrics.unverified) result.push({ severity: "warn", title: "Doğrulanmamış kullanıcı e-postaları", detail: `${metrics.unverified} kullanıcıda e-posta var ancak doğrulama tamamlanmamış.`, action: "Kullanıcıları Aç", href: "/admin/kullanicilar" });
    if (delivery.email === false) result.push({ severity: "warn", title: "E-posta gönderim servisi bağlı değil", detail: "Kayıtlı e-posta tek başına doğrulanmış sayılmaz. Gönderim servisi Worker secret olarak bağlanmalı.", action: "Entegrasyonları Aç", href: "/admin/ana-firma-ayarlar" });
    if (state.recovery && recovery.recoveryEnabled !== true) result.push({ severity: "warn", title: "Süper Yönetici kurtarma güvenliği eksik", detail: "Doğrulanmış iletişim kanalı ve 3 güvenlik sorusu tamamlanmalı.", action: "Kurtarma Ayarlarını Aç", href: "/admin/uygulama-sahibi" });
    if (sourceReady.storage && state.storage && storage.accessible === false) result.push({ severity: "warn", title: "Dosya depolama kontrol istiyor", detail: "File Hub indeks sorgusu erişilebilir görünmüyor.", action: "Depolamayı Aç", href: "/admin/dosya-klasor-yonetimi" });
    if (!result.length && (!sourceReady.users || !sourceReady.sessions || !sourceReady.approvals || !sourceReady.recovery || !sourceReady.storage || !sourceReady.delivery)) result.push({ severity: "warn", title: "Yönetim kontrolü tamamlanamadı", detail: "Bazı kaynaklar doğrulanamadı. Eksik yanıtlar sıfır kayıt veya sağlıklı servis olarak yorumlanmaz.", action: "Yeniden kontrol et" });
    if (!result.length) result.push({ severity: "ok", title: "Kritik yönetim uyarısı yok", detail: "Kullanıcı, oturum, kurtarma ve depolama kontrollerinde acil aksiyon görünmüyor.", action: "İzlemeye devam" });
    return result;
  }, [delivery.email, metrics.duplicateBrowserSessions, metrics.unverified, recovery.recoveryEnabled, sourceReady, state.approvals.length, state.recovery, state.storage, storage.accessible]);

  return (
    <div className="admpro-page">
      <header className="admpro-head"><div><span className="admpro-kicker">PLATFORM YÖNETİMİ / SÜPER YÖNETİCİ</span><h2>Platform sağlık ve karar merkezi</h2><p>Firmalar, kullanıcılar, karar kuyrukları, güvenlik ve platform sağlığı tek kurumsal merkezde.</p></div><div className="admpro-actions"><button type="button" className="primary" onClick={load} disabled={busy}>{busy ? "Kontrol Ediliyor..." : "Tümünü Kontrol Et"}</button></div></header>
      <div className={`admpro-notice ${message.includes("yanıt vermedi") ? "warn" : "success"}`}>{message}</div>
      <section className="admpro-stats"><div className="admpro-stat"><span>Aktif Normal Kullanıcı</span><strong>{sourceReady.users ? metrics.activeUsers : "—"}</strong><small>{sourceReady.users ? `${state.users.length} toplam kullanıcı` : "Kullanıcı verisi doğrulanamadı"}</small></div><div className="admpro-stat"><span>Aktif Oturum</span><strong>{sourceReady.sessions ? state.sessions.length : "—"}</strong><small>{!sourceReady.sessions ? "Oturum verisi doğrulanamadı" : metrics.duplicateBrowserSessions ? `${metrics.duplicateBrowserSessions} tekrar kontrolü gerekli` : "Tekrarlı browser görünmüyor"}</small></div><div className="admpro-stat"><span>Bekleyen Giriş Onayı</span><strong>{sourceReady.approvals ? state.approvals.length : "—"}</strong><small>{sourceReady.approvals ? "Güvenlik karar kuyruğu" : "Onay verisi doğrulanamadı"}</small></div><div className="admpro-stat"><span>Doğrulanmamış E-posta</span><strong>{sourceReady.users ? metrics.unverified : "—"}</strong><small>{sourceReady.users ? "Adres var, doğrulama eksik" : "Kullanıcı verisi doğrulanamadı"}</small></div></section>
      <section className="admpro-grid-2">
        <div className="admpro-card admpro-smart"><div className="admpro-card-head"><div><div className="admpro-smart-title"><b>KY</b><h3>Kurallı Yönetim Kontrolü</h3></div><p>Kurallı sağlık analizi; kritik işlemleri otomatik uygulamaz, güvenli aksiyon önerir.</p></div></div><div className="admpro-health-list">{recommendations.map((item,index)=><div key={`${item.title}-${index}`} className={`admpro-health-item ${item.severity}`}><span className="dot"/><div><strong>{item.title}</strong><small>{item.detail}</small></div>{item.href?<button type="button" className={`admpro-badge ${item.severity==="ok"?"ok":item.severity==="critical"?"bad":"warn"}`} style={{border:0,cursor:"pointer"}} onClick={()=>window.location.assign(item.href)}>{item.action}</button>:<span className={`admpro-badge ${item.severity==="ok"?"ok":item.severity==="critical"?"bad":"warn"}`}>{item.action}</span>}</div>)}</div></div>
        <div className="admpro-card"><div className="admpro-card-head"><div><h3>Sistem Sağlığı</h3><p>D1, File Hub indeksi, e-posta ve kurtarma hazır olma durumu.</p></div></div><div className="admpro-health-list">
          <div className={`admpro-health-item ${sourceReady.system&&system.tables?"ok":"warn"}`}><span className="dot"/><div><strong>Cloud D1</strong><small>{sourceReady.system&&system.tables?`${system.tables} tablo · ${system.documents??"—"} belge · ${system.personnel??"—"} personel`:"Sistem durum verisi alınamadı"}</small></div><span className={`admpro-badge ${sourceReady.system&&system.tables?"ok":"warn"}`}>{sourceReady.system&&system.tables?"Hazır":"Doğrulanmadı"}</span></div>
          <div className={`admpro-health-item ${sourceReady.storage&&storage.accessible?"ok":"warn"}`}><span className="dot"/><div><strong>File Hub indeks erişimi</strong><small>{sourceReady.storage?storage.storageRoot||"Depolama kökü raporlanmadı":"Depolama kaynağı doğrulanmadı"}</small></div><span className={`admpro-badge ${sourceReady.storage&&storage.accessible?"ok":"warn"}`}>{!sourceReady.storage?"Doğrulanmadı":storage.accessible?"Erişilebilir":"Kontrol"}</span></div>
          <div className={`admpro-health-item ${sourceReady.delivery&&delivery.email?"ok":"warn"}`}><span className="dot"/><div><strong>E-posta Doğrulama</strong><small>{delivery.email?`${delivery.emailProvider||"Gönderim servisi"} bağlı`:"Gönderim servisi bağlı değil"}</small></div><span className={`admpro-badge ${sourceReady.delivery&&delivery.email?"ok":"warn"}`}>{!sourceReady.delivery?"Doğrulanmadı":delivery.email?"Hazır":"Eksik"}</span></div>
          <div className={`admpro-health-item ${sourceReady.recovery&&recovery.recoveryEnabled?"ok":"warn"}`}><span className="dot"/><div><strong>Süper Yönetici Kurtarma</strong><small>{recovery.recoveryEnabled?"Kurtarma kanalları aktif":"Kurtarma kurulumu tamamlanmamış"}</small></div><span className={`admpro-badge ${sourceReady.recovery&&recovery.recoveryEnabled?"ok":"warn"}`}>{!sourceReady.recovery?"Doğrulanmadı":recovery.recoveryEnabled?"Hazır":"Kurulum"}</span></div>
        </div></div>
      </section>
      <section className="admpro-card" aria-label="Bölüm ve yayın sağlık kontrolleri">
        <div className="admpro-card-head"><div><h3>Bölüm ve Yayın Sağlığı · R007</h3><p>Kanıtı olmayan kontrol başarılı sayılmaz. D1 şeması, iş akışı, saha ve gerçek yayın ayrıdır. File Hub yalnız oturum firmasının kayıtlarını kontrol eder.</p></div></div>
        {!health ? <p>{busy ? "Sağlık kontrolü sürüyor." : "Sağlık kanıtı alınamadı."}</p> : <>
          <p>{health.overall === "HEALTHY" ? "Doğrulanmış" : health.overall === "DEGRADED" ? "Sorun tespit edildi" : "Kabul eksik"} · {health.counts?.PASS ?? 0} doğrulandı · {health.counts?.FAIL ?? 0} hata · {health.counts?.BLOCKED ?? 0} engelli · {health.counts?.NOT_RUN ?? 0} bekliyor</p>
          <div className="admpro-table"><table><thead><tr><th>Kontrol</th><th>Tür</th><th>Durum</th><th>Şema</th><th>Kanıt zamanı</th></tr></thead><tbody>
            {health.checks.map(row => <tr key={row.id}><td>{row.label}</td><td>{row.kind}</td><td>{({PASS:"Doğrulandı",FAIL:"Hata",BLOCKED:"Engelli",NOT_RUN:"Test bekliyor"})[row.status] || "Bilinmiyor"}</td><td>{({READY:"Hazır",MISSING:"Eksik",UNKNOWN:"Bilinmiyor"})[health.readiness?.find(item=>item.id===row.id)?.state] || "—"}</td><td>{formatDate(row.observedAt)}{row.receipt && <small style={{display:"block"}}>{row.receipt}</small>}</td></tr>)}
          </tbody></table></div>
          {Array.isArray(health.incidents) && health.incidents.length>0 && <div className="admpro-health-list" aria-label="Güncel sağlık bulguları">
            {health.incidents.map(item=><div key={item.id} className={item.severity==="HIGH"?"admpro-health-item critical":"admpro-health-item warn"}><span className="dot"/><div><strong>{health.checks.find(row=>row.id===item.module)?.label || item.module}</strong><small>{item.code}</small></div><span className="admpro-badge">{item.severity==="HIGH"?"İncele":"Kanıt bekliyor"}</span></div>)}
          </div>}
        </>}
      </section>
      <PlatformMcpReleasePanel mcp={health?.mcp} />
      <section className="admpro-card admpro-decision-center">
        <div className="admpro-card-head"><div><h3>Karar Merkezi</h3><p>Giriş ve mail hesabı talepleri aynı karar merkezinde görünür; İlgili işlemdeki mevcut yetki ve firma onayı kuralları geçerlidir.</p></div></div>
        <AdminLoginApprovals compact />
        <div style={{ height: 16 }} />
        <AdminMailApprovals compact />
      </section>
      <section className="admpro-card"><div className="admpro-card-head"><div><h3>Son Güvenlik Hareketleri</h3><p>Giriş, oturum ve yönetici güvenliğiyle ilgili son olaylar.</p></div></div><div className="admpro-table"><table><thead><tr><th>Zaman</th><th>İşlem</th><th>Uygulayan</th><th>Hedef</th><th>IP</th></tr></thead><tbody>{state.audit.slice(0,12).map((row)=><tr key={row.id}><td>{formatDate(row.createdAt)}</td><td>{row.action||"-"}</td><td>{row.actorName||"Sistem"}</td><td>{row.targetName||"-"}</td><td>{row.ipAddress||"-"}</td></tr>)}{!state.audit.length?<tr><td colSpan="5">Güvenlik hareketi alınamadı veya kayıt yok.</td></tr>:null}</tbody></table></div></section>
    </div>
  );
}

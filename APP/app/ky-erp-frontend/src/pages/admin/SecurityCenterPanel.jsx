import { useEffect, useMemo, useState } from "react";
import {
  decideSecurityCenterLoginApproval,
  getSecurityCenterOverview,
  getSecurityReview,
  requestSecurityAiReview,
  getSecurityNotificationPreferences,
  listSecurityCapabilityGrants,
  listSecurityCenterAudit,
  listSecurityCenterLoginApprovals,
  listSecurityCenterSessions,
  listTrustedLoginDevices,
  listSecurityGrantUsers,
  runPhoneApprovedSecurityAction,
  revokeOwnTrustedLoginDevice,
  saveSecurityNotificationPreferences,
} from "../../services/securityCenterApi";
import "./SecurityCenterPanel.css";

const CAPABILITIES = [
  ["LOGIN_APPROVE", "Giriş Onayı"],
  ["SESSION_APPROVE", "Oturum Onayı"],
  ["SESSION_VIEW", "Oturumları Gör"],
  ["SESSION_CLOSE", "Oturum Kapat"],
  ["AUDIT_VIEW", "Güvenlik Geçmişi"],
];
const PREFS = [
  ["ownLogins", "Kendi girişlerim"],
  ["companyLoginRequests", "Firma giriş istekleri"],
  ["newSession", "Yeni oturum"],
  ["suspiciousLogin", "Şüpheli giriş"],
  ["newDevice", "Yeni cihaz"],
  ["sessionClosed", "Oturum kapatma"],
  ["permissionChange", "Güvenlik yetkisi değişikliği"],
  ["securityProblem", "Güvenlik problemi"],
];
const AUDIT_MODES = [
  ["ALL", "Tümü"],
  ["TODAY", "Bugün"],
  ["24H", "Son 24 saat"],
  ["REJECTED", "Reddedilen / Şüpheli"],
  ["PERMISSION", "Yetki değişiklikleri"],
  ["SUPER_ADMIN", "Süper Yönetici olayları"],
];

const rows = (value) => Array.isArray(value) ? value : [];
const dateText = (value) => { if (!value) return "-"; const date = new Date(value); return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("tr-TR"); };
const scopeLabel = (value) => value === "SYSTEM" ? "Tüm Sistem" : value === "COMPANY" ? "Firma Kapsamı" : "Kendi Hesabım";
const trustLabel = (value) => ({ TRUSTED: "Güvenilir", VERIFIED: "Telefonla Doğrulandı", PENDING: "Onay Bekliyor", REJECTED: "Reddedildi", SUSPICIOUS: "Şüpheli", UNREVIEWED: "İncelenmedi" }[String(value || "").toUpperCase()] || value || "-");
const messageOf = (error, fallback) => error?.message || error?.response?.data?.error?.message || fallback;

export default function SecurityCenterPanel({activeMainCompany} = {}) {
  const [tab, setTab] = useState("approvals");
  const [review, setReview] = useState(null);
  const [reviewError, setReviewError] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewCompany, setReviewCompany] = useState("");
  const [aiReview, setAiReview] = useState(null);
  const [overview, setOverview] = useState(null);
  const [sourcesReady, setSourcesReady] = useState({});
  const [sessions, setSessions] = useState([]);
  const [trustedDevices, setTrustedDevices] = useState([]);
  const [audit, setAudit] = useState([]);
  const [approvals, setApprovals] = useState([]);
  const [preferences, setPreferences] = useState({});
  const [users, setUsers] = useState([]);
  const [grants, setGrants] = useState([]);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [selectedCaps, setSelectedCaps] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("KY Güvenlik Merkezi yükleniyor...");
  const [filter, setFilter] = useState("");
  const [auditMode, setAuditMode] = useState("ALL");

  const scopeType = overview?.scopeType || "SELF";
  const capabilities = overview?.capabilities || [];
  const canManage = overview?.canDelegateSecurity === true;
  const canSessionView = scopeType === "SELF" || scopeType === "SYSTEM" || capabilities.includes("SESSION_VIEW");
  const canAudit = scopeType === "SELF" || scopeType === "SYSTEM" || capabilities.includes("AUDIT_VIEW");
  const canSessionApprove = scopeType === "SYSTEM" || capabilities.includes("SESSION_APPROVE");
  const canSessionClose = scopeType === "SYSTEM" || capabilities.includes("SESSION_CLOSE");
  const canApproveLogin = scopeType === "SYSTEM" || capabilities.includes("LOGIN_APPROVE");
  const selectedUser = users.find((row) => String(row.id) === String(selectedUserId));
  const grantableUsers = users.filter((row) => !["SUPER_ADMIN", "ADMIN"].includes(String(row.role || "").toUpperCase()));
  const visibleSessions = sessions.filter((row) => row.active);

  const filteredAudit = useMemo(() => {
    const query = String(filter || "").trim().toLocaleLowerCase("tr-TR");
    const now = Date.now();
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return audit.filter((row) => {
      const created = Date.parse(row.createdAt || "");
      const action = String(row.action || "").toUpperCase();
      const label = String(row.label || "").toUpperCase();
      if (auditMode === "TODAY" && (!Number.isFinite(created) || created < today.getTime())) return false;
      if (auditMode === "24H" && (!Number.isFinite(created) || now - created > 86_400_000)) return false;
      if (auditMode === "REJECTED" && !/(DENIED|REJECT|SUSPICIOUS)/.test(`${action} ${label}`)) return false;
      if (auditMode === "PERMISSION" && !/(CAPABILITY|PERMISSION|YETK)/.test(`${action} ${label}`)) return false;
      if (auditMode === "SUPER_ADMIN" && !/(SUPER_ADMIN|SÜPER YÖNETİCİ)/.test(`${action} ${label}`)) return false;
      if (!query) return true;
      return [row.label, row.action, row.actorName, row.targetName, row.mainCompanySlug, row.ipAddress, row.deviceLabel, row.sessionId, row.deviceId]
        .some((value) => String(value || "").toLocaleLowerCase("tr-TR").includes(query));
    });
  }, [audit, filter, auditMode]);

  async function loadAll() {
    setBusy(true);
    setSourcesReady({});
    try {
      const base = await getSecurityCenterOverview();
      setOverview(base || {});
      const allowSessionView = base?.scopeType === "SELF" || base?.scopeType === "SYSTEM" || base?.capabilities?.includes("SESSION_VIEW");
      const allowAudit = base?.scopeType === "SELF" || base?.scopeType === "SYSTEM" || base?.capabilities?.includes("AUDIT_VIEW");
      const allowManage = base?.canDelegateSecurity === true;
      const [sessionResult, trustedResult, auditResult, approvalResult, prefResult, userResult, grantResult] = await Promise.allSettled([
        allowSessionView ? listSecurityCenterSessions() : Promise.resolve([]),
        allowSessionView ? listTrustedLoginDevices() : Promise.resolve([]),
        allowAudit ? listSecurityCenterAudit(300) : Promise.resolve([]),
        listSecurityCenterLoginApprovals(),
        getSecurityNotificationPreferences(),
        allowManage ? listSecurityGrantUsers() : Promise.resolve([]),
        allowManage ? listSecurityCapabilityGrants() : Promise.resolve([]),
      ]);
      setSourcesReady({ sessions: sessionResult.status === "fulfilled", devices: trustedResult.status === "fulfilled", audit: auditResult.status === "fulfilled", approvals: approvalResult.status === "fulfilled", preferences: prefResult.status === "fulfilled", grants: userResult.status === "fulfilled" && grantResult.status === "fulfilled" });
      setSessions(sessionResult.status === "fulfilled" ? rows(sessionResult.value) : []);
      setTrustedDevices(trustedResult.status === "fulfilled" ? rows(trustedResult.value) : []);
      setAudit(auditResult.status === "fulfilled" ? rows(auditResult.value) : []);
      setApprovals(approvalResult.status === "fulfilled" ? rows(approvalResult.value) : []);
      setPreferences(prefResult.status === "fulfilled" ? prefResult.value || {} : {});
      setUsers(userResult.status === "fulfilled" ? rows(userResult.value) : []);
      setGrants(grantResult.status === "fulfilled" ? rows(grantResult.value) : []);
      const failedSources=[sessionResult,trustedResult,auditResult,approvalResult,prefResult,userResult,grantResult].filter((job)=>job.status==="rejected").length;
      setMessage(failedSources?`Güvenlik kontrolünün ${failedSources} kaynağı yanıt vermedi. Eksik listeler sıfır kayıt değildir.`:"KY Güvenlik Merkezi güncel.");
    } catch (error) {
      setMessage(`Hata: ${messageOf(error, "Güvenlik Merkezi yüklenemedi.")}`);
    } finally { setBusy(false); }
  }

  useEffect(() => { loadAll(); }, []);

  async function approveLogin(row, decision) {
    setBusy(true);
    try {
      await decideSecurityCenterLoginApproval(row.id, decision);
      setMessage(decision === "DENY" ? "Giriş isteği reddedildi." : "Giriş isteği onaylandı.");
      await loadAll();
    } catch (error) { setMessage(`Hata: ${messageOf(error, "Giriş kararı uygulanamadı.")}`); }
    finally { setBusy(false); }
  }

  async function critical(payload, successMessage) {
    setBusy(true);
    try {
      setMessage("KY Güvenlik telefonuna kritik işlem onayı gönderildi. Telefonda onaylayın...");
      await runPhoneApprovedSecurityAction(payload);
      setMessage(successMessage);
      await loadAll();
    } catch (error) { setMessage(`Hata: ${messageOf(error, "Güvenlik işlemi tamamlanamadı.")}`); }
    finally { setBusy(false); }
  }

  async function revokeTrustedDevice(row) {
    if (!row?.deviceId) return;
    if (scopeType === "SELF" && row.own) {
      setBusy(true);
      try { await revokeOwnTrustedLoginDevice(row.deviceId); setMessage("Cihaz güveni kaldırıldı. Sonraki oturum güven incelemesine tabidir."); await loadAll(); }
      catch (error) { setMessage(`Hata: ${messageOf(error, "Cihaz güveni kaldırılamadı.")}`); } finally { setBusy(false); }
      return;
    }
    return critical({ operation: "TRUSTED_DEVICE_REVOKE", targetUserId: row.userId, deviceId: row.deviceId }, "Cihaz güveni KY Güvenlik onayıyla kaldırıldı. Sonraki oturum güven incelemesine tabidir.");
  }

  async function savePreferences() {
    setBusy(true);
    try { await saveSecurityNotificationPreferences(preferences); setMessage("Bildirim tercihleri kaydedildi."); }
    catch (error) { setMessage(`Hata: ${messageOf(error, "Bildirim tercihleri kaydedilemedi.")}`); }
    finally { setBusy(false); }
  }

  function chooseUser(id) {
    setSelectedUserId(id);
    const grant = grants.find((row) => String(row.userId) === String(id));
    setSelectedCaps(grant?.capabilities || []);
  }
  function toggleCap(capability) {
    setSelectedCaps((current) => current.includes(capability) ? current.filter((item) => item !== capability) : [...current, capability]);
  }
  async function loadReview(companySlug = reviewCompany) {
    setReviewBusy(true); setReview(null); setAiReview(null); setReviewError("");
    try { setReview(await getSecurityReview(companySlug)); }
    catch(error) { setReviewError(messageOf(error,"Güvenlik denetimi doğrulanamadı.")); }
    finally { setReviewBusy(false); }
  }
  async function analyzeReview() {
    const companySlug=scopeType==="SYSTEM"?reviewCompany:overview?.companySlug;
    if(!companySlug)return;
    setReviewBusy(true); setAiReview(null); setReviewError("");
    try { setAiReview(await requestSecurityAiReview(companySlug)); }
    catch(error) { setReviewError(messageOf(error,"AI değerlendirmesi tamamlanamadı.")); }
    finally { setReviewBusy(false); }
  }
  async function saveGrant() {
    if (!selectedUser) return setMessage("Hata: Yetki verilecek kullanıcıyı seçin.");
    return critical({ operation: "SECURITY_CAPABILITY_SET", targetUserId: selectedUser.id, companySlug: selectedUser.mainCompanySlug || overview?.companySlug, capabilities: selectedCaps }, selectedCaps.length ? "Firma güvenlik yetkileri telefondan doğrulanarak kaydedildi." : "Kullanıcının firma güvenlik yetkileri kaldırıldı.");
  }

  return <section className="sc-root">
    <div className="sc-head">
      <div><small>KY GÜVENLİK / SECURITY CENTER v1</small><h2>Güvenlik Merkezi</h2><p>Giriş onayı, oturum onayı, güvenlik akışı, bildirimler ve firma güvenlik yetkilileri tek merkezde. Cihaz güveni, giriş doğrulamasından ayrıdır.</p></div>
      <div className="sc-head-actions"><span className={`sc-scope ${scopeType.toLowerCase()}`}>{scopeLabel(scopeType)}</span><button disabled={busy} onClick={loadAll}>Yenile</button></div>
    </div>
    <div className={`sc-message ${String(message).startsWith("Hata:") ? "bad" : ""}`}>{message}</div>

    <div className="sc-summary">
      <div><span>Aktif Oturum</span><strong>{sourcesReady.sessions ? (overview?.activeSessionCount ?? "—") : "—"}</strong></div>
      <div><span>Kendi KY Güvenlik Cihazım</span><strong>{overview?.ownDevices?.length ?? "—"}</strong></div>
      <div><span>Bekleyen Giriş</span><strong>{sourcesReady.approvals ? approvals.length : "—"}</strong></div>
      <div><span>Kapsam</span><strong>{scopeLabel(scopeType)}</strong></div>
    </div>

    <div className="sc-tabs">
      <button className={tab === "approvals" ? "active" : ""} onClick={() => setTab("approvals")}>Onaylar {approvals.length ? <b>{approvals.length}</b> : null}</button>
      {canSessionView && <button className={tab === "devices" ? "active" : ""} onClick={() => setTab("devices")}>{scopeType === "SELF" ? "Onaylı Cihazlarım" : "Onaylı Cihazlar"}{trustedDevices.length ? <b>{trustedDevices.length}</b> : null}</button>}
      {canSessionView && <button className={tab === "sessions" ? "active" : ""} onClick={() => setTab("sessions")}>Oturumlar</button>}
      {canAudit && <button className={tab === "audit" ? "active" : ""} onClick={() => setTab("audit")}>Güvenlik Akışı</button>}
      {canAudit && <button className={tab === "review" ? "active" : ""} onClick={() => {setTab("review");if(!review&&!reviewBusy)loadReview();}}>Güvenlik Denetimi</button>}
      <button className={tab === "notifications" ? "active" : ""} onClick={() => setTab("notifications")}>Bildirimler</button>
      {canManage && <button className={tab === "grants" ? "active" : ""} onClick={() => setTab("grants")}>Firma Yetkilileri</button>}
    </div>

    {tab === "approvals" && <div className="sc-panel">
      <div className="sc-panel-head"><div><h3>Bekleyen Giriş Onayları</h3><p>{scopeType === "SELF" ? "Kendi giriş onayınız KY Güvenlik telefonunda görünür." : "Yetkiniz kapsamındaki bekleyen ERP girişleri."}</p></div></div>
      {approvals.length ? <div className="sc-list">{approvals.map((row) => <div className="sc-row" key={row.id}>
        <div className="sc-row-main"><strong>{row.fullName || row.username || "Kullanıcı"}</strong><span>{row.mainCompanySlug || "-"} · {row.deviceLabel || "Yeni cihaz"}</span><small>{row.ipAddress || "IP yok"} · {dateText(row.requestedAt)}</small></div>
        {canApproveLogin && <div className="sc-actions"><button className="ok" disabled={busy} onClick={() => approveLogin(row, "APPROVE")}>Onayla</button><button className="danger" disabled={busy} onClick={() => approveLogin(row, "DENY")}>Reddet</button></div>}
      </div>)}</div> : <div className="sc-empty">{sourcesReady.approvals ? "Bekleyen giriş onayı yok." : "Giriş onayları doğrulanamadı."}</div>}
    </div>}

    {tab === "devices" && canSessionView && <div className="sc-panel">
      <div className="sc-panel-head"><div><h3>{scopeType === "SELF" ? "Onaylı Cihazlarım" : scopeType === "SYSTEM" ? "Tüm Kullanıcıların Onaylı Cihazları" : "Firma Kullanıcılarının Onaylı Cihazları"}</h3><p>{scopeType === "SYSTEM" ? "Uygulama Sahibi tüm firmalardaki kullanıcı cihazlarını yönetir; bu hesap hiçbir firmaya bağlı değildir." : "Cihaz güveni oturum incelemesini kolaylaştırır; giriş doğrulaması ve MFA kendi politikasına göre devam eder."}</p></div></div>
      <div className="sc-table"><div className="sc-table-head"><span>Kullanıcı</span><span>Cihaz</span><span>{scopeType === "SYSTEM" ? "Kapsam / IP" : "Firma / IP"}</span><span>Onay</span><span>İşlem</span></div>
        {trustedDevices.map((row) => <div className="sc-table-row" key={`${row.userId}:${row.deviceId}`}>
          <span><strong>{row.fullName || row.username}</strong><small>{row.username || "-"} · {row.role || "-"}</small></span>
          <span><strong>{row.deviceLabel?.startsWith("BROWSER:") ? "Güvenilir Tarayıcı / Bilgisayar" : (row.deviceLabel || "Güvenilir cihaz")}</strong><small>{row.userAgent || `Cihaz ${String(row.deviceId || "").slice(0, 8)}`}</small></span>
          <span>{["SUPER_ADMIN", "ADMIN"].includes(String(row.role || "").toUpperCase()) ? "Uygulama Sahibi · Tüm Sistem" : (row.mainCompanySlug || "-")}<small>{row.ipAddress || "IP yok"}</small></span>
          <span><em className="trust trusted">Onaylı</em><small>{dateText(row.lastTrustedAt || row.firstTrustedAt)}</small></span>
          <span className="sc-actions compact"><button className="danger" disabled={busy} onClick={() => revokeTrustedDevice(row)}>Güveni Kaldır</button></span>
        </div>)}
      </div>
      {!trustedDevices.length && <div className="sc-empty">{sourcesReady.devices ? "Henüz onaylı cihaz yok. Bir oturum “Güven” ile onaylandığında cihaz burada kalıcı olarak görünür." : "Cihaz listesi doğrulanamadı."}</div>}
    </div>}

    {tab === "sessions" && canSessionView && <div className="sc-panel">
      <div className="sc-panel-head"><div><h3>Gerçek ERP Oturumları</h3><p>Giriş onayı ile cihaz güveni ayrıdır. Güven etiketi inceleme durumudur; tek başına giriş izni sağlamaz.</p></div>{scopeType === "SYSTEM" && <button className="danger strong" disabled={busy} onClick={() => critical({ operation: "ONLY_ME" }, "Standart Kullanıcı Oturumlarını Kapat tamamlandı; Süper Admin dışındaki aktif oturumlar kapatıldı.")}>Standart Kullanıcı Oturumlarını Kapat</button>}</div>
      <div className="sc-table"><div className="sc-table-head"><span>Kullanıcı / Cihaz</span><span>{scopeType === "SYSTEM" ? "Kapsam / IP" : "Firma / IP"}</span><span>Güven</span><span>Durum</span><span>İşlem</span></div>
        {visibleSessions.map((row) => <div className="sc-table-row" key={row.id}>
          <span><strong>{row.fullName || row.username}</strong><small>{row.deviceLabel || "Tarayıcı"}<br/>{dateText(row.createdAt)}</small></span>
          <span>{["SUPER_ADMIN", "ADMIN"].includes(String(row.role || "").toUpperCase()) ? "Uygulama Sahibi · Tüm Sistem" : (row.mainCompanySlug || "-")}<small>{row.ipAddress || "-"}</small></span>
          <span><em className={`trust ${String(row.trustStatus || "").toLowerCase()}`}>{trustLabel(row.trustStatus)}</em></span>
          <span><em className={row.active ? "active-session" : "closed-session"}>{row.active ? "Aktif" : "Kapalı"}</em><small>{dateText(row.lastSeenAt)}</small></span>
          <span className="sc-actions compact">
            {row.active && canSessionApprove && row.trustStatus !== "TRUSTED" && <button className="ok" disabled={busy} onClick={() => critical({ operation: "SESSION_TRUST_APPROVE", sessionId: row.id }, "Cihaz güvenilir olarak onaylandı; giriş doğrulama politikası değişmedi.")}>Güven</button>}
            {row.active && canSessionApprove && row.trustStatus !== "TRUSTED" && <button className="danger" disabled={busy} onClick={() => critical({ operation: "SESSION_TRUST_REJECT", sessionId: row.id }, "Oturum güven isteği reddedildi ve oturum kapatıldı.")}>Reddet</button>}
            {row.active && canSessionApprove && <button disabled={busy} onClick={() => critical({ operation: "SESSION_SUSPICIOUS", sessionId: row.id }, "Şüpheli oturum kapatıldı ve loglandı.")}>Şüpheli</button>}
            {row.active && (row.own || canSessionClose) && <button className="danger" disabled={busy} onClick={() => critical({ operation: "SESSION_CLOSE", sessionId: row.id }, "Oturum KY Güvenlik onayıyla kapatıldı.")}>Kapat</button>}
          </span>
        </div>)}
      </div>
      {!visibleSessions.length && <div className="sc-empty">{sourcesReady.sessions ? "Aktif oturum yok. Kapatılan oturumlar Güvenlik Akışı bölümünde kayıtlı kalır." : "Oturum listesi doğrulanamadı."}</div>}
    </div>}

    {tab === "audit" && canAudit && <div className="sc-panel">
      <div className="sc-panel-head"><div><h3>Güvenlik Akışı</h3><p>Kim, ne zaman, hangi firma/oturum/IP üzerinde ne yaptı.</p></div><div className="sc-filter-row"><select value={auditMode} onChange={(event) => setAuditMode(event.target.value)}>{AUDIT_MODES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><input className="sc-search" placeholder="Kullanıcı, firma, cihaz, IP, oturum ara" value={filter} onChange={(event) => setFilter(event.target.value)}/></div></div>
      <div className="sc-timeline">{filteredAudit.map((row) => <div className="sc-event" key={row.id}><span className="sc-event-icon">{row.icon || "•"}</span><div><strong>{row.label || row.action}</strong><p>{[row.actorName, row.targetName && row.targetName !== row.actorName ? `→ ${row.targetName}` : "", row.mainCompanySlug].filter(Boolean).join(" · ")}</p><small>{dateText(row.createdAt)} · {row.ipAddress || "IP yok"}{row.deviceLabel ? ` · ${row.deviceLabel}` : ""}{row.sessionId ? ` · Oturum ${String(row.sessionId).slice(0, 8)}` : ""}</small></div></div>)}</div>
      {!filteredAudit.length && <div className="sc-empty">{sourcesReady.audit ? "Filtreye uygun güvenlik olayı yok." : "Güvenlik akışı doğrulanamadı."}</div>}
    </div>}

    {tab === "review" && canAudit && <div className="sc-panel">
      <div className="sc-panel-head"><div><h3>Güvenlik Denetimi · Son 24 Saat</h3><p>Kayıtlı güvenlik olayları üzerinden kural kontrolü. Sıfır olay, güvenlik garantisi değildir.</p></div><button disabled={reviewBusy} onClick={()=>loadReview()}>Denetimi Yenile</button></div>
      {scopeType==="SYSTEM" && activeMainCompany?.slug && <label>Denetim kapsamı <select value={reviewCompany} disabled={reviewBusy} onChange={event=>{setReviewCompany(event.target.value);loadReview(event.target.value);}}><option value="">Tüm sistem</option><option value={activeMainCompany.slug}>{activeMainCompany.name||activeMainCompany.slug}</option></select></label>}
      {reviewError && <p role="alert">{reviewError}</p>}
      {reviewBusy && <p role="status">Denetim sorgulanıyor…</p>}
      {review && <><div className="sc-summary">
        {[["Kayıtlı olay",review.counts?.total],["Başarısız giriş",review.counts?.failed],["Ret",review.counts?.denied],["Şüpheli oturum",review.counts?.suspicious],["Yetki / politika",review.counts?.privileged],["Erişim iptali",review.counts?.revoked]].map(([label,value])=><div key={label}><span>{label}</span><strong>{value??"—"}</strong></div>)}
      </div><small>{dateText(review.from)} – {dateText(review.to)}</small>
      {review.findings?.length?review.findings.map(row=><p key={row.code}><strong>{row.severity==="REVIEW"?"İncele":"Bilgi"}:</strong> {row.message}</p>):<p>Bu olay kategorilerinde eşik aşımı kaydedilmedi. Diğer güvenlik kontrolleri ayrıca gereklidir.</p>}
      {canManage && <div className="sc-actions"><button type="button" disabled={reviewBusy||!(scopeType==="SYSTEM"?reviewCompany:overview?.companySlug)} onClick={analyzeReview}>AI ile değerlendir</button><small>Yalnız sayısal firma özeti gönderilir; AI hiçbir yetkiyi değiştirmez. Mevcut firma AI kullanımına kaydedilir.</small></div>}
      {aiReview && <div><strong>AI görüşü (tavsiye)</strong><p>{aiReview.message}</p><small>{aiReview.model} · {aiReview.metered?"Kullanım kaydedildi":"Kullanım ölçümü doğrulanamadı"}</small></div>}</>}
    </div>}

    {tab === "notifications" && <div className="sc-panel">
      <div className="sc-panel-head"><div><h3>Bildirim Tercihleri</h3><p>Bildirimler rol adına değil, gerçek güvenlik kapsamınıza göre yönetilir.</p></div><button className="primary" disabled={busy || !sourcesReady.preferences} onClick={savePreferences}>Kaydet</button></div>
      <div className="sc-pref-grid">{PREFS.map(([key, label]) => <label key={key}><input type="checkbox" checked={Boolean(preferences[key])} onChange={(event) => setPreferences((current) => ({ ...current, [key]: event.target.checked }))}/><span>{label}</span></label>)}</div>
    </div>}

    {tab === "grants" && canManage && <div className="sc-panel">
      <div className="sc-panel-head"><div><h3>Firma Güvenlik Yetkilileri</h3><p>Bu kişi yalnız seçilen firmanın güvenlik işlemlerini yönetebilir; ERP rolü değişmez.</p></div></div>
      <div className="sc-grant-editor">
        <label>Kullanıcı<select value={selectedUserId} onChange={(event) => chooseUser(event.target.value)}><option value="">Kullanıcı seçin</option>{grantableUsers.map((row) => <option value={row.id} key={row.id}>{row.fullName || row.username} · {row.role} · {row.mainCompanySlug || "-"}</option>)}</select></label>
        <div className="sc-cap-grid">{CAPABILITIES.map(([key, label]) => <label key={key}><input type="checkbox" disabled={!selectedUserId} checked={selectedCaps.includes(key)} onChange={() => toggleCap(key)}/><span>{label}</span></label>)}</div>
        <div className="sc-actions"><button className="primary" disabled={busy || !sourcesReady.grants || !selectedUserId} onClick={saveGrant}>Telefondan Onayla ve Yetkiyi Kaydet</button></div>
      </div>
      {scopeType === "SYSTEM" && <div className="sc-owner-scope-note"><strong>Uygulama Sahibi ayrı sistem kapsamındadır.</strong><span>Süper Yönetici hesapları firma yetkilisi listesine girmez; firma güvenlik yetkileri yalnız firma kullanıcılarına atanır.</span></div>}
      <div className="sc-list grants">{grants.map((row) => <div className="sc-row" key={row.id}><div className="sc-row-main"><strong>{row.fullName || row.username}</strong><span>{row.mainCompanySlug} · {row.role}</span><small>{(row.capabilities || []).join(" · ")}</small></div></div>)}</div>
    </div>}
  </section>;
}

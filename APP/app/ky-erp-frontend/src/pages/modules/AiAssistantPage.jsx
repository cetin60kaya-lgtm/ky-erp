import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot, Check, CircleStop, Clipboard, Cloud, CloudOff, Code2, History, ImagePlus, LoaderCircle,
  MessageSquarePlus, RefreshCw, SearchCheck, Send, ShieldCheck, Sparkles, Trash2, Wrench, X,
} from "lucide-react";
import {
  cancelAiAction, confirmAiAction, deleteAiConversation, getAiConversation,
  findDesignByImage, getAiConversations, getAiStatus, sendAiMessage,
} from "../../services/aiApi";
import { apiUrl } from "../../utils/api";
import { useAuth } from "../../context/AuthContext";
import { loadModuleData, moduleLoadMessage } from "../../utils/resilientDataLoader";
import {allowedAssistantShortcuts,assistantShortcut} from "./aiErpShortcuts.js";
import "./AiAssistantPage.css";
import AiWorkPanel from "./AiWorkPanel";

const QUICK_QUESTIONS = [
  "Her sabah 09:00 gelen irsaliyeleri ve üretimi kontrol et",
  "Bugünkü gelen irsaliyelerde eksik XML ve PDF bağları",
  "Bu ay fatura bağı olmayan giden irsaliyeleri kontrol et",
  "İrsaliye ve faturaları karşılaştır",
  "Cari bakiyeleri özetle",
  "Bu haftanın üretim ve fire raporu",
  "Dünkü puantajı özetle",
  "İmalat kayıtlarındaki eksikleri bul",
  "Boyahane renk ve reçete sayısını özetle",
  "Model Takip durum özetini getir",
  "PDKS çalışma gruplarını özetle",
];

const DEVELOPMENT_QUESTIONS = [
  "Son backend ve frontend hatalarını incele",
  "Hataları incele, güvenli düzeltme planını ve gerekli onayları hazırla",
  "Bu ekranın kodunu bul ve yapısını açıkla",
  "Yeni bir sekme eklemek için gereken dosyaları belirle",
  "Frontend lint ve build durumunu kontrol et",
  "Backend AI testlerini ve build kontrolünü çalıştır",
  "Uygulamada iyileştirilmesi gereken teknik noktaları listele",
];

const newLocalId = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;

function StatusPill({ status }) {
  const online = status?.enabled === true;
  return (
    <span className={`ai-status-pill ${online ? "online" : "offline"}`}>
      {online ? <Cloud size={14} /> : <CloudOff size={14} />}
      {online ? `${status.model} yapılandırıldı` : "Yapılandırma gerekli"}
    </span>
  );
}

function ActionCard({ action, onConfirm, onCancel, busy }) {
  const finished = action.status !== "PENDING";
  return (
    <section className="ai-action-card">
      <div><ShieldCheck size={18} /><strong>{finished ? "İşlem durumu" : "İşlem onayı gerekiyor"}</strong></div>
      <p>{action.summary}</p>
      <details><summary>İşlem detayını aç</summary><pre>{JSON.stringify(action.payload, null, 2)}</pre></details>
      {finished ? (
        <span className={`ai-action-result ${action.status.toLowerCase()}`}>{action.status === "EXECUTED" ? "Onaylandı ve tamamlandı" : action.status==="CANCELLED" ? "İptal edildi" : "Onay süresi doldu veya işlem bulunamadı"}</span>
      ) : (
        <div className="ai-action-buttons">
          <button type="button" onClick={() => onConfirm(action)} disabled={busy}><Check size={15} /> Onayla</button>
          <button type="button" className="secondary" onClick={() => onCancel(action)} disabled={busy}><X size={15} /> İptal et</button>
        </div>
      )}
    </section>
  );
}

function MessageText({ content }) {
  const lines = String(content || "").split("\n");
  const formatLine = (line) => line.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
    part.startsWith("**") && part.endsWith("**")
      ? <strong key={index}>{part.slice(2, -2)}</strong>
      : part,
  );
  return <>{lines.map((line, index) => {
    const heading = /^###\s+/.test(line);
    const text = heading ? line.replace(/^###\s+/, "") : line;
    return <span key={`${index}-${line}`} className={heading ? "ai-message-heading" : undefined}>{formatLine(text)}{index < lines.length - 1 && <br />}</span>;
  })}</>;
}

function VisualSearchResults({ data }) {
  const matches = data?.matches || [];
  const best = data?.bestMatch || matches[0];
  if (!matches.length) return <section className="ai-visual-results empty"><SearchCheck size={20} /><strong>Eşleşen desen bulunamadı.</strong><span>Görseli daha yakın veya daha net çekip tekrar deneyin.</span></section>;
  const confident = Number(best?.percent || 0) >= 72;
  return (
    <section className="ai-visual-results">
      <div className="ai-visual-result-head">
        <SearchCheck size={20} />
        <div>
          <strong>{confident ? `Bu model büyük olasılıkla ${best.modelName}` : `En yakın model ${best.modelName}`}</strong>
          <span>%{best.percent} eşleşme · {best.confidence} güven · {data.totalModels || matches.length} model tarandı</span>
        </div>
      </div>
      <div className="ai-visual-grid">
        {matches.slice(0, 6).map((match, index) => (
          <article key={match.id} className={index === 0 ? "best" : ""}>
            <div className="ai-visual-thumb">
              {match.thumbnailUrl ? <img src={apiUrl(match.thumbnailUrl)} alt={match.modelName} /> : <ImagePlus size={28} />}
              <b>%{match.percent}</b>
            </div>
            <div className="ai-visual-card-copy">
              <strong>{match.modelName}</strong>
              <span>{match.companyName || "Firma bekliyor"}</span>
              {(match.matchedPantones || []).length > 0 && <small>Pantone: {match.matchedPantones.join(", ")}</small>}
              {(match.characters || []).length > 0 && <small>{match.characters.slice(0, 3).join(" · ")}</small>}
              <a href={`/desen/desen-modeller?q=${encodeURIComponent(match.modelName)}`}>Desen Havuzunda Aç</a>
            </div>
          </article>
        ))}
      </div>
      {data.query?.description && <details className="ai-visual-query"><summary>Fotoğrafta ne algılandı?</summary><p>{data.query.description}</p></details>}
    </section>
  );
}

function WorkflowShortcut({shortcut,openModule}) {
  if(!shortcut)return null;
  const {module,tabKey,label}=shortcut;
  return openModule?<button type="button" onClick={()=>openModule(module,{tabKey})}>{label} ekranını aç</button>:<a href={`/${module}/${tabKey}`}>{label} ekranını aç</a>;
}

function Message({ message, onConfirm, onCancel, actionBusy, user, openModule }) {
  const assistant = message.role === "assistant";
  return (
    <article className={`ai-message ${assistant ? "assistant" : "user"}`}>
      <div className="ai-message-avatar">{assistant ? <Bot size={17} /> : "Siz"}</div>
      <div className="ai-message-body">
        <div className="ai-message-copy"><MessageText content={message.content} /></div>
        {message.visualSearch && <VisualSearchResults data={message.visualSearch} />}
        {message.sourceCount > 0 && <small>{message.sourceCount} kaynak kayıt incelendi</small>}
        {assistant&&message.shortcut&&<WorkflowShortcut shortcut={assistantShortcut(message.shortcut,user)} openModule={openModule}/>}
        {(message.actions || []).map((action) => <ActionCard key={action.id} action={action} onConfirm={onConfirm} onCancel={onCancel} busy={actionBusy === action.id} />)}
        {assistant && (
          <button className="ai-copy" type="button" onClick={() => navigator.clipboard?.writeText(message.content)}><Clipboard size={13} /> Kopyala</button>
        )}
      </div>
    </article>
  );
}

export default function AiAssistantPage({ activeMainCompany, moduleActionContext, openModule, modal = false, onClose }) {
  const [status, setStatus] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [conversationId, setConversationId] = useState("");
  const [workRequest, setWorkRequest] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionBusy, setActionBusy] = useState("");
  const [assistantMode, setAssistantMode] = useState("erp");
  const [imageSearching, setImageSearching] = useState(false);
  const abortRef = useRef(null);
  const imageInputRef = useRef(null);
  const messagesRef = useRef(null);
  const companySlug = activeMainCompany?.slug || activeMainCompany?.mainCompanySlug || "";
  const {user}=useAuth();
  const historyScope=JSON.stringify([companySlug,String(user?.id||"")]);
  const historyScopeRef=useRef(historyScope);
  historyScopeRef.current=historyScope;

  const pageContext = useMemo(() => ({
    module: moduleActionContext?.sourceModule || moduleActionContext?.module || "asistan",
    route: moduleActionContext?.sourceRoute || window.location.pathname,
    mainCompanySlug: companySlug,
    assistantMode: assistantMode === "development" ? "development" : "erp",
  }), [assistantMode, companySlug, moduleActionContext]);

  const refreshSidebar = useCallback(async () => {
    try {
      const result = await loadModuleData({
        scope: `ai:${historyScope}:sidebar`,
        sources: {
          conversations: { critical: true, load: () => getAiConversations(companySlug) },
          status: { fallback: null, load: () => getAiStatus() },
        },
      });
      if(historyScopeRef.current!==historyScope)return;
      if (result.states.status.status !== "error") setStatus(result.data.status);
      if (result.states.conversations.status !== "error") {
        setConversations(result.data.conversations?.conversations || []);
      }
      setError(moduleLoadMessage(
        result,
        "Asistan konuşma geçmişi alınamadı; son başarılı geçmiş korunuyor.",
        "Asistan servis durumu geçici olarak yenilenemedi; konuşmalar kullanılabilir.",
      ));
    } catch (requestError) { if(historyScopeRef.current===historyScope)setError(requestError?.message || "Asistan durumu alınamadı."); }
    finally { if(historyScopeRef.current===historyScope)setHistoryLoading(false); }
  }, [companySlug,historyScope]);

  useEffect(() => {
    abortRef.current?.abort();
    setConversationId(""); setMessages([]); setConversations([]); setLoading(false);
    setInput(""); setError(""); setImageSearching(false); setActionBusy(""); setWorkRequest(null);
    setHistoryLoading(true);
    refreshSidebar();
  }, [refreshSidebar]);
  useEffect(() => {
    const container = messagesRef.current;
    if (container) container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
  }, [messages, loading]);
  useEffect(() => {
    if (!modal) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape" && !loading && !document.querySelector("dialog.aw-dialog[open]")) onClose?.();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [loading, modal, onClose]);
  useEffect(() => {
    const suggested = String(moduleActionContext?.message || moduleActionContext?.prompt || "").trim();
    if (suggested) setInput(suggested);
  }, [moduleActionContext]);

  async function openConversation(id) {
    setError(""); setHistoryLoading(true);
    try {
      const payload = await getAiConversation(id, companySlug);
      if(historyScopeRef.current!==historyScope)return;
      setConversationId(id);
      setMessages((payload?.conversation?.messages || []).filter((row) => row.role !== "tool"));
    } catch (requestError) { if(historyScopeRef.current===historyScope)setError(requestError?.message || "Konuşma açılamadı."); }
    finally { if(historyScopeRef.current===historyScope)setHistoryLoading(false); }
  }

  function newConversation() { abortRef.current?.abort(); setConversationId(""); setMessages([]); setInput(""); setError(""); }

  function changeAssistantMode(nextMode) {
    if (nextMode === assistantMode) return;
    newConversation();
    setAssistantMode(nextMode);
  }

  function prepareErrorReview() {
    changeAssistantMode("development");
    setInput("Son backend ve frontend hatalarını incele. Güvenli düzeltme planını çıkar; değişiklik gerekiyorsa önce onay kartı hazırla.");
  }

  async function removeConversation(id) {
    if (!window.confirm("Bu konuşma geçmişi silinsin mi? ERP kayıtları etkilenmez.")) return;
    try { await deleteAiConversation(id, companySlug); if(historyScopeRef.current!==historyScope)return; if (id === conversationId) newConversation(); await refreshSidebar(); }
    catch (requestError) { setError(requestError?.message || "Konuşma silinemedi."); }
  }

  async function findModelFromImage(file) {
    if (!file || imageSearching || loading || !companySlug) return;
    if (!String(file.type || "").startsWith("image/")) {
      setError("Model araması için bir fotoğraf veya görsel seçin.");
      return;
    }
    setImageSearching(true); setError("");
    setMessages((current) => [...current, { id: newLocalId(), role: "user", content: `📷 Görselle model ara: ${file.name || "kamera görüntüsü"}` }]);
    try {
      const result = await findDesignByImage(activeMainCompany, file);
      if(historyScopeRef.current!==historyScope)return;
      const best = result?.bestMatch || result?.matches?.[0];
      const answer = best
        ? `${Number(best.percent || 0) >= 72 ? "Bu model büyük olasılıkla" : "En yakın eşleşme"} **${best.modelName}** (%${best.percent}). İlk ${Math.min(6, result?.matches?.length || 0)} aday aşağıda.`
        : "Fotoğraf analiz edildi ancak güvenilir bir model eşleşmesi bulunamadı.";
      setMessages((current) => [...current, { id: newLocalId(), role: "assistant", content: answer, visualSearch: result }]);
    } catch (requestError) {
      if(historyScopeRef.current===historyScope)setError(requestError?.message || "Görselle model araması tamamlanamadı.");
    } finally {
      if(historyScopeRef.current===historyScope)setImageSearching(false);
      if (imageInputRef.current) imageInputRef.current.value = "";
    }
  }

  async function sendMessage(textOverride,reportPlan) {
    const text = String(textOverride ?? input).trim();
    if (!text || loading || !companySlug) return;
    if (!developmentMode && !reportPlan && /(?:her\s*(?:gün|gun|sabah|akşam|aksam|hafta|pazar|salı|çarşamba|perşembe|cuma)|hafta içi|görev (?:kur|ekle|oluştur)|zamanla)/iu.test(text)) {
      setWorkRequest({scope:historyScope,message:text}); setInput(""); return;
    }
    const userMessage = { id: newLocalId(), role: "user", content: text };
    setMessages((current) => [...current, userMessage]); setInput(""); setLoading(true); setError("");
    const controller = new AbortController(); abortRef.current = controller;
    try {
      const response = await sendAiMessage({ message: text, reportPlan, conversationId: conversationId || undefined, pageContext, mainCompanySlug: companySlug }, controller.signal);
      if(historyScopeRef.current!==historyScope)return;
      setConversationId(response.conversationId);
      setMessages((current) => [...current, { id: newLocalId(), role: "assistant", content: response.answer, shortcut: response.shortcut, actions: response.actions || [], sourceCount: response.sourceCount || 0, usage: response.usage }]);
      await refreshSidebar();
    } catch (requestError) {
      if (historyScopeRef.current===historyScope&&requestError?.name !== "AbortError") setError(requestError?.message || "Mesaj gönderilemedi.");
    } finally {
      if(historyScopeRef.current===historyScope&&abortRef.current===controller){setLoading(false);abortRef.current=null;}
    }
  }

  function stopGeneration() { abortRef.current?.abort(); setLoading(false); setError("Yanıt oluşturma kullanıcı tarafından durduruldu."); }
  async function confirmAction(action) {
    setActionBusy(action.id); setError("");
    try {
      await confirmAiAction(action.id, action.confirmationToken, companySlug);
      if(historyScopeRef.current!==historyScope)return;
      setMessages((current) => current.map((message) => ({ ...message, actions: (message.actions || []).map((item) => item.id === action.id ? { ...item, status: "EXECUTED" } : item) })));
    } catch (requestError) { setError(requestError?.message || "İşlem onaylanamadı."); }
    finally { setActionBusy(""); }
  }
  async function cancelAction(action) {
    setActionBusy(action.id); setError("");
    try {
      await cancelAiAction(action.id, companySlug);
      if(historyScopeRef.current!==historyScope)return;
      setMessages((current) => current.map((message) => ({ ...message, actions: (message.actions || []).map((item) => item.id === action.id ? { ...item, status: "CANCELLED" } : item) })));
    } catch (requestError) { setError(requestError?.message || "İşlem iptal edilemedi."); }
    finally { setActionBusy(""); }
  }
  const retryLast = () => {
    const last = [...messages].reverse().find((row) => row.role === "user");
    if (last) sendMessage(last.content);
  };
  const developmentEnabled = status?.developerMode?.enabled === true;
  const developmentMode = assistantMode === "development" && developmentEnabled;
  const quickQuestions = developmentMode ? DEVELOPMENT_QUESTIONS : QUICK_QUESTIONS;
  const workflowShortcuts=developmentMode||!companySlug?[]:allowedAssistantShortcuts(user);

  return (
    <main className={`ai-page${modal ? " ai-page--modal" : ""}`}>
      <aside className="ai-history">
        <div className="ai-history-head"><div><History size={18} /><strong>Konuşmalar</strong></div><button type="button" onClick={newConversation} title="Yeni sohbet"><MessageSquarePlus size={18} /></button></div>
        <button className="ai-new-chat" type="button" onClick={newConversation}><Sparkles size={16} /> Yeni sohbet</button>
        <div className="ai-history-list">
          {historyLoading && <span>Yükleniyor…</span>}
          {!historyLoading && !conversations.length && <span>Henüz kişisel konuşma yok. Önceki kayıtlar silinmedi; burada yalnız hesabınıza ait doğrulanmış konuşmalar görünür.</span>}
          {conversations.map((row) => <div key={row.id} className={row.id === conversationId ? "active" : ""}><button type="button" onClick={() => openConversation(row.id)}><strong>{row.title}</strong><small>{row.messageCount} mesaj</small></button><button type="button" className="delete" onClick={() => removeConversation(row.id)} title="Konuşmayı sil"><Trash2 size={14} /></button></div>)}
        </div>
      </aside>

      <section className="ai-workspace">
        <header className="ai-header">
          <div className="ai-title-mark"><Bot size={24} /></div>
          <div className="ai-header-copy"><span>KYERP</span><h1>Asistan</h1><p>{developmentMode ? "Frontend ve backend kodunu güvenli onay akışıyla geliştirir." : "İş, İşNet ve sistem verilerinizi yetkiniz kapsamında analiz eder."}</p></div>
          {developmentEnabled && <div className="ai-mode-switch" aria-label="Asistan modu"><button type="button" className={assistantMode === "erp" ? "active" : ""} onClick={() => changeAssistantMode("erp")}><Sparkles size={14} /> ERP</button><button type="button" className={developmentMode ? "active" : ""} onClick={() => changeAssistantMode("development")}><Code2 size={14} /> Geliştirme</button></div>}
          {developmentEnabled && <button className="ai-error-review" type="button" onClick={prepareErrorReview}><Wrench size={15} /> Hataları İncele</button>}
          {!developmentMode && companySlug && <AiWorkPanel key={historyScope} slug={companySlug}
            owner={["ADMIN","SUPER_ADMIN"].includes(user?.role)}
            request={workRequest?.scope===historyScope?workRequest:null}
            onConsume={()=>setWorkRequest(null)}
            onAnalyze={!loading && status?.enabled ? plan=>sendMessage("Seçilen raporları güncel verilerle yorumla. Öncelikli kontrolleri sırala.",plan) : null} />}
          <StatusPill status={status} />
          {modal && <button className="ai-dialog-close" type="button" onClick={onClose} aria-label="Asistan penceresini kapat" title="Kapat"><X size={18} /></button>}
        </header>

        <div className="ai-messages" ref={messagesRef}>
          {!messages.length && (
            <section className="ai-welcome">
              <div>{developmentMode ? <Wrench size={26} /> : <Sparkles size={26} />}</div><h2>{developmentMode ? "Başkan, uygulamada ne geliştirelim?" : "Nasıl yardımcı olayım?"}</h2>
              <p>{developmentMode ? "Frontend ve backend kodunu inceleyebilirim. Kod değişiklikleri açık onayınızdan sonra uygulanır; test başarısızsa otomatik geri alınır." : "Gerçek KY ERP kayıtlarını güvenli araçlarla incelerim. Veri değiştiren işlemler için önce açık onayınızı isterim."}</p>
              {workflowShortcuts.length>0&&<nav aria-label="KY ERP işlem ekranları"><p>Bu kısayollar yalnız ekranı açar. Taslak kaydetmez, belge onaylamaz veya göndermez.</p><div className="ai-quick-grid">{workflowShortcuts.map(shortcut=><WorkflowShortcut key={shortcut.code} shortcut={shortcut} openModule={openModule}/>)}</div></nav>}
              <div className="ai-quick-grid">{quickQuestions.map((question) => <button key={question} type="button" onClick={() => sendMessage(question)}>{question}</button>)}</div>
            </section>
          )}
          {messages.map((message) => <Message key={message.id} message={message} onConfirm={confirmAction} onCancel={cancelAction} actionBusy={actionBusy} user={user} openModule={openModule} />)}
          {loading && <div className="ai-thinking"><LoaderCircle className="spin" size={18} /><div><strong>{developmentMode ? "Uygulama kodu inceleniyor" : "KY ERP verileri inceleniyor"}</strong><span>Yetkili araçlar çalıştırılıyor…</span></div></div>}
          {imageSearching && <div className="ai-thinking ai-visual-thinking"><LoaderCircle className="spin" size={18} /><div><strong>Fotoğraf Desen Havuzuyla karşılaştırılıyor</strong><span>OCR, Pantone, figür ve AI benzerlik puanı hesaplanıyor…</span></div></div>}
          {error && <div className="ai-error"><span>{error}</span><button type="button" onClick={retryLast}><RefreshCw size={14} /> Yeniden dene</button></div>}
        </div>

        <footer className={`ai-composer${!developmentMode ? " visual-search-enabled" : ""}`}>
          {!developmentMode && <>
            <input ref={imageInputRef} className="ai-visual-file" type="file" accept="image/*" onChange={(event) => findModelFromImage(event.target.files?.[0])} />
            <button type="button" className="ai-image-search" onClick={() => imageInputRef.current?.click()} disabled={imageSearching || loading || !companySlug} title="Kameradan veya galeriden görsel seçip modeli bul"><ImagePlus size={18} /> {imageSearching ? "Aranıyor" : "Görselle Bul"}</button>
          </>}
          <textarea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendMessage(); } }} maxLength={4000} placeholder={developmentMode ? "Başkan, hatayı veya istediğiniz kod değişikliğini yazın…" : "Sorunuzu veya düzenli kontrol isteğinizi yazın…"} disabled={loading || imageSearching || status?.enabled === false} />
          {loading ? <button type="button" className="stop" onClick={stopGeneration}><CircleStop size={18} /> Durdur</button> : <button type="button" onClick={() => sendMessage()} disabled={!input.trim() || imageSearching || status?.enabled === false}><Send size={18} /> Gönder</button>}
          <small>{input.length}/4000 · {developmentMode ? "Kod yazımı onay ve otomatik test gerektirir." : "Fotoğrafla model bulma, OCR + Pantone + figür + AI benzerliği kullanır."}</small>
        </footer>
      </section>
    </main>
  );
}

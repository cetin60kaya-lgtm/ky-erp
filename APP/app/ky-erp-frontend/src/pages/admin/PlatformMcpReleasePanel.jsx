import {useEffect,useRef,useState} from "react";
import {apiGet} from "../../utils/api";

const states={
  DISABLED:"Kapalı",
  OAUTH_CONFIGURATION_REQUIRED:"OAuth yapılandırması eksik",
  RATE_LIMIT_BINDING_REQUIRED:"Hız sınırı bağlantısı eksik",
  CLIENT_ACCEPTANCE_REQUIRED:"İstemci kabulü bekliyor",
};
const workflowStates={PASSED:"Başarılı koşu",FAILED:"Başarısız koşu",CANCELLED:"İptal",PENDING:"Devam ediyor",UNVERIFIED:"Doğrulanmadı"};
const kinds={CI:"Kod / CI",FRONTEND:"Arayüz / Pages",WORKER:"API / Worker"};
const scopeLabels={"erp:system:read":"Sistem okuma","erp:filehub:read":"File Hub okuma","erp:release:read":"Yayın geçmişi okuma","erp:platform:read":"Platform sağlık okuma"};
const stamp=value=>typeof value==="number"&&Number.isFinite(value)?new Date(value).toLocaleString("tr-TR"):"—";
const validRun=row=>row&&Number.isSafeInteger(row.runId)&&row.runId>0;
function WorkflowReceipt({row}){
  if(!validRun(row))return <span>Kanıt bulunamadı</span>;
  return <a href={"https://github.com/cetin60kaya-lgtm/ky-erp/actions/runs/"+row.runId} target="_blank" rel="noopener noreferrer">{workflowStates[row.state]||"Bilinmiyor"} · {stamp(row.observedAt)} ↗</a>;
}
export default function PlatformMcpReleasePanel({mcp}){
  const [evidence,setEvidence]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const seq=useRef(0);
  useEffect(()=>()=>{seq.current+=1;},[]);
  async function loadEvidence(){
    if(busy)return;
    const current=++seq.current;
    setBusy(true);setError(false);setEvidence(null);
    try{
      const response=await apiGet("/platform-health/release-evidence",{_ts:Date.now()});
      if(current!==seq.current)return;
      const report=response?.data||response;
      if(report?.basis!=="CANONICAL_GITHUB_WORKFLOW_WINDOW"||!Array.isArray(report.checks))throw Error("invalid release evidence");
      setEvidence(report);
    }catch{if(current===seq.current)setError(true);}
    finally{if(current===seq.current)setBusy(false);}
  }
  return <section className="admpro-grid-2" aria-label="MCP ve güncelleme kanıtı">
    <div className="admpro-card">
      <div className="admpro-card-head"><div><h3>MCP · Yapay Zekâ Bağlantısı</h3><p>Tek Worker, salt okunur, mevcut ERP yetkileri.</p></div></div>
      <div className="admpro-health-list">
        <div className="admpro-health-item warn"><span className="dot"/><div><strong>Bağlantı durumu</strong><small>{states[mcp?.state]||"Doğrulanmadı"}</small></div><span className="admpro-badge warn">Canlı istemci teyitsiz</span></div>
        <div className="admpro-health-item"><div><strong>OAuth yapılandırması</strong><small>{mcp?mcp.oauthConfigured?"Mevcut · çalışma teyitsiz":"Eksik veya kapalı":"Bilinmiyor"}</small></div></div>
        <div className="admpro-health-item"><div><strong>Hız sınırı bağlantısı</strong><small>{mcp?mcp.limiterConfigured?"Mevcut · çalışma teyitsiz":"Eksik":"Bilinmiyor"}</small></div></div>
        <div className="admpro-health-item"><div><strong>Bağlantı / erişim kapsamı</strong><small>{mcp?.endpoint||"—"}</small><small>{Array.isArray(mcp?.supportedScopes)?mcp.supportedScopes.map(x=>scopeLabels[x]).filter(Boolean).join(" · "):"Kapsam doğrulanmadı"}</small></div></div>
        <div className="admpro-health-item"><div><strong>Kullanıcı yetkisi ve maliyet</strong><small>Mevcut açık GPT okuma izni ve OAuth onayı gerekir. Ölçülmüş harcama: bilinmiyor.</small></div></div>
      </div>
      <p><small>Bu ekran bağlantıyı açmaz, yeni OAuth izni üretmez ve sır göstermez.</small></p>
      <a href="/admin/kullanicilar">Mevcut kullanıcı / AI yetkilerine git ↗</a>
    </div>
    <div className="admpro-card">
      <div className="admpro-card-head"><div><h3>Kod ve yayın kanıtı</h3><p>Mevcut GitHub yayın geçmişinden isteğe bağlı okuma. Yeni test veya yayın başlatılmaz.</p></div></div>
      <button type="button" className="primary" disabled={busy} onClick={loadEvidence}>{busy?"Kanıt okunuyor...":"Yayın kanıtını kontrol et"}</button>
      <div role="status" aria-live="polite">{error?"GitHub kanıtı alınamadı; önceki sonuç geçerli sayılmadı.":evidence?"Son okuma: "+stamp(evidence.observedAt):"Henüz bu oturumda kontrol edilmedi."}</div>
      {evidence&&<div className="admpro-health-list">{evidence.checks.filter(x=>Object.prototype.hasOwnProperty.call(kinds,x.kind)).map(x=><div className="admpro-health-item" key={x.kind}><div><strong>{kinds[x.kind]}</strong><small>Son deneme: <WorkflowReceipt row={x.latestAttempt}/></small><small>Son başarılı: <WorkflowReceipt row={x.lastSuccessful}/></small></div></div>)}</div>}
      <p><small>GitHub koşusu mevcut Cloudflare sürümünü veya güvenli geri dönüşü tek başına kanıtlamaz. Canlı sürüm ve geri dönüş: doğrulanmadı.</small></p>
      <a href="/admin/guncelleme-gecmisi">Güncelleme Geçmişini aç ↗</a>
    </div>
  </section>;
}

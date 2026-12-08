import React from "react";
import { IK_MONTHLY_REVISION } from "../../../../pro/revision.js";
import { Users, WalletCards, Clock3, CalendarDays, ReceiptText, FileCheck2, ChevronDown, ChevronRight, LayoutDashboard, RefreshCw, Calendar, LockKeyhole, ShieldCheck, ArrowLeft } from "lucide-react";

const NAV_ITEMS = [
  ["ozet", "İK Yönetim Merkezi"],
  ["personel", "Personel Kartları"],
  ["ucret", "Ücret ve Yan Haklar"],
  ["hareket", "Mesai ve Mali Hareketler"],
  ["izin", "İzin Yönetimi"],
  ["bordro", "Bordro ve Ödeme Merkezi"],
  ["evrak", "SGK, Evrak ve Dönem Kapanışı"],
];

const SECTION_ICONS = { ozet: LayoutDashboard, personel: Users, ucret: WalletCards, hareket: Clock3, izin: CalendarDays, bordro: ReceiptText, evrak: FileCheck2 };
function SectionIcon({ section }) { const Icon = SECTION_ICONS[section] || LayoutDashboard; return <Icon size={19} strokeWidth={1.8} aria-hidden="true" />; }

export default function IkMonthlyProShell({
  page,
  onNavigate,
  year,
  month,
  months,
  onPeriodChange,
  periodPrepared,
  isLocked,
  balanced,
  scopeReady,
  payrollVerified,
  issueCount,
  employeeCount,
  sgkCount,
  payrollCount,
  companyName,
  navigationDisabled = false,
  refreshing = false,
  onRefresh,
  children,
}) {
  const reviewDone = scopeReady && payrollVerified && periodPrepared && balanced && issueCount === 0;
  const payrollReady = reviewDone && payrollCount > 0;
  const stages = [
    { label: "Dönem Hazırlığı", done: periodPrepared, active: !periodPrepared },
    { label: "Kontrol", done: reviewDone, active: periodPrepared && !reviewDone },
    { label: "Bordro Hazır", done: payrollReady, active: reviewDone && !payrollReady },
    { label: "Ay Kilidi", done: isLocked, active: payrollReady && !isLocked },
  ];

  return (
    <div className={`ik-pro-shell ${page === "ozet" ? "ik-home-shell" : "ik-inner-shell"}`}>
      <header className="ik-pro-command">
        <div className="ik-pro-identity">
          <span className="ik-pro-kicker">{companyName || "KY ERP"} · İK {IK_MONTHLY_REVISION}</span>
          <h1><SectionIcon section={page} />{page === "ozet" ? "İK Yönetim Merkezi" : NAV_ITEMS.find(([key]) => key === page)?.[1]}</h1>
          {page !== "ozet" && <div className="ik-pro-navigation"><button type="button" className="ik-pro-home-link" disabled={navigationDisabled} onClick={() => onNavigate("ozet")}><ArrowLeft size={15} aria-hidden="true" /> Yönetim Merkezi</button><details className="ik-section-picker"><summary>İK Aylık bölümleri <ChevronDown size={15} aria-hidden="true" /></summary><div className="ik-section-options" aria-label="İK bölümleri">{NAV_ITEMS.map(([key,label]) => <button type="button" key={key} disabled={navigationDisabled} aria-current={page === key ? "page" : undefined} onClick={(event)=>{event.currentTarget.closest("details").open=false;onNavigate(key);}}><SectionIcon section={key}/>{label}{page===key && <span aria-hidden="true">✓</span>}</button>)}</div></details></div>}
        </div>
        <div className="ik-pro-period-panel">
          <div className="ik-pro-period-fields">
            <label>Yıl<select disabled={navigationDisabled} value={year} onChange={(event) => onPeriodChange(Number(event.target.value), month)}>{Array.from({length:Math.max(2028,new Date().getFullYear()+2,year)-2019},(_,i)=>2020+i).map((item) => <option key={item}>{item}</option>)}</select></label>
            <label>Ay<select disabled={navigationDisabled} value={month} onChange={(event) => onPeriodChange(year, Number(event.target.value))}>{months.map((item, index) => <option key={item} value={index + 1}>{item}</option>)}</select></label>
          </div>
          <div className="ik-pro-status-row" role="status">
            <span className={`ik-pro-pill ${isLocked ? "danger" : "neutral"}`}>{isLocked ? <LockKeyhole size={14} aria-hidden="true"/> : <Calendar size={14} aria-hidden="true"/>}{!scopeReady ? "Doğrulanıyor" : isLocked ? "Dönem Kapalı" : "Dönem Açık"}</span>
            <span className={`ik-pro-pill ${payrollVerified && balanced ? "success" : "warning"}`}><ShieldCheck size={14} aria-hidden="true"/>{!payrollVerified ? "Bordro doğrulanmadı" : balanced ? "Ödeme Dengeli" : "Ödeme Kontrolü"}</span>
          </div>
          <button type="button" className="ik-pro-refresh" disabled={navigationDisabled || refreshing} onClick={onRefresh}><RefreshCw size={16} aria-hidden="true"/>{refreshing ? "Yükleniyor" : "Yenile"}</button>
        </div>
      </header>

      {page === "ozet" && <nav className="ik-pro-nav ik-workspace-launcher" aria-label="İK aylık bölümleri">
        {NAV_ITEMS.filter(([key]) => key !== "ozet").map(([key, label]) => (
          <button type="button" key={key} disabled={navigationDisabled} className={page === key ? "active" : ""} aria-current={page === key ? "page" : undefined} onClick={() => onNavigate(key)}>
            <span className="ik-launcher-title"><span className="ik-launcher-icon" aria-hidden="true"><SectionIcon section={key}/></span>{label}<span className="ik-launcher-arrow" aria-hidden="true"><ChevronRight size={16}/></span></span><small>{{personel:"Özlük ve ana kayıt",ucret:"Kalıcı maaş ve ödeme planı",hareket:"Mesai, avans, kesinti",izin:"Hakediş ve izin sicili",bordro:"Aylık hesap ve çıktılar",evrak:"Evrak, SGK ve kapanış"}[key]}</small>
          </button>
        ))}
      </nav>}

      {page === "ozet" && <div className="ik-pro-overview-strip">
        <div className="ik-pro-people">
          <span><b>{scopeReady ? employeeCount : "—"}</b>Dönem personeli</span>
          <span><b>{scopeReady ? sgkCount : "—"}</b>SGK'lı</span>
          <span><b>{scopeReady ? issueCount : "—"}</b>Açık kontrol</span>
          <span><b>{payrollCount || "—"}</b>Bordro satırı</span>
        </div>
        <div className="ik-pro-flow" aria-label="Ay sonu ilerleme">
          {stages.map((stage, index) => (
            <div key={stage.label} aria-current={stage.active ? "step" : undefined} className={`ik-pro-step ${stage.done ? "done" : stage.active ? "active" : ""}`}>
              <span>{stage.done ? "✓" : index + 1}</span>
              <b>{stage.label}</b>
            </div>
          ))}
        </div>
      </div>}

      <div className="ik-pro-content">{children}</div>
    </div>
  );
}

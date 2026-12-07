import React from "react";

const NAV_ITEMS = [
  ["ozet", "İK Yönetim Merkezi"],
  ["personel", "Personel Kartları"],
  ["ucret", "Ücret ve Yan Haklar"],
  ["hareket", "Mesai ve Mali Hareketler"],
  ["izin", "İzin Yönetimi"],
  ["bordro", "Bordro ve Ödeme Merkezi"],
  ["evrak", "SGK, Evrak ve Dönem Kapanışı"],
];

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
          <span className="ik-pro-kicker">{companyName || "KY ERP"}</span>
          <h1>{page === "ozet" ? "İK Yönetim Merkezi" : NAV_ITEMS.find(([key]) => key === page)?.[1]}</h1>
        </div>
        <div className="ik-pro-period-panel">
          <div className="ik-pro-period-fields">
            <label>Yıl<select value={year} onChange={(event) => onPeriodChange(Number(event.target.value), month)}>{Array.from({length:Math.max(2028,new Date().getFullYear()+2,year)-2019},(_,i)=>2020+i).map((item) => <option key={item}>{item}</option>)}</select></label>
            <label>Ay<select value={month} onChange={(event) => onPeriodChange(year, Number(event.target.value))}>{months.map((item, index) => <option key={item} value={index + 1}>{item}</option>)}</select></label>
          </div>
          <div className="ik-pro-status-row">
            <span className={`ik-pro-pill ${isLocked ? "danger" : "neutral"}`}>{!scopeReady ? "Doğrulanıyor" : isLocked ? "Dönem Kapalı" : "Dönem Açık"}</span>
            <span className={`ik-pro-pill ${balanced ? "success" : "warning"}`}>{!payrollVerified ? "Bordro doğrulanmadı" : balanced ? "Ödeme Dengeli" : "Ödeme Kontrolü"}</span>
          </div>
        </div>
      </header>

      {page === "ozet" && <nav className="ik-pro-nav ik-workspace-launcher" aria-label="İK aylık bölümleri">
        {NAV_ITEMS.filter(([key]) => key !== "ozet").map(([key, label]) => (
          <button type="button" key={key} className={page === key ? "active" : ""} aria-current={page === key ? "page" : undefined} onClick={() => onNavigate(key)}>
            <span className="ik-launcher-title"><span className="ik-launcher-icon" aria-hidden="true">{{personel:"♙",ucret:"₺",hareket:"±",izin:"▦",bordro:"▤",evrak:"✓"}[key]}</span>{label}<span className="ik-launcher-arrow" aria-hidden="true">›</span></span><small>{{personel:"Özlük ve ana kayıt",ucret:"Kalıcı maaş ve ödeme planı",hareket:"Mesai, avans, kesinti",izin:"Hakediş ve izin sicili",bordro:"Aylık hesap ve çıktılar",evrak:"Evrak, SGK ve kapanış"}[key]}</small>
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
            <div key={stage.label} className={`ik-pro-step ${stage.done ? "done" : stage.active ? "active" : ""}`}>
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

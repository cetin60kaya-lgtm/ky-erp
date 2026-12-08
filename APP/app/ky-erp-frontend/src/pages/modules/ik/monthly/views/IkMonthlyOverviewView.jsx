/* Presentation only. Period, permissions, data and mutations belong to the canonical controller. */
export default function IkMonthlyOverviewView({ EmptyRow, LogTable, MONTHS, balanced, busy, isLocked, editFromLog, go, load, logs, money, month, openFinance, payrollReady, payrollRows, periodCheckFailed, periodLoading, periodPrepared, preparePeriod, setModal, setSelectedId, sgkLabel, smartIssues, summary, summaryBox, withPerson, year }) {
    const payrollReadyText = periodLoading ? "Yükleniyor" : periodCheckFailed ? "Sunucu doğrulanamadı" : payrollReady ? "Hazır" : periodPrepared ? "Bordro yüklenemedi" : "Hazırlanmadı";
    const payrollValue = (amount) => payrollReady ? money(amount) : periodLoading ? "Yükleniyor" : periodPrepared ? "Doğrulanmadı" : "Hazırlanmadı";
    return (
      <section>
        <div className="page-head">
          <div><h2>Dönem Özeti</h2><p>Personel özlük, ücret, bordro, ödeme ve SGK/evrak işlemlerini tek merkezden yönetin. Giriş/çıkış, puantaj, vardiya, terminal ve izin hareketleri PDKS bölümündedir. Yıllık izin hakediş ve resmi izin sicili İK bölümünde yönetilir.</p></div>
          <div className="group"><span className={`badge ${periodPrepared ? "green" : "orange"}`}>{MONTHS[month - 1]} {year} · {payrollReadyText}</span><span className={`badge ${smartIssues.length ? "orange" : "green"}`}>{smartIssues.length ? `${smartIssues.length} kontrol` : "Kontroller temiz"}</span></div>
        </div>
        
        <div className={`warnline ${periodPrepared && !periodLoading && payrollReady ? "ok" : "warn"}`}>
          <b>Ödeme dönemi: {MONTHS[month - 1]} {year}</b> · Ay bir kez hazırlandığında firma bazında sunucuya kaydedilir ve tekrar hazırlanmaz.
          {periodLoading ? <span> Dönem bilgisi doğrulanıyor.</span> : periodCheckFailed
            ? <><span> Dönem durumu sunucudan doğrulanamadı.</span> <button className="btn" onClick={() => load({ force: true })}>Yenile</button></>
            : !periodPrepared
              ? <><span> Bu dönem bordro hesabı henüz açılmadı.</span> <button className="btn primary" onClick={preparePeriod} disabled={busy}>{busy ? "Hazırlanıyor" : "Bilgileri Hazırla"}</button></>
              : payrollReady ? <span> Ortak bordro verileri hazır.</span>
                : <><span> Bordro verisi yüklenemedi; farklı bir hesapla doldurulmaz.</span> <button className="btn" onClick={() => load({ force: true })}>Yenile</button></>}
        </div>

        <div className="ik-dashboard-main"><div className="card ik-dashboard-payment"><div className="ch"><div><b>Aylık ödeme özeti</b><span>Seçili dönem · tüm personel</span></div><button className="btn primary" onClick={() => go("bordro")}>Bordroyu Aç</button></div><div className="ik-dashboard-primary">
          {summaryBox("Net ödeme", payrollValue(summary.net), payrollReady ? (balanced ? "green" : "red") : "orange")}
          {summaryBox("Banka ödeme", payrollValue(summary.bank))}
          {summaryBox("Elden ödeme", payrollValue(summary.cash))}
        </div><div className="ik-dashboard-secondary">
          {summaryBox("EK ödeme", payrollValue(summary.extra))}
          {summaryBox("Mesai", payrollValue(summary.overtime))}
          {summaryBox("Avans", payrollValue(summary.advance))}
          {summaryBox("Kesinti", payrollValue(summary.deduction))}
          {summaryBox("İcra / Haciz", payrollValue(summary.garnishment))}
        </div></div>



        <div className="card ik-dashboard-controls">
          <div className="ch"><div><b>Kontrol ve yapılacak işler</b><span>Bordro, ödeme ve evrak tarafında dikkat isteyen maddeler.</span></div></div>
          <table><tbody>
            {smartIssues.map((item, index) => <tr key={`${item.title}-${index}`}><td><span className={`badge ${item.tone}`}>!</span></td><td><b>{item.title}</b><br/><span>{item.detail}</span></td><td><button className="btn" onClick={item.action}>{item.actionLabel}</button></td></tr>)}
            {periodLoading && <tr><td>…</td><td><b>Dönem kontrolleri yükleniyor</b></td><td>—</td></tr>}
            {!periodLoading && !smartIssues.length && <tr><td><span className="badge green">OK</span></td><td><b>Kontroller temiz</b><br/><span>Bordro, ödeme ve evrak kontrollerinde açık görünmüyor.</span></td><td>-</td></tr>}
          </tbody></table>
        </div>

        </div>
        <details className="card ik-pro-quick-actions" open>
          <summary><strong>Hızlı Finans İşlemleri</strong><span>PDKS işlemi içermez; yalnız İK finans ve bordro aksiyonları. İzin, rapor ve günlük devam hareketleri PDKS bölümünden yönetilir. · aç / kapat</span></summary>
          <div className="workbar"><div className="group">
            <button className="btn" disabled={busy || isLocked} onClick={() => openFinance("Mesai")}>Mesai Ekle</button>
            <button className="btn" disabled={busy || isLocked} onClick={() => openFinance("Avans")}>Avans Ekle</button>
            <button className="btn" disabled={busy || isLocked} onClick={() => openFinance("Ozel kesinti")}>Kesinti Ekle</button>
            <button className="btn primary" onClick={() => go("bordro")}>Son Bordro Kontrolü</button>
            <button className="btn" disabled={!periodPrepared} onClick={() => setModal("fis")}>Tek Kişi Fişi</button>
          </div></div>
        </details>
        {payrollReady && <details className="card ik-overview-detail"><summary>Personel bazında ödeme ayrıntıları</summary><div className="ch"><div><b>Seçili Dönem Ödeme Özeti</b><span>EK, yol ve mesai nete birer kez dahildir; seçili personelin ayrıntısını bordro/fişten inceleyin.</span></div></div><div className="tw"><table><thead><tr><th>Personel</th><th>SGK</th><th>Yol</th><th>EK</th><th>Mesai</th><th>Avans</th><th>Kesinti</th><th>Banka</th><th>Elden</th><th>Net</th><th>Durum</th></tr></thead><tbody>
          {payrollRows.map((row) => <tr key={row.employee.id} onClick={() => setSelectedId(row.employee.id)}><td><span className="person">{row.employee.fullName}</span><span className="code">{row.employee.code || "-"}</span></td><td>{sgkLabel(row.employee)}</td><td>{money(row.road)}</td><td>{money(row.extra)}</td><td>{money(row.overtime)}</td><td>{money(row.advance)}</td><td>{money(row.deduction + row.garnishment)}</td><td>{money(row.bank)}</td><td>{money(row.cash)}</td><td className="money">{money(row.net)}</td><td><span className={`badge ${row.diff === 0 ? "green" : "red"}`}>{row.diff === 0 ? "Hazır" : "Kontrol"}</span></td></tr>)}
          <EmptyRow show={!payrollRows.length} colSpan={11} text="Hazırlanmış bordro satırı yok."/>
        </tbody></table></div></details>}
        <details className="card ik-overview-detail"><summary>Son 10 işlem</summary><LogTable title="Son 10 İşlem" rows={logs.map(withPerson).slice(0, 10)} onEdit={editFromLog} /></details>
      </section>
    );
  }

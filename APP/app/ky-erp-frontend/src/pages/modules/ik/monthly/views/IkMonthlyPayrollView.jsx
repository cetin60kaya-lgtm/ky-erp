/* Presentation only. Period, permissions, data and mutations belong to the canonical controller. */
export default function IkMonthlyPayrollView({ EmptyRow, LogTable, MONTHS, balanced, busy, channelConflicts, data, editFromLog, employeeExitDate, employeeHireDate, employmentStateAtPeriod, exportPayroll, filteredPayrollRows, filters, go, load, money, month, num, openBulkPayment, openPayroll, payrollEmploymentFilter, payrollPresentation, payrollReady, payrollRows, period, periodCheckFailed, periodLoading, periodPrepared, preparePeriod, printMonthlyControlReport, printPaymentSlips, printPayrollReport, refreshPayroll, runClose, scopedLogs, selectedPayrollIds, setModal, setModalDraft, setPayrollEmploymentFilter, setSearch, setSelectedId, setSelectedPayrollIds, sgkRosterTone, startMonthlyPayrollSetup, summary, summaryBox, year }) {
    if (periodLoading) return <section className="ik-load-state card" role="status"><strong>Bordro doğrulanıyor</strong><p>Seçili dönemin hesapları hazır olduğunda ödeme listesi açılır.</p></section>;
    if (periodCheckFailed) return <section className="ik-load-state card" role="alert"><strong>Dönem durumu doğrulanamadı</strong><button className="btn" onClick={() => load({ force: true })}>Yeniden Dene</button></section>;
    if (!periodPrepared) {
      return (
        <section>
          <div className="page-head"><div><h1>Bordro ve Ödeme Merkezi</h1><p>{MONTHS[month - 1]} {year} bordrosu henüz hazırlanmadı.</p></div><span className="badge orange">Hazırlanmadı</span></div>
          {filters({ third: "Personel ara", fourth: "Ödeme", fifth: "Durum" })}
          <div className="card"><div className="ch"><div><b>Önce Bilgileri Hazırla</b><span>Yeni aya geçildiğinde önceki ayın hesapları otomatik olarak yeni aya taşınmaz.</span></div></div><div className="warnline warn">Personel, maaş, yol, EK, mesai, avans, kesinti, icra/haciz ve ödeme planı seçili dönem için yeniden okunacak.</div><button className="btn primary" disabled={busy} onClick={preparePeriod}>{busy ? "Hazırlanıyor" : "Bilgileri Hazırla"}</button></div>
        </section>
      );
    }
    if (!payrollReady) return <section className="ik-load-state card" role="alert"><strong>Bordro verileri doğrulanamadı</strong><p>Doğrulanmamış tutarlar gösterilmez.</p><button className="btn" onClick={() => load({ force: true })}>Yeniden Dene</button></section>;
    return (
      <section>
        <div className="page-head"><div><h1>Bordro ve Ödeme Merkezi</h1><p>Dönemsel ücret planı ve tarihli hareketler otomatik gelir. Yalnız bu aya özel ödeme değişiklikleri ayrıca kaydedilir.</p></div><div className="group"><span className="badge blue">{MONTHS[month - 1]} {year}</span><span className={`badge ${data.close?.isLocked ? "red" : "blue"}`}>{data.close?.isLocked ? "Dönem Kapalı" : "Dönem Açık"}</span><span className={`badge ${balanced ? "green" : "red"}`}>{balanced ? "Ödeme dengeli" : "Ödeme kontrol gerekli"}</span></div></div>
        {filters({ third: "Personel ara", fourth: "Odeme", fifth: "Durum" })}
        <div className="workbar payroll-employment-switch"><div className="group">
          <button type="button" className={`btn ${payrollEmploymentFilter === "ACTIVE" ? "primary" : ""}`} onClick={() => setPayrollEmploymentFilter("ACTIVE")}>Aktif ({payrollRows.filter((row) => ["ACTIVE","NEW_HIRE","MISSING_HIRE_DATE","MISSING_EXIT_DATE"].includes(employmentStateAtPeriod(row.employee, period))).length})</button>
          <button type="button" className={`btn ${payrollEmploymentFilter === "EXITED" ? "orange" : ""}`} onClick={() => setPayrollEmploymentFilter("EXITED")}>İşten Ayrılan ({payrollRows.filter((row) => ["EXIT_MONTH","ENTERED_EXITED"].includes(employmentStateAtPeriod(row.employee, period))).length})</button>
        </div><span>Seçili aydan önce ayrılan personel bordroya alınmaz.</span></div>
        <div className="sumgrid short">{summaryBox("Ödeme listesi", filteredPayrollRows.length, "", `${payrollRows.length} toplam · ${selectedPayrollIds.length || payrollRows.length} seçili`)}{summaryBox("Maaş", money(summary.salary))}{summaryBox("Yol", money(summary.road))}{summaryBox("EK Ödeme", money(summary.extra), summary.extra ? "green" : "")}{summaryBox("Mesai", money(summary.overtime))}{summaryBox("Hak Ediş (EK dahil)", money(summary.hakedis))}{summaryBox("Avans / Kesinti", `${money(summary.advance)} / ${money(summary.deduction)}`, "orange")}{summaryBox("İcra / Haciz", money(summary.garnishment), summary.garnishment ? "orange" : "")}{summaryBox("Banka", money(summary.bank))}{summaryBox("Elden", money(summary.cash))}{summaryBox("Net Toplam", money(summary.net), balanced ? "green" : "red")}</div>
        <div className="workbar payroll-clean-actions">
          <div className="group payroll-edit-actions">
            <button className="btn primary" disabled={busy || data.close?.isLocked} onClick={startMonthlyPayrollSetup}>Bu Ayın Maaşlarını Hazırla</button>
            <button className="btn" disabled={busy || data.close?.isLocked} onClick={refreshPayroll}>Yeniden Hesapla</button>
            
            <button className="btn" disabled={busy || data.close?.isLocked} onClick={() => openPayroll()}>Seçili Son Kontrol</button>
          </div>
          <div className="group payroll-output-actions">
            <button className="btn orange" disabled={busy || !payrollRows.length} onClick={printMonthlyControlReport}>Aylık Kontrol</button>
            <button className="btn" disabled={busy || !balanced} onClick={openBulkPayment}>Banka / Toplu</button>
            <button className="btn" disabled={busy || !balanced} onClick={printPayrollReport}>Bordro PDF</button>
            <button className="btn" disabled={busy || !balanced} onClick={printPaymentSlips}>10’lu Fiş</button>
            <button className="btn" disabled={busy} onClick={() => setModal("fis")}>Tek Kişi Fiş</button>
            <button className="btn" disabled={busy || !balanced} onClick={exportPayroll}>Excel</button>
          </div>
          <button
            className={`btn payroll-lock-toggle ${data.close?.isLocked ? "primary" : "red"}`}
            disabled={busy}
            onClick={() => runClose(data.close?.isLocked ? "UNLOCK" : "LOCK")}
          >{data.close?.isLocked ? "Kilidi Aç" : "Ayı Kilitle"}</button>
        </div>
        {data.close?.isLocked
          ? <div className="warnline warn"><b>AY KİLİTLİ.</b> Düzenleme kapalıdır; PDF, fiş ve Excel çıktıları alınabilir. Değişiklik için <b>Kilidi Aç</b>.</div>
          : <div className={`warnline ${balanced ? "ok" : "warn"}`}>{balanced ? "AY AÇIK · Bordro düzenlenebilir. PDF / fiş / Excel yalnız çıktı alır; ayı kilitlemez ve ödeme durumunu değiştirmez." : "AY AÇIK · Düzenleme serbest; ancak Banka + Elden = Net dengesi kurulmadan final çıktı alınamaz."}</div>}
        <div className="card">
          <div className="ch"><div><b>Çıktı Öncesi Son Bordro</b><span>Personel Kartı kalıcıdır; bu tablo seçili ayın bordro sonucudur. Mesai / Avans / Kesinti kendi tarihli kaynağından gelir. Kalıcı ücret planı yalnız ayrı düğmeyle değiştirilir.</span></div></div>
          <div className="tw payroll-screen-table-wrap"><table className="payroll-screen-table"><thead><tr>
            <th className="check-col"><input type="checkbox" checked={filteredPayrollRows.length>0&&filteredPayrollRows.every((row)=>selectedPayrollIds.includes(row.employee.id))} onChange={(event)=>setSelectedPayrollIds(event.target.checked?[...new Set([...selectedPayrollIds,...filteredPayrollRows.map((row)=>row.employee.id)])]:selectedPayrollIds.filter((id)=>!filteredPayrollRows.some((row)=>row.employee.id===id)))} /></th>
            <th className="person-col">Personel</th>
            <th className="official-col">Resmi Bordro</th>
            <th className="summary-col">Hak Ediş</th>
            <th className="summary-col">Kesintiler</th>
            <th className="payment-col">Ödeme</th>
            <th className="status-col">Durum</th>
            <th className="action-col">İşlem</th>
          </tr></thead><tbody>
            {filteredPayrollRows.map((row) => <tr key={row.employee.id} className={sgkRosterTone(row.employee)} title="Çift tık: gerçek kaynakları düzenle" onDoubleClick={() => openPayroll(row)}>
              <td className="check-col"><input type="checkbox" checked={selectedPayrollIds.includes(row.employee.id)} onChange={(event)=>setSelectedPayrollIds((old)=>event.target.checked?[...new Set([...old,row.employee.id])]:old.filter((id)=>id!==row.employee.id))} /></td>
              <td className="person-col"><span className="person">{row.employee.fullName}</span><span className="code">{row.employee.code || "-"} · {row.employee.department || "Bölüm yok"}</span><span className="employment-dates">Giriş: {employeeHireDate(row.employee) || "-"} · Çıkış: {employeeExitDate(row.employee) || "-"}</span></td>
              <td className="official-col"><div className="payroll-cell-stack"><span><em>SGK Gün</em><b>{num(row.employee.sgkDays)||"-"}</b></span><span><em>Resmi Net</em><b>{num(row.employee.sgkNet)>0?money(row.employee.sgkNet):"-"}</b></span></div></td>
              <td className="summary-col"><div className="payroll-cell-stack"><span><em>Maaş</em><b>{money(row.salary)}</b></span><span><em>Yol</em><b>{money(row.road)}</b></span><span><em>EK Ödeme</em><b>{money(row.extra)}</b></span><span><em>Mesai</em><b>{money(row.overtime)}</b></span><span className="cell-total"><em>Hak Ediş</em><b>{money(row.hakedis)}</b></span></div></td>
              <td className="summary-col"><div className="payroll-cell-stack"><span><em>Avans</em><b>{money(row.advance)}</b></span><span><em>Kesinti</em><b>{money(row.deduction)}</b></span><span><em>İcra/Haciz</em><b>{money(row.garnishment)}</b></span></div></td>
              <td className="payment-col"><div className="payroll-cell-stack"><span><em>Banka</em><b>{money(row.bank)}</b></span><span><em>Elden</em><b>{money(row.cash)}</b></span><span className="cell-total net"><em>Net Ödenecek</em><b>{money(row.net)}</b></span></div></td>
              <td className="status-col"><span className={`badge ${num(row.employee.sgkNet)>0?"blue":"orange"}`}>{num(row.employee.sgkNet)>0?"Bordro":"Plan"}</span><span className={`badge ${data.close?.isLocked?"red":row.diff===0&&payrollPresentation(row).reconciled&&!row.saved?.paymentReviewRequired?"green":"red"}`}>{data.close?.isLocked?"Kilitli":row.saved?.paymentReviewRequired?"Kanal kontrolü":row.diff===0&&payrollPresentation(row).reconciled?"Hazır":"Hesap farkı"}</span>{row.saved?.paymentSource === "MONTH_OVERRIDE" ? <span className="badge blue">Bu Aya Özel</span> : null}{channelConflicts.some(item => item.employee.id === row.employee.id) ? <span className="badge orange">Kanal farkı</span> : null}{row.sourceChangedSinceSave ? <span className="badge orange">Kaynak değişti</span> : null}</td>
              <td className="action-col">
                <details className="payroll-row-actions">
                  <summary>İşlemler</summary>
                  <div className="payroll-row-menu">
                    <button className="btn primary" disabled={busy || data.close?.isLocked || row.paidLocked} onClick={()=>openPayroll(row)}>Son Kontrol / Düzenle</button>
                    <button className="btn" onClick={()=>{setSelectedId(row.employee.id);setSearch(row.employee.code || row.employee.fullName);go("hareket");}}>Kaynak Hareketleri / Log</button>
                    <button className="btn" onClick={()=>{setModalDraft({employeeId:row.employee.id});setModal("personelMaasAciklama");}}>Personele Göster</button>
                    <button className="btn" onClick={()=>{setSelectedId(row.employee.id);setModal("fis");}}>Fiş</button>
                  </div>
                </details>
              </td>
            </tr>)}
            <EmptyRow show={!filteredPayrollRows.length} colSpan={8} text="Filtreye uygun bordro personeli bulunamadı." />
          </tbody>{filteredPayrollRows.length ? <tfoot><tr className="payroll-screen-total"><td></td><td><b>GENEL TOPLAM · {filteredPayrollRows.length} kişi</b></td><td><div className="payroll-cell-stack"><span><em>SGK Gün</em><b>{filteredPayrollRows.reduce((sum,row)=>sum+num(row.employee.sgkDays),0)}</b></span><span><em>Resmi Net</em><b>{money(filteredPayrollRows.reduce((sum,row)=>sum+num(row.employee.sgkNet),0))}</b></span></div></td><td><div className="payroll-cell-stack"><span><em>Maaş</em><b>{money(filteredPayrollRows.reduce((sum,row)=>sum+num(row.salary),0))}</b></span><span><em>Yol</em><b>{money(filteredPayrollRows.reduce((sum,row)=>sum+num(row.road),0))}</b></span><span><em>EK Ödeme</em><b>{money(filteredPayrollRows.reduce((sum,row)=>sum+num(row.extra),0))}</b></span><span><em>Mesai</em><b>{money(filteredPayrollRows.reduce((sum,row)=>sum+num(row.overtime),0))}</b></span><span className="cell-total"><em>Hak Ediş</em><b>{money(filteredPayrollRows.reduce((sum,row)=>sum+num(row.hakedis),0))}</b></span></div></td><td><div className="payroll-cell-stack"><span><em>Avans</em><b>{money(filteredPayrollRows.reduce((sum,row)=>sum+num(row.advance),0))}</b></span><span><em>Kesinti</em><b>{money(filteredPayrollRows.reduce((sum,row)=>sum+num(row.deduction),0))}</b></span><span><em>İcra/Haciz</em><b>{money(filteredPayrollRows.reduce((sum,row)=>sum+num(row.garnishment),0))}</b></span></div></td><td><div className="payroll-cell-stack"><span><em>Banka</em><b>{money(filteredPayrollRows.reduce((sum,row)=>sum+num(row.bank),0))}</b></span><span><em>Elden</em><b>{money(filteredPayrollRows.reduce((sum,row)=>sum+num(row.cash),0))}</b></span><span className="cell-total net"><em>Net Ödenecek</em><b>{money(filteredPayrollRows.reduce((sum,row)=>sum+num(row.net),0))}</b></span></div></td><td><span className="badge blue">Kontrol</span></td><td>-</td></tr></tfoot> : null}</table></div>
        </div>
        <LogTable title="Bordro Islem Loglari" rows={scopedLogs} onEdit={editFromLog} />
      </section>
    );
  }

/* Presentation only. Period, permissions, data and mutations belong to the canonical controller. */
export default function IkMonthlyMovementsView({ EmptyRow, LogTable, data, deleteFinance, editFromLog, employees, exportRowsToExcelFile, filteredMovements, filters, money, normalizeFinanceType, num, openFinance, overtimeTypeLabel, period, scopedLogs, summary, summaryBox, upper }) {
    return (
      <section>
        <div className="page-head"><div><h1>Mesai ve Mali Hareketler</h1><p>Seçili aya ait tüm bordro hareketlerini tek ekrandan yönetin. Toplu avans yalnız bu ekrandan kaydedilir.</p></div></div>
        {filters({ third: "Personel ara", fourth: "Tip", fifth: "Bordro etkisi" })}
        <div className="workbar"><div className="group"><button className="btn primary" onClick={() => openFinance("Mesai")}>Mesai Ekle</button><button className="btn orange" onClick={() => openFinance("Avans")}>Avans Ekle</button><button className="btn green" onClick={() => openFinance("Toplu avans")}>Toplu Avans</button><button className="btn red" onClick={() => openFinance("Ozel kesinti")}>Kesinti Ekle</button></div><button className="btn" onClick={() => exportRowsToExcelFile(`ik-hareket-${period}.xlsx`, filteredMovements.map((item) => {
          const employee = employees.find((row) => row.id === item.employeeId);
          return { tarih: item.date || item.adjustmentDate || "", personelKodu: employee?.code || "", personel: employee?.fullName || item.fullName || "", tip: item.type, saatGun: item.hourOrDay || item.quantity || "", tutar: num(item.amount), odemeSekli: item.paymentMethod || "", bordroEtkisi: item.payrollEffect || "Bordroya yansir", aciklama: item.note || item.description || "" };
        }))}>Excel İndir</button></div>
        <div className="sumgrid short">{summaryBox("Personel", employees.length)}{summaryBox("Mesai toplamı", money(summary.overtime))}{summaryBox("Avans toplamı", money(summary.advance), "orange")}{summaryBox("Özel kesinti", money(summary.deduction), "red")}{summaryBox("İcra / Haciz", money(summary.garnishment), summary.garnishment ? "orange" : "")}</div>
        <div className="card"><div className="ch"><div><b>Hareketler</b><span>Bu liste hareket kaynağıdır; bordro sonucu Bordro & Ödeme ekranında kesinleşir.</span></div></div><div className="tw"><table><thead><tr><th>Tarih</th><th>Personel</th><th>Tip</th><th>Saat/Gun</th><th>Tutar</th><th>Odeme Sekli</th><th>Bordro Etkisi</th><th>Aciklama</th><th>Durum</th><th>Islem</th></tr></thead><tbody>{filteredMovements.map((item) => {
          const employee = employees.find((row) => row.id === item.employeeId);
          const finalCorrection = upper(item.note).includes("SON BORDRO KONTROL");
          const displayType = normalizeFinanceType(item.type || item.adjustmentType);
          return <tr key={item.id || `${item.employeeId}-${item.date}-${item.type}`}><td>{item.date || item.adjustmentDate || "-"}</td><td><span className="person">{employee?.fullName || item.fullName || "-"}</span><span className="code">{employee?.code || "-"}</span></td><td>{displayType === "Ozel kesinti" ? "Özel Kesinti" : displayType}{displayType === "Mesai" ? <span className="code">{overtimeTypeLabel(item.overtimeMultiplier || (upper(item.note).includes("X2") ? 2 : 1.5))}</span> : null}</td><td>{item.hourOrDay || item.quantity || "-"}</td><td className="money">{money(item.amount)}</td><td>{item.paymentMethod || "-"}</td><td>{item.payrollEffect || "Bordroya yansir"}</td><td>{item.note || item.description || "-"}</td><td><span className="badge green">Kaynak kayıt</span>{finalCorrection ? <span className="badge blue">Eski bordro düzeltmesi</span> : null}</td><td><button className="btn" disabled={data.close?.isLocked} onClick={() => openFinance(displayType, item)}>Düzenle</button> <button className="btn red" disabled={data.close?.isLocked} onClick={() => deleteFinance(item)}>Sil</button></td></tr>;
        })}<EmptyRow show={!filteredMovements.length} colSpan={10} text="Seçili filtrelerde hareket kaydı yok." /></tbody></table></div></div>
        <LogTable title="Hareket Loglari" rows={scopedLogs} onEdit={editFromLog} />
      </section>
    );
  }

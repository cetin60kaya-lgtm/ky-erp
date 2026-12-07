/* Presentation only. Period, permissions, data and mutations belong to the canonical controller. */
export default function IkMonthlyPersonnelView({ EmployeePaymentExplanation, EmptyRow, LogTable, MONTHS, busy, data, docsFor, editFromLog, employeeExitDate, employeeHireDate, employeeLeave, employmentPeriodLabel, employmentPeriodTone, filteredMasterEmployees, filters, financeKey, go, leaveCenter, leavePlanStatusLabel, masterEmployees, money, month, movements, num, openDocument, openLeave, openLeaveProof, openNewPerson, openPayroll, openPerson, paymentLabel, payrollCompensation, payrollReady, payrollRows, period, periodMovements, periodName, rawMasterEmployees, safeList, scopedLogs, selectedId, setModal, setModalDraft, setSelectedId, sgkDaySourceLabel, sgkLabel, sgkRosterTone, upper, year }) {
    const profile = filteredMasterEmployees.find((item) => item.id === selectedId) || filteredMasterEmployees[0] || null;
    const profileLeave = profile ? employeeLeave(profile) : { annual: 0, balance: 0, right: 0 };
    const profileDocs = profile ? docsFor(profile) : [];
    const profileLeavePlans = profile
      ? safeList(leaveCenter.plans).filter((item) => item.employeeId === profile.id && upper(item.status) !== "CANCELLED").sort((a, b) => String(b.startDate || "").localeCompare(String(a.startDate || "")))
      : [];
    const profileLeaveYears = Object.values(profileLeavePlans.reduce((acc, item) => {
      const leaveYear = String(item.startDate || item.endDate || "").slice(0, 4) || "Tarihsiz";
      if (!acc[leaveYear]) acc[leaveYear] = { year: leaveYear, used: 0, records: 0 };
      acc[leaveYear].records += 1;
      if (financeKey(item.recordType).includes("YILLIK") && (item.legacy || ["APPROVED","TAKEN"].includes(upper(item.status)))) acc[leaveYear].used += num(item.countedDays);
      return acc;
    }, {})).sort((a, b) => String(b.year).localeCompare(String(a.year)));
    const initials = (employee) => String(employee?.fullName || "?").trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toLocaleUpperCase("tr-TR");
    return (
      <section>
        <div className="page-head">
          <div><h1>Personel Kartları</h1><p>Özlük, SGK, ücret planı, izin ve evrak durumunu tek personel profili üzerinden yönetin.</p></div>
          <div className="group"><button className="btn primary" disabled={data.close?.isLocked} onClick={openNewPerson}>Yeni Personel</button></div>
        </div>
        {filters({ third: "Personel ara", fourth: "Durum", fifth: "SGK" })}

        <div className="ik-pro-personnel-layout ik-shared-person-workspace">
          <aside className="ik-pro-roster card">
            <div className="ch"><div><b>İK Ana Personel Kadrosu</b><span>{filteredMasterEmployees.length} / {masterEmployees.length} HKN kayıt · durum {MONTHS[month - 1]} {year} işe giriş/çıkış tarihine göre hesaplanır</span></div></div>
            <div className="ik-pro-roster-scroll" aria-label="Tüm personel kayıtları">
              {filteredMasterEmployees.map((employee) => {
                const leave = employeeLeave(employee);
                const isActive = employee.id === profile?.id;
                const periodLabel = employmentPeriodLabel(employee, period);
                const periodTone = employmentPeriodTone(employee, period);
                return (
                  <button type="button" key={employee.id} className={`ik-pro-roster-item ${isActive ? "active" : ""} ${sgkRosterTone(employee)}`} title="Tek tık: seç · Çift tık: düzenle" onClick={() => setSelectedId(employee.id)} onDoubleClick={() => openPerson(employee)}>
                    <span className="ik-pro-avatar">{initials(employee)}</span>
                    <span className="ik-pro-roster-copy">
                      <b>{employee.fullName}</b>
                      <small>{employee.department || employee.title || "Bölüm belirtilmemiş"} · {employee.code || "Kod yok"}</small>
                    </span>
                    <span className="ik-pro-roster-meta">
                      <i className={periodTone === "green" ? "success" : periodTone === "orange" ? "warning" : "danger"}>{periodLabel}</i>
                      <small>{sgkLabel(employee)} · {leave.source === "LEAVE_CENTER" ? leave.balance + " gün izin" : "İzin kontrol gerekli"}</small>
                    </span>
                  </button>
                );
              })}
              {!filteredMasterEmployees.length && <div className="ik-pro-empty">Filtreye uygun HKN personeli bulunamadı.</div>}
            </div>
            {profile && <div className="ik-roster-footer"><span>{filteredMasterEmployees.length} / {masterEmployees.length} kayıt</span><button type="button" className="btn" onClick={() => document.getElementById("ik-person-profile")?.scrollIntoView({block:"start"})}>Seçili Kartı Göster</button></div>}
          </aside>

          <div className="ik-pro-profile card" id="ik-person-profile" tabIndex={-1}>
            {profile ? <>
              <div className="ik-pro-profile-head">
                <span className="ik-pro-avatar large">{initials(profile)}</span>
                <div>
                  <div className="ik-pro-profile-name"><h2>{profile.fullName}</h2><span className={`badge ${employmentPeriodTone(profile, period)}`}>{employmentPeriodLabel(profile, period)}</span></div>
                  <p>{profile.title || "Unvan belirtilmemiş"} · {profile.department || "Bölüm belirtilmemiş"} · {profile.code || "Personel kodu yok"}</p>
                </div>
                <div className="ik-pro-profile-actions">
                  <button className="btn primary" onClick={() => openPerson(profile)}>Kartı Düzenle</button>
                  <button className="btn" onClick={() => openDocument(profile)}>Evrak</button>
                </div>
              </div>

              <div className="ik-person-switch"><label>Personel değiştir<select aria-label="Personel değiştir" value={profile.id} onChange={event => setSelectedId(event.target.value)}>{filteredMasterEmployees.map(item => <option key={item.id} value={item.id}>{item.fullName} · {item.code}</option>)}</select></label><span>{filteredMasterEmployees.findIndex(item => item.id === profile.id) + 1} / {filteredMasterEmployees.length}</span></div>
              <div className="ik-pro-profile-grid">
                <div><span>SGK</span><b>{sgkLabel(profile)}</b><small>{profile.sgkFollow === false ? "SGK dışı" : profile.sgkDays !== null && profile.sgkDays !== undefined ? `${num(profile.sgkDays)} gün · ${sgkDaySourceLabel(profile.sgkDaySource)}` : profile.suggestedSgkDays !== null && profile.suggestedSgkDays !== undefined ? `Öneri: ${profile.suggestedSgkDays} gün` : "Gün bilgisi bekleniyor"}</small></div>
                <div><span>İşe Giriş</span><b>{employeeHireDate(profile) || "Eksik"}</b><small>{employeeExitDate(profile) ? `Çıkış: ${employeeExitDate(profile)}` : "Aktif çalışma"}</small></div>
                <div><span>Ödeme Tipi</span><b>{paymentLabel(profile)}</b><small>Kalıcı ücret planı</small></div>
                <div><span>Yıllık İzin</span><b>{profileLeave.source === "LEAVE_CENTER" ? profileLeave.balance + " gün" : "Kontrol gerekli"}</b><small>{profileLeave.source === "LEAVE_CENTER" ? profileLeave.annual + " gün kullanılmış" : "İzin merkezi bağlantısı bekleniyor"}</small></div>
                <div><span>Evrak</span><b>{profileDocs.length} belge</b><small>{profileDocs.length ? "Bağlı evrak var" : "Evrak kontrolü gerekli"}</small></div>
                <div><span>Kart No</span><b>{profile.cardNo || "—"}</b><small>{profile.phone || "Telefon yok"}</small></div>
              </div>

              {(() => {
                const actual = payrollReady ? payrollRows.find((row) => row.employee.id === profile.id) : null;
                return <><EmployeePaymentExplanation row={actual} periodName={MONTHS[month-1] + " " + year} movements={periodMovements} onExplain={() => {setModalDraft({employeeId:profile.id});setModal("personelMaasAciklama");}} onReview={() => openPayroll(actual)} />
                  {actual && (<div className="ik-payment-source-note">{!actual.paidLocked && paymentLabel(actual.employee) !== paymentLabel(profile) && <div className="warnline warn"><b>Geçmiş dönem ve güncel kart farklı:</b> {MONTHS[month-1]} {year} döneminin geçerli ödeme planı {paymentLabel(actual.employee)}, güncel kart {paymentLabel(profile)}. Geçmiş dönem otomatik değiştirilmez. <button className="btn" disabled={busy} onClick={() => openPayroll(actual)}>Dönemi Kontrol Et</button></div>}Ödeme kaynağı: {actual.paidLocked ? "Kilitli / ödenmiş kayıt" : actual.saved?.paymentSource === "MONTH_OVERRIDE" ? "Bu aya özel kayıt" : "Dönemsel personel planı"} · {actual.paidLocked ? "Geçmiş kayıt korunur" : `Dönemsel: ${paymentLabel(actual.employee)} · Güncel kart: ${paymentLabel(profile)}`}{!actual.paidLocked && (actual.saved?.paymentReviewRequired || (actual.saved?.paymentSource === "MONTH_OVERRIDE" && paymentLabel(actual.employee) !== paymentLabel({paymentType:actual.saved.paymentType}))) && <div className="warnline warn">Eski aylık kayıt ile dönemsel ödeme planı farklı; Son Kontrol gerekli. <button className="btn" onClick={() => openPayroll(actual)}>Aylık ödeme kontrolü</button></div>}</div>)}
                </>;
              })()}

              <div className="ik-master-plan-heading"><b>Kalıcı ücret ve ödeme planı</b><small>Seçili aydan bağımsız ana kayıt</small></div>
              <div className="ik-pro-finance-snapshot">
                <div><span>Ana Maaş</span><b>{money(profile.effectiveBaseSalary ?? payrollCompensation(profile, rawMasterEmployees).salary)}</b></div>
                <div><span>Yol</span><b>{money(profile.roadAllowance)}</b></div>
                <div><span>EK</span><b>{money(profile.effectiveExtra ?? payrollCompensation(profile, rawMasterEmployees).extra)}</b></div>
                <div><span>Banka</span><b>{money(profile.bankAmount)}</b></div>
                <div><span>Elden</span><b>{money(profile.cashAmount)}</b></div>
                <div><span>Sabit Hakediş</span><b>{money(profile.fixedEntitlement ?? (num(profile.bankAmount)+num(profile.cashAmount)))}</b></div>
              </div>


              <div className="ik-pro-profile-toolbar">
                <button className="btn" onClick={() => openPerson(profile)}>Ücret Planı</button>
                <button className="btn" onClick={() => openLeave("yillik", "", profile)}>İzin Gir</button>
                <button className="btn" onClick={() => { setSelectedId(profile.id); go("hareket"); }}>Mesai / Avans</button>
                <button className="btn green" onClick={() => { setSelectedId(profile.id); go("bordro"); }}>Bordroya Git</button>
              </div>

              <details className="ik-pro-leave-ledger" open>
                <summary>Yıllık İzin Hakediş / Kullanım Sicili <span>Personele gösterilecek geçmiş yıl ve tarih kanıtı</span></summary>
                <div className="ik-pro-leave-balance">
                  <div><span>Hakediş</span><b>{num(profile.annualLeaveEntitlement)} gün</b></div>
                  <div><span>Devreden</span><b>{num(profile.annualLeaveCarryover)} gün</b></div>
                  <div><span>Toplam Hak</span><b>{profileLeave.right} gün</b></div>
                  <div><span>Kullanılan</span><b>{profileLeave.source === "LEAVE_CENTER" ? profileLeave.annual + " gün" : "—"}</b></div>
                  <div><span>Kalan</span><b>{profileLeave.source === "LEAVE_CENTER" ? profileLeave.balance + " gün" : "Kontrol gerekli"}</b></div>
                </div>
                <div className="ik-pro-leave-years">
                  {profileLeaveYears.map((item) => <div key={item.year}><span>{item.year}</span><b>{item.used} gün yıllık izin</b><small>{item.records} izin kaydı</small></div>)}
                  {!profileLeaveYears.length ? <div className="empty"><span>Geçmiş</span><b>Kayıt yok</b><small>İzin kullanımı bulunamadı.</small></div> : null}
                </div>
                <div className="tw ik-pro-leave-records"><table><thead><tr><th>Tarih Aralığı</th><th>Tür</th><th>Ücret</th><th>İzinden Düşen</th><th>İşe Dönüş</th><th>Durum</th><th>Açıklama</th><th>Kanıt</th></tr></thead><tbody>
                  {profileLeavePlans.map((item) => <tr key={item.id}><td><b>{item.startDate || "-"}</b><span className="code">→ {item.endDate || item.lastLeaveDate || "-"}</span></td><td>{item.recordType || "-"}</td><td>{item.effectType || "Ücretli"}</td><td>{num(item.countedDays)} gün</td><td>{item.returnDate || "-"}</td><td><span className="badge blue">{leavePlanStatusLabel(item.status)}</span></td><td>{item.note || "-"}</td><td><button className="btn" onClick={() => openLeaveProof(item)}>Gün Dökümü</button></td></tr>)}
                  <EmptyRow show={!profileLeavePlans.length} colSpan={8} text="Bu personel için izin sicili kaydı bulunamadı." />
                </tbody></table></div>
              </details>
            </> : <div className="ik-pro-empty profile">Görüntülenecek personel seçin.</div>}
          </div>
        </div>

        <details className="ik-pro-detail-table card">
          <summary>Detay Personel Tablosunu Aç <span>Tüm kolonlar ve teknik kontrol görünümü</span></summary>
          <div className="tw"><table><thead><tr><th>Personel</th><th>Kod / Kart No</th><th>İşe Giriş</th><th>İşten Çıkış</th><th>SGK</th><th>Ödeme</th><th>Maaş</th><th>Yol</th><th>EK</th><th>Banka Plan</th><th>Elden Plan</th><th>Kalan İzin</th><th>Evrak</th><th>Durum</th><th>İşlem</th></tr></thead><tbody>{filteredMasterEmployees.map((employee) => {
            const leave = employeeLeave(employee);
            const docCount = docsFor(employee).length;
            return <tr key={employee.id} title="Tek tık: seç · Çift tık: düzenle" onClick={() => setSelectedId(employee.id)} onDoubleClick={() => openPerson(employee)}><td><span className="person">{employee.fullName}</span><span className="code">{employee.department || "-"}</span></td><td>{employee.code || "-"} / {employee.cardNo || "-"}</td><td><b>{employeeHireDate(employee) || "-"}</b></td><td><b>{employeeExitDate(employee) || "-"}</b></td><td>{sgkLabel(employee)}</td><td>{paymentLabel(employee)}</td><td className="money">{money(employee.effectiveBaseSalary ?? payrollCompensation(employee, rawMasterEmployees).salary)}</td><td className="money">{money(employee.roadAllowance)}</td><td className="money">{money(employee.effectiveExtra ?? payrollCompensation(employee, rawMasterEmployees).extra)}</td><td className="money">{money(employee.bankAmount)}</td><td className="money">{money(employee.cashAmount)}</td><td><span className={`badge ${leave.balance < 0 ? "red" : "green"}`}>{leave.balance}</span></td><td><span className={`badge ${docCount ? "green" : "orange"}`}>{docCount ? "Var" : "Eksik"}</span></td><td><span className={`badge ${employmentPeriodTone(employee, period)}`}>{employmentPeriodLabel(employee, period)}</span></td><td><button className="btn" onClick={(event) => { event.stopPropagation(); openPerson(employee); }}>Düzenle</button> <button className="btn" onClick={(event) => { event.stopPropagation(); openDocument(employee); }}>Evrak</button></td></tr>;
          })}<EmptyRow show={!filteredMasterEmployees.length} colSpan={15} text="Personel bulunamadı." /></tbody></table></div>
        </details>

        <LogTable title="Personel İşlem Logları" rows={scopedLogs} onEdit={editFromLog} />
      </section>
    );
  }

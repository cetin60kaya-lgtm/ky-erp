/* Presentation only. Period, permissions, data and mutations belong to the canonical controller. */
export default function IkMonthlyLeaveView({ EmptyRow, LogTable, MONTHS, addDateDays, busy, cancelLeave, durationLabel, editFromLog, editLeavePlan, employeeHireDate, exportRowsToExcelFile, filters, financeKey, istanbulDateKey, leaveCashDraft, leaveCenter, leaveCenterWarning, leaveDeskTab, leaveDetailPlanId, leavePlanStatusLabel, leaveProfileDraft, leaveRoster, leaveSelected, load, masterLeaves, money, num, openLeave, policyDraft, printLeaveForm, quickLeaveDraft, quickLeavePreview, runQuickLeavePreview, safeList, saveLeaveCashRequest, saveLeavePolicy, saveLeaveProfile, saveQuickLeave, scopedLogs, setLeaveCashDraft, setLeaveDeskTab, setLeaveDetailPlanId, setLeaveProfileDraft, setModal, setPolicyDraft, setQuickLeaveDraft, setQuickLeavePreview, setSelectedId, sgkLabel, sgkRosterTone, updateLeaveCashRequestStatus, upper, year }) {
    const today = istanbulDateKey();
    const plans = safeList(leaveCenter.plans).filter((item) => item.status !== "CANCELLED");
    const currentIds = new Set(leaveRoster.map(item => item.id));
    const currentPlans = plans.filter((item) => currentIds.has(item.employeeId) && item.startDate <= today && item.endDate >= today);
    const person = leaveSelected;
    const personPlans = person
      ? plans.filter((item) => item.employeeId === person.id).sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)))
      : [];
    const personCashRequests = person
      ? safeList(leaveCenter.cashRequests).filter((item) => item.employeeId === person.id)
      : [];
    const waitingApprovals = plans.filter((item) => currentIds.has(item.employeeId) && item.status === "PLANNED");
    const deficitPeople = safeList(leaveCenter.employees).filter((item) => currentIds.has(item.id) && num(item.balance) < 0);
    const missingBirthDates = safeList(leaveCenter.employees).filter((item) => currentIds.has(item.id) && !item.birthDate);
    const selectedPlan = personPlans.find((item) => item.id === leaveDetailPlanId) || personPlans[0] || null;
    const personOtherLeaves = person
      ? masterLeaves.filter((item) => item.employeeId === person.id && !financeKey(item.recordType || item.type).includes("YILLIK"))
      : [];
    const departmentPlans = person
      ? plans.filter((item) => currentIds.has(item.employeeId) && item.employeeId !== person.id && item.department && item.department === person.department && item.endDate >= today)
      : [];
    const personConflicts = person
      ? safeList(leaveCenter.conflicts).filter((item) => safeList(item.people).includes(person.fullName))
      : [];
    const annualHistory = personPlans.filter((item) => item.legacy || ["APPROVED", "TAKEN"].includes(upper(item.status))).reduce((map, item) => {
      const historyYear = String(item.startDate || "").slice(0, 4) || "Tarihsiz";
      const current = map.get(historyYear) || { year: historyYear, records: 0, days: 0 };
      current.records += 1;
      current.days += num(item.countedDays);
      map.set(historyYear, current);
      return map;
    }, new Map());
    const annualHistoryRows = [...annualHistory.values()].sort((a, b) => String(b.year).localeCompare(String(a.year)));
    const initials = (value) => String(value || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toLocaleUpperCase("tr-TR");
    const cashStatusLabel = (value) => upper(value) === "REVIEWED" ? "İncelendi" : upper(value) === "DECLINED" ? "Reddedildi" : upper(value) === "CLOSED" ? "Kapandı" : "Talep";
    const selectedYearPlans = personPlans.filter((item) => item.startDate?.startsWith(String(year)) || item.endDate?.startsWith(String(year)));
    const exportPlans = person ? personPlans : plans;

    return (
      <section className="ik-leave-center-v3">
        <div className="page-head ik-leave-page-head">
          <div>
            <h1>İzin Yönetimi</h1>
            <p>Personel bazlı hakediş, bakiye, hızlı izin, sicil, takvim ve izin ücreti işlemleri.</p>
          </div>
          <div className="group">
            <span className="badge blue">{waitingApprovals.length} onay bekleyen</span>
            <span className={deficitPeople.length ? "badge orange" : "badge green"}>{deficitPeople.length} eksi bakiyeli</span>
            <span className="badge green">{currentPlans.length} bugün izinli</span>
            <span className={safeList(leaveCenter.conflicts).length ? "badge orange" : "badge green"}>{safeList(leaveCenter.conflicts).length} çakışma</span>
          </div>
        </div>

        {leaveCenterWarning && <div className="warnline warn" role="alert"><b>İzin verisi doğrulanamadı.</b> {leaveCenterWarning}<button type="button" className="btn" onClick={() => load({ force: true })}>Yeniden Dene</button></div>}
        <div className="ik-leave-filterbar">
          {filters({ third: "Personel ara", fourth: "Durum", fifth: "SGK" })}
        </div>

        <div className="ik-leave-workspace ik-shared-person-workspace">
          <aside className="card ik-leave-roster">
            <div className="ik-leave-roster-head">
              <div><b>Personeller</b><span>{leaveRoster.length} kayıt · kalan izin hızlı görünüm</span></div>
              <span className="badge blue">{year}</span>
            </div>
            <div className="ik-leave-roster-list" aria-label="Tüm izin personelleri">
              {leaveRoster.map((employee) => {
                const isActive = employee.id === person?.id;
                const activeLeave = currentPlans.some((plan) => plan.employeeId === employee.id);
                return (
                  <button type="button" key={employee.id} className={`ik-leave-roster-row ${isActive ? "active" : ""} ${sgkRosterTone(employee)}`} disabled={busy} onClick={() => setSelectedId(employee.id)}>
                    <span className="ik-pro-avatar">{initials(employee.fullName)}</span>
                    <span className="copy"><b>{employee.fullName}</b><small>{employee.code || "-"} · {employee.department || "Bölüm yok"} · {sgkLabel(employee)}</small></span>
                    <span className={num(employee.balance) < 0 ? "balance danger" : "balance"}><b>{leaveCenterWarning ? "Kontrol gerekli" : num(employee.balance) + " gün"}</b><small>{activeLeave ? "Şu an izinde" : num(employee.projectedBalance) !== num(employee.balance) ? "Plan sonrası " + num(employee.projectedBalance) : "Kalan"}</small></span>
                  </button>
                );
              })}
              {!leaveRoster.length && <div className="empty-panel">Filtreye uygun personel yok.</div>}
            </div>
            {person && <div className="ik-roster-footer"><span>{leaveRoster.length} kayıt</span><button type="button" className="btn" onClick={() => document.getElementById("ik-leave-profile")?.scrollIntoView({block:"start"})}>Seçili İzin Dosyası</button></div>}
          </aside>

          <main className="ik-leave-person-file" id="ik-leave-profile" tabIndex={-1}>
            {!person ? <div className="card empty-panel">İzin dosyasını açmak için soldan personel seçin.</div> : <>
              <div className="ik-leave-person-hero">
                <div className="ik-leave-person-id">
                  <span className="ik-pro-avatar large">{initials(person.fullName)}</span>
                  <div><span className="eyebrow">PERSONEL İZİN DOSYASI</span><h2>{person.fullName}</h2><p>{person.code || "-"} · {person.department || "-"} · {person.title || "Unvan yok"}</p></div>
                </div>
                <div className="ik-leave-hero-actions">
                  <button className="btn primary" disabled={busy || Boolean(leaveCenterWarning)} onClick={() => { setLeaveDeskTab("overview"); setQuickLeavePreview(null); }}>Hızlı İzin</button>
                  <button className="btn green" disabled={Boolean(leaveCenterWarning)} onClick={() => { setSelectedId(person.id); setModal("izinFis"); }}>A5 İzin Formu</button>
                  <button className="btn" disabled={Boolean(leaveCenterWarning)} onClick={() => exportRowsToExcelFile("izin-sicili-" + (person.code || person.id) + "-" + year + ".xlsx", exportPlans.map((item) => ({ personel: item.fullName, personelNo: item.code, izinTuru: item.recordType, cikis: item.startDate, sonIzinGunu: item.endDate, iseDonus: item.returnDate, sayilanGun: item.countedDays, haricGun: safeList(item.excludedDates).length, durum: leavePlanStatusLabel(item.status), not: item.note || "" })))}>Sicil Excel</button>
                </div>
              </div>

              <div className="ik-person-switch"><label>Personel değiştir<select aria-label="İzin personeli değiştir" disabled={busy} value={person.id} onChange={event => setSelectedId(event.target.value)}>{leaveRoster.map(item => <option key={item.id} value={item.id}>{item.fullName} · {item.code}</option>)}</select></label><span>{leaveRoster.findIndex(item => item.id === person.id) + 1} / {leaveRoster.length}</span></div>
              {leaveCenterWarning ? <div className="warnline warn">İzin hakedişi ve bakiye doğrulanana kadar sayısal özet gösterilmez.</div> : <><div className="ik-leave-kpi-grid">
                <div><span>Hakediş / Kanuni Hak</span><b>{num(person.effectiveEntitlement)} / {num(person.statutoryEntitlement)} gün</b><small>{person.leaveEligible ? "Kayıtlı hak ve kıdeme/yaşa göre asgari" : "1 yıl dolmadı"}</small></div>
                <div><span>Devreden</span><b>{num(person.annualCarryover)} gün</b><small>Önceki dönem</small></div>
                <div><span>Kullanılan / Onaylı</span><b>{num(person.usedDays)} gün</b><small>{person.entitlementYear || year} yılı · Tüm geçmiş: {num(person.usedDaysAllTime)}</small></div>
                <div><span>Planlanan</span><b>{num(person.plannedDays)} gün</b><small>Henüz kesinleşmeyen</small></div>
                <div className={num(person.balance) < 0 ? "danger" : "success"}><span>{num(person.balance) < 0 ? "Eksi Bakiye / Avans" : "Kalan"}</span><b>{num(person.balance)} gün</b><small>{num(person.balance) < 0 ? "Maaş kesintisi oluşturulmaz" : "Plan sonrası " + num(person.projectedBalance) + " gün"}</small></div>
                <div><span>Kıdem / Yaş</span><b>{num(person.serviceYears)} yıl · {person.age ?? "Yaş eksik"}</b><small>{durationLabel(employeeHireDate(person), today)}</small></div>
              </div>

              {person.carryoverReconciliationRequired && <div className="warnline warn"><b>Devreden izin mutabakatı gerekli:</b> Seçili {person.entitlementYear || year} yılı için doğrulanmış devir hesabı bulunmuyor veya önceki yıla ait. Kaydı değiştirmeden Hakediş & Ayarlar bölümünden kontrol edin.</div>}
              <div className="ik-leave-proof-strip">
                <div><b>{person.entitlementYear || year} İzin Hesabı</b><span>{num(person.effectiveEntitlement)} hak + ({num(person.annualCarryover)} devir) + ({num(person.balanceAdjustment)} düzeltme) − {num(person.usedDays)} kullanılan/onaylı = <strong>{num(person.balance)} gün</strong></span></div>
                <div><b>Sonraki hakediş</b><span>{person.nextEntitlementDate || "İşe giriş tarihi kontrol edilmeli"}</span></div>
                <div><b>PDKS kartlı gün</b><span>{year}: {num(person.pdksWorkedDaysYear)} · toplam kayıt: {num(person.pdksWorkedDaysTotal)}</span><small>PDKS günü bilgi amaçlıdır; kanuni kıdem hesabının yerine geçmez.</small></div>
              </div>

              </>}
              <nav className="ik-leave-tabs">
                {[
                  ["overview", "Özet & Hızlı İzin"],
                  ["history", "Sicil ve Gün Dökümü"],
                  ["calendar", "Takvim & Ekip"],
                  ["other", "Rapor / Diğer"],
                  ["cash", "İzin Ücreti Talepleri"],
                  ["settings", "Hakediş & Ayarlar"],
                ].map(([key, label]) => <button type="button" key={key} className={leaveDeskTab === key ? "active" : ""} onClick={() => setLeaveDeskTab(key)}>{label}</button>)}
              </nav>

              {leaveDeskTab === "overview" && <>
                <details className="card" style={{ marginBottom: 12 }}>
                  <summary style={{ cursor: "pointer", fontWeight: 700 }}>İK Kontrol Merkezi · {waitingApprovals.length} onay bekleyen · {deficitPeople.length} eksi bakiye · {missingBirthDates.length} eksik doğum tarihi</summary>
                  <div className="ik-leave-fact-list" style={{ marginTop: 12 }}>
                    <div><span>Seçili izin hesap dönemi</span><b>{person.entitlementYear || year}</b></div>
                    <div><span>İzin onayı bekleyen kayıt</span><b>{waitingApprovals.length}</b></div>
                    <div><span>Avans / eksi izinli personel</span><b>{deficitPeople.length}</b></div>
                    <div><span>Doğum tarihi eksik personel</span><b>{missingBirthDates.length}</b></div>
                  </div>
                  {waitingApprovals.slice(0, 8).map((item) => <button type="button" className="ik-leave-mini-plan" key={item.id} disabled={busy} onClick={() => { setSelectedId(item.employeeId); setLeaveDetailPlanId(item.id); setLeaveDeskTab("history"); }}><b>{item.fullName}</b><span>{item.startDate} → {item.returnDate} · {item.countedDays} gün · Onay bekliyor</span></button>)}
                </details>
                <div className="ik-leave-overview-grid">
                  <div className="card ik-leave-quick-card">
                    <div className="ch"><div><b>Hızlı Yıllık İzin Girişi</b><span>İzne çıkış ve işe dönüşü seçin; sistem hafta tatili/resmi tatili gün gün ayırsın.</span></div></div>
                    <div className="ik-leave-quick-form">
                      <label><span>İzne çıkış</span><input type="date" disabled={busy} value={quickLeaveDraft.startDate} onChange={(event) => { setQuickLeaveDraft((old) => ({ ...old, startDate: event.target.value })); setQuickLeavePreview(null); }} /></label>
                      <label><span>İşe dönüş</span><input type="date" disabled={busy} value={quickLeaveDraft.returnDate} onChange={(event) => { setQuickLeaveDraft((old) => ({ ...old, returnDate: event.target.value })); setQuickLeavePreview(null); }} /></label>
                      <label><span>Kayıt durumu</span><select disabled={busy} value={quickLeaveDraft.status} onChange={(event) => setQuickLeaveDraft((old) => ({ ...old, status: event.target.value }))}><option value="APPROVED">Onaylandı / Kullanıma hazır</option><option value="PLANNED">Planlandı</option><option value="TAKEN">Kullanıldı</option></select></label>
                      <label className="wide"><span>Not</span><input disabled={busy} value={quickLeaveDraft.note} onChange={(event) => setQuickLeaveDraft((old) => ({ ...old, note: event.target.value }))} placeholder="Opsiyonel açıklama" /></label>
                      {quickLeavePreview && num(quickLeavePreview.annualExcessDays) > 0 && quickLeaveDraft.status !== "PLANNED" ? <>
                        <div className="wide warnline warn"><b>{num(quickLeavePreview.annualExcessDays)} gün hak aşımı:</b> Avans izin olarak kaydedilebilir; ücret veya yol kesintisi oluşturulmaz. İleride hakedişten mahsup/ücretsiz izin kararı ayrıca kayıt altına alınmalıdır.</div>
                        <label className="wide ik-check-row"><input type="checkbox" checked={quickLeaveDraft.advanceLeaveApproved === true} onChange={(event) => setQuickLeaveDraft((old) => ({ ...old, advanceLeaveApproved: event.target.checked }))} /> Hak aşımını avans izin olarak onaylıyorum</label>
                        <label className="wide"><span>Avans izin gerekçesi</span><input value={quickLeaveDraft.advanceLeaveReason || ""} onChange={(event) => setQuickLeaveDraft((old) => ({ ...old, advanceLeaveReason: event.target.value }))} placeholder="Örn. 4 gün sonraki hakedişten avans" /></label>
                      </> : null}
                    </div>
                    <div className="ik-leave-preset-row">
                      <button className="btn" onClick={() => { const start = today; setQuickLeaveDraft((old) => ({ ...old, startDate: start, returnDate: addDateDays(start, 1) })); setQuickLeavePreview(null); }}>Bugün · 1 gün</button>
                      <button className="btn" onClick={() => { const start = addDateDays(today, 1); setQuickLeaveDraft((old) => ({ ...old, startDate: start, returnDate: addDateDays(start, 1) })); setQuickLeavePreview(null); }}>Yarın · 1 gün</button>
                      <button className="btn" onClick={() => openLeave("yillik", "", person)}>Gelişmiş İzin Ekranı</button>
                    </div>
                    {quickLeavePreview ? <div className="ik-leave-quick-preview">
                      <div><span>Takvim</span><b>{num(quickLeavePreview.calendarDays)} gün</b></div>
                      <div><span>Bakiyeden düşen</span><b>{num(quickLeavePreview.countedDays)} gün</b></div>
                      <div><span>Hariç</span><b>{safeList(quickLeavePreview.excludedDates).length} gün</b></div>
                      <div><span>İzin sonrası</span><b>{num(quickLeavePreview.balanceAfter)} gün</b></div>
                      <div><span>Haktan karşılanan</span><b>{num(quickLeavePreview.annualCoveredDays)} gün</b></div>
                      <div><span>Avans / Eksi</span><b>{num(quickLeavePreview.annualExcessDays)} gün</b></div>
                    </div> : <div className="ik-leave-quick-placeholder">Önce “Günleri Hesapla” ile hafta tatili, resmi tatil ve bakiyeyi doğrulayın.</div>}
                    <div className="workbar">
                      <div className="group"><button className="btn" onClick={runQuickLeavePreview} disabled={busy}>Günleri Hesapla</button><button className="btn primary" onClick={saveQuickLeave} disabled={busy}>İzni Kaydet</button></div>
                    </div>
                  </div>

                  <div className="card">
                    <div className="ch"><div><b>Personelin İzin Gerçeği</b><span>Personelle mutabakat için tek bakışta açıklanabilir hesap.</span></div></div>
                    <div className="ik-leave-fact-list">
                      <div><span>İşe giriş</span><b>{employeeHireDate(person) || "-"}</b></div>
                      <div><span>Doğum tarihi / yaş</span><b>{person.birthDate || "Eksik"} · {person.age ?? "-"} yaş</b></div>
                      <div><span>Hizmet süresi</span><b>{durationLabel(employeeHireDate(person), today)}</b></div>
                      <div><span>Kayıtlı yıllık hak</span><b>{num(person.recordedEntitlement)} gün</b></div>
                      <div><span>Kanuni asgari</span><b>{num(person.statutoryEntitlement)} gün</b></div>
                      <div><span>Gerekçeli düzeltme toplamı</span><b>{num(person.balanceAdjustment)} gün</b></div>
                    </div>
                    <div className="warnline ok">Kalan izin, tek bir elle yazılmış sayıdan değil; hakediş + devir + gerekçeli düzeltme − resmi/onaylı kullanım hareketlerinden oluşur.</div>
                  </div>
                </div>

                <div className="ik-leave-overview-grid">
                  <div className="card"><div className="ch"><div><b>Son / Yaklaşan İzinler</b><span>Seçili personelin en yakın kayıtları.</span></div></div><div className="leave-card-list">
                    {personPlans.slice(0, 6).map((item) => <button className="ik-leave-mini-plan" key={item.id} onClick={() => { setLeaveDetailPlanId(item.id); setLeaveDeskTab("history"); }}><span><b>{item.startDate} → {item.returnDate || item.endDate}</b><small>{item.countedDays} gün · {item.recordType}</small></span><span className={"badge " + (upper(item.status) === "PLANNED" ? "blue" : "green")}>{leavePlanStatusLabel(item.status)}</span></button>)}
                    {!personPlans.length && <div className="empty-panel">Yıllık izin kaydı yok.</div>}
                  </div></div>
                  <div className="card"><div className="ch"><div><b>Kontrol Uyarıları</b><span>Çakışma ve bakiye riski.</span></div></div><div className="ik-leave-alert-list">
                    {num(person.balance) < 0 && <div className="danger"><b>İzin avansı / eksi bakiye</b><span>{num(person.advanceLeaveDays)} gün hak aşımı var. Ücret kesintisi otomatik yapılmadı; geçmiş onay ve sonraki hakediş mutabakatı kontrol edilmeli.</span></div>}
                    {!person.birthDate && <div className="warning"><b>Doğum tarihi eksik</b><span>Yaşa bağlı 20 günlük asgari hak doğrulanamıyor.</span></div>}
                    {personConflicts.map((item) => <div className="warning" key={item.id}><b>{item.startDate} - {item.endDate}</b><span>{item.message}</span></div>)}
                    {num(person.balance) >= 0 && person.birthDate && !personConflicts.length && <div className="success"><b>Kontrol temiz</b><span>Bakiye ve çakışma tarafında kritik uyarı yok.</span></div>}
                  </div></div>
                </div>
              </>}

              {leaveDeskTab === "history" && <>
                <div className="card">
                  <div className="ch"><div><b>Yıllık İzin Sicili</b><span>Ne zaman çıktı, kaç gün kullandı, ne zaman döndü ve kayıt durumu.</span></div><span className="badge blue">{personPlans.length} kayıt</span></div>
                  <div className="tw"><table><thead><tr><th>İzne Çıkış</th><th>Son İzin Günü</th><th>İşe Dönüş</th><th>Sayılmış</th><th>Hariç</th><th>Durum</th><th>Not</th><th>İşlem</th></tr></thead><tbody>
                    {personPlans.map((item) => <tr key={item.id} className={selectedPlan?.id === item.id ? "selected-row" : ""}><td><b>{item.startDate}</b></td><td>{item.endDate}</td><td>{item.returnDate || "-"}</td><td><b>{num(item.countedDays)} gün</b></td><td>{safeList(item.excludedDates).length}</td><td><span className={"badge " + (upper(item.status) === "PLANNED" ? "blue" : "green")}>{item.legacy ? "Eski kayıt" : leavePlanStatusLabel(item.status)}</span></td><td>{item.note || "-"}</td><td><div className="row-actions"><button className="btn" onClick={() => setLeaveDetailPlanId(item.id)}>Günler</button><button className="btn" disabled={item.legacy} onClick={() => editLeavePlan(item)}>Düzenle</button><button className="btn" onClick={() => printLeaveForm(person, item)}>Form</button><button className="btn red" disabled={busy || item.legacy} onClick={() => cancelLeave(item)}>İptal</button></div></td></tr>)}
                    <EmptyRow show={!personPlans.length} colSpan={8} text="Yıllık izin sicili boş." />
                  </tbody></table></div>
                </div>

                <div className="ik-leave-overview-grid">
                  <div className="card">
                    <div className="ch"><div><b>Gün Gün İzin Dökümü</b><span>{selectedPlan ? selectedPlan.startDate + " → " + (selectedPlan.returnDate || selectedPlan.endDate) : "Yukarıdan kayıt seçin"}</span></div></div>
                    <div className="tw"><table><thead><tr><th>Tarih</th><th>Gün</th><th>İzinden Düşen</th><th>Resmi Tatil</th><th>Neden</th></tr></thead><tbody>
                      {safeList(selectedPlan?.dayDetails).map((day) => <tr key={day.date}><td><b>{day.date}</b></td><td>{day.weekdayName || "-"}</td><td><span className={"badge " + (num(day.counted) > 0 ? "green" : "blue")}>{num(day.counted)} gün</span></td><td>{day.holidayName || "-"}</td><td>{day.reason || "-"}</td></tr>)}
                      <EmptyRow show={!safeList(selectedPlan?.dayDetails).length} colSpan={5} text={selectedPlan?.legacy ? "Eski kayıtta gün gün hesap snapshotı bulunmuyor." : "Gün dökümü için izin kaydı seçin."} />
                    </tbody></table></div>
                  </div>
                  <div className="card">
                    <div className="ch"><div><b>Yıllara Göre Mutabakat</b><span>Personelin hangi yıl kaç gün izin kaydı olduğu.</span></div></div>
                    <div className="tw"><table><thead><tr><th>Yıl</th><th>Kayıt</th><th>Toplam Gün</th></tr></thead><tbody>{annualHistoryRows.map((row) => <tr key={row.year}><td><b>{row.year}</b></td><td>{row.records}</td><td><b>{row.days} gün</b></td></tr>)}<EmptyRow show={!annualHistoryRows.length} colSpan={3} text="Geçmiş izin kaydı yok." /></tbody></table></div>
                  </div>
                </div>
              </>}

              {leaveDeskTab === "calendar" && <>
                <div className="card"><div className="ch"><div><b>{year} · {person.fullName} İzin Takvimi</b><span>Yıllık planı ay ay görün.</span></div></div><div className="leave-year-board">{MONTHS.map((name, index) => { const prefix = String(year) + "-" + String(index + 1).padStart(2, "0"); const rows = selectedYearPlans.filter((item) => item.startDate?.startsWith(prefix) || (item.startDate < prefix + "-31" && item.endDate >= prefix + "-01")); return <div className="leave-month" key={name}><h3>{name}<span>{rows.length}</span></h3>{rows.map((item) => <button key={item.id} onClick={() => { setLeaveDetailPlanId(item.id); setLeaveDeskTab("history"); }}><b>{item.startDate.slice(8)} - {(item.endDate || "").slice(8)}</b><span>{item.countedDays} gün</span><small>{leavePlanStatusLabel(item.status)}</small></button>)}{!rows.length && <em>Plan yok</em>}</div>; })}</div></div>
                <div className="ik-leave-overview-grid">
                  <div className="card"><div className="ch"><div><b>Aynı Bölüm Yaklaşan İzinleri</b><span>{person.department || "Bölüm belirtilmemiş"} ekibinde iş gücü planı.</span></div></div><div className="leave-card-list">{departmentPlans.slice(0, 12).map((item) => <div className="leave-person-card" key={item.id}><div><b>{item.fullName}</b><span>{item.department || "-"}</span></div><div><strong>{item.startDate} - {item.endDate}</strong><span>{item.countedDays} gün</span></div><span className="badge blue">{leavePlanStatusLabel(item.status)}</span></div>)}{!departmentPlans.length && <div className="empty-panel">Aynı bölümde yaklaşan izin yok.</div>}</div></div>
                  <div className="card"><div className="ch"><div><b>Çakışma Kontrolü</b><span>Aynı personel kritik; bölüm kapasitesi uyarı üretir.</span></div></div><div className="ik-leave-alert-list">{personConflicts.map((item) => <div className={item.severity === "CRITICAL" ? "danger" : "warning"} key={item.id}><b>{item.startDate} - {item.endDate}</b><span>{item.message}</span></div>)}{!personConflicts.length && <div className="success"><b>Çakışma yok</b><span>Seçili personelin aktif planlarında çakışma bulunmadı.</span></div>}</div></div>
                </div>
              </>}

              {leaveDeskTab === "other" && <>
                <div className="workbar"><div className="group"><button className="btn primary" onClick={() => openLeave("gunluk", "Rapor", person)}>Rapor Gir</button><button className="btn" onClick={() => openLeave("gunluk", "Normal izin", person)}>Normal İzin</button><button className="btn" onClick={() => openLeave("gunluk", "Ucretsiz izin", person)}>Ücretsiz İzin</button><button className="btn" onClick={() => openLeave("gunluk", "Mazeret izni", person)}>Mazeret</button></div></div>
                <div className="card"><div className="ch"><div><b>Rapor / Mazeret / Diğer İzin Sicili</b><span>Yıllık izin bakiyesinden ayrı devam kayıtları.</span></div></div><div className="tw"><table><thead><tr><th>Tür</th><th>Başlangıç</th><th>Bitiş</th><th>Gün</th><th>Ücret Etkisi</th><th>Belge</th><th>Not</th></tr></thead><tbody>{personOtherLeaves.map((item) => <tr key={item.id}><td><b>{item.recordType || item.type || "-"}</b></td><td>{item.startDate || item.start || "-"}</td><td>{item.endDate || item.end || "-"}</td><td>{num(item.dayCount || item.days)}</td><td>{item.effectType || item.effect || "-"}</td><td><span className={"badge " + (item.documentPath ? "green" : "orange")}>{item.documentPath ? "Var" : "Eksik"}</span></td><td>{item.note || item.description || "-"}</td></tr>)}<EmptyRow show={!personOtherLeaves.length} colSpan={7} text="Diğer izin / rapor kaydı yok." /></tbody></table></div></div>
              </>}

              {leaveDeskTab === "cash" && <>
                <div className="warnline warn ik-leave-legal-note"><b>Önemli:</b> İş ilişkisi devam ederken “izne çıkmayayım, parasını alayım” talebi kayıt altına alınabilir; bu kayıt yıllık izin bakiyesini otomatik düşürmez. İşten çıkış kullanılmamış izin ödemesi de bu ekranda yalnız talep/hesap kaydıdır; gerçek bordro/ödeme ayrıca tamamlanır.</div>
                <div className="ik-leave-overview-grid">
                  <div className="card"><div className="ch"><div><b>İzin Ücreti Talebi Aç</b><span>Talep ile gerçek ödeme ve izin bakiyesi birbirine karışmasın.</span></div></div><div className="ik-leave-cash-form">
                    <label><span>Talep tipi</span><select value={leaveCashDraft.requestType} onChange={(event) => setLeaveCashDraft((old) => ({ ...old, requestType: event.target.value }))}><option value="ACTIVE_EMPLOYMENT_REQUEST">Çalışırken izin yerine ücret talebi</option><option value="TERMINATION_PAYOUT">İşten çıkış kullanılmamış izin hesabı</option></select></label>
                    <label><span>Talep tarihi</span><input type="date" value={leaveCashDraft.requestDate} onChange={(event) => setLeaveCashDraft((old) => ({ ...old, requestDate: event.target.value }))} /></label>
                    <label><span>Talep edilen gün</span><input type="number" step="0.5" min="0" value={leaveCashDraft.requestedDays} onChange={(event) => setLeaveCashDraft((old) => ({ ...old, requestedDays: event.target.value }))} /></label>
                    <label className="wide"><span>Personel beyanı / not</span><textarea value={leaveCashDraft.note} onChange={(event) => setLeaveCashDraft((old) => ({ ...old, note: event.target.value }))} placeholder="Personelin talebi, görüşme notu veya açıklama" /></label>
                    <button className="btn primary wide" onClick={saveLeaveCashRequest} disabled={busy}>Talebi Kaydet</button>
                  </div></div>
                  <div className="card"><div className="ch"><div><b>Bu Personelin Talep Geçmişi</b><span>Referans tutar maaş/30 × gün olarak yalnız iç kontrol amacıyla gösterilir.</span></div></div><div className="ik-leave-request-list">{personCashRequests.map((request) => <div className="ik-leave-request" key={request.id}><div><b>{request.requestDate} · {request.requestedDays} gün</b><span>{request.requestType === "TERMINATION_PAYOUT" ? "İşten çıkış izin hesabı" : "Çalışırken ücret talebi"}</span><small>{request.note || "Not yok"}</small></div><div><strong>{money(request.referenceAmount)}</strong><span className="badge blue">{cashStatusLabel(request.status)}</span></div><div className="row-actions"><button className="btn" onClick={() => updateLeaveCashRequestStatus(request, "REVIEWED")}>İncelendi</button><button className="btn red" onClick={() => updateLeaveCashRequestStatus(request, "DECLINED")}>Reddet</button><button className="btn green" onClick={() => updateLeaveCashRequestStatus(request, "CLOSED")}>Kapat</button></div></div>)}{!personCashRequests.length && <div className="empty-panel">İzin ücreti talebi yok.</div>}</div></div>
                </div>
              </>}

              {leaveDeskTab === "settings" && <>
                <div className="ik-leave-overview-grid">
                  <div className="card"><div className="ch"><div><b>Personel Hakediş & Bakiye Ayarı</b><span>Doğum tarihi yaş kuralını; hakediş ve devir ise resmi bakiye hesabını besler.</span></div></div><div className="ik-leave-settings-form">
                    <label><span>Doğum tarihi</span><input type="date" value={leaveProfileDraft.birthDate} onChange={(event) => setLeaveProfileDraft((old) => ({ ...old, birthDate: event.target.value }))} /></label>
                    <label><span>Kayıtlı yıllık hak</span><input type="number" step="0.5" min="0" value={leaveProfileDraft.annualLeaveEntitlement} onChange={(event) => setLeaveProfileDraft((old) => ({ ...old, annualLeaveEntitlement: event.target.value }))} /></label>
                    <label><span>Devreden izin (eksi olabilir)</span><input type="number" step="0.5" value={leaveProfileDraft.annualLeaveCarryover} onChange={(event) => setLeaveProfileDraft((old) => ({ ...old, annualLeaveCarryover: event.target.value }))} /></label>
                    <label><span>Bakiye düzeltme (+ / -)</span><input type="number" step="0.5" value={leaveProfileDraft.adjustmentDays} onChange={(event) => setLeaveProfileDraft((old) => ({ ...old, adjustmentDays: event.target.value }))} placeholder="Örn. 2 veya -1" /></label>
                    <label className="wide"><span>Düzeltme gerekçesi</span><textarea value={leaveProfileDraft.adjustmentReason} onChange={(event) => setLeaveProfileDraft((old) => ({ ...old, adjustmentReason: event.target.value }))} placeholder="Manuel düzeltme varsa gerekçe zorunlu" /></label>
                    <div className="wide ik-leave-law-summary"><b>Sistem önerisi: {num(person.statutoryEntitlement)} gün kanuni asgari</b><span>İşe giriş {employeeHireDate(person) || "-"} · yaş {person.age ?? "-"} · kıdem {num(person.serviceYears)} yıl. Sistem kayıtlı hakkı kanuni asgarinin altına kaydetmez.</span></div>
                    <button className="btn primary wide" onClick={saveLeaveProfile} disabled={busy}>Hakediş Bilgilerini Kaydet</button>
                  </div>
                  <div className="ik-leave-adjustment-history"><b>Gerekçeli Düzeltme Geçmişi</b>{safeList(person.leaveProfile?.adjustments).slice().reverse().map((item) => <div key={item.id}><span>{item.date || "-"}</span><strong>{num(item.days) > 0 ? "+" : ""}{num(item.days)} gün</strong><small>{item.reason || "-"} · {item.actor || "IK"}</small></div>)}{!safeList(person.leaveProfile?.adjustments).length && <span className="empty-panel">Manuel bakiye düzeltmesi yok.</span>}</div></div>

                  <div className="card"><div className="ch"><div><b>Şirket İzin Sayım Politikası</b><span>Haftanın hangi günlerinin yıllık izinden sayılacağını ve resmi tatil davranışını yönetin.</span></div></div><div className="leave-policy-grid"><div><div className="weekday-picker">{[[1,"Pazartesi"],[2,"Salı"],[3,"Çarşamba"],[4,"Perşembe"],[5,"Cuma"],[6,"Cumartesi"],[0,"Pazar"]].map(([day,label]) => { const checked=safeList(policyDraft.countedWeekdays).includes(day); return <label key={day} className={checked ? "checked" : ""}><input type="checkbox" checked={checked} onChange={(event) => setPolicyDraft((old) => ({ ...old, countedWeekdays: event.target.checked ? [...new Set([...safeList(old.countedWeekdays), day])].sort() : safeList(old.countedWeekdays).filter((value) => value !== day) }))} /><b>{label}</b><span>{checked ? "İzinden sayılır" : "Hafta tatili / sayılmaz"}</span></label>; })}</div></div><div className="policy-side">{!safeList(policyDraft.countedWeekdays).includes(6) && <div className="warnline warn"><b>Cumartesi izinden sayılmıyor.</b> Ali Akkaya’nın 10–31 Ağustos 2026 örneği, cumartesi sayıldığında 18 gün eder. Mevcut şirket politikasını geçmiş kayıtları değiştirmeden kontrol edin.</div>}<label className="ik-check-row"><input type="checkbox" checked={policyDraft.excludeOfficialHolidays !== false} onChange={(event) => setPolicyDraft((old) => ({ ...old, excludeOfficialHolidays: event.target.checked }))} /> Resmi tatilleri yıllık izinden düşme</label><label><span>Aynı bölüm eş zamanlı izin sınırı</span><input type="number" min="1" value={policyDraft.maxConcurrentDepartment || 1} onChange={(event) => setPolicyDraft((old) => ({ ...old, maxConcurrentDepartment: Math.max(1, num(event.target.value)) }))} /></label><button className="btn" type="button" onClick={() => setPolicyDraft((old) => ({ ...old, countedWeekdays: [1, 2, 3, 4, 5, 6] }))}>6 gün · Cumartesi sayılır</button><button className="btn primary" onClick={saveLeavePolicy} disabled={busy}>Şirket Politikasını Kaydet</button></div></div></div>
                </div>
              </>}
            </>}
          </main>
        </div>
        <LogTable title="İzin İşlem Logları" rows={scopedLogs} onEdit={editFromLog} />
      </section>
    );
  }

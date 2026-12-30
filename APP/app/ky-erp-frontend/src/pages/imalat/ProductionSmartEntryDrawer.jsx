import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  CircleAlert,
  Eraser,
  Save,
  ScanText,
  X,
} from "lucide-react";
import {
  createProductionSerialEntries,
  reviewProductionDraft,
  getProductionCenterDictionaries,
} from "../../services/productionCenterApi";
import {
  operatorForMachine,
  parseProductionEntries,
  validateProductionRows,
} from "./smart/productionEntryParser";
import {useProductionDraft} from "./useProductionDraft";
import {markProductionPending,applyProductionReceipt} from "./productionDraftJournal";
import {availableProductionRegions} from "./productionDirectEntryOptions";

const today = () => new Date().toLocaleDateString("sv-SE", {timeZone:"Europe/Istanbul"});

function machineId(machine) {
  return String(machine?.id || machine?.machineNo || machine?.no || "");
}

function machineName(machine) {
  return (
    machine?.machineName ||
    machine?.makineAdi ||
    machine?.ad ||
    machine?.machineNo ||
    ""
  );
}

function rowTone(status) {
  if (status === "ready") return "ready";
  if (status === "review") return "review";
  if (status === "context") return "context";
  return "error";
}

export default function ProductionSmartEntryDrawer({
  open,
  activeMainCompany,
  draftKey:storageKey,
  onClose,
  onSaved,
}) {
  const {draft,update:updateDraft,storageError,blocked}=useProductionDraft(storageKey);
  const [dictionaries, setDictionaries] = useState({
    models: [],
    machines: [],
    operators: [],
  });
  const [defaults, setDefaults] = useState({
    date: today(),
    shift: "Gündüz",
    machineId: "",
    machineName: "",
    operatorName: "",
  });
  const {text,rows,partialSaved}=draft;
  const setText=value=>updateDraft(current=>({...current,text:value}));
  const setRows=(fn,required=false)=>updateDraft(current=>({...current,rows:typeof fn==="function"?fn(current.rows):fn}),required);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [aiReview,setAiReview]=useState(null);
  const saveLock=useRef(false);
  const pending=rows.some(row=>row.pendingConfirmation);
  const tenantRef=useRef(storageKey); tenantRef.current=storageKey;
  useEffect(()=>{tenantRef.current=storageKey;return()=>{tenantRef.current=null;};},[storageKey]);
  const reviewKey=JSON.stringify(rows.filter(row=>row.status==="ready").map(row=>[row.requestId,row.modelId,row.date,row.shift,row.machineId,row.printRegion,row.quantity,row.dispatchExempt===true]));
  const confirmed=aiReview?.key===reviewKey;

  const load = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    setMessage("");
    try {
      const result = await getProductionCenterDictionaries(activeMainCompany);
      const next = {
        dispatchPolicySupported: result?.dispatchPolicySupported === true,
        models: Array.isArray(result?.models)
          ? result.models.filter((model) => !model.isVirtual)
          : [],
        machines: Array.isArray(result?.machines) ? result.machines.filter(machine=>machine.isActive!==false&&machine.isActive!==0) : [],
        operators: Array.isArray(result?.operators) ? result.operators : [],
      };
      if(tenantRef.current!==storageKey)return;
      setDictionaries(next);
      const firstMachine = next.machines[0];
      if (firstMachine) {
        setDefaults((current) => ({
          ...current,
          machineId: current.machineId || machineId(firstMachine),
          machineName: current.machineName || machineName(firstMachine),
          operatorName: operatorForMachine(next.machines.find((item) => machineId(item) === current.machineId) || firstMachine, current.shift),
        }));
      }
      setMessage(
        `${next.models.length} model ve ${next.machines.length} aktif makine seri giriş için hazır.`,
      );
    } catch (error) {
      setMessage(error?.message || "Üretim sözlükleri yüklenemedi.");
    } finally {
      setLoading(false);
    }
  }, [activeMainCompany, open,storageKey]);

  useEffect(() => {
    load();
  }, [load]);

  const visibleRows = useMemo(
    () =>
      issuesOnly
        ? rows.filter((row) => row.pendingConfirmation||!["ready", "context"].includes(row.status))
        : rows,
    [issuesOnly, rows],
  );

  const totals = useMemo(() => {
    const activeRows = rows.filter((row) => row.status !== "context");
    return {
      rowCount: activeRows.length,
      readyCount: activeRows.filter((row) => row.status === "ready").length,
      issueCount: activeRows.filter((row) => row.status !== "ready").length,
      quantity: activeRows.reduce(
        (sum, row) => sum + Number(row.quantity || 0),
        0,
      ),
    };
  }, [rows]);

  function updateMachine(nextMachineId) {
    const machine = dictionaries.machines.find(
      (item) => machineId(item) === String(nextMachineId),
    );
    setDefaults((current) => ({
      ...current,
      machineId: nextMachineId,
      machineName: machineName(machine),
      operatorName: operatorForMachine(machine, current.shift),
    }));
  }

  function updateShift(shift) {
    const machine = dictionaries.machines.find(
      (item) => machineId(item) === String(defaults.machineId),
    );
    setDefaults((current) => ({
      ...current,
      shift,
      operatorName: operatorForMachine(machine, shift),
    }));
  }

  function parse() {
    if(saveLock.current||pending||blocked)return;
    if(partialSaved){setMessage("Kaydedilmiş satırları tekrar oluşturmamak için kalan satırları tamamlayın veya temizleyin.");return;}
    if(rows.length&&!window.confirm("Hazırlanan satırlar yenilensin mi?"))return;
    const parsed = parseProductionEntries(text, dictionaries, defaults).map(row=>({...row,requestId:crypto.randomUUID()}));
    setAiReview(null);
    const checked = validateProductionRows(parsed);
    setRows(checked);
    setIssuesOnly(false);
    const activeRows = checked.filter((row) => row.status !== "context");
    const issueCount = activeRows.filter(
      (row) => row.status !== "ready",
    ).length;
    setMessage(
      issueCount
        ? `${activeRows.length} satır çözümlendi; ${issueCount} satır düzeltilmeli.`
        : `${activeRows.length} satır model kimliğiyle kayda hazır.`,
    );
  }

  function patchRow(id, patch) {
    if(saveLock.current||pending)return;
    setAiReview(null);
    setRows((current) =>
      validateProductionRows(
        current.map((row) => (row.id === id ? { ...row, ...patch,requestId:crypto.randomUUID() } : row)),
      ),
    );
  }

  function selectModel(row, modelId) {
    const model = dictionaries.models.find(
      (item) => String(item.id || item.modelId) === String(modelId),
    );
    const regions=availableProductionRegions(model);
    patchRow(row.id,{
      dispatchExempt:false, modelId,modelName:model?.modelName||model?.modelAdi||"",
      printRegion:regions.includes(row.printRegion)?row.printRegion:regions.length===1?regions[0]:"",
      warnings:[],
    });
  }

  async function save() {
    if(saveLock.current||blocked)return;
    const checked=validateProductionRows(rows).map(row=>{const original=rows.find(r=>r.id===row.id);return original?.pendingConfirmation?original:row;});
    setRows(checked);
    const entries=checked.filter(row=>row.status==="ready"||row.pendingConfirmation);
    if(!entries.length){setMessage("Kaydedilecek hazır satır bulunmuyor.");return;}
    if(entries.length>100){setMessage("Bir işlemde en fazla 100 satır hazırlayın.");return;}
    saveLock.current=true;setSaving(true);setMessage("");
    let count=0, failure="";
    try{
      const fresh=entries.filter(row=>!row.pendingConfirmation);
      if(fresh.length&&!confirmed){
        setMessage("Yapay zekâ taslağı kontrol ediyor...");
        let review;
        try{
          const result=await reviewProductionDraft(activeMainCompany,fresh);
          if(result?.reviewedRows!==fresh.length||result?.advisory!==true||!["CLEAR","REVIEW"].includes(result?.status)||!result.message)throw Error("AI sonucu doğrulanamadı");
          review={key:reviewKey,status:result.status,message:result.message};
        }catch{review={key:reviewKey,status:"UNAVAILABLE",message:"Yapay zekâ kontrolü tamamlanamadı; satırları elle inceleyin."};}
        if(tenantRef.current!==storageKey)return;
        setAiReview(review);
        if(review.status!=="CLEAR"){setMessage(review.message+" Kontrol ettim, kaydet seçeneğiyle devam edebilirsiniz.");return;}
      }
      for(let i=0;i<entries.length;i+=15){
        if(tenantRef.current!==storageKey)return;
        const chunk=entries.slice(i,i+15);
        let payload=[];
        try{
          payload=chunk.map(row=>row.pendingPayload||{
            clientId:row.id,requestId:row.requestId,modelId:row.modelId,date:row.date,quantity:row.quantity,
            shift:row.shift,machineId:row.machineId,machineName:row.machineName,ground:row.ground,
            printRegion:row.printRegion,printDefectQty:row.printDefectQty??0,fabricDefectQty:row.fabricDefectQty??0,
            testQty:0,operatorName:row.operatorName,
            dispatchExempt:row.dispatchExempt===true,
            dispatchNo:row.dispatchExempt ? "" : row.dispatchNo||dictionaries.models.find(m=>String(m.id||m.modelId)===String(row.modelId))?.defaultDispatchNo||"",
            orderNo:row.orderNo||dictionaries.models.find(m=>String(m.id||m.modelId)===String(row.modelId))?.defaultOrderNo||"",
          });
          if(!dictionaries.dispatchPolicySupported && payload.some(row => row.dispatchExempt))
            throw Error("İrsaliye istisnası doğrulanamadı. Listeyi yenileyin.");
          if(!setRows(current=>markProductionPending(current,payload),true)){
            failure="Taslak güvenle saklanamadı; bu satırlar sunucuya gönderilmedi.";break;
          }
          const result=await createProductionSerialEntries(activeMainCompany,payload);
          if(tenantRef.current!==storageKey)return;
          let receipt;
          if(!updateDraft(current=>{
            receipt=applyProductionReceipt(current.rows,payload,result);
            const complete=receipt.okIds.length===payload.length&&receipt.rows.every(row=>row.status==="context");
            return {...current,rows:complete?[]:receipt.rows,text:complete?"":current.text,partialSaved:complete?false:current.partialSaved||receipt.okIds.length>0};
          },true))throw Error("Kayıt cevabı yerelde saklanamadı; aynı kimlikle doğrulayın.");
          count+=receipt.okIds.length;
          if(receipt.failure)failure=receipt.failure;
        }catch(error){
          if(tenantRef.current!==storageKey)return;
          failure=(error?.message||"Bağlantı kesildi.")+" Aynı işlem kimliği korundu.";break;
        }
      }
      if(count)await Promise.allSettled([onSaved?.(),load()]);
      if(tenantRef.current===storageKey)setMessage(count+" satır kaydedildi. "+failure);
      setAiReview(null);
    }finally{saveLock.current=false;setSaving(false);}
  }
  function requestClose(){
    if(saveLock.current)return;
    if(storageError&&rows.length&&!window.confirm("Taslak güvenle saklanamadı. Pencere kapatılsın mı?"))return;
    onClose?.();
  }

  if (!open) return null;

  return (
    <div className="pcc-drawer-layer" role="presentation" onMouseDown={requestClose}>
      <aside
        className="pcc-drawer pcc-drawer-wide"
        role="dialog"
        aria-modal="true"
        aria-label="Akıllı seri üretim girişi"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="pcc-drawer-header">
          <div>
            <h2>
              <ScanText size={20} /> Akıllı Seri Üretim Girişi
            </h2>
            <p>
              Satır sırası serbesttir. Kayıt yalnız tek merkez model kimliğine
              ve açık irsaliyeye bağlanır.
            </p>
          </div>
          <button type="button" onClick={requestClose} disabled={saving} aria-label="Kapat">
            <X size={20} />
          </button>
        </header>

        <div className="pcc-drawer-body pcc-smart-body">
          {storageError?<div className="pcc-notice warning" role="alert">Taslak saklama kullanılamıyor. Güvenli kayıt için tarayıcı oturum depolaması gerekli; sunucuya yeni satır gönderilmeyecek.</div>:rows.length?<div className="pcc-notice">Satırlar bu tarayıcı sekmesinde firma ve kullanıcı bazında saklanır.</div>:null}
          <section className="pcc-form-card">
            <div className="pcc-form-grid four">
              <label>
                Tarih
                <input
                  type="date"
                  value={defaults.date}
                  onChange={(event) =>
                    setDefaults((current) => ({
                      ...current,
                      date: event.target.value,
                    }))
                  }
                />
              </label>
              <label>
                Vardiya
                <select
                  value={defaults.shift}
                  onChange={(event) => updateShift(event.target.value)}
                >
                  <option>Gündüz</option>
                  <option>Gece</option>
                </select>
              </label>
              <label>
                Makine
                <select
                  value={defaults.machineId}
                  onChange={(event) => updateMachine(event.target.value)}
                >
                  <option value="">Makine seçin</option>
                  {dictionaries.machines.map((machine) => (
                    <option key={machineId(machine)} value={machineId(machine)}>
                      {machine.machineNo || machine.no} - {machineName(machine)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Makinacı (gerekirse elle yazın)
                <input value={defaults.operatorName} onChange={(event) => setDefaults((current) => ({ ...current, operatorName: event.target.value }))} placeholder="Bu vardiyanın makinacısı" />
              </label>
            </div>

            <textarea
              className="pcc-smart-textarea"
              value={text}
              disabled={saving||pending||partialSaved||blocked}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.ctrlKey && event.key === "Enter") {
                  event.preventDefault();
                  parse();
                }
              }}
              placeholder={
                "01-08 windy ön 2500 gündüz 1\nwindy arka 2400 gece 2\nmervod polo ön 1900 gündüz ali"
              }
            />

            <div className="pcc-action-row">
              <button
                type="button"
                className="primary"
                onClick={parse}
                disabled={loading||saving||pending||partialSaved||blocked}
              >
                <ScanText size={16} /> Çözümle ve Denetle
              </button>
              <button
                type="button"
                onClick={() => {
                  if(saveLock.current||pending)return;
                  if((rows.length||text)&&!window.confirm("Hazırlanan taslak temizlensin mi?"))return;
                  updateDraft(current=>({...current,text:"",rows:[],partialSaved:false}));
                  setAiReview(null);
                  setMessage("");
                }}
              >
                <Eraser size={16} /> Temizle
              </button>
              <button type="button" onClick={load} disabled={loading}>
                Sözlükleri Yenile
              </button>
            </div>
          </section>

          {message ? (
            <div className="pcc-notice" role="status">
              <CircleAlert size={17} /> {message}
            </div>
          ) : null}

          {rows.length ? (
            <>
              <section className="pcc-mini-summary">
                <div>
                  <span>Satır</span>
                  <strong>{totals.rowCount}</strong>
                </div>
                <div className="success">
                  <span>Hazır</span>
                  <strong>{totals.readyCount}</strong>
                </div>
                <div className={totals.issueCount ? "danger" : "success"}>
                  <span>Sorunlu</span>
                  <strong>{totals.issueCount}</strong>
                </div>
                <div>
                  <span>Brüt adet</span>
                  <strong>{totals.quantity.toLocaleString("tr-TR")}</strong>
                </div>
              </section>

              <section className="pcc-table-card">
                <header className="pcc-section-header">
                  <div>
                    <h3>Seri kayıt denetimi</h3>
                    <p>Sarı ve kırmızı satırlar düzeltilmeden kaydedilmez.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIssuesOnly((current) => !current)}
                  >
                    <CircleAlert size={15} />
                    {issuesOnly ? "Tüm satırlar" : "Sadece sorunlular"}
                  </button>
                </header>
                <div className="pcc-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Durum</th>
                        <th>Tarih</th>
                        <th>Model</th>
                        <th>Bölge</th>
                        <th>Adet</th>
                        <th>Makine</th>
                        <th>Vardiya</th>
                        <th>Makinacı</th>
                        <th>Uyarı</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleRows.map((row) => (
                        <tr key={row.id} className={`pcc-review-${rowTone(row.status)}`}>
                          <td>
                            <span className={`pcc-status ${rowTone(row.status)}`}>
                              {row.status === "ready"
                                ? "Hazır"
                                : row.status === "context"
                                  ? "Bağlam"
                                  : row.status === "review"
                                    ? "Kontrol"
                                    : "Hata"}
                            </span>
                          </td>
                          <td>
                            <input
                              type="date" disabled={saving||pending}
                              value={row.date || ""}
                              onChange={(event) =>
                                patchRow(row.id, { date: event.target.value })
                              }
                            />
                          </td>
                          <td>
                            <select
                              disabled={saving||pending} value={row.modelId || ""}
                              onChange={(event) =>
                                selectModel(row, event.target.value)
                              }
                            >
                              <option value="">Model seçin</option>
                              {dictionaries.models.map((model) => (
                                <option
                                  key={model.id || model.modelId}
                                  value={model.id || model.modelId}
                                >
                                  {model.modelName || model.modelAdi} · {model.companyName || "Firma yok"}
                                </option>
                              ))}
                            </select>
                            {dictionaries.dispatchPolicySupported && row.status !== "context" &&
                              <label style={{display:"flex",alignItems:"center",gap:6}}>
                                <input type="checkbox" style={{width:18,height:18}} disabled={saving||pending||!row.modelId}
                                  checked={row.dispatchExempt===true} onChange={event=>patchRow(row.id,{dispatchExempt:event.target.checked})}/>
                                İrsaliye başka firmada
                              </label>}
                          </td>
                          <td>
                            <select aria-label="Baskı bölgesi" disabled={saving||pending} value={row.printRegion||""}
                              onChange={event=>patchRow(row.id,{printRegion:event.target.value})}>
                              <option value="">Bölge seçin</option>
                              {availableProductionRegions(dictionaries.models.find(model=>String(model.id||model.modelId)===String(row.modelId))).map(region=><option key={region}>{region}</option>)}
                            </select>
                          </td>
                          <td>
                            <input
                              type="number"
                              min="1" step="1" disabled={saving||pending}
                              value={row.quantity || ""}
                              onChange={(event) =>
                                patchRow(row.id, {
                                  quantity: Number(event.target.value || 0),
                                })
                              }
                            />
                          </td>
                          <td><select aria-label="Makine" disabled={saving||pending} value={row.machineId||""} onChange={event=>{
                            const m=dictionaries.machines.find(item=>machineId(item)===event.target.value);
                            patchRow(row.id,{machineId:machineId(m),machineName:machineName(m),operatorName:operatorForMachine(m,row.shift)});
                          }}><option value="">Makine seçin</option>{dictionaries.machines.map(m=><option key={machineId(m)} value={machineId(m)}>{machineName(m)}</option>)}</select></td>
                          <td><select aria-label="Vardiya" disabled={saving||pending} value={row.shift||""} onChange={event=>{
                            const m=dictionaries.machines.find(item=>machineId(item)===row.machineId);
                            patchRow(row.id,{shift:event.target.value,operatorName:operatorForMachine(m,event.target.value)||row.operatorName});
                          }}><option value="">Vardiya seçin</option><option>Gündüz</option><option>Gece</option></select></td>
                          <td><input aria-label="Makinacı" disabled={saving||pending} value={row.operatorName||""} onChange={event=>patchRow(row.id,{operatorName:event.target.value})}/></td>
                          <td className="pcc-warning-cell">
                            {row.pendingConfirmation ? "Kayıt sonucu belirsiz; aynı kimlikle doğrulayın." : (row.warnings || []).join(" · ") || "-"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          ) : null}
        </div>

        <footer className="pcc-drawer-footer">
          <span>
            <CheckCircle2 size={16} /> Sistem kontrolü ve yapay zekâ incelemesi kayıt öncesi yapılır.
          </span>
          <div>
            <button type="button" onClick={requestClose} disabled={saving}>
              Kapat
            </button>
            <button
              type="button"
              className="primary"
              onClick={save}
              disabled={blocked || saving || (!totals.readyCount&&!pending)}
            >
              <Save size={16} />
              {saving ? "Kontrol / kayıt..." : confirmed&&aiReview.status!=="CLEAR" ? "Kontrol ettim, kaydet" : `Hazırları Kaydet (${totals.readyCount})`}
            </button>
          </div>
        </footer>
      </aside>
    </div>
  );
}

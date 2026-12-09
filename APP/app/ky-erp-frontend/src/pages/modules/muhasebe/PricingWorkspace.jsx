import {useCallback,useEffect,useRef,useState} from "react";
import {apiGet,apiPost} from "../../../utils/api";
import KyRecordDialog from "../../../components/shared/KyRecordDialog";
import {draftPayload,displayPrice,sourceFolderAllowed} from "./pricingWorkspaceCore.js";
import "./pricingWorkspace.css";
const base="/muhasebe/pricing";
const unwrap=r=>r?.data?.data??r?.data??r;
const arr=r=>Array.isArray(r)?r:[];
const err=e=>e?.message||"İşlem tamamlanamadı.";
const emptyDraft=()=>({quantity:"",round:"1",productionYear:"",specification:"",season:"",unit:"",currency:"TRY",tax:"",price:""});
function MailSources({tenant}){
  const [accounts,setAccounts]=useState([]),[account,setAccount]=useState(""),[folders,setFolders]=useState([]),[folder,setFolder]=useState(""),[messages,setMessages]=useState([]),[detail,setDetail]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const [preview,setPreview]=useState(null),[previewBusy,setPreviewBusy]=useState(false),[previewError,setPreviewError]=useState("");
  const sequence=useRef(0);
  useEffect(()=>()=>{sequence.current+=1;},[]);
  async function load(kind,id){
    const seq=++sequence.current;setBusy(true);setError("");setDetail(null);setPreview(null);setPreviewError("");
    try{
      if(kind==="accounts"){
        setAccount("");setFolder("");setFolders([]);setMessages([]);setAccounts([]);
        const r=unwrap(await apiGet("/mail/accounts",{mainCompanySlug:tenant},{forceFresh:true}));
        if(seq===sequence.current)setAccounts(arr(r).filter(x=>x.provider_type==="MICROSOFT_365"&&x.account_type==="PERSONAL"&&x.status==="ACTIVE"&&Number(x.provider_connected)===1));
      }else if(kind==="folders"){
        setAccount(id);setFolder("");setFolders([]);setMessages([]);
        if(!id)return;
        const r=unwrap(await apiGet("/mail/folders",{mainCompanySlug:tenant,accountId:id},{forceFresh:true}));
        if(seq===sequence.current)setFolders(arr(r).filter(sourceFolderAllowed));
      }else{
        setFolder(id);setMessages([]);
        if(!id||!account)return;
        const r=unwrap(await apiGet("/mail/messages",{mainCompanySlug:tenant,accountId:account,folderId:id,take:100},{forceFresh:true}));
        if(seq===sequence.current)setMessages(arr(r));
      }
    }catch(e){if(seq===sequence.current)setError(err(e));}
    finally{if(seq===sequence.current)setBusy(false);}
  }
  async function loadPreview(){
    if(!detail||!account||previewBusy)return;
    const seq=++sequence.current;setPreview(null);setPreviewError("");setPreviewBusy(true);
    try{
      const r=unwrap(await apiGet("/mail/messages/"+encodeURIComponent(detail.id)+"/pricing-preview",{mainCompanySlug:tenant,accountId:account},{forceFresh:true}));
      if(seq===sequence.current){
        if(r?.messageId!==detail.id||r?.accountId!==account||r?.authoritative!==false||!Array.isArray(r?.tables))throw Error("Kaynak doğrulanamadı.");
        setPreview(r);
      }
    }catch(e){if(seq===sequence.current)setPreviewError(err(e));}
    finally{if(seq===sequence.current)setPreviewBusy(false);}
  }
  return <section className="prw-panel">
    <p>Mevcut ERP posta arşivini salt okunur inceler. Yeni senkronizasyon, gönderim, okundu işareti veya fiyat kaydı oluşturmaz. Görünen liste en fazla 100 önbellek kaydıdır; tam posta geçmişi değildir.</p>
    <div className="prw-actions"><button type="button" disabled={busy||!tenant} onClick={()=>void load("accounts","")}>Bağlı Outlook hesaplarını getir</button>
      <label>Hesap<select disabled={busy} value={account} onChange={e=>void load("folders",e.target.value)}><option value="">Hesap seçin</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.email_address}</option>)}</select></label>
      <label>Klasör<select disabled={busy||!account} value={folder} onChange={e=>void load("messages",e.target.value)}><option value="">Klasör seçin</option>{folders.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
      <button type="button" disabled={busy||!folder} onClick={()=>void load("messages",folder)}>Yenile</button>
    </div>
    {error?<p role="alert">{error}</p>:null}{busy?<p role="status">Okunuyor…</p>:null}
    <div className="prw-scroll"><table><thead><tr><th>Tarih</th><th>Yön</th><th>Konu</th><th>Gönderen</th><th>Ek</th><th>İşlem</th></tr></thead><tbody>{messages.map(m=><tr key={m.id}><td>{m.received_at||m.sent_at||"—"}</td><td>{m.direction}</td><td>{m.subject||"(Konusuz)"}</td><td>{m.sender_email||"—"}</td><td>{Number(m.has_attachments)?"Var":"—"}</td><td><button type="button" onClick={()=>{setPreview(null);setPreviewError("");setDetail(m);}}>İncele</button></td></tr>)}</tbody></table></div>
    {detail?<KyRecordDialog title="Mail kaynak önizlemesi" subtitle={detail.subject||"(Konusuz)"} busy={previewBusy} onClose={()=>{setPreview(null);setPreviewError("");setDetail(null);}}><p>{detail.sender_email||"—"}</p><p>Kaynak ID: {detail.id}</p><button type="button" disabled={previewBusy} onClick={()=>void loadPreview()}>{previewBusy?"Tablo okunuyor…":"Fiyat tablosu adaylarını incele"}</button>
      {previewError?<p role="alert">{previewError}</p>:null}
      {preview?<section className="prw-panel"><strong>İnceleme adayları — kesin fiyat/onay değil</strong><p>Mailin yeni metni ile geçmiş alıntıları ayrıştırılarak doğrulanmadı. Hiçbir fiyat kaydı oluşturulmadı.</p><p>{arr(preview.issues).join(" · ")}</p>{preview.hasAttachments?<p>Ekler mevcut; bu işlem ekleri açmadı.</p>:null}
        {preview.tables.map(t=><section key={t.index}><h3>Tablo {t.index}</h3><p>{arr(t.issues).join(" · ")}</p><div className="prw-scroll"><table><thead><tr><th>Model / PLM</th><th>Varyant</th><th>Adet</th><th>Teknik</th><th>Tur / fiyat adayları</th><th>Kontrol</th></tr></thead><tbody>{arr(t.rows).map(r=><tr key={r.sourceRow}><td>{r.model} · {r.plm||"—"}</td><td>{r.variant||"—"}</td><td>{r.quantity??"Belirsiz"}</td><td>{r.technique||r.detail||"—"}</td><td>{arr(r.cells).map(c=><div key={c.column}>Tur {c.round??"?"} · {c.operation} · {c.raw||"Boş"}{c.amount!==null?" ("+displayPrice(c.amount)+")":""}</div>)}</td><td>{arr(r.issues).join(" · ")}</td></tr>)}</tbody></table></div></section>)}
        {!preview.tables.length?<p>Yapısal olarak okunabilen tablo bulunamadı.</p>:null}</section>:null}
      <pre className="prw-mail-text">{detail.body_text||"Düz metin mevcut değil. Ekler bu önizlemede ayrıştırılmadı."}</pre></KyRecordDialog>:null}
  </section>;
}
export default function PricingWorkspace({activeMainCompany}){
  const tenant=String(activeMainCompany?.slug||"");
  return <PricingTenantWorkspace key={tenant} tenant={tenant}/>;
}
function PricingTenantWorkspace({tenant}){
  const [tab,setTab]=useState("jobs"),[query,setQuery]=useState(""),[rows,setRows]=useState([]),[truncated,setTruncated]=useState(false),[job,setJob]=useState(null),[history,setHistory]=useState([]),[busy,setBusy]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [newOpen,setNewOpen]=useState(false),[modelSearch,setModelSearch]=useState(""),[models,setModels]=useState([]),[model,setModel]=useState(null),[variant,setVariant]=useState(""),[work,setWork]=useState(""),[operation,setOperation]=useState(""),[repeat,setRepeat]=useState("");
  const [draftOpen,setDraftOpen]=useState(false),[draft,setDraft]=useState(emptyDraft),[requestId,setRequestId]=useState("");
  const generation=useRef(0),historyGeneration=useRef(0),saveGuard=useRef(false);
  const refresh=useCallback(async(q="")=>{
    const seq=++generation.current;setBusy(true);setError("");
    try{
      const data=unwrap(await apiGet(base+"/cases",{mainCompanySlug:tenant,q},{forceFresh:true}));
      if(seq!==generation.current)return;
      if(!Array.isArray(data?.rows))throw Error("Fiyat kayıtları doğrulanamadı.");
      setRows(data.rows);setTruncated(Boolean(data.truncated));
    }catch(e){if(seq===generation.current){setRows([]);setError(err(e));}}
    finally{if(seq===generation.current)setBusy(false);}
  },[tenant]);
  useEffect(()=>{if(tenant)void refresh();return()=>{generation.current+=1;historyGeneration.current+=1;};},[refresh,tenant]);
  async function openHistory(row){
    const seq=++historyGeneration.current;setJob(row);setHistory([]);setError("");setBusy(true);
    try{const r=unwrap(await apiGet(base+"/cases/"+encodeURIComponent(row.id)+"/history",{mainCompanySlug:tenant,limit:200},{forceFresh:true}));if(seq===historyGeneration.current)setHistory(arr(r));}
    catch(e){if(seq===historyGeneration.current)setError(err(e));}
    finally{if(seq===historyGeneration.current)setBusy(false);}
  }
  function openNew(){setNewOpen(true);setModel(null);setModels([]);setModelSearch("");setVariant("");setWork("");setOperation("");setRepeat("");setError("");setNotice("");}
  async function findModels(){
    if(modelSearch.trim().length<2)return;
    setBusy(true);setError("");setModel(null);setModels([]);
    try{const r=unwrap(await apiGet(base+"/models",{mainCompanySlug:tenant,q:modelSearch.trim()},{forceFresh:true}));setModels(arr(r?.rows));if(r?.truncated)setNotice("100 model gösteriliyor; aramayı daraltın.");}
    catch(e){setError(err(e));}finally{setBusy(false);}
  }
  const selectModel=id=>{const m=models.find(x=>x.model_id===id)||null;setModel(m);setWork(m?.order_no||"");setRepeat("");};
  async function createCase(){
    if(saveGuard.current||!model||!variant.trim()||!work.trim()||!operation)return;
    saveGuard.current=true;setSaving(true);setError("");
    try{
      const r=unwrap(await apiPost(base+"/cases?mainCompanySlug="+encodeURIComponent(tenant),{mainCompanySlug:tenant,customerId:model.customer_id,modelId:model.model_id,variantKey:variant.trim(),workKey:work.trim(),operationKey:operation,previousCaseId:repeat||null}));
      if(!r?.id)throw Error("Kayıt kimliği doğrulanamadı.");
      setNewOpen(false);setNotice("Fiyat işi kaydedildi; ticari kapsam ve fiyat henüz onaylanmadı.");await refresh(query);await openHistory({...r,model_name:model.model_name,company_name:model.company_name});
    }catch(e){setError(err(e));}finally{saveGuard.current=false;setSaving(false);}
  }
  function startDraft(){setDraft(emptyDraft());setRequestId(crypto.randomUUID());setError("");setDraftOpen(true);}
  async function saveDraft(){
    if(saveGuard.current||!job)return;
    saveGuard.current=true;setSaving(true);setError("");
    try{const payload=draftPayload(tenant,job,draft,requestId);const r=unwrap(await apiPost(base+"/cases/"+encodeURIComponent(job.id)+"/drafts?mainCompanySlug="+encodeURIComponent(tenant),payload));if(!r?.id)throw Error("Taslak kaydı doğrulanamadı.");setDraftOpen(false);setNotice("Taslak kaydedildi. Mail gönderilmedi; kesin fiyat veya atama değildir.");await refresh(query);await openHistory(job);}
    catch(e){setError(err(e));}finally{saveGuard.current=false;setSaving(false);}
  }
  const change=(key,value)=>setDraft(v=>({...v,[key]:value}));
  return <section className="prw">
    <nav className="prw-actions" aria-label="Fiyatlandırma sekmeleri"><button type="button" aria-pressed={tab==="jobs"} onClick={()=>setTab("jobs")}>Fiyat İşleri ve Geçmiş</button><button type="button" aria-pressed={tab==="mail"} onClick={()=>setTab("mail")}>Mail Kaynakları</button></nav>
    {tab==="mail"?<MailSources tenant={tenant}/>:<section className="prw-panel">
    <p>Ön çalışma: taslak fiyat ve geçmiş. Onay, atama, resmî belge ve otomatik mail işlemleri bu ekranda açık değildir.</p>
    {error?<p role="alert">{error}</p>:null}{notice?<p role="status">{notice}</p>:null}
    <div className="prw-actions"><input aria-label="Model, firma veya sipariş ara" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Model / firma / sipariş"/><button type="button" disabled={busy||!tenant} onClick={()=>void refresh(query)}>Ara / Yenile</button><button type="button" disabled={busy||!tenant} onClick={openNew}>+ Fiyat işi</button></div>
    {truncated?<p role="status">İlk 200 kayıt; aramayı daraltın.</p>:null}{busy?<p role="status">Yükleniyor…</p>:null}
    <div className="prw-scroll"><table><thead><tr><th>Firma</th><th>Model</th><th>Varyant</th><th>İş / sipariş</th><th>Teknik</th><th>Taslak</th><th>İşlem</th></tr></thead><tbody>{rows.map(row=><tr key={row.id}><td>{row.company_name||row.customer_id}</td><td>{row.model_name||row.model_id}</td><td>{row.variant_key}</td><td>{row.work_key}</td><td>{row.operation_key}</td><td>{row.draft_count}</td><td><button type="button" disabled={busy} onClick={()=>void openHistory(row)}>Geçmiş</button></td></tr>)}</tbody></table>{!rows.length&&!busy&&!error?<p>Henüz fiyat işi yok.</p>:null}</div>
    {job?<section className="prw-panel"><header className="prw-actions"><strong>{job.model_name||job.model_id} · {job.work_key}</strong><button type="button" disabled={busy} onClick={startDraft}>+ Fiyat taslağı</button><button type="button" disabled={busy} onClick={()=>{historyGeneration.current+=1;setJob(null);setHistory([]);}}>Kapat</button></header><div className="prw-scroll"><table><thead><tr><th>Tur</th><th>Adet</th><th>Birim</th><th>Fiyat</th><th>KDV</th><th>Tarih</th></tr></thead><tbody>{history.map(h=><tr key={h.id}><td>{h.round_number}</td><td>{h.min_qty===h.max_qty?h.min_qty:h.min_qty+"–"+h.max_qty}</td><td>{h.unit}</td><td>{displayPrice(h.amount_scaled)} {h.currency}</td><td>{h.tax==="INCLUDED"?"Dahil":"Hariç"}</td><td>{h.occurred_at}</td></tr>)}</tbody></table>{!history.length&&!busy?<p>Taslak fiyat yok.</p>:null}</div></section>:null}
    </section>}
    {newOpen?<KyRecordDialog title="Yeni fiyat işi" subtitle="Mevcut model kartını kullanır; yeni model veya QR oluşturmaz." busy={saving||busy} onClose={()=>setNewOpen(false)} dirty={Boolean(model||variant||work)} footer={<button type="button" disabled={saving||busy||!model||!variant.trim()||!work.trim()||!operation} onClick={()=>void createCase()}>Fiyat İşini Kaydet</button>}>
      {error?<p role="alert">{error}</p>:null}
      <div className="prw-actions"><input aria-label="Mevcut model ara" value={modelSearch} onChange={e=>setModelSearch(e.target.value)} placeholder="Model adı, kodu, sipariş"/><button type="button" disabled={busy||saving||modelSearch.trim().length<2} onClick={()=>void findModels()}>Model ara</button></div>
      <div className="prw-form"><label>Model<select disabled={saving||busy} value={model?.model_id||""} onChange={e=>selectModel(e.target.value)}><option value="">Model seçin</option>{models.map(m=><option key={m.model_id} value={m.model_id}>{m.model_name||m.model_code} · {m.company_name} · {m.order_no||"Sipariş yok"}</option>)}</select></label>
      <label>Varyant / renk referansı<input value={variant} disabled={saving} onChange={e=>{setVariant(e.target.value);setRepeat("");}}/></label><label>Sipariş / fiyat talebi referansı<input value={work} disabled={saving} onChange={e=>setWork(e.target.value)}/></label>
      <label>Teknik<select value={operation} disabled={saving} onChange={e=>setOperation(e.target.value)}><option value="">Seçin</option><option value="PRINT">Emprime</option><option value="DTF">DTF</option><option value="TRANSFER">Transfer</option><option value="EMBROIDERY">Nakış</option><option value="STONE">Taş</option></select></label>
      <label>Repeat önceki fiyat işi<select value={repeat} disabled={saving||!model} onChange={e=>setRepeat(e.target.value)}><option value="">Yeni / bağlantısız talep</option>{rows.filter(x=>x.model_id===model?.model_id&&x.customer_id===model?.customer_id&&x.variant_key===variant.trim()&&x.work_key!==work.trim()).map(x=><option key={x.id} value={x.id}>{x.work_key} · {x.operation_key}</option>)}</select></label></div>
      <p>Varyant ve iş referansı kullanıcı beyanıdır; üretim siparişi doğrulaması veya fiyat onayı değildir.</p>
    </KyRecordDialog>:null}
    {draftOpen&&job?<KyRecordDialog title="Fiyat taslağı" subtitle={(job.model_name||job.model_id)+" · "+job.work_key} busy={saving} dirty={true} onClose={()=>setDraftOpen(false)} footer={<button type="button" disabled={saving} onClick={()=>void saveDraft()}>{saving?"Kaydediliyor…":"Taslağı Kaydet"}</button>}>
      {error?<p role="alert">{error}</p>:null}<div className="prw-form">
        {[["round","Tur","number"],["quantity","Adet","number"],["productionYear","Üretim yılı","number"],["season","Sezon","text"],["specification","Teknik kapsam / baskı yeri","text"],["price","Birim fiyat","text"]].map(([k,label,type])=><label key={k}>{label}<input type={type} disabled={saving} value={draft[k]} onChange={e=>change(k,e.target.value)}/></label>)}
        <label>Birim<select value={draft.unit} disabled={saving} onChange={e=>change("unit",e.target.value)}><option value="">Seçin</option><option value="PIECE">Adet</option><option value="SET">Takım</option><option value="POSITION">Pozisyon</option></select></label>
        <label>Para birimi<select value={draft.currency} disabled={saving} onChange={e=>change("currency",e.target.value)}><option>TRY</option><option>USD</option><option>EUR</option></select></label>
        <label>KDV<select value={draft.tax} disabled={saving} onChange={e=>change("tax",e.target.value)}><option value="">Seçin</option><option value="EXCLUDED">Hariç</option><option value="INCLUDED">Dahil</option></select></label>
      </div><p>Örnek fiyat: 8,50. Takım fiyatı bölünmez; eksik adet kaydedilmez. Gönderim yok.</p>
    </KyRecordDialog>:null}
  </section>;
}

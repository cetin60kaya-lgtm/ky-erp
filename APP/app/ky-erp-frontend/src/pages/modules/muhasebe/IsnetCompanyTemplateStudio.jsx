import {useEffect,useState} from "react";
import {apiGet,apiFetch,apiPost,apiUpload} from "../../../utils/api";
import {renderIsnetDraftVisual} from "./isnetDraftXslt";
import {getEBelgeFilePreview} from "../../../services/eBelgeApi";
const empty=()=>({logo:"",banks:[],footer:""});
const unwrap=x=>x?.ok===true?x.data:x;
const clean=v=>String(v??"").trim();
const path=k=>"/e-belge/visual-profiles/isnet/"+k;
const tenantQuery=slug=>"?mainCompanySlug="+encodeURIComponent(slug);
function syntheticDraft(kind,p,scenario){
 const issueDate=new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Istanbul"});
 return {kind,payload:{partyTaxNo:p.recipientTaxNo,scenario,issueDate,currency:"TRY",note:"ŞABLON KABUL ÖRNEĞİ — GÖNDERİLMEYECEK",dispatchDate:issueDate,dispatchTime:"12:00",plate:"",driver:"",deliveryAddress:"",lines:[{description:"ÖRNEK MAL / HİZMET",quantity:"100.000",unit:"C62",price:kind==="INVOICE"?"14.0000":"0.0000",net:kind==="INVOICE"?"1400.00":"0.00",vat:kind==="INVOICE"?"280.00":"0.00",vatRate:kind==="INVOICE"?"20.00":"0.00",discountRate:"0.00"}],net:kind==="INVOICE"?"1400.00":"0.00",vat:kind==="INVOICE"?"280.00":"0.00",total:kind==="INVOICE"?"1680.00":"0.00"}}
}
export default function IsnetCompanyTemplateStudio({slug}){
 const [kind,setKind]=useState("INVOICE");
 return <section className="eb-visual-saved" aria-label="İşNet sabit firma şablonları">
  <div><strong>İşNet · Sabit Firma Şablonları</strong><small>Her ana firma için tek e-Fatura ve tek e-İrsaliye şablonu. Yeni sürüm kabul edilmeden eski onaylı sürüm değişmez. Bu ekran İşNet'e resmî gönderim yapmaz.</small></div>
  <div className="eb-visual-actions">{[["INVOICE","e-Fatura"],["DISPATCH","e-İrsaliye"]].map(([k,t])=><button type="button" key={k} className={kind===k?"eb-primary":""} onClick={()=>setKind(k)}>{t}</button>)}</div>
  {slug?<TemplateEditor key={slug+":"+kind} slug={slug} kind={kind}/>:<p>Ana firma seçin.</p>}
 </section>
}
function TemplateEditor({slug,kind}){
 const [data,setData]=useState(null),[settings,setSettings]=useState(empty),[docId,setDocId]=useState(""),[file,setFile]=useState(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[html,setHtml]=useState(""),[visualChecked,setVisualChecked]=useState(false),[bankChecked,setBankChecked]=useState(false),[refresh,setRefresh]=useState(0);
 useEffect(()=>{let live=true;const load=async()=>{try{
  const r=unwrap(await apiGet(path(kind),{mainCompanySlug:slug},{forceFresh:true}));if(!live)return;
  if(r?.mainCompanySlug!==slug||r.kind!==kind)throw Error("Şablon firma kapsamı doğrulanamadı.");
  setData(r);setSettings(r.pending?.settings||r.active?.settings||empty());setDocId("");setFile(null);setHtml("");setVisualChecked(false);setBankChecked(false);
 }catch(e){if(live)setError(e.message||"Şablonlar okunamadı.")}};void load();return()=>{live=false}},[slug,kind,refresh]);
 const invalidate=()=>{setHtml("");setVisualChecked(false);setBankChecked(false);setNotice("")};
 const change=(k,v)=>{invalidate();setSettings(s=>({...s,[k]:v}))};
 const bankChange=(i,k,v)=>change("banks",settings.banks.map((b,j)=>j===i?{...b,[k]:v}:b));
 const logoFile=async f=>{if(!f)return;try{if(!["image/png","image/jpeg"].includes(f.type)||f.size>130000)throw Error("PNG/JPEG ve en fazla 130 KB logo seçin.");const bytes=new Uint8Array(await f.arrayBuffer());let binary="";for(const byte of bytes)binary+=String.fromCharCode(byte);change("logo","data:"+f.type+";base64,"+btoa(binary));setError("")}catch(e){setError(e.message)}};
 const importBanks=async()=>{if(busy||!data)return;setBusy(true);setError("");invalidate();try{
  const selected=data.candidates?.find(d=>d.id===docId),p=data.pending||data.active;
  const blob=file|| (selected?await getEBelgeFilePreview(selected.xmlAssetId):p?await apiFetch(path(kind)+"/xml"+tenantQuery(slug)+(data.pending?"&pending=1":"")+"&revision="+p.revision,{responseType:"blob",timeoutMs:60000}):null);
  if(!blob||blob.size>20*1024*1024)throw Error("Özgün XML kaynağı seçin.");
  const raw=await blob.text();if(/<!DOCTYPE|<!ENTITY/i.test(raw))throw Error("Güvensiz XML.");
  const d=new DOMParser().parseFromString(raw,"application/xml"),root=d.documentElement;
  if(d.querySelector("parsererror")||root.localName!==(kind==="INVOICE"?"Invoice":"DespatchAdvice"))throw Error("XML belge türü geçersiz.");
  const direct=(n,k)=>Array.from(n?.children||[]).filter(x=>x.localName===k),val=(n,k)=>direct(n,k)[0]?.textContent?.trim()||"";
  const supplier=direct(direct(root,kind==="INVOICE"?"AccountingSupplierParty":"DespatchSupplierParty")[0],"Party")[0];
  if(!direct(supplier,"PartyIdentification").some(n=>val(n,"ID")===data.issuerTaxNo))throw Error("XML ana firma kimliği uyuşmuyor.");
  const banks=[];
  for(const m of direct(root,"PaymentMeans"))for(const a of direct(m,"PayeeFinancialAccount")){
   const iban=val(a,"ID").replace(/\s/g,"").toUpperCase(),currency=val(a,"CurrencyCode"),name=val(a,"PaymentNote");
   if(/^TR\d{24}$/.test(iban)&&name&&/^[A-Z]{3}$/.test(currency))banks.push({iban,currency,name});
  }
  if(kind==="DISPATCH")for(const n of direct(root,"Note")){
   const t=n.textContent.trim();if(t.startsWith("[BANKA]")){const [iban,currency,name]=t.slice(7).split("|");if(/^TR\d{24}$/.test(iban||"")&&/^[A-Z]{3}$/.test(currency||"")&&name)banks.push({iban,currency,name})}
  }
  const unique=[...new Map(banks.map(x=>[x.iban,x])).values()].slice(0,8);
  if(!unique.length){setNotice("Bu XML'de yapılandırılmış banka hesabı bulunmadı. Mevcut banka ayarları korunuyor.");return}
  change("banks",unique);setNotice("XML banka alanları öneri olarak alındı. Hesapların firmaya ait olduğunu kontrol edip yeni sürüm hazırlayın.")
 }catch(e){setError(e.message||"XML banka bilgisi okunamadı.")}finally{setBusy(false)}};
 const save=async()=>{if(busy||!data)return;setBusy(true);setError("");invalidate();try{
  const f=new FormData();f.set("expectedRevision",String(data.revision));f.set("settings",JSON.stringify(settings));if(file)f.set("sampleXml",file);else if(docId)f.set("documentId",docId);
  const r=unwrap(await apiUpload(path(kind)+"/setup"+tenantQuery(slug),f));if(!r?.pending||r.revision!==data.revision+1)throw Error("Yeni şablon sürümü doğrulanamadı.");
  setNotice("Yeni sürüm hazırlandı. Önizlemeyi oluşturup kontrol edin.");setRefresh(x=>x+1)
 }catch(e){setError(e.message||"Şablon hazırlanamadı.")}finally{setBusy(false)}};
 const preview=async()=>{if(busy||!data?.pending)return;setBusy(true);setError("");setHtml("");setVisualChecked(false);setBankChecked(false);try{
  const p=data.pending,raw=await apiFetch(path(kind)+"/xml"+tenantQuery(slug)+"&pending=1&revision="+p.revision,{responseType:"blob",timeoutMs:60000});
  const xml=await raw.text(),doc=new DOMParser().parseFromString(xml,"application/xml");
  const scenario=Array.from(doc.documentElement.children).find(n=>n.localName==="ProfileID")?.textContent?.trim();
  if(!scenario)throw Error("Belge senaryosu okunamadı.");
  const view=await renderIsnetDraftVisual(xml,syntheticDraft(kind,p,scenario),p);
  setHtml(view);setNotice("Özgün şablonda örnek belge oluşturuldu. Logo, adres, tablo ve banka alanlarını inceleyin.")
 }catch(e){setError(e.message||"Şablon önizlemesi oluşmadı.")}finally{setBusy(false)}};
 const approve=async()=>{if(busy||!html||!visualChecked||!bankChecked||!data?.pending)return;setBusy(true);setError("");try{
  const r=unwrap(await apiPost(path(kind)+"/approve"+tenantQuery(slug),{expectedRevision:data.revision,xmlHash:data.pending.xmlHash,visualChecked:true,bankChecked:true}));
  if(r?.active?.xmlHash!==data.pending.xmlHash||r?.pending||!r?.active?.approvedAt)throw Error("Şablon onayı doğrulanamadı.");
  setNotice("Sabit şablon onaylandı. Bu ana firmanın yeni taslakları artık bu sürümü kullanır.");setRefresh(x=>x+1)
 }catch(e){setError(e.message||"Onay tamamlanmadı.")}finally{setBusy(false)}};
 if(!data)return <p role={error?"alert":"status"}>{error||"Firma şablonları okunuyor…"}</p>;
 return <div style={{display:"grid",gap:12}}>
  <p><strong>Aktif şablon:</strong> {data.active?"Sürüm "+data.active.revision+" · "+data.active.documentNo:"Henüz onaylı şablon yok"}{data.pending&&" · Yeni sürüm "+data.pending.revision+" onay bekliyor"}</p>
  <div className="eb-visual-file-grid">
   <label>Özgün belge arşivinden kur / güncelle<select disabled={busy} value={docId} onChange={e=>{invalidate();setDocId(e.target.value);setFile(null)}}><option value="">{data.active||data.pending?"Kayıtlı kaynağı koru":"Arşivden özgün belge seç"}</option>{data.candidates?.map(d=><option key={d.id} value={d.id}>{d.documentNo} · {d.issueDate} · {d.sourceType==="FILE_HUB_XML"?"Drive / File Hub XML":"İşNet"}</option>)}</select>{!data.candidates?.length&&<small role="status">Firma ve belge türüyle eşleşen doğrulanmış XML/PDF çifti bulunamadı. Mevcut arşiv bağlantılarını kontrol edin.</small>}</label>
   <label>veya özgün XML'den kur / güncelle<input type="file" accept=".xml,application/xml,text/xml" disabled={busy} onChange={e=>{invalidate();setFile(e.target.files?.[0]||null);setDocId("")}}/>{file&&<small>Seçilen: {file.name}</small>}</label>
  </div>
  <div className="eb-visual-file-grid"><label>Firma logosu (isteğe bağlı)<input type="file" accept="image/png,image/jpeg" disabled={busy} onChange={e=>void logoFile(e.target.files?.[0])}/></label><div>{settings.logo?<><img src={settings.logo} alt="Özel firma logosu" style={{maxWidth:160,maxHeight:80}}/><button type="button" disabled={busy} onClick={()=>change("logo","")}>XML logosuna dön</button></>:<span>Özgün XML'deki logo korunacak.</span>}</div></div>
  <div><strong>Banka hesapları</strong><div className="eb-visual-actions"><button type="button" disabled={busy||!file&&!docId&&!data.active&&!data.pending} onClick={()=>void importBanks()}>XML’den banka bilgilerini al</button></div><small>Yalnız firmanıza ait doğrulanmış IBAN'ları ekleyin. Geçmiş belgenin ödeme bilgisi kendiliğinden taşınmaz.</small>
  {settings.banks.map((v,i)=><div key={i} className="eb-visual-file-grid"><label>Banka / şube<input value={v.name} disabled={busy} onChange={e=>bankChange(i,"name",e.target.value)}/></label><label>IBAN<input value={v.iban} disabled={busy} onChange={e=>bankChange(i,"iban",e.target.value)}/></label><label>Para birimi<select value={v.currency} disabled={busy} onChange={e=>bankChange(i,"currency",e.target.value)}>{["TRY","USD","EUR","GBP"].map(c=><option key={c}>{c}</option>)}</select></label><button type="button" disabled={busy} onClick={()=>change("banks",settings.banks.filter((_,j)=>j!==i))}>Kaldır</button></div>)}
  <button type="button" disabled={busy||settings.banks.length>=8} onClick={()=>change("banks",[...settings.banks,{name:"",iban:"",currency:"TRY"}])}>+ Banka hesabı ekle</button></div>
  <label>Firma sabit belge notu<textarea maxLength={500} value={settings.footer} disabled={busy} onChange={e=>change("footer",e.target.value)}/></label>
  <div className="eb-visual-actions"><button type="button" className="eb-primary" disabled={busy||!data.active&&!data.pending&&!docId&&!file} onClick={()=>void save()}>Yeni sürümü hazırla</button><button type="button" disabled={busy||!data.pending||Boolean(file)||Boolean(docId)||JSON.stringify(settings)!==JSON.stringify(data.pending?.settings)} onClick={()=>void preview()}>Yeni sürüm A4 önizleme</button><button type="button" disabled={busy} onClick={()=>{setError("");setRefresh(x=>x+1)}}>Yenile</button></div>
  {html&&<><iframe sandbox="allow-same-origin" title="Firma şablonu A4 kabul örneği" srcDoc={html} style={{width:"100%",height:720,border:"1px solid #ccc"}}/><label className="eb-visual-confirm"><input type="checkbox" checked={visualChecked} disabled={busy} onChange={e=>setVisualChecked(e.target.checked)}/> Firma şablonunu ve örnek belge görünümünü kontrol ettim.</label><label className="eb-visual-confirm"><input type="checkbox" checked={bankChecked} disabled={busy} onChange={e=>setBankChecked(e.target.checked)}/> Firma banka bilgilerinin doğruluğunu kontrol ettim (hesap yoksa boş kalması doğru).</label><button type="button" className="eb-primary" disabled={busy||!visualChecked||!bankChecked} onClick={()=>void approve()}>Bu sürümü sabitle ve onayla</button></>}
  {data.history?.length>0&&<details><summary>Önceki onaylı sürümler</summary>{data.history.map(h=><p key={h.revision}>Sürüm {h.revision} · {h.documentNo} · {clean(h.approvedAt).slice(0,10)}</p>)}</details>}
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
 </div>
}

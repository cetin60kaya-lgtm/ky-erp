import {useCallback,useEffect,useRef,useState} from "react";
import {apiGet,apiPost} from "../../../utils/api";
const unwrap=r=>r?.data?.data??r?.data??r;
const roles=[["PRICE_NEGOTIATOR","Fiyat görüşmesi"],["PRICE_APPROVER","Fiyat onayı"],["ASSIGNER","Atama"],["TECHNICAL","Teknik / modelhane"],["DISPATCH","İrsaliye / fason"],["ACCOUNTING","Muhasebe / fatura"]];
export default function CompanyContactAuthorityPanel({tenant,companyId,person,onClose,onChanged}){
 const [rows,setRows]=useState([]),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [form,setForm]=useState({role:"",action:"GRANT",effectiveAt:"",sourceNote:""}),[confirmed,setConfirmed]=useState(false);
 const seq=useRef(0),guard=useRef(false),request=useRef("");
 const path="/muhasebe/company-contacts/"+encodeURIComponent(companyId)+"/"+encodeURIComponent(person.id)+"/authority";
 const load=useCallback(async()=>{
  const n=++seq.current;setLoading(true);setError("");
  try{const d=unwrap(await apiGet(path,{mainCompanySlug:tenant},{forceFresh:true}));if(n!==seq.current)return;if(!Array.isArray(d))throw Error("Yetki geçmişi doğrulanamadı.");setRows(d);}
  catch(e){if(n===seq.current)setError(e?.message||"Yetki geçmişi okunamadı.");}
  finally{if(n===seq.current)setLoading(false);}
 },[path,tenant]);
 useEffect(()=>{void load();return()=>{seq.current+=1;};},[load]);
 function change(k,v){request.current="";setConfirmed(false);setForm(f=>({...f,[k]:v}));}
 async function save(){
  if(guard.current||!confirmed||!form.role||!form.effectiveAt||form.sourceNote.trim().length<10)return;
  guard.current=true;setSaving(true);setError("");setNotice("");
  try{
   const at=new Date(form.effectiveAt);if(!Number.isFinite(at.getTime())||at.getTime()>Date.now())throw Error("Geçerlilik tarihi geçersiz.");
   if(!request.current)request.current=crypto.randomUUID();
   const d=unwrap(await apiPost(path+"/approve?mainCompanySlug="+encodeURIComponent(tenant),{mainCompanySlug:tenant,requestId:request.current,role:form.role,action:form.action,effectiveAt:at.toISOString(),sourceNote:form.sourceNote.trim()}));
   if(!d?.id||d.contact_id!==person.id||d.company_id!==companyId)throw Error("Yetki kayıt kimliği doğrulanamadı.");
   setNotice("Tarihli yetki kaydı oluşturuldu.");setForm({role:"",action:"GRANT",effectiveAt:"",sourceNote:""});setConfirmed(false);request.current="";await load();onChanged?.();
  }catch(e){setError(e?.message||"Yetki kaydedilemedi.");}
  finally{guard.current=false;setSaving(false);}
 }
 return <section className="ccw-section">
  <header><div><h3>Görev ve yetki geçmişi</h3><p>{person.firstName} {person.lastName} · {person.departmentCode}</p></div><button type="button" disabled={saving} onClick={onClose}>Kapat</button></header>
  <p>Bu kayıt müşteri rolünün yetkili ERP kullanıcısı tarafından kaynak açıklamasıyla teyididir. Mail alıcısı olmak tek başına fiyat veya atama yetkisi vermez.</p>
  {error?<p role="alert" className="ccw-error">{error}</p>:null}{notice?<p role="status">{notice}</p>:null}{loading?<p role="status">Geçmiş okunuyor…</p>:<div className="ccw-table-wrap"><table><thead><tr><th>Görev</th><th>İşlem</th><th>Geçerlilik</th><th>Kaynak</th></tr></thead><tbody>{rows.map(r=><tr key={r.id}><td>{roles.find(x=>x[0]===r.role)?.[1]||r.role}</td><td>{r.action==="GRANT"?"Yetki teyidi":"Yetki kaldırma"}</td><td>{r.effective_at}</td><td>{r.source_note}</td></tr>)}</tbody></table>{!rows.length?<p>Yetki kaydı yok.</p>:null}</div>}
  <div className="ccw-form-grid"><label>Görev<select disabled={saving} value={form.role} onChange={e=>change("role",e.target.value)}><option value="">Seçin</option>{roles.map(([id,label])=><option value={id} key={id}>{label}</option>)}</select></label>
  <label>İşlem<select disabled={saving} value={form.action} onChange={e=>change("action",e.target.value)}><option value="GRANT">Yetkiyi doğrula</option><option value="REVOKE">Yetkiyi kaldır</option></select></label>
  <label>Geçerlilik tarihi / saati<input type="datetime-local" disabled={saving} value={form.effectiveAt} onChange={e=>change("effectiveAt",e.target.value)}/></label>
  <label className="wide">Kaynak / teyit açıklaması<textarea rows={3} maxLength={4000} disabled={saving} value={form.sourceNote} onChange={e=>change("sourceNote",e.target.value)}/></label>
  <label className="wide"><input type="checkbox" checked={confirmed} disabled={saving} onChange={e=>setConfirmed(e.target.checked)}/> Kaynağı kontrol ettim; seçilen kişinin belirtilen tarihteki rolünü teyit ediyorum.</label></div>
  <button type="button" className="primary" disabled={loading||saving||!confirmed||!form.role||!form.effectiveAt||form.sourceNote.trim().length<10||form.action==="GRANT"&&!person.active} onClick={()=>void save()}>{saving?"Kaydediliyor…":"Yetki Teyidini Kaydet"}</button>
 </section>;
}

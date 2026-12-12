import { useState, useRef, useEffect } from "react";
import { apiGet } from "../../utils/api";
export default function CompanyContactPicker({tenant,disabled,onAdd}){
  const [opened,setOpened]=useState(false),[result,setResult]=useState(null),[loading,setLoading]=useState(false),[error,setError]=useState("");
  const [firm,setFirm]=useState(""),[department,setDepartment]=useState(""),[person,setPerson]=useState(""),[target,setTarget]=useState("to");
  const generation=useRef(0);
  useEffect(()=>()=>{generation.current+=1;},[]);
  async function refresh(){
    const seq=++generation.current;
    setOpened(true);setResult(null);setLoading(true);setError("");setFirm("");setDepartment("");setPerson("");
    try{
      const r=await apiGet("/muhasebe/company-contacts",{mainCompanySlug:tenant,_ts:Date.now()});
      if(seq!==generation.current)return;
      const data=r?.data?.data??r?.data??r;
      if(!Array.isArray(data?.contacts))throw new Error("Rehber yanıtı doğrulanamadı.");
      setResult(data);
    }catch(e){if(seq===generation.current)setError(e?.message||"Ortak rehber okunamadı.");}
    finally{if(seq===generation.current)setLoading(false);}
  }
  const contacts=result?.contacts??[];
  const firms=[...new Map(contacts.map(p=>[p.companyId,p.companyName])).entries()];
  const departments=[...new Set(contacts.filter(p=>p.companyId===firm).map(p=>p.departmentCode))];
  const people=contacts.filter(p=>p.companyId===firm&&p.departmentCode===department);
  const selected=people.find(p=>p.id===person);
  const excluded=Number(result?.review?.unresolved||0)+Number(result?.review?.invalid||0)+Number(result?.review?.conflicts||0);
  return <div className="wide">
    <button type="button" className="secondary" disabled={disabled||!tenant||loading} onClick={()=>opened?(generation.current+=1,setOpened(false),setResult(null),setLoading(false)):void refresh()}>{opened?"Rehberi kapat":"Firma / departman / kişi seç"}</button>
    {opened?<div className="commf-attachment-summary">
      {loading?<p role="status">Rehber okunuyor…</p>:null}
      {error?<p role="alert">{error} — Elle alıcı girişi kullanılabilir.</p>:null}
      {result?<><button type="button" className="secondary" disabled={disabled||loading} onClick={()=>void refresh()}>Rehberi yenile</button>
      {excluded>0?<small role="status">{excluded} eşleşmeyen veya çelişkili kayıt alıcı seçimine alınmadı.</small>:null}
      <label>Firma<select value={firm} disabled={disabled} onChange={e=>{setFirm(e.target.value);setDepartment("");setPerson("");}}><option value="">Firma seçin</option>{firms.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
      <label>Departman<select value={department} disabled={disabled||!firm} onChange={e=>{setDepartment(e.target.value);setPerson("");}}><option value="">Departman seçin</option>{departments.map(d=><option key={d}>{d}</option>)}</select></label>
      <label>Kişi<select value={person} disabled={disabled||!department} onChange={e=>{setPerson(e.target.value);setTarget(people.find(p=>p.id===e.target.value)?.recipientKind==="CC"?"cc":"to");}}><option value="">Kişi seçin</option>{people.map(p=><option key={p.id} value={p.id}>{p.firstName} {p.lastName} · {p.email}</option>)}</select></label>
      <label>Alıcı türü<select value={target} disabled={disabled} onChange={e=>setTarget(e.target.value)}><option value="to">Kime (TO)</option><option value="cc">Bilgi (CC)</option><option value="bcc">Gizli (BCC)</option></select></label>
      <button type="button" disabled={disabled||!selected} onClick={()=>{if(selected)onAdd(selected.email,target);}}>Alıcıya ekle</button>
      {!contacts.length?<small>Kesin eşleşmiş aktif kişi bulunamadı.</small>:null}
      </>:null}
    </div>:null}
  </div>;
}

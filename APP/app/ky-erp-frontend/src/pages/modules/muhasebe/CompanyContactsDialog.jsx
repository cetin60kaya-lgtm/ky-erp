import { useCallback, useEffect, useRef, useState } from "react";
import { apiGet, apiPatch, apiPost } from "../../../utils/api";
import KyRecordDialog from "../../../components/shared/KyRecordDialog";
import CompanyContactAuthorityPanel from "./CompanyContactAuthorityPanel.jsx";

export default function CompanyContactsDialog({tenant,company,onClose}){
  const [data,setData]=useState(null),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
  const [department,setDepartment]=useState(""),[edit,setEdit]=useState(null),[authorityPerson,setAuthorityPerson]=useState(null);
  const generation=useRef(0);
  const path="/muhasebe/company-contacts/"+encodeURIComponent(company.id);
  const refresh=useCallback(async()=>{
    const seq=++generation.current;
    setLoading(true);setError("");setData(null);
    try{
      const r=await apiGet(path,{mainCompanySlug:tenant,_ts:Date.now()});
      const d=r?.data?.data??r?.data??r;
      if(seq!==generation.current)return;
      if(!Array.isArray(d?.contacts)||String(d.companyId)!==String(company.id))throw Error("Firma rehberi yanıtı doğrulanamadı.");
      setData(d);
    }catch(e){if(seq===generation.current)setError(e?.message||"Rehber okunamadı.");}
    finally{if(seq===generation.current)setLoading(false);}
  },[path,tenant,company.id]);
  useEffect(()=>{void refresh();return ()=>{generation.current+=1;};},[refresh]);
  function choose(p){setNotice("");setError("");setEdit({id:p.id,updatedAt:p.updatedAt,email:p.email,departmentCode:p.departmentCode,patch:{firstName:p.firstName,lastName:p.lastName,phone:p.phone,recipientKind:p.recipientKind,active:p.active}});}
  function create(){setNotice("");setError("");setEdit({id:"",patch:{firstName:"",lastName:"",phone:"",recipientKind:"TO",active:true,email:"",departmentCode:department}});}
  function change(key,value){setEdit(v=>({...v,patch:{...v.patch,[key]:value}}));}
  async function save(){
    if(!edit||saving||!data?.companyActive)return;
    setSaving(true);setError("");setNotice("");
    try{
      if(edit.id)await apiPatch(path+"/"+encodeURIComponent(edit.id),{mainCompanySlug:tenant,expectedUpdatedAt:edit.updatedAt,patch:edit.patch});
      else await apiPost(path,{mainCompanySlug:tenant,contact:edit.patch});
      setEdit(null);setNotice("Kişi kaydedildi.");await refresh();
    }catch(e){setError(e?.message||"Kişi kaydedilemedi.");}
    finally{setSaving(false);}
  }
  const contacts=data?.contacts??[];
  const departments=[...new Set(contacts.map(p=>p.departmentCode))];
  return <KyRecordDialog title="Departmanlar ve Kişiler" subtitle={company.firmaAdi||company.companyName||company.name} onClose={onClose} busy={saving} dirty={Boolean(edit)} footer={<><button type="button" disabled={saving} onClick={onClose}>Kapat</button>{edit?<button type="button" className="primary" disabled={saving||loading||!data?.companyActive} onClick={()=>void save()}>{saving?"Kaydediliyor…":"Kişiyi Kaydet"}</button>:null}</>}>
    <div className="ccw-modal-body">
      <p>Mevcut fatura maili kişi kayıtları kullanılır. Yalnız kesin eşleşen kişiler gösterilir; bu işlem mail göndermez.</p>
      {notice?<p role="status" className="ccw-notice">{notice}</p>:null}
      {error?<p role="alert" className="ccw-error">{error}</p>:null}
      <div className="ccw-actions"><label>Departman<select value={department} disabled={loading||saving||Boolean(edit)||Boolean(authorityPerson)} onChange={e=>setDepartment(e.target.value)}><option value="">Tüm departmanlar</option>{departments.map(d=><option key={d}>{d}</option>)}</select></label><button type="button" disabled={loading||saving||Boolean(edit)} onClick={()=>void refresh()}>Yenile</button><button type="button" className="primary" disabled={loading||saving||Boolean(edit)||Boolean(authorityPerson)||!data?.companyActive} onClick={create}>+ Yeni Kişi</button></div>
      {data&&!data.companyActive?<p>Firma pasif; kayıtlar salt okunur.</p>:null}
      {loading?<p role="status">Kişiler yükleniyor…</p>:data?<div className="ccw-table-wrap"><table><thead><tr><th>Departman</th><th>Kişi</th><th>E-posta</th><th>Telefon</th><th>Alıcı</th><th>Durum</th><th>İşlem</th></tr></thead><tbody>{contacts.filter(p=>!department||p.departmentCode===department).map(p=><tr key={p.id}><td>{p.departmentCode}</td><td>{p.firstName} {p.lastName}</td><td>{p.email}</td><td>{p.phone||"—"}</td><td>{p.recipientKind}</td><td>{p.active?"Aktif":"Pasif"}</td><td><button type="button" disabled={saving||Boolean(edit)||Boolean(authorityPerson)||!data.companyActive} onClick={()=>choose(p)}>Düzenle</button><button type="button" disabled={saving||Boolean(edit)||Boolean(authorityPerson)||!data.companyActive} onClick={()=>setAuthorityPerson(p)}>Yetkiler</button></td></tr>)}</tbody></table>{!contacts.length?<p>Kesin eşleşmiş kişi bulunamadı.</p>:null}</div>:null}
      {authorityPerson?<CompanyContactAuthorityPanel key={authorityPerson.id} tenant={tenant} companyId={String(company.id)} person={authorityPerson} onClose={()=>setAuthorityPerson(null)} onChanged={()=>{setNotice("Yetki geçmişi güncellendi.");}}/>:null}
      {edit?<section className="ccw-section"><header><h3>{edit.id?"Kişi düzenle":"Yeni kişi ve departman"}</h3><button type="button" disabled={saving} onClick={()=>setEdit(null)}>Vazgeç</button></header>{edit.id?<p>{edit.departmentCode} · {edit.email}</p>:null}<div className="ccw-form-grid">
        {!edit.id?<><label>Departman kodu<input disabled={saving} maxLength={40} value={edit.patch.departmentCode} onChange={e=>change("departmentCode",e.target.value)} placeholder="150-2 veya PLANLAMA"/></label><label>E-posta<input type="email" disabled={saving} value={edit.patch.email} onChange={e=>change("email",e.target.value)}/></label></>:null}
        <label>Ad<input disabled={saving} value={edit.patch.firstName} onChange={e=>change("firstName",e.target.value)}/></label>
        <label>Soyad<input disabled={saving} value={edit.patch.lastName} onChange={e=>change("lastName",e.target.value)}/></label>
        <label>Telefon<input disabled={saving} value={edit.patch.phone} onChange={e=>change("phone",e.target.value)}/></label>
        <label>Alıcı türü<select disabled={saving} value={edit.patch.recipientKind} onChange={e=>change("recipientKind",e.target.value)}><option>TO</option><option>CC</option></select></label>
        <label><input type="checkbox" disabled={saving} checked={edit.patch.active} onChange={e=>change("active",e.target.checked)}/> Aktif kişi</label>
      </div></section>:null}
    </div>
  </KyRecordDialog>;
}

import { useCallback, useEffect, useRef, useState } from "react";
import { listUsers } from "../../services/adminApi";
import { managerPersonnelRequest } from "../../services/employeePortalApi";
const ROLES=[["PERSONEL","Personel"],["MAKINACI","Makinacı"],["NUMUNECI","Numuneci"],["BOYACI","Boyacı"]];
const rows=value=>Array.isArray(value)?value:Array.isArray(value?.items)?value.items:Array.isArray(value?.data)?value.data:[];
export default function AdminCompanyPersonnelPanel({companySlug}) {
  const [employees,setEmployees]=useState([]);
  const [pending,setPending]=useState([]);
  const [approvedDevices,setApprovedDevices]=useState([]);
  const [users,setUsers]=useState([]);
  const [selected,setSelected]=useState("");
  const [username,setUsername]=useState("");
  const [password,setPassword]=useState("");
  const [occupation,setOccupation]=useState("PERSONEL");
  const [machineId,setMachineId]=useState("");
  const [workplace,setWorkplace]=useState(false);
  const [approverId,setApproverId]=useState("");
  const [approvers,setApprovers]=useState([]);
  const [machines,setMachines]=useState([]);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const scopeRef=useRef(companySlug);scopeRef.current=companySlug;
  const refresh=useCallback(async()=>{
    if(!companySlug)return;
    setBusy(true);
    try {
      const [result,allUsers,approvedList,machineList]=await Promise.all([
        managerPersonnelRequest("employees",{companySlug}),
        listUsers(),
        managerPersonnelRequest("approvers",{companySlug}),
        managerPersonnelRequest("machines",{companySlug}),
      ]);
      if(scopeRef.current!==companySlug)return;
      setApprovers(Array.isArray(approvedList)?approvedList:[]);
      setMachines(Array.isArray(machineList)?machineList:[]);
      setEmployees(result.employees||[]);
      setPending(result.pendingDevices||[]);
      setApprovedDevices(result.approvedDevices||[]);
      setUsers(rows(allUsers).filter(u=>String(u.mainCompanySlug)===String(companySlug)&&u.isActive!==false&&u.role!=="PERSONNEL"));
    }catch(e){if(scopeRef.current===companySlug)setMessage("Hata: "+e.message);}
    finally{if(scopeRef.current===companySlug)setBusy(false);}
  },[companySlug]);
  useEffect(()=>{setPending([]);setEmployees([]);setApprovedDevices([]);refresh();},[refresh]);
  useEffect(()=>{
    if(!companySlug||busy)return;
    const controller=new AbortController();let timer,running=false;
    async function check(){
      if(controller.signal.aborted||running)return;
      clearTimeout(timer);
      if(document.visibilityState==="hidden"){timer=setTimeout(check,15000);return;}
      running=true;
      try{
        const result=await managerPersonnelRequest("pending",{companySlug,signal:controller.signal});
        if(!controller.signal.aborted&&Array.isArray(result))setPending(result);
      }catch(error){if(!controller.signal.aborted&&[401,403].includes(error?.status))setPending([]);}
      finally{running=false;if(!controller.signal.aborted)timer=setTimeout(check,15000);}
    }
    const visible=()=>{if(document.visibilityState!=="hidden")void check();};
    document.addEventListener("visibilitychange",visible);timer=setTimeout(check,15000);
    return()=>{controller.abort();clearTimeout(timer);document.removeEventListener("visibilitychange",visible);};
  },[companySlug,busy]);
  async function create(e) {
    e.preventDefault();
    if(!selected||!username.trim()||password.length<10)return setMessage("Personel, kullanici adi ve en az 10 karakter parola gerekli.");
    setBusy(true);setMessage("");
    try {
      await managerPersonnelRequest("accounts",{method:"POST",body:{companySlug,employeeId:selected,username:username.trim(),password,occupation,machineId,workplaceEnabled:workplace,mobileEnabled:true}});
      setMessage("Personel hesabi olusturuldu. Hesap ve cihaz ayri ayri onaylanmalidir.");
      setSelected("");setUsername("");setPassword("");await refresh();
    }catch(e){setMessage("Hata: "+e.message);}finally{setBusy(false);}
  }
  async function decideAccount(userId,decision) {
    if(decision==="REVOKE"&&!window.confirm("Personel hesap onayi ve mevcut cihaz yetkileri iptal edilsin mi?"))return;
    setBusy(true);
    try {
      await managerPersonnelRequest("accounts/"+encodeURIComponent(userId)+"/decision",{method:"POST",body:{companySlug,decision}});
      setMessage(decision==="APPROVE"?"Personel hesabi onaylandi. Cihaz icin ayrica onay gerekir.":"Hesap onayi ve cihaz erisimleri kaldirildi.");
      await refresh();
    }catch(e){setMessage("Hata: "+e.message);}finally{setBusy(false);}
  }
  async function decide(id,decision) {
    setBusy(true);
    try {
      await managerPersonnelRequest("devices/"+encodeURIComponent(id)+"/decision",{method:"POST",body:{companySlug,decision}});
      setMessage(decision==="APPROVE"?"Cihaz onaylandı. Aynı kayıtlı cihaz tekrar onay istemez.":decision==="REVOKE"?"Cihaz bağlantısı kaldırıldı. Diğer onaylı cihazlar korunuyor.":"Cihaz reddedildi.");
      await refresh();
    }catch(e){setMessage("Hata: "+e.message);}finally{setBusy(false);}
  }
  async function toggle(row,field,value) {
    setBusy(true);
    try {
      await managerPersonnelRequest("accounts/"+encodeURIComponent(row.accountUserId),{method:"PATCH",body:{companySlug,[field]:value}});
      setMessage("Personel cihaz izinleri guncellendi.");await refresh();
    }catch(e){setMessage("Hata: "+e.message);}finally{setBusy(false);}
  }
  async function delegate() {
    setBusy(true);
    try {
      await managerPersonnelRequest("approvers",{method:"POST",body:{companySlug,userId:approverId,enabled:true}});
      setMessage("Cihaz onaylama yetkisi verildi (muhasebe/modul yetkisi eklenmedi).");
      setApproverId("");await refresh();
    }catch(e){setMessage("Hata: "+e.message);}finally{setBusy(false);}
  }
  async function revokeApprover(userId){
    if(!window.confirm("Bu kullanıcının personel cihaz onay yetkisi kaldırılsın mı?"))return;
    setBusy(true);
    try{
      await managerPersonnelRequest("approvers",{method:"POST",body:{companySlug,userId,enabled:false}});
      setMessage("Cihaz onay yetkisi kaldırıldı.");await refresh();
    }catch(e){setMessage("Hata: "+e.message);}finally{setBusy(false);}
  }
  const active=employees.filter(e=>e.accountUserId);
  return <section className="admpro-card" style={{marginTop:18}}>
    <div className="admpro-card-head"><div><h3>Firma Personeli · Telefon ve İşyeri Cihazları</h3><p>Muhasebe ve yonetim kullanicilarindan ayridir. Tek kaynak: IK Aylik personel karti.</p></div><button type="button" disabled={busy} onClick={refresh}>Yenile</button></div>
    {message?<div className={"admpro-notice "+(message.startsWith("Hata")?"warn":"success")} role="status">{message}</div>:null}
    <div className="admpro-grid-2">
      <form onSubmit={create} className="admpro-card" style={{boxShadow:"none"}}>
        <h4>Personel Girişi Tanımla</h4>
        <p style={{fontSize:12}}><a href="/mobile/personel" target="_blank" rel="noopener noreferrer">Personel test ekranını yeni sekmede aç</a> · <a href="/mobile/desen" target="_blank" rel="noopener noreferrer">KY DESEN personel uygulaması</a> · Yönetici oturumu korunur.</p>
        <div className="admpro-form-grid">
          <label>İK Personel Kartı<select value={selected} onChange={e=>setSelected(e.target.value)} required><option value="">Personel seçiniz</option>{employees.filter(e=>!e.accountUserId).map(e=><option key={e.employeeId} value={e.employeeId}>{e.fullName} · {e.code||e.department}</option>)}</select></label>
          <label>Vasıf<select value={occupation} onChange={e=>setOccupation(e.target.value)}>{ROLES.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
          <label>Kullanıcı Adı<input value={username} onChange={e=>setUsername(e.target.value)} placeholder="or. cuma.ozkop" required /></label>
          <label>İlk Şifre<input type="password" minLength={10} value={password} onChange={e=>setPassword(e.target.value)} placeholder="En az 10 karakter" required /></label>
          {occupation==="MAKINACI"?<label>Atanmış Makine<select value={machineId} onChange={e=>setMachineId(e.target.value)} required><option value="">Aktif makine seçiniz</option>{machines.map(m=><option key={m.id} value={m.id}>{m.machineNo} · {m.name}</option>)}</select></label>:null}
          <label className="admpro-check"><input type="checkbox" checked={workplace} onChange={e=>setWorkplace(e.target.checked)} /> İşyeri bilgisayarına da izin ver</label>
        </div>
        <div className="admpro-actions"><button type="submit" className="primary" disabled={busy}>Personel Hesabı Aç</button></div>
        <p style={{fontSize:12}}>Giriş: firma seçimi + kullanıcı adı + şifre. Cihaz ilk kullanımda ayrıca onaylanır; kişisel e-posta zorunlu değildir.</p>
      </form>
      <div className="admpro-card" style={{boxShadow:"none"}}>
        <h4>Yeni Cihaz Onayları ({pending.length})</h4><p style={{fontSize:12}}>Bekleyen talepler ekran açıkken otomatik yenilenir. Hesap ve cihaz için ayrı karar verilir.</p>
        {!pending.length?<p>Bekleyen cihaz bulunmuyor.</p>:pending.map(d=><div key={d.id} style={{padding:"10px 0",borderBottom:"1px solid #e1e7ec"}}><strong>{d.full_name}</strong><div style={{fontSize:12}}>{d.label} · {d.kind==="WORKPLACE"?"İşyeri bilgisayarı":"Telefon"} · {String(d.created_at).slice(0,16)} · {d.occupation||"Personel"} · {d.account_approved_at?"Hesap onaylı":"Hesap onayı bekliyor"}</div><div className="admpro-actions"><button className="primary" type="button" disabled={busy} onClick={()=>decide(d.id,"APPROVE")}>Cihazı Onayla</button><button type="button" disabled={busy} onClick={()=>decide(d.id,"DENY")}>Reddet</button></div></div>)}
        <h4>Bağlı Telefonlar ve Bilgisayarlar ({approvedDevices.length})</h4><p style={{fontSize:12}}>Onay bir kez verilir. Bağlantıyı kaldırınca yalnız seçilen cihazın erişimi iptal edilir.</p>
        {!approvedDevices.length?<p>Henüz onaylı cihaz yok.</p>:approvedDevices.map(d=><div key={d.id} style={{padding:"8px 0",borderBottom:"1px solid #e1e7ec"}}><strong>{d.full_name}</strong><div style={{fontSize:12}}>{d.label} · {d.kind==="WORKPLACE"?"İşyeri PC":"Telefon"}</div><small>Onay: {d.approved_at?new Date(d.approved_at).toLocaleString("tr-TR"):"—"} · Son erişim: {d.last_seen_at?new Date(d.last_seen_at).toLocaleString("tr-TR"):"—"}</small><button type="button" disabled={busy} onClick={()=>{if(window.confirm("Bu cihazın erişimini iptal etmek istiyor musunuz?"))decide(d.id,"REVOKE");}}>Bağlantıyı Kaldır</button></div>)}
        <h4>Cihaz Onaylamaya Yetkili Kullanıcı</h4>
        <label>Firma sahibi cihaz onay yetkisini devredebilir<select value={approverId} onChange={e=>setApproverId(e.target.value)}><option value="">Kullanıcı seçiniz</option>{users.map(u=><option key={u.id} value={u.id}>{u.fullName||u.username} · {u.role}</option>)}</select></label>
        <div className="admpro-actions"><button type="button" disabled={busy||!approverId} onClick={delegate}>Onay Yetkisi Ver</button></div>
        <h4>Yetki Devredilenler ({approvers.length})</h4>
        {!approvers.length?<p>Cihaz onayı devredilmiş kullanıcı yok.</p>:approvers.map(a=><div key={a.userId} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,padding:"6px 0",borderBottom:"1px solid #e1e7ec"}}><span>{a.name}</span><button type="button" disabled={busy} onClick={()=>revokeApprover(a.userId)}>Yetkiyi Geri Al</button></div>)}
      </div>
    </div>
    <h4>Personel Hesapları ({active.length})</h4>
    <div className="admpro-table"><table><thead><tr><th>Personel</th><th>Vasıf</th><th>Giris</th><th>Telefon</th><th>İşyeri PC</th><th>Durum</th></tr></thead><tbody>
      {active.map(row=><tr key={row.accountUserId}><td>{row.fullName}<br/><small>{row.code}</small></td><td>{row.occupation}{row.machineId?" · "+row.machineId:""}</td><td>{companySlug+"--"+row.username}</td><td><label><input type="checkbox" checked={row.mobileEnabled} disabled={busy} onChange={e=>toggle(row,"mobileEnabled",e.target.checked)}/> Açık</label></td><td><label><input type="checkbox" checked={row.workplaceEnabled} disabled={busy} onChange={e=>toggle(row,"workplaceEnabled",e.target.checked)}/> Açık</label></td><td>{row.approved?"Hesap onaylı":"Hesap onayı bekliyor"} · {row.active?"Aktif":"Pasif"}<div className="admpro-actions">{row.approved?<button type="button" disabled={busy} onClick={()=>decideAccount(row.accountUserId,"REVOKE")}>Hesap Onayını Kaldır</button>:<button type="button" className="primary" disabled={busy||!row.active} onClick={()=>decideAccount(row.accountUserId,"APPROVE")}>Hesabı Onayla</button>}<button type="button" disabled={busy} onClick={()=>toggle(row,"isActive",!row.active)}>{row.active?"Hesabı Kapat":"Hesabı Aç"}</button></div></td></tr>)}
      {!active.length?<tr><td colSpan="6">Firma personeli icin henuz mobil hesap yok.</td></tr>:null}
    </tbody></table></div>
  </section>;
}

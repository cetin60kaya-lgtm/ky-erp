import {useState,useRef} from "react";
import {apiGet,apiPost} from "../../../utils/api";
const unwrap=r=>r?.data?.data??r?.data??r;
export default function PricingXlsxCellLink({tenant,account,message,attachment,digest,sheet,row}){
 const [column,setColumn]=useState(""),[data,setData]=useState(null),[job,setJob]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const guard=useRef(false),path="/mail/messages/"+encodeURIComponent(message)+"/attachments/"+encodeURIComponent(attachment)+"/pricing-candidate/microsoft";
 async function run(write){
  if(guard.current||column===""||write&&!job)return;
  guard.current=true;setBusy(true);setError("");setNotice("");
  const p={mainCompanySlug:tenant,accountId:account,expectedDigest:digest,sheet,row:row.sourceRow,column:Number(column)};
  try{
   if(write){const d=unwrap(await apiPost(path+"?mainCompanySlug="+encodeURIComponent(tenant),{...p,caseId:job}));if(!d?.id||d.caseId!==job||d.authoritative!==false)throw Error("Kaynak bağı doğrulanamadı.");setNotice("Excel kaynağı bağlandı; kesin fiyat oluşturulmadı.");}
   else{setData(null);setJob("");const d=unwrap(await apiGet(path,p,{forceFresh:true}));if(d?.messageId!==message||d.attachmentId!==attachment||d.sourceDigest!==digest||d.authoritative!==false||!Array.isArray(d.jobs))throw Error("Excel kaynağı değişmiş.");setData(d);}
  }catch(e){setError(e?.message||"Excel kaynak bağlantısı başarısız.");}
  finally{guard.current=false;setBusy(false);}
 }
 return <div><label>Hücre<select value={column} disabled={busy} onChange={e=>{setColumn(e.target.value);setData(null);setJob("");setNotice("");setError("");}}><option value="">Seçin</option>{row.cells.filter(c=>c.operation!=="UNSPECIFIED").map(c=><option key={c.column} value={c.column}>{c.operation} · {c.raw||"Boş"}</option>)}</select></label><button type="button" disabled={busy||column===""} onClick={()=>void run(false)}>Fiyat işi bul</button>
 {data?<><select aria-label="Fiyat işi" disabled={busy} value={job} onChange={e=>setJob(e.target.value)}><option value="">Seçin</option>{data.jobs.map(j=><option key={j.id} value={j.id}>{j.model_name} · {j.work_key}</option>)}</select><button type="button" disabled={busy||!job} onClick={()=>void run(true)}>Excel kaynağını bağla</button>{!data.jobs.length?<small>Kesin eşleşme yok.</small>:null}</>:null}{error?<small role="alert">{error}</small>:null}{notice?<small role="status">{notice}</small>:null}</div>;
}

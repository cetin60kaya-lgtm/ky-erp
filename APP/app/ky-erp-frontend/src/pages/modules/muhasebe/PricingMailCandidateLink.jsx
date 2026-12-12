import {useState,useRef} from "react";
import {apiGet,apiPost} from "../../../utils/api";
import PricingWrittenDecision from "./PricingWrittenDecision.jsx";
const unwrap=r=>r?.data?.data??r?.data??r;
export default function PricingMailCandidateLink({tenant,account,message,table,row}){
 const [column,setColumn]=useState(""),[data,setData]=useState(null),[job,setJob]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
 const guard=useRef(false),path="/mail/messages/"+encodeURIComponent(message)+"/pricing-candidate";
 async function find(){
  if(guard.current||column==="")return;
  guard.current=true;setBusy(true);setData(null);setJob("");setError("");setNotice("");
  try{const d=unwrap(await apiGet(path,{mainCompanySlug:tenant,accountId:account,table,row:row.sourceRow,column:Number(column)},{forceFresh:true}));if(d?.messageId!==message||d.accountId!==account||d.authoritative!==false||!Array.isArray(d.jobs))throw Error("Kaynak doğrulanamadı.");setData(d);}
  catch(e){setError(e?.message||"Fiyat işi eşleşmesi bulunamadı.");}
  finally{guard.current=false;setBusy(false);}
 }
 async function save(){
  if(guard.current||!job||!data)return;
  guard.current=true;setBusy(true);setError("");setNotice("");
  try{const d=unwrap(await apiPost(path+"?mainCompanySlug="+encodeURIComponent(tenant),{mainCompanySlug:tenant,accountId:account,table,row:row.sourceRow,column:Number(column),caseId:job,expectedDigest:data.digest}));if(!d?.id||d.caseId!==job||d.authoritative!==false)throw Error("Kaynak bağlantısı doğrulanamadı.");setNotice("Kaynak fiyat işine bağlandı. Kesin fiyat/onay oluşturulmadı.");}
  catch(e){setError(e?.message||"Kaynak bağlanamadı.");}
  finally{guard.current=false;setBusy(false);}
 }
 return <div><label>Kaynak hücresi<select disabled={busy} value={column} onChange={e=>{setColumn(e.target.value);setData(null);setJob("");setNotice("");setError("");}}><option value="">Seçin</option>{row.cells.filter(c=>c.operation!=="UNSPECIFIED").map(c=><option key={c.column} value={c.column}>{c.operation} · Tur {c.round??"?"} · {c.raw||"Boş"}</option>)}</select></label><button type="button" disabled={busy||column===""} onClick={()=>void find()}>Fiyat işi bul</button>
 {data?<><label>Mevcut fiyat işi<select disabled={busy} value={job} onChange={e=>setJob(e.target.value)}><option value="">Seçin</option>{data.jobs.map(j=><option key={j.id} value={j.id}>{j.model_name} · {j.work_key} · {j.variant_key}</option>)}</select></label><button type="button" disabled={busy||!job} onClick={()=>void save()}>Kaynağı bağla</button>{!data.jobs.length?<small>Kesin eşleşen mevcut fiyat işi / müşteri yetkilisi yok.</small>:null}</>:null}
 {data&&job?<PricingWrittenDecision key={job+":"+column} tenant={tenant} account={account} message={message} table={table} row={row.sourceRow} column={Number(column)} caseId={job} digest={data.digest}/>:null}
 {error?<small role="alert">{error}</small>:null}{notice?<small role="status">{notice}</small>:null}</div>;
}

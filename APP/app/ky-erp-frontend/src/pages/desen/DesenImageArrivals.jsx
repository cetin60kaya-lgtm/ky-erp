import {useEffect,useRef,useState} from "react";
import {getDesignImageArrivals} from "../../services/desenWorkflowApi";
import {openModel360Card} from "../../components/shared/model360Bridge";
import {verifiedImageArrivals,autoOpenArrival} from "./desenImageArrivals.js";

export default function DesenImageArrivals({activeMainCompany,busy,onRefresh}){
 const tenant=String(activeMainCompany?.slug||"");
 const latest=useRef({});latest.current={activeMainCompany,busy,onRefresh};
 const [arrivals,setArrivals]=useState([]);
 const [error,setError]=useState(false);
 const [auto,setAuto]=useState(true);
 const autoRef=useRef(auto);autoRef.current=auto;
 useEffect(()=>{
   if(!tenant)return;
   let active=true,running=false,cursor=null,timer;
   const seen=new Set();
   setArrivals([]);setError(false);
   async function poll(){
     if(!active||running||document.visibilityState==="hidden")return;
     running=true;
     try{
       const result=await getDesignImageArrivals(latest.current.activeMainCompany,cursor);
       if(!active)return;
       if(!result?.cursor?.at||!Array.isArray(result.rows))throw Error("JPEG kayıt bildirimi doğrulanamadı.");
       cursor=result.cursor;setError(false);
       const fresh=verifiedImageArrivals(result.rows).filter(row=>!seen.has(row.id));
       for(const row of fresh)seen.add(row.id);
       if(!fresh.length)return;
       const blocked=latest.current.busy||!!document.querySelector('[aria-modal="true"]')||!document.hasFocus();
       const single=autoRef.current?autoOpenArrival(fresh,blocked,true):null;
       if(!blocked)latest.current.onRefresh?.();
       if(single&&openModel360Card({modelId:single.identity.id,tab:"design",source:"desen-image-arrival"}))return;
       setArrivals(old=>[...fresh,...old].slice(0,100));
     }catch{if(active)setError(true);}
     finally{running=false;}
   }
   void poll();timer=window.setInterval(poll,15000);
   const wake=()=>{if(document.visibilityState!=="hidden")void poll();};
   document.addEventListener("visibilitychange",wake);window.addEventListener("online",wake);
   return()=>{active=false;window.clearInterval(timer);document.removeEventListener("visibilitychange",wake);window.removeEventListener("online",wake);};
 },[tenant]);
 if(!tenant)return null;
 return <div className="dsg-page-message" role="status">
   <label><input type="checkbox" checked={auto} onChange={e=>setAuto(e.target.checked)}/> Yeni JPEG gelince Model 360 otomatik aç</label>
   {error?<small> · Kayıt bildirimi geçici olarak alınamadı.</small>:<small> · Drive kayıtları izleniyor.</small>}
   {arrivals.length>0&&<div className="dsg-role-strip">{arrivals.map(row=><button key={row.id} type="button" className="dsg-btn" onClick={()=>{if(openModel360Card({modelId:row.identity.id,tab:"design",source:"desen-image-arrival"}))setArrivals(old=>old.filter(x=>x.id!==row.id));}}>{row.identity.modelName} · {row.role==="DTF_IMAGE"?"DTF aday görsel":"Yeni JPEG"} · Model 360</button>)}</div>}
 </div>;
}

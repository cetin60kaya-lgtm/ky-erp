import {useEffect,useState} from "react";
const installed=String(import.meta.env.VITE_KYERP_PRO_SOURCE_SHA||"");
export default function DesignReleaseNotice(){
 const [available,setAvailable]=useState(false);
 useEffect(()=>{
  if(!/^[a-f0-9]{40}$/i.test(installed))return;
  let stopped=false,active=null;
  async function check(){
   if(stopped||active||document.visibilityState==="hidden"||!navigator.onLine)return;
   const c=new AbortController();active=c;
   const timer=setTimeout(()=>c.abort(),6000);
   try{
    const r=await fetch("/ky-desen-release.json",{cache:"no-store",credentials:"omit",signal:c.signal});
    if(!r.ok||!String(r.headers.get("content-type")).includes("json"))return;
    const {release}=await r.json();
    if(!stopped&&/^[a-f0-9]{40}$/i.test(release)&&release!==installed)setAvailable(true);
   }catch{/* retry next focus without changing session */}
   finally{clearTimeout(timer);if(active===c)active=null;}
  }
  const interval=setInterval(check,60000);
  document.addEventListener("visibilitychange",check);
  window.addEventListener("online",check);window.addEventListener("focus",check);void check();
  return()=>{stopped=true;active?.abort();clearInterval(interval);document.removeEventListener("visibilitychange",check);window.removeEventListener("online",check);window.removeEventListener("focus",check);};
 },[]);
 if(!available)return null;
 return <aside className="kd-release-notice" role="status" style={{position:"sticky",top:0,zIndex:10000,display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,padding:"12px 16px",background:"#16243A",color:"white",fontFamily:"system-ui",fontSize:14}}><span>KY DESEN güncellemesi hazır.</span><button type="button" style={{minHeight:44,border:0,borderRadius:8,padding:"8px 14px",background:"white",color:"#174FAE",fontWeight:700}} onClick={()=>window.location.reload()}>Yenile</button></aside>;
}

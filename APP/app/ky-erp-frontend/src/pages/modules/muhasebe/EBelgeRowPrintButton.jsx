import {useRef,useState} from "react";
import {printVerifiedDocumentRow} from "./eBelgeRowPrint.js";
export default function EBelgeRowPrintButton({row,tenant,isCurrent,readDetail,readFile,lock,disabled,onNotice,onError}){
 const ownLock=useRef(false),[running,setRunning]=useState(false);
 const shared=lock||ownLock;
 const print=async()=>{
  if(shared.current||disabled||!isCurrent())return;
  shared.current=true;setRunning(true);onError?.("");
  try{
   if(await printVerifiedDocumentRow({row,tenant,isCurrent,readDetail,readFile})&&isCurrent())
    onNotice?.("Orijinal PDF için yazdırma çağrısı yapıldı. Fiziksel çıktı durumu değiştirilmedi.");
  }catch(e){if(isCurrent())onError?.(e.message||"Orijinal PDF yazdırılamadı.")}
  finally{shared.current=false;setRunning(false);}
 };
 return <button type="button" className="eb-row-original-print" disabled={disabled||running} onClick={()=>void print()}>{running?"Yazdırma hazırlanıyor…":"Yazdır"}</button>;
}

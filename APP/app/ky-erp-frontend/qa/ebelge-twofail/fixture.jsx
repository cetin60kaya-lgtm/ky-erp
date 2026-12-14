import React,{useState,useRef} from "react";
import {createRoot} from "react-dom/client";
import EBelgeRowPrintButton from "../../src/pages/modules/muhasebe/EBelgeRowPrintButton.jsx";
import EBelgeDispatchApproval from "../../src/pages/modules/muhasebe/EBelgeDispatchApproval.jsx";
const tenant="firm-a";
const row=(id)=>({id,main_company_slug:tenant,direction:"INCOMING",document_type:"GELEN_IRSALIYE",document_no:id,record_scope:"OFFICIAL"});
const rows=["ONE","MULTI","MISSING","HASH_BAD","WRONG_TENANT"].map(row);
const log=window.__qaLog={reads:[],fileReads:[],approvals:[]};
const digest=async blob=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await blob.arrayBuffer())),x=>x.toString(16).padStart(2,"0")).join("");
const readFile=async id=>{log.fileReads.push(id);return (await fetch("./"+(id==="MULTI"?"multi":"one")+".pdf")).blob()};
const readDetail=async(id,t)=>{
 log.reads.push({id,tenant:t});const r=row(id);
 if(id==="MISSING")return {...r,files:[],pdf_file_asset_id:null};
 const blob=await (await fetch("./"+(id==="MULTI"?"multi":"one")+".pdf")).blob();
 const sha=await digest(blob);const f={id,extension:"PDF",relation_type:"PDF",file_name:id+".pdf",status:"AVAILABLE",size_bytes:blob.size,sha256:id==="HASH_BAD"?"0".repeat(64):sha};
 log.detailProof={...f};return {...r,main_company_slug:id==="WRONG_TENANT"?"firm-b":tenant,files:[f],pdf_file_asset_id:id};
};
function Fixture(){
 const [notice,setNotice]=useState(""),[error,setError]=useState(""),[canApprove,setCanApprove]=useState(true),[revision,setRevision]=useState(0),lock=useRef(false);
 const statuses=useRef(Object.fromEntries(rows.map(r=>[r.id,{state:"PENDING",version:"v1"}])));
 return <main><h1>Sentetik kabul</h1><p role="status">{notice}</p><p role="alert">{error}</p><table><tbody>{rows.map(r=><tr key={r.id}><td>{r.document_no}</td><td><EBelgeRowPrintButton row={r} tenant={tenant} lock={lock} isCurrent={()=>true} readDetail={readDetail} readFile={readFile} onNotice={setNotice} onError={setError}/></td></tr>)}</tbody></table>
 <button onClick={()=>{setCanApprove(false);setRevision(x=>x+1)}}>Yetkiyi kaldır</button>
 <EBelgeDispatchApproval rows={rows.slice(0,3)} tenant={tenant} scopeKey={String(revision)} isCurrent={()=>true} readStatus={async()=>({mainCompanySlug:tenant,canApprove,statuses:statuses.current})} approve={async(items,t)=>{log.approvals.push({items,t});const results=items.map(x=>{if(x.id==="MISSING")return {id:x.id,state:"UNCERTAIN"};statuses.current={...statuses.current,[x.id]:{state:"APPROVED_INTERNAL",version:x.version}};return {id:x.id,state:"APPROVED_INTERNAL"}});return {mainCompanySlug:tenant,internalOnly:true,results}}} onNotice={setNotice} onError={setError}/></main>;
}
createRoot(document.getElementById("root")).render(<Fixture/>);

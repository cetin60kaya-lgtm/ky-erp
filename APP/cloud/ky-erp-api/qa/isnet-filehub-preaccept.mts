// Local-only integration harness. Real workspace and domain functions, synthetic providers.
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,writeFileSync,mkdirSync} from "node:fs";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {spawn} from "node:child_process";
import {build} from "esbuild";
import {root,tenant,date,ettn,xml,pdf,fixture} from "./isnet-preaccept-fixture.ts";
import {officePairSha} from "../src/isnet-office-strict-pair.ts";
import {authorizeOfficeDevice,heartbeatOfficeDevice,officeRegistry} from "../src/isnet-office-coordinator.ts";
import {queueOfficeReadJob,officeReadTick,getOfficeReadJob,getOfficeManualApproval,getOfficeReadDifference,authorizeOfficeReadIntake,officeReadSelection,getOfficeAutomation} from "../src/isnet-office-read-jobs.ts";
import {maybeQueueOfficeDirectIntake,officeIntakeTick,acceptOfficeIntakeDocument,getOfficeIntakeJob} from "../src/isnet-office-intake-jobs.ts";
import {validateOfficeArchiveXml} from "../src/isnet-office-archive-identity.ts";
import {stepScopeProof,getScopeProofView} from "../src/isnet-archive-scope.ts";
import {repairScopeIndexStep,listScopeRepairGroups,listScopeRepairReceipts,undoScopeIndexRepair} from "../src/isnet-scope-index-repair.ts";
const f=fixture(),db=f.c.env.DB as any,dir=mkdtempSync(join(root,".office-intake-qa-")),out=join(dir,"entry.mjs");
const evidence=resolve(process.argv[2]||join(dir,"evidence"));mkdirSync(evidence,{recursive:true});
const frontend=resolve(root,"../../app/ky-erp-frontend");
const original=xml(),provider="INVOICE_IN",owner="1234567890",token="a".repeat(43);
const registry=officeRegistry(JSON.stringify([{tenant,deviceId:"PC1",enabled:true,secretHash:await officePairSha(token),allowedIp:"8.8.8.8"}]));
const device=await authorizeOfficeDevice(registry,{tenant,deviceId:"PC1",instanceId:crypto.randomUUID(),presentedSecret:token,trustedEdgeIp:"8.8.8.8"});
const lease=async()=>{const l=(await heartbeatOfficeDevice(db,device,Date.now())).lease;assert.ok(l);return l};
await build({entryPoints:[join(root,"src/e-belge-center-cloud.ts")],outfile:out,bundle:true,platform:"node",format:"esm",packages:"external",logLevel:"silent"});
const {ingestVerifiedOfficeEBelge:ingest}=await import(pathToFileURL(out).href);
const {createServer}=await import(pathToFileURL(join(frontend,"node_modules/vite/dist/node/index.js")).href);
const {default:react}=await import(pathToFileURL(join(frontend,"node_modules/@vitejs/plugin-react/dist/index.js")).href);
const fetchLocal=globalThis.fetch;globalThis.fetch=(async(input:any,init:any)=>{const u=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url);if(u.hostname!=="127.0.0.1")throw Error("QA_EXTERNAL_NETWORK_DENIED");return fetchLocal(input,init)}) as typeof fetch;
const config={connectionId:"qa-drive",root:"MUHASEBE/e-Belgeler",remoteRootId:"qa-base",accountId:"qa-acct",baseId:"qa-base",driveId:""};
const folder=config.root+"/Gelen e-Fatura",name="QA12026000000001";
const newPath=folder+"/"+name+".pdf",oldPath=folder+"/"+name+"-old.pdf";
const files=new Map<string,any>(),bytes=new Map<string,ArrayBuffer>();
const folderFile={id:"qa-dir",name:"Gelen e-Fatura",mimeType:"application/vnd.google-apps.folder",parents:["qa-root"]};
const drive={config,resolve:async()=>({chain:[{id:"qa-m",name:"MUHASEBE",parentId:"qa-base"},{id:"qa-root",name:"e-Belgeler",parentId:"qa-m"}],token:"token"}),children:async(id:string)=>({files:id==="qa-root"?[folderFile]:[...files.values()]}),changes:async()=>({changes:[],newStartPageToken:"next"}),file:async(id:string)=>files.get(id),bytes:async(id:string)=>bytes.get(id)!};
const bulk=process.argv.includes("--bulk"),tracking=process.argv.includes("--track"),confirmation=process.argv.includes("--confirm")||tracking;const secondEttn="abcdef12-abcd-4abc-8def-abcdef123457";let approvalPosts=0,nativeDialogs=0,staleRejected=0;let repeatCode="",seeded=false,lastDiff:any=null;const httpErrors:string[]=[];let pollFault=false,approvedQueryId="",oldRows:any[]=[];
 const trackingDate="2026-12-14",trackingTo="2026-12-15";
 const dispatchIds=Array.from({length:7},(_,i)=>"abcdef12-abcd-4abc-8def-abcdef1234"+String(70+i));
 async function seedTrackedDispatches(){
  for(let i=0;i<dispatchIds.length;i++){
   const sourceXml=new TextEncoder().encode(new TextDecoder().decode(xml("QA existing "+i,"DespatchAdvice")).replace(ettn,dispatchIds[i]!).replace("QA12026000000001","QA2202600000000"+(i+1)).replace(date,trackingDate)).buffer;
   const identity=validateOfficeArchiveXml(sourceXml,{source:"DISPATCH_IN",ettn:dispatchIds[i]},owner,trackingDate,trackingTo);
   await ingest(f.c,tenant,{entry:{source:"DISPATCH_IN",ettn:dispatchIds[i]},identity,xml:sourceXml,pdf});
  }
  oldRows=f.sql.prepare("SELECT * FROM accounting_documents ORDER BY id").all();
  assert.equal(oldRows.length,7);
  const now=Date.now(),prior={id:crypto.randomUUID(),queryId:crypto.randomUUID(),from:trackingDate,to:trackingTo,taxHash:await officePairSha(owner),entries:dispatchIds.map(ettn=>({source:"DISPATCH_IN",ettn})),cursor:7,state:"COMPLETE",expiresAt:now+3600000,updatedAt:now,registered:7,existing:0,pdf:7,pdfPending:0,failed:0,failureCodes:{}};
  f.sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?,?,?)").run("ISNET_OFFICE_INTAKE_V1:"+tenant,"ISNET_OFFICE_INTAKE_V1",tenant,"prior",JSON.stringify(prior),new Date(now).toISOString(),new Date(now).toISOString());
 }
 async function completeQuery(from:string,to:string,sources:string[],entries:Record<string,string[]>){
  const l=await lease(),now=Date.now(),j=(await queueOfficeReadJob(db,tenant,{from,to,sources},now))!;
  let t=await officeReadTick(db,l,null,now);
  for(let i=0;t&&i<10;i++){const ids=entries[t.source]||[];t=await officeReadTick(db,l,t.source==="COMPANY"?{...t,ok:true,companyVerified:true}:{...t,ok:true,total:ids.length,ids},now);}
  return getOfficeReadJob(db,tenant,now,{jobId:j.id});
 }

async function seedDrive(){
 if(seeded)return;seeded=true;const ts=new Date().toISOString();
 f.sql.exec("CREATE TABLE file_hub_cloud_connection_accounts(connection_id TEXT,main_company_slug TEXT,oauth_account_id TEXT)");
 f.sql.prepare("INSERT INTO file_hub_connections(id,main_company_slug,provider_type,name,sync_mode,remote_root_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(config.connectionId,tenant,"GOOGLE_DRIVE","Synthetic QA","CLOUD_API",config.remoteRootId,ts,ts);
 f.sql.prepare("INSERT INTO file_hub_cloud_connection_accounts VALUES(?,?,?)").run(config.connectionId,tenant,config.accountId);
 f.sql.prepare("INSERT INTO file_hub_bindings(id,main_company_slug,module_code,purpose_code,storage_connection_id,root_path,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run("qa-binding",tenant,"E_BELGE","E_DOCUMENT",config.connectionId,config.root,ts,ts);
 for(const ext of ["XML","PDF"]){const asset=f.asset(ext),id="qa-"+ettn+"-"+ext,raw=f.objects.get(String(asset.preview_storage_key))!,sha=await officePairSha(raw),revision="qa-rev-"+ext,filename=name+"."+ext.toLowerCase(),mime=ext==="XML"?"application/xml":"application/pdf";
 assert.equal(asset.sha256,sha);bytes.set(id,raw);files.set(id,{id,name:filename,mimeType:mime,parents:["qa-dir"],size:raw.byteLength,sha256Checksum:sha,headRevisionId:revision,modifiedTime:ts});
 f.sql.prepare("UPDATE file_hub_assets SET metadata=? WHERE id=?").run(JSON.stringify({...JSON.parse(String(asset.metadata||"{}")),providerSha256:sha,providerRevision:revision}),asset.id);
 f.sql.prepare("INSERT INTO file_hub_locations(id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)").run("qa-loc-"+ext,tenant,asset.id,config.connectionId,id,ext==="PDF"?oldPath:folder+"/"+filename,ts,ts,ts);}
 if(bulk){
  for(let i=1;i<=100;i++){
   const suffix=String(i).padStart(3,"0"),id="qa-bulk-"+suffix,filename="ZQA-"+suffix+".pdf",raw=new TextEncoder().encode("%PDF-1.4\nSynthetic "+suffix+"\n%%EOF").buffer,hash=await officePairSha(raw),revision="qa-bulk-rev-"+suffix;
   bytes.set(id,raw);files.set(id,{id,name:filename,mimeType:"application/pdf",parents:["qa-dir"],size:raw.byteLength,sha256Checksum:hash,headRevisionId:revision,modifiedTime:ts});
   f.sql.prepare("INSERT INTO file_hub_assets(id,main_company_slug,logical_key,file_name,extension,mime_type,sha256,size_bytes,status,metadata,first_seen_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run("asset-"+id,tenant,"GOOGLE_DRIVE:"+config.connectionId+":"+id,filename,"PDF","application/pdf",hash,raw.byteLength,"AVAILABLE",JSON.stringify({providerSha256:hash,providerRevision:revision}),ts,ts,ts,ts);
   f.sql.prepare("INSERT INTO file_hub_locations(id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)").run("loc-"+id,tenant,"asset-"+id,config.connectionId,id,folder+"/old-"+filename,ts,ts,ts);
  }
 }
}
async function intake(b:any){
 const now=Date.now(),l=await lease();
 if(!b.approved)await authorizeOfficeReadIntake(db,tenant,b.jobId,b.fingerprint,now,b.selection);
 await maybeQueueOfficeDirectIntake(db,l,now);
 const expected=confirmation?[ettn,secondEttn]:[ettn],seen=new Set<string>();
 for(let i=0;i<expected.length;i++){
 const task=(await officeIntakeTick(db,l,now)).task!;assert.ok(expected.includes(task.ettn)&&!seen.has(task.ettn));seen.add(task.ettn);
 const second=task.ettn===secondEttn,rawXml=second?new TextEncoder().encode(new TextDecoder().decode(original).replace(ettn,secondEttn).replace("QA12026000000001","QA12026000000002")).buffer:original,sourceXml=tracking?new TextEncoder().encode(new TextDecoder().decode(rawXml).replace(date,trackingDate)).buffer:rawXml,sourcePdf=second?new TextEncoder().encode("%PDF-1.4\nQA second original\n%%EOF\n").buffer:pdf;
 const identity=validateOfficeArchiveXml(sourceXml,{source:provider,ettn:task.ettn},owner,tracking?trackingDate:date,tracking?trackingTo:date);
 const pair={version:1,jobId:task.jobId,fence:task.fence,source:provider,ettn:task.ettn,date:tracking?trackingDate:date,documentNo:identity.no,taxHash:await officePairSha(owner),xmlSha256:await officePairSha(sourceXml),pdfSha256:await officePairSha(sourcePdf)};
 const form=()=>{const x=new FormData();for(const [k,v] of Object.entries({jobId:task.jobId,source:provider,ettn:task.ettn,fence:task.fence,result:"OK",pdfState:"AVAILABLE",originalPairProof:JSON.stringify(pair),qrPdfSha256:pair.pdfSha256,qrText:JSON.stringify({vkntckn:"2345678901",avkntckn:owner,no:identity.no,tarih:tracking?trackingDate:date,ettn:task.ettn})}))x.set(k,String(v));x.set("xml",new Blob([sourceXml],{type:"application/xml"}),"qa.xml");x.set("pdf",new Blob([sourcePdf],{type:"application/pdf"}),"qa.pdf");return x};
 const accept=(x:FormData)=>acceptOfficeIntakeDocument(db,l,x,input=>ingest(f.c,tenant,input),now);
 const result=await accept(form());if(i===expected.length-1)assert.equal(result?.state,"COMPLETE");
 await assert.rejects(accept(form()),e=>{repeatCode=String((e as Error).message);return repeatCode.includes("INTAKE_CLAIM_UNAVAILABLE")||repeatCode.includes("INTAKE_TASK_MISMATCH")});
 }
 assert.equal(f.count("accounting_documents"),expected.length+(tracking?7:0));assert.equal(f.puts(),2*expected.length+(tracking?14:0));if(!confirmation)await seedDrive();
 return getOfficeReadJob(db,tenant,Date.now(),{jobId:b.jobId});
}
async function stats(){return {documents:f.count("accounting_documents"),ledger:f.count("accounting_ledger_entries"),assets:f.count("file_hub_assets"),relations:f.count("file_hub_relations"),puts:f.puts(),docId:f.doc()?.id,ettn:f.doc()?.uuid,posted:f.doc()?.posted_at,xmlSha:f.asset("XML")?.sha256,pdfSha:f.asset("PDF")?.sha256,pdfPath:f.sql.prepare("SELECT relative_path FROM file_hub_locations WHERE id='qa-loc-PDF'").get()?.relative_path,receipt:await getOfficeIntakeJob(db,tenant),repairReceipts:await listScopeRepairReceipts(db,tenant),repeatCode,lastDiff:lastDiff?.counts}}
const api=async(req:any,res:any,next:any)=>{
 const u=new URL(req.url,"http://127.0.0.1:5193");if(!u.pathname.startsWith("/api/")&&u.pathname!=="/qa/stats")return next();
 const send=(data:any,status=200)=>{res.statusCode=status;res.setHeader("Content-Type","application/json");res.end(JSON.stringify(data))};
 try{
 if(u.pathname==="/qa/stats")return send(await stats());
 const b=req.method==="POST"?JSON.parse(await new Promise<string>((ok,bad)=>{let s="";req.on("data",(x:any)=>s+=x);req.on("end",()=>ok(s));req.on("error",bad)})):{};
 assert.equal(b.mainCompanySlug||u.searchParams.get("mainCompanySlug"),tenant);
 const path=u.pathname.replace("/api/isnet/office/","");let data:any={mainCompanySlug:tenant};
 if(path==="automation")data.automation=await getOfficeAutomation(db,tenant);
 else if(path==="intake-job")data.job=await getOfficeIntakeJob(db,tenant);
 else if(path==="archive-job"&&req.method==="GET")data.job=null;
 else if(path==="archive-scope"){if(u.searchParams.get("repairReceipts")==="1"){data.groups=await listScopeRepairGroups(db,tenant);data.receipts=await listScopeRepairReceipts(db,tenant,u.searchParams.get("repairId")||undefined);}else data.scope=await getScopeProofView(db,tenant)}
 else if(path==="read-job"&&req.method==="GET"){
 const arg=Object.fromEntries(u.searchParams);
 if(arg.manualApproval==="1"){data.job=await getOfficeManualApproval(db,tenant,Date.now(),arg.jobId);data.intake=data.job?await getOfficeIntakeJob(db,tenant,Date.now(),data.job.id):null;}
 else {if(tracking&&pollFault&&arg.difference!=="1")return send({ok:false,error:{code:"QA_POLL_UNAVAILABLE",message:"QA poll temporarily unavailable"}},503);
 const sel=officeReadSelection(arg);data.job=await getOfficeReadJob(db,tenant,Date.now(),sel);if(arg.difference==="1"){lastDiff=await getOfficeReadDifference(db,tenant,Date.now(),sel);data.difference=lastDiff}}
 }
 else if(path==="read-job"&&req.method==="POST"){
 if(b.action==="APPROVE_SINGLE_DIFFERENCE"||b.action==="APPROVE_DIFFERENCE"){approvalPosts++;assert.equal(b.confirm,true);if(tracking){data.job=await authorizeOfficeReadIntake(db,tenant,b.jobId,b.fingerprint,Date.now(),b.selection);approvedQueryId=data.job.id;data.approvalHttpStatus=202;return send({ok:true,data},202);}else data.job=await intake(b);}
 else {assert.equal(b.autoArchive||false,false);data.job=await completeQuery(b.from,b.to,b.sources,{[provider]:confirmation?[ettn,secondEttn]:[ettn],...(tracking?{DISPATCH_IN:dispatchIds}:{})});assert.equal(data.job?.state,"COMPLETE")}
 }
 else if(path==="archive-job"&&req.method==="POST"){
 if(b.action==="PREVIEW_SCOPE_INDEX")Object.assign(data,await repairScopeIndexStep(db,tenant,drive,{...b,previewOnly:true}));
 else if(b.action==="REPAIR_SCOPE_INDEX"){Object.assign(data,await repairScopeIndexStep(db,tenant,drive,b));const l=await lease();let applied=0;for(let i=0;i<=100;i++){const a=await repairScopeIndexStep(db,tenant,drive,{proofId:b.proofId,resumeOnly:true,lease:l});applied+=a.repaired;if(a.scope?.repair?.state!=="ACTIVE")break;}assert.equal(applied,b.approvedIds?.length??1);}
 else if(b.action==="UNDO_SCOPE_INDEX"){assert.equal(b.confirm,true);Object.assign(data,await undoScopeIndexRepair(db,tenant,"qa-owner",drive,b.receiptId))}
 else {assert.ok(seeded);data.scope=await stepScopeProof(db,tenant,drive,true)}
 }else throw Error("QA_UNKNOWN_PATH "+path);
 console.log("UI_HTTP",req.method,path,b.action||"");send({ok:true,data});
 }catch(e){if(confirmation&&String((e as Error).message)==="READ_DIFFERENCE_CHANGED")staleRejected++;else httpErrors.push(String((e as Error).message));console.error("UI_HTTP_ERROR",u.pathname,e);send({ok:false,error:{code:String((e as Error).message),message:String((e as Error).message)}},409)}
};
process.env.VITE_API_URL="http://127.0.0.1:5193";
const server=await createServer({root:frontend,configFile:false,plugins:[react(),{name:"qa-only",configureServer(s:any){s.middlewares.use(api)}}],server:{host:"127.0.0.1",port:5193,strictPort:true,hmr:false},define:{"import.meta.env.VITE_API_URL":JSON.stringify("http://127.0.0.1:5193")}});
let chrome:any,ws:any;const sleep=(n:number)=>new Promise(r=>setTimeout(r,n));
try{
 if(tracking)await seedTrackedDispatches();
 await server.listen();
 chrome=spawn("C:/Program Files/Google/Chrome/Application/chrome.exe",["--headless=new","--remote-debugging-port=9233","--remote-debugging-address=127.0.0.1","--user-data-dir="+join(dir,"chrome"),"--disable-background-networking","--disable-sync","--disable-extensions","--no-first-run","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1","--window-size=1440,1000","about:blank"],{stdio:"ignore"});
 const wait=async(fn:any,label:string)=>{const end=Date.now()+30000;while(Date.now()<end){try{const v=await fn();if(v)return v}catch{}await sleep(150)}throw Error("WAIT "+label)};
 const target=await wait(async()=>{const r=await fetch("http://127.0.0.1:9233/json/list");return (await r.json() as any[]).find(x=>x.type==="page")},"Chrome");
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise<void>((ok,bad)=>{ws.onopen=()=>ok();ws.onerror=bad});
 let id=0;const pending=new Map();const errors:string[]=[];const external:string[]=[];
 const call=(method:string,params:any={})=>new Promise<any>((ok,bad)=>{const i=++id;pending.set(i,{ok,bad});ws.send(JSON.stringify({id:i,method,params}))});
 ws.onmessage=(e:any)=>{const m=JSON.parse(String(e.data));if(m.id){const p=pending.get(m.id);pending.delete(m.id);if(m.error)p?.bad(Error(JSON.stringify(m.error)));else p?.ok(m.result)}else if(m.method==="Page.javascriptDialogOpening"){nativeDialogs++;void call("Page.handleJavaScriptDialog",{accept:!confirmation})}else if(m.method==="Runtime.exceptionThrown")errors.push(JSON.stringify(m.params));else if(m.method==="Network.requestWillBeSent"&&/^https?:/.test(m.params.request.url)&&!m.params.request.url.startsWith("http://127.0.0.1:5193/"))external.push(m.params.request.url)};
 await call("Page.enable");await call("Runtime.enable");await call("Network.enable");await call("Emulation.setDeviceMetricsOverride",{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 const evaluate=async(expression:string)=>{const r=await call("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value};
 const body=()=>evaluate("document.body.innerText");
 const click=async(label:string)=>{const js="Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim().startsWith("+JSON.stringify(label)+")&&!b.disabled)";await wait(()=>evaluate("!!("+js+")"),label);const pos=await evaluate("(()=>{const b="+js+";b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");await call("Input.dispatchMouseEvent",{type:"mousePressed",...pos,button:"left",clickCount:1});await call("Input.dispatchMouseEvent",{type:"mouseReleased",...pos,button:"left",clickCount:1});await sleep(200)};
 const shot=async(name:string)=>{const {cssContentSize:s}=await call("Page.getLayoutMetrics");const r=await call("Page.captureScreenshot",{format:"png",captureBeyondViewport:true,clip:{x:0,y:0,width:1440,height:Math.ceil(s.height),scale:1}});writeFileSync(join(evidence,name+".png"),Buffer.from(r.data,"base64"));console.log("SCREEN",name,s.height)};
 if(bulk){
  // Existing canonical intake function seeds one unrelated-to-approval ERP record; the
  // browser exercise starts directly with 101 index path differences.
  const identity=validateOfficeArchiveXml(original,{source:provider,ettn},owner,date,date);
  await ingest(f.c,tenant,{entry:{source:provider,ettn},identity,xml:original,pdf});
  await seedDrive();await stepScopeProof(db,tenant,drive,true);
 }
 await call("Page.navigate",{url:"http://127.0.0.1:5193/qa/isnet-filehub-preaccept/"});
 if(bulk){
 const locations=()=>f.sql.prepare("SELECT provider_file_id,relative_path FROM file_hub_locations WHERE storage_connection_id=? ORDER BY provider_file_id").all(config.connectionId);
 const originals=async()=>Promise.all([...bytes.entries()].map(async([id,b])=>({id,sha:await officePairSha(b)})));
 const initial=locations(),originalHashes=await originals(),docId=f.doc().id;
 const counts=async()=>({documents:f.count("accounting_documents"),assets:f.count("file_hub_assets"),relations:f.count("file_hub_relations"),puts:f.puts(),ledger:f.count("accounting_ledger_entries"),locations:locations().length,groups:await listScopeRepairGroups(db,tenant)});
 const start=await counts();assert.equal(start.documents,1);assert.equal(start.locations,102);
 await click("Aktarım ayrıntıları");await click("Yalnız PDF dizini ve yol kaydını mutabıkla");
 await wait(async()=>String(await body()).includes("Bu grup: 100 · Grup dışı: 1"),"100+1 preview");assert.deepEqual(locations(),initial);await shot("01-100-arti-1-onizleme");
 await click("Doğrulanmış grubu onayla (100)");await wait(async()=>(await listScopeRepairGroups(db,tenant)).some(g=>g.total===100),"100 receipts");
 await click("Dizin işlem makbuzlarını oku");await wait(async()=>String(await body()).includes("Toplam 100 · Uygulandı 100"),"first group receipt");
 const first=(await listScopeRepairGroups(db,tenant))[0];assert.equal(first.total,100);assert.equal(first.applied,100);
 const afterFirst=locations();assert.equal(afterFirst.filter((x:any,i:number)=>x.relative_path!==initial[i].relative_path).length,100);
 await shot("02-ilk-grup-makbuz");
 await click("Yalnız PDF dizini ve yol kaydını mutabıkla");await wait(async()=>String(await body()).includes("Bu grup: 1 · Grup dışı: 0"),"second group preview");
 const reject=await evaluate("(()=>{const el=document.querySelector('[aria-label=\"Doğrulanmış dizin önizlemesi\"] input[type=checkbox]');const id=el.getAttribute('aria-label').slice(5);el.click();return id})()");
 await wait(async()=>String(await body()).includes("Onaylanacak: 0 · Reddedilen: 1"),"reject checkbox");assert.equal(await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Doğrulanmış grubu onayla')).disabled"),true);
 await shot("03-reddedilen-aday");await click("Vazgeç");assert.deepEqual(locations(),afterFirst);assert.equal((await listScopeRepairGroups(db,tenant)).length,1);
 // A new operator preview and explicit approval of the formerly rejected item is a new decision.
 await click("Yalnız PDF dizini ve yol kaydını mutabıkla");await wait(async()=>String(await body()).includes("Onaylanacak: 1 · Reddedilen: 0"),"new explicit decision");
 await click("Doğrulanmış grubu onayla (1)");await wait(async()=>(await listScopeRepairGroups(db,tenant)).length===2,"second receipt");
 await click("Dizin işlem makbuzlarını oku");await wait(async()=>String(await body()).includes("Toplam 1 · Uygulandı 1"),"second group");await shot("04-ikinci-grup-makbuz");
 const applied=await counts();assert.equal(applied.groups.reduce((n,g)=>n+g.total,0),101);
 const allApplied=locations();assert.equal(allApplied.filter((x:any,i:number)=>x.relative_path!==initial[i].relative_path).length,101);
 await click("e-Belge Drive arşivini doğrula");await wait(async()=> (await getScopeProofView(db,tenant))?.state==="READY","repeat ready");assert.deepEqual(locations(),allApplied);assert.deepEqual(await counts(),applied);await shot("05-tekrar-tarama");
 await click("Grubu geri al (100)");await wait(async()=>String(await body()).includes("Grup geri alma: 100 / 100 doğrulandı."),"undo group");
 await wait(async()=> (await listScopeRepairGroups(db,tenant)).some(g=>g.repairId===first.repairId&&g.undone===100),"undo receipt");
 const final=await counts();assert.equal(final.documents,1);assert.equal(f.doc().id,docId);assert.equal(final.assets,start.assets);assert.equal(final.locations,start.locations);assert.equal(final.relations,start.relations);assert.equal(final.puts,start.puts);assert.equal(final.ledger,0);assert.deepEqual(await originals(),originalHashes);
 assert.equal(locations().filter((x:any,i:number)=>x.relative_path!==initial[i].relative_path).length,1);
 assert.equal((await listScopeRepairReceipts(db,tenant,first.repairId)).filter(x=>x.state==="UNDONE").length,100);
 assert.equal(final.groups.reduce((n,g)=>n+g.applied,0),1);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(httpErrors,[]);
 await shot("06-ilk-grup-geri-alindi");
 writeFileSync(join(evidence,"bulk-result.json"),JSON.stringify({pass:true,start,first,afterFirstChanged:100,rejected:reject,rejectedApplied:false,applied,final,docId,originals:originalHashes.length,originalsPreserved:true,remainingChanged:1,errors,external,httpErrors},null,2));
 console.log("BULK_PREACCEPT_PASS",JSON.stringify({start,applied,final,originals:originalHashes.length}));
 }else{
 if(tracking){
 await click("Bu ay");await evaluate("(()=>{const d=document.querySelectorAll('input[type=date]'),set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(d[0],'2026-12-14');d[0].dispatchEvent(new Event('input',{bubbles:true}));set.call(d[1],'2026-12-15');d[1].dispatchEvent(new Event('input',{bubbles:true}));})()");await click("Seçimi kaldır");
 await evaluate("Array.from(document.querySelectorAll('label')).filter(e=>['Gelen e-Fatura','Gelen e-İrsaliye'].includes(e.textContent.trim())).forEach(e=>e.querySelector('input').click())");
 await click("Yalnız Sorgula (Aktarım Yok)");await click("Salt okunur eşitleme farkı");
 await wait(()=>lastDiff?.counts?.matched===7&&lastDiff?.counts?.candidates===2&&lastDiff.from===trackingDate&&lastDiff.to===trackingTo,"7+2 manifest");await shot("01-7-es-2-aday");
 await click("Doğrulanacak eksikleri ERP");await click("Vazgeç");assert.equal(approvalPosts,0);
 await click("Doğrulanacak eksikleri ERP");f.sql.prepare("UPDATE json_store SET data=json_set(data,'$.updatedAt',json_extract(data,'$.updatedAt')-1) WHERE scope='ISNET_OFFICE_READ_V1' AND main_company_slug=?").run(tenant);
 await click("Onayla ve ERP alımını başlat");await wait(()=>staleRejected===1,"stale rejected");
 await wait(async()=>String(await body()).includes("Onay reddedildi")&&String(await body()).includes("READ_DIFFERENCE_CHANGED"),"visible rejection");await shot("02-kalici-ret");
 assert.equal(f.count("accounting_documents"),7);await click("Takibi kapat");
 await click("Yalnız Sorgula (Aktarım Yok)");await click("Salt okunur eşitleme farkı");await click("Doğrulanacak eksikleri ERP");await shot("03-onay-kapsami");
 // Reproduce previous local gate: ordinary polling becomes unavailable while the user reviews the immutable dialog.
 pollFault=true;await wait(async()=>String(await body()).includes("Durum doğrulanmadı"),"ordinary poll failure");await shot("04-poll-hatasi-acik-onay");
 pollFault=false;
 await evaluate("(()=>{const b=Array.from(document.querySelectorAll('dialog[open] button')).find(x=>x.textContent.includes('Onayla ve ERP'));b.click();b.click()})()");
 await wait(()=>!!approvedQueryId,"accepted POST");await wait(async()=>String(await body()).includes("Onay kaydedildi"),"waiting visible");await shot("05-bekleyen-is");
 assert.equal(approvalPosts,2);assert.equal(f.count("accounting_documents"),7);
 const exact=await getOfficeManualApproval(db,tenant,Date.now(),approvedQueryId);assert.equal(exact?.autoArchiveState,"WAITING");assert.equal(exact?.approvedCount,2);
 await assert.rejects(authorizeOfficeReadIntake(db,tenant,approvedQueryId,lastDiff.fingerprint),/READ_MANIFEST_REQUIRED/);
 // Close the document entirely; office work remains durable. Reload without browser cache/session tracking.
 await evaluate("sessionStorage.clear()");await call("Page.navigate",{url:"about:blank"});await sleep(300);
 const other=await completeQuery(date,date,["ARCHIVE_OUT"],{});assert.ok(other&&other.id!==approvedQueryId);
 await call("Page.navigate",{url:"http://127.0.0.1:5193/qa/isnet-filehub-preaccept/"});
 await wait(async()=>String(await body()).includes("Onay kaydedildi")&&String(await body()).includes(approvedQueryId),"cold pending restore");await shot("06-soguk-baslat-bekleyen");
 await intake({approved:true,jobId:approvedQueryId});
 await wait(async()=>String(await body()).includes("ERP alımı tamamlandı")&&String(await body()).includes("2 yeni ERP"),"exact receipt");await shot("07-tek-makbuz");
 const receipt=await getOfficeIntakeJob(db,tenant,Date.now(),approvedQueryId);assert.ok(String(await body()).includes(receipt!.id));assert.equal(receipt?.registered,2);assert.equal(receipt?.state,"COMPLETE");assert.equal(receipt?.queryId,approvedQueryId);
 const previous=await getOfficeReadJob(db,tenant,Date.now(),{jobId:approvedQueryId});assert.equal(previous?.id,approvedQueryId);
 const after=await stats();assert.equal(after.documents,9);assert.equal(after.puts,18);assert.equal(after.ledger,0);
 for(const r of oldRows)assert.deepEqual(f.sql.prepare("SELECT * FROM accounting_documents WHERE id=?").get(r.id),r);
 assert.equal(approvalPosts,2);assert.equal(nativeDialogs,0);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(httpErrors,[]);
 writeFileSync(join(evidence,"tracking-result.json"),JSON.stringify({pass:true,matched:7,candidates:2,approvalPosts,nativeDialogs,staleRejected,queryId:approvedQueryId,otherQueryId:other.id,receipt,after,oldRowsPreserved:7,errors,external,httpErrors},null,2));console.log("TRACKING_PASS",JSON.stringify({queryId:approvedQueryId,receiptId:receipt?.id,documents:after.documents,oldRowsPreserved:7}));
 }else if(confirmation){
 await click("Bu ay");await click("Seçimi kaldır");await evaluate("Array.from(document.querySelectorAll('label')).find(e=>e.textContent.trim()==='Gelen e-Fatura').querySelector('input').click()");
 await click("Yalnız Sorgula (Aktarım Yok)");await click("Salt okunur eşitleme farkı");
 await click("Doğrulanacak eksikleri ERP");await wait(()=>evaluate("!!document.querySelector('dialog[open]')"),"app dialog");
 assert.equal(await evaluate("document.activeElement.textContent.trim()"),"Vazgeç");assert.equal(approvalPosts,0);
 const dialogText=await evaluate("document.querySelector('dialog[open]').innerText");assert.ok(dialogText.includes(tenant)&&dialogText.includes(ettn)&&dialogText.includes(secondEttn)&&dialogText.includes("Aday sayısı")&&dialogText.includes("2026-12-01"));await shot("01-onay-kapsami");
 await call("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});await call("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});await wait(()=>evaluate("!document.querySelector('dialog[open]')"),"escape cancel");assert.equal(approvalPosts,0);
 await click("Doğrulanacak eksikleri ERP");await click("Vazgeç");assert.equal(approvalPosts,0);assert.equal(f.count("accounting_documents"),0);await shot("02-iptal");
 await click("Doğrulanacak eksikleri ERP");
 // Drift occurs after the modal is open; the actual canonical server rejects old fingerprint.
 f.sql.prepare("UPDATE json_store SET data=json_set(data,'$.updatedAt',json_extract(data,'$.updatedAt')-1) WHERE scope='ISNET_OFFICE_READ_V1' AND main_company_slug=?").run(tenant);
 await click("Onayla ve ERP alımını başlat");await wait(()=>staleRejected===1,"stale manifest rejected");assert.equal(f.count("accounting_documents"),0);assert.equal(f.puts(),0);await shot("03-eski-manifest-reddi");
 await click("Yalnız Sorgula (Aktarım Yok)");await click("Salt okunur eşitleme farkı");await click("Doğrulanacak eksikleri ERP");
 // Both clicks occur in same JS turn, even if React hasn't rendered the close yet.
 await evaluate("(()=>{const b=Array.from(document.querySelectorAll('dialog[open] button')).find(x=>x.textContent.includes('Onayla ve ERP'));b.click();b.click()})()");
 await wait(()=>f.count("accounting_documents")===2,"ERP receipt");await wait(async()=>String(await body()).includes("2 yeni ERP"),"visible receipt");await shot("04-erp-makbuzu");
 const after=await stats();assert.equal(approvalPosts,2);assert.equal(nativeDialogs,0);assert.equal(after.documents,2);assert.equal(after.assets,4);assert.equal(after.puts,4);assert.equal(after.ledger,0);assert.equal(after.receipt?.registered,2);assert.equal(after.receipt?.state,"COMPLETE");assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(httpErrors,[]);
 writeFileSync(join(evidence,"confirmation-result.json"),JSON.stringify({pass:true,approvalPosts,nativeDialogs,staleRejected,cancelPosts:0,after,errors,external,httpErrors},null,2));console.log("CONFIRMATION_PASS",JSON.stringify({approvalPosts,nativeDialogs,staleRejected,documents:after.documents,receipt:after.receipt?.id}));
 }else{
 await click("Bu ay");await click("Seçimi kaldır");await evaluate("Array.from(document.querySelectorAll('label')).find(e=>e.textContent.trim()==='Gelen e-Fatura').querySelector('input').click()");
 await click("Yalnız Sorgula (Aktarım Yok)");await click("Salt okunur eşitleme farkı");await wait(async()=>String(await body()).includes(ettn),"ETTN");await shot("01-sorgu");
 await click("Yalnız bu ETTN");await click("Onayla ve ERP alımını başlat");await wait(async()=>f.count("accounting_documents")===1,"ERP kayıt");await wait(async()=>String(await body()).includes("1 yeni ERP"),"ERP makbuz");await shot("02-erp-makbuz");
 await click("Aktarım ayrıntıları");await click("e-Belge Drive arşivini doğrula");await click("Yalnız PDF dizini ve yol kaydını mutabıkla");await wait(async()=>String(await body()).includes("Doğrulanmış dizin önizlemesi"),"preview");assert.equal((await stats()).pdfPath,oldPath);await shot("03-drive-onizleme");
 await click("Doğrulanmış grubu onayla (1)");await wait(async()=> (await stats()).pdfPath===newPath,"index applied");await click("Dizin işlem makbuzlarını oku");await wait(async()=>String(await body()).includes("Uygulandı"),"receipt applied");await shot("04-drive-makbuz");
 await click("Bu indeks işlemini geri al");await wait(async()=>String(await body()).includes("Geri alındı"),"receipt undone");assert.equal((await stats()).pdfPath,oldPath);await shot("05-geri-alma");
 const before=await stats();await click("Yalnız Sorgula (Aktarım Yok)");await click("Salt okunur eşitleme farkı");await wait(async()=>lastDiff?.counts?.matched===1,"matched repeat");await shot("06-yeniden-sorgu");
 const after=await stats();assert.equal(after.docId,before.docId);assert.equal(after.documents,1);assert.equal(after.assets,2);assert.equal(after.relations,2);assert.equal(after.puts,2);assert.equal(after.ledger,0);assert.equal(after.posted,null);assert.equal(after.repairReceipts.length,1);assert.equal(after.repairReceipts[0].state,"UNDONE");assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(httpErrors,[]);
 writeFileSync(join(evidence,"browser-result.json"),JSON.stringify({pass:true,environment:"real React + SQLite + synthetic provider adapters; no Worker auth or live service",before,after,errors,external,httpErrors},null,2));console.log("BROWSER_PREACCEPT_PASS",JSON.stringify(after));
 }
 }
}catch(e){console.error(e);writeFileSync(join(evidence,"browser-failure.txt"),String(e));process.exitCode=1}
finally{ws?.close();chrome?.kill();await server.close();globalThis.fetch=fetchLocal;f.sql.close();try{rmSync(dir,{recursive:true,force:true})}catch{}}

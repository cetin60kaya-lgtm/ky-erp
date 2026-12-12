// Targeted Chromium acceptance of the actual review components. Synthetic API only;
// the canonical Worker pricing-runtime-smoke separately exercises real local D1 HTTP.
import test from "node:test";
import assert from "node:assert/strict";
import process from "node:process";
import {Buffer} from "node:buffer";
import {createServer} from "node:http";
import {execFile,execFileSync} from "node:child_process";
import {promisify} from "node:util";
import {existsSync,mkdtempSync,readFileSync,writeFileSync,rmSync,statSync} from "node:fs";
import {tmpdir} from "node:os";
import {resolve,join,relative,extname} from "node:path";
const enabled=process.env.KYERP_EBELGE_BROWSER_QA==="1"||(process.env.CI==="true"&&String(process.env.GITHUB_HEAD_REF||"").startsWith("codex/ebelge-fiyat-cift-cari-"));
const exec=promisify(execFile);
test("actual e-Belge review components in Chromium desktop/mobile with synthetic API",{skip:!enabled,timeout:150000},async()=>{
 const {build}=await import("vite"),{default:react}=await import("@vitejs/plugin-react");
 const root=process.cwd(),fixture=mkdtempSync(resolve(root,"scripts/.ebelge-browser-")),out=join(fixture,"out");
 let server;
 try{
  const chrome=process.env.CHROME_BIN||["google-chrome","google-chrome-stable","chromium","chromium-browser"].map(n=>{try{return execFileSync("which",[n],{encoding:"utf8",timeout:2000}).trim()}catch{return ""}}).find(Boolean);
  assert.ok(chrome,"Chromium required; no browser PASS without execution");
  writeFileSync(join(fixture,"index.html"),'<!doctype html><meta charset="utf-8"><div id="root"></div><pre id="qa-proof"></pre><script type="module" src="./entry.jsx"></script>');
  writeFileSync(join(fixture,"api.js"),[
   'export const calls=[]; let approved=false; const roles=new Map(); const token="a".repeat(64);',
   'const candidate=()=>({token,price:"8.5000",scopeConfirmed:approved,workKey:"ORDER1",scope:{variant:"V1",technique:"PRINT",specification:"front",season:"S1",productionYear:2027,minQty:100}});',
   'const roleRead=p=>({mainCompanySlug:p.mainCompanySlug,documentId:p.documentId,partyId:p.partyId,readOnly:true,officialRemainingVerified:false,reasons:[],existingDrafts:[],units:[{unit:"C62",sourceQuantity:100,reservedQuantity:0,internalRemaining:100}],canApproveRole:true,authorization:{state:roles.get(p.documentId)||"UNREVIEWED",canReview:!roles.has(p.documentId),reviewToken:"role-"+p.documentId,canPrepare:roles.get(p.documentId)==="CUSTOMER_WORK"}});',
   'export async function apiGet(path,p){calls.push({method:"GET",path,p});if(path.endsWith("source-line-reference"))return {ok:true,data:{documentId:p.documentId,lineId:p.lineId,partyId:p.partyId,currency:p.currency,transferAllowed:false,sendAllowed:false,canApprove:true,canRequestTransfer:true,scopeReviewReady:true,candidates:[candidate()]}};if(path.endsWith("operator-incoming-source-review"))return {ok:true,data:roleRead(p)};throw Error("Unexpected GET "+path);}',
   'export async function apiPost(path,p){calls.push({method:"POST",path,p});if(!p.confirmed)throw Error("Missing explicit confirmation");if(path.endsWith("source-line-reference/approve")){if(p.token!==token)throw Error("bad token");approved=true;return {ok:true,data:{token,status:"SCOPE_RECORDED",transferAllowed:false,sendAllowed:false}};}if(path.endsWith("source-line-reference/transfer")){if(!approved||p.token!==token)throw Error("unapproved");return {ok:true,data:{...p,saveRequired:true,sendAllowed:false,pricePatch:{price:"8.5000",approvedPriceToken:token}}};}if(path.endsWith("operator-incoming-source-review/approve")){if(p.expectedToken!=="role-"+p.documentId)throw Error("wrong role token");roles.set(p.documentId,p.role);return {ok:true,data:{...roleRead(p),sendAllowed:false}};}throw Error("Unexpected POST "+path);}'
  ].join("\n"));
  writeFileSync(join(fixture,"entry.jsx"),[
   'import React,{useState} from "react";import {createRoot} from "react-dom/client";',
   'import Price from "../../src/pages/modules/muhasebe/EBelgeApprovedPriceReview.jsx";import Role from "../../src/pages/modules/muhasebe/EBelgeIncomingSourceReview.jsx";import {calls} from "./api.js";',
   'let confirmNext=false;window.confirm=()=>confirmNext;const applied=[],prepared=[],checks=[];',
   'const original={sourceDocumentId:"dispatch",sourceLineId:"line1",quantity:"100",unit:"C62",price:"0",vatRate:"20",discountRate:"0"};',
   'function App(){const [line,setLine]=useState(original);return <><section id="price"><button id="discount" onClick={()=>setLine(l=>({...l,discountRate:"10"}))}>discount</button><button id="no-discount" onClick={()=>setLine(l=>({...l,discountRate:"0"}))}>no discount</button><output id="line">{JSON.stringify(line)}</output><Price slug="fixture" partyId="c1" currency="TRY" line={line} issueDate="2026-12-11" scenario="TICARIFATURA" onApplyPrice={p=>{applied.push(p);setLine(l=>({...l,...p.pricePatch}))}}/></section>{["work","buy"].map(id=><section key={id} id={id}><Role slug="fixture" row={{id,companyId:"c1"}} onPrepare={r=>prepared.push(r.id)}/></section>)}</>}',
   'createRoot(document.getElementById("root")).render(<App/>);',
   'const pause=()=>new Promise(r=>setTimeout(r,20));async function wait(fn,msg){for(let i=0;i<150;i++){const v=fn();if(v)return v;await pause()}throw Error(msg)}',
   'const q=(id,s)=>document.querySelector("#"+id+" "+s);const btn=(id,text)=>[...document.querySelectorAll("#"+id+" button")].find(b=>b.textContent.trim()===text);const click=async(id,text)=>{const b=await wait(()=>btn(id,text),"button missing "+id+" "+text);if(b.disabled)throw Error("button disabled "+text);b.click();await pause()};',
   'function check(value,name){if(!value)throw Error(name);checks.push(name)}const posts=()=>calls.filter(x=>x.method==="POST");',
   'function fill(node,value){const proto=node.tagName==="SELECT"?HTMLSelectElement.prototype:HTMLTextAreaElement.prototype;Object.getOwnPropertyDescriptor(proto,"value").set.call(node,value);node.dispatchEvent(new Event(node.tagName==="SELECT"?"change":"input",{bubbles:true}));}',
   'async function role(id,value){q(id,"summary").click();await click(id,"Kaynak durumunu oku");await wait(()=>q(id,"select"),"role selector");check(!btn(id,"İç sevk taslağı hazırla"),id+" cannot prepare before approval");fill(q(id,"select"),value);await pause();fill(q(id,"textarea"),"Synthetic evidence checked for this document");await pause();check(btn(id,"Belge iş türünü onayla").disabled,id+" explicit checkbox required");q(id,"input[type=checkbox]").click();await pause();confirmNext=true;await click(id,"Belge iş türünü onayla");await wait(()=>!q(id,"select"),"role approval readback");}',
   'async function run(){await wait(()=>q("price","summary"),"app mount");q("price","summary").click();await click("price","Onaylı fiyatları sorgula");await wait(()=>btn("price","Kapsamı seç"),"price candidate");check(posts().length===0&&applied.length===0,"read alone never writes");check(!btn("price","Onaylı fiyatı taslağa aktar"),"no transfer before scope");await click("price","Kapsamı seç");await wait(()=>q("price","textarea"),"scope note");fill(q("price","textarea"),"Synthetic exact order and model evidence");await pause();check(btn("price","Kapsam incelemesini onayla").disabled,"scope explicit checkbox required");q("price","input[type=checkbox]").click();await pause();confirmNext=false;await click("price","Kapsam incelemesini onayla");check(posts().length===0,"cancelled scope confirmation no write");confirmNext=true;await click("price","Kapsam incelemesini onayla");await wait(()=>btn("price","Onaylı fiyatı taslağa aktar"),"approved scope readback");check(applied.length===0,"scope approval does not apply price");document.getElementById("discount").click();await pause();check(btn("price","Onaylı fiyatı taslağa aktar").disabled,"discount blocks approved transfer");document.getElementById("no-discount").click();await pause();confirmNext=false;await click("price","Onaylı fiyatı taslağa aktar");check(applied.length===0&&posts().length===1,"cancelled price transfer no mutation");confirmNext=true;await click("price","Onaylı fiyatı taslağa aktar");await wait(()=>applied.length===1,"price callback");const saved=JSON.parse(document.getElementById("line").textContent);check(saved.price==="8.5000"&&saved.vatRate==="20"&&saved.quantity==="100"&&saved.discountRate==="0"&&saved.sourceLineId==="line1","fixture consumer received price-only patch");check(applied[0].saveRequired===true&&applied[0].sendAllowed===false,"explicit save required; send closed");await role("work","CUSTOMER_WORK");await click("work","İç sevk taslağı hazırla");check(prepared.join(",")==="work","customer work prepare callback");await role("buy","SUPPLIER_PURCHASE");check(!btn("buy","İç sevk taslağı hazırla")&&prepared.join(",")==="work","supplier never offers dispatch");check(posts().length===4&&posts().every(x=>x.p.confirmed===true),"only four explicitly confirmed synthetic requests");}',
   'run().then(()=>finish("PASS")).catch(e=>finish("FAIL",e.message));function finish(status,error=""){const el=document.getElementById("qa-proof");el.dataset.status=status;el.textContent=btoa(unescape(encodeURIComponent(JSON.stringify({status,error,checks,viewport:[innerWidth,innerHeight],scope:"actual review components / synthetic API / fixture consumer"}))));}'
  ].join("\n"));
  await build({configFile:false,publicDir:false,plugins:[{name:"ebelge-qa-isolated-api",enforce:"pre",resolveId(source){if(/\/utils\/api(?:\.js)?$/.test(source))return join(fixture,"api.js")}},react()],build:{outDir:out,emptyOutDir:true,rollupOptions:{input:join(fixture,"index.html")}}});
  const html=join(out,relative(root,join(fixture,"index.html")));assert.ok(existsSync(html),"fixture build missing");
  const mime={".html":"text/html",".js":"text/javascript",".css":"text/css"};
  server=createServer((req,res)=>{const u=new URL(req.url,"http://127.0.0.1"),p=u.pathname==="/"?html:resolve(out,"."+decodeURIComponent(u.pathname));if(!p.startsWith(out+"/")||!existsSync(p)||!statSync(p).isFile()){res.writeHead(404);res.end();return}res.writeHead(200,{"Content-Type":mime[extname(p)]||"application/octet-stream","Cache-Control":"no-store"});res.end(readFileSync(p))});
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  for(const [name,size] of [["desktop","1365,900"],["mobile","390,844"]]){
   const profile=mkdtempSync(join(tmpdir(),"kyerp-ebelge-browser-"));
   try{const {stdout}=await exec(chrome,["--headless=new","--no-sandbox","--disable-gpu","--disable-dev-shm-usage","--disable-background-networking","--no-first-run","--window-size="+size,"--user-data-dir="+profile,"--virtual-time-budget=18000","--dump-dom","http://127.0.0.1:"+server.address().port+"/"],{timeout:55000,maxBuffer:8*1024*1024});
    const encoded=stdout.match(/<pre id="qa-proof"[^>]*>([A-Za-z0-9+/=]+)<\/pre>/)?.[1];assert.ok(encoded,name+" proof missing");const proof=JSON.parse(Buffer.from(encoded,"base64").toString("utf8"));assert.equal(proof.status,"PASS",JSON.stringify(proof));assert.ok(proof.checks.length>=13);console.log("EBELGE_BROWSER_COMPONENT_QA "+name+" "+JSON.stringify(proof));
   }finally{rmSync(profile,{recursive:true,force:true})}
  }
 }finally{if(server)await new Promise(r=>server.close(r));rmSync(fixture,{recursive:true,force:true})}
});

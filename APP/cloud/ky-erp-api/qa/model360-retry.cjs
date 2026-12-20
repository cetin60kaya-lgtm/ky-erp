const { chromium }=require("playwright-core");
const assert=require("node:assert/strict"),fs=require("fs"),path=require("path");
const dir=path.resolve("../../app/ky-erp-frontend/src/components/shared");
const mock=String.raw`
const profile={user:{role:"ADMIN",id:"test"}};
export const useAuth=()=>profile;
const id="MODEL-1234";
window.counts={design:0,identity:0,production:0};
export const getDesignModel=async()=>{
 if(++counts.design===1)throw Error("temporary");
 return {id,companyId:"corp",modelName:"M-1234",mainImage:{updatedAt:counts.design,previewUrl:"/api/model.jpg"}};
};
export const getProductionCenterModel=async()=>{counts.production++;return {id,modelName:"M-1234"}};
export const apiGet=async url=>{
 if(url==="/model-files/"+id+"/document-center")return {items:[{id:"doc1",kind:"FATURA",direction:"OUTGOING",number:"HKN202612200001",files:[{role:"XML",id:"xml"},{role:"PDF",id:"pdf"}]}]};
 if(url.endsWith("/identity")){counts.identity++;return {id,modelName:"M-1234",source:"CANONICAL_MODEL_RECORDS",qrUrl:"https://kyerp.net/mobile/desen/"+id}}
 if(url==="/model-files/"+id)return [["model.jpg","MODEL_IMAGE"],["layout.png","PLACEMENT"],["plate.psd","MODEL_SOURCE"]].map(([fileName,role])=>({id:fileName,fileName,role,relativePath:"test/"+fileName}));
 return {};
};
export const apiFetch=async()=>new Blob([Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="),c=>c.charCodeAt(0))],{type:"image/png"});
export const API_BASE="",apiUrl=x=>x,apiUpload=()=>{},apiPost=()=>{},createProductionCenterEntry=()=>{},patchBoyahaneJob=()=>{},listBoyahaneJobs=async()=>[];
`;
(async()=>{
const out=await require("esbuild").build({stdin:{contents:'import {createRoot} from "react-dom/client"; import Modal from "./Model360Modal.jsx";createRoot(document.getElementById("app")).render(<Modal modelId="MODEL-1234" activeMainCompany={{slug:"test"}} onClose={()=>{}}/>);',resolveDir:dir,loader:"jsx"},jsx:"automatic",bundle:true,write:false,platform:"browser",loader:{".css":"empty",".js":"jsx"},plugins:[{name:"fixture",setup(b){
 b.onResolve({filter:/\/(AuthContext|api|productionCenterApi|desenWorkflowApi|boyahaneWorkflowApi)$/},()=>({path:"mock",namespace:"test"}));
 b.onLoad({filter:/.*/,namespace:"test"},()=>({contents:mock}));
 b.onResolve({filter:/\/(Model360TechnicalSheet|InvoiceMailWorkspace|DesenArchivePreview)$/},()=>({path:"unused",namespace:"stub"}));
 b.onLoad({filter:/.*/,namespace:"stub"},()=>({contents:"export default ()=>null"}));
}}]});
const browser=await chromium.launch({channel:"chrome",headless:true});
try{
 const page=await browser.newPage();
 page.setDefaultTimeout(3000);
 await page.route("**/*",route=>route.abort());
 page.on("pageerror",e=>console.error(e.message));
 await page.setContent('<div id="app"></div>');
 await page.addScriptTag({content:out.outputFiles[0].text});
 await page.locator(".m360-issues").waitFor();
 await page.getByRole("button",{name:"DESEN",exact:true}).click();
 await page.locator(".m360-issues").waitFor({state:"detached"});
 await page.locator(".m360-qr a").waitFor();
 const qr=await page.locator(".m360-qr a").getAttribute("href");
 assert.equal(qr,"https://kyerp.net/mobile/desen/MODEL-1234");
 await page.waitForTimeout(150);
 const body=await page.locator("body").textContent();
 for(const file of ["model.jpg","layout.png","plate.psd"])assert.ok(body.includes(file),file);
 await page.getByRole("button",{name:"Genel",exact:true}).click();
 await page.waitForTimeout(100);
 const calls=await page.evaluate(()=>window.counts);
 assert.deepEqual(calls,{design:2,identity:1,production:1});
 const image=page.locator('img[src^="blob:"]').first();
 await image.waitFor();
 const original=await image.getAttribute("src");
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent("kyerp:production-refresh",{detail:{modelId:"MODEL-1234"}})));
 await page.waitForFunction(old=>Array.from(document.images).some(i=>i.src.startsWith("blob:")&&i.src!==old&&i.naturalWidth),original);
 assert.equal(await page.locator(".m360-qr a").getAttribute("href"),qr);
 assert.equal(await page.evaluate(old=>Array.from(document.images).some(i=>i.src===old),original),false);
 await page.getByRole("button",{name:"Muhasebe & Belgeler",exact:true}).click();
 const invoice=page.locator(".mdc-row").filter({hasText:"HKN202612200001"});
 await invoice.waitFor();
 assert.equal(await invoice.count(),1);
 for(const role of ["XML","PDF"])assert.equal(await invoice.getByRole("button",{name:role,exact:true}).count(),1);
 console.log({qr,calls,files:3,previewReplaced:true,invoices:1,xml:1,pdf:1});
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

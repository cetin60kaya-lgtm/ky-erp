import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
const helper=read("../../public/guvenlik/install-helper.js");
function launch({userAgent="Windows NT 10.0",platform="Win32",maxTouchPoints=0,standalone=false}={}){
 const listeners={},nodes={},registrations=[];
 function node(selector){return nodes[selector]??=( {classList:{add(){},remove(){},toggle(){}},addEventListener(name,handler){this[name]=handler}} );}
 const window={matchMedia:()=>({matches:standalone}),addEventListener:(name,handler)=>{listeners[name]=handler}};
 const document={readyState:"complete",querySelector:node,documentElement:node("html")};
 const navigator={userAgent,platform,maxTouchPoints,serviceWorker:{register:(...args)=>{registrations.push(args);return Promise.resolve({})}}};
 runInNewContext(helper,{window,document,navigator,URL,location:{href:"https://security.kyerp.net/guvenlik/"},history:{replaceState(){}},console,setTimeout,clearTimeout});
 return {nodes,listeners,registrations};
}
test("desktop registers only canonical PWA and invokes the browser prompt on explicit click",async()=>{
 const {nodes,listeners,registrations}=launch();
 assert.equal(registrations.length,1);
 assert.equal(registrations[0][0],"/guvenlik/sw.js");
 assert.equal(registrations[0][1].scope,"/guvenlik/");
 let invoked=0;
 listeners.beforeinstallprompt({preventDefault(){},prompt:async()=>{invoked++},userChoice:Promise.resolve({outcome:"accepted"})});
 assert.equal(invoked,0);
 await nodes["#installButton"].click({preventDefault(){},stopImmediatePropagation(){}});
 assert.equal(invoked,1);
});
test("iPad desktop user agent and standalone installation do not enter the PC installer",()=>{
 for(const opts of [{userAgent:"Macintosh",platform:"MacIntel",maxTouchPoints:5},{standalone:true}]){
   const result=launch(opts);
   assert.equal(result.registrations.length,0);
   assert.equal(result.nodes["#desktopInstallNote"],undefined);
 }
});
test("desktop ERP launch keeps authentication and existing PWA identity",()=>{
 const app=read("../../public/guvenlik/app.js");
 const pro=read("./main.jsx");
 const manifest=JSON.parse(read("../../public/guvenlik/manifest.webmanifest"));
 assert.equal(manifest.id,"/guvenlik/");
 assert.equal(manifest.start_url,"/guvenlik/");
 assert.match(app,/if\(isDesktop\(\)\)\{location.replace\("\/guvenlik\/pro\/\?workspace=1"\)/);
 assert.match(pro,/get\("workspace"\)==="1"/);
 assert.match(pro,/<LoginPage/);
 assert.match(pro,/<AuthProvider>/);
 assert.match(read("../../public/guvenlik/index.html"),/href="\/guvenlik\/pro\/\?workspace=1"/);
});

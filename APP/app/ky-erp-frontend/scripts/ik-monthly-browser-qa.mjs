// Isolated real Chromium run of the actual monthly controller, synthetic API and session.
// Only a localhost fixture is built; no production routes, credentials or data.
import { build } from "vite";
import react from "@vitejs/plugin-react";
import { createServer } from "node:http";
import { execFile,execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { existsSync,mkdtempSync,readFileSync,rmSync,statSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve,join,extname } from "node:path";
const temp=mkdtempSync(join(tmpdir(),"kyerp-ik-qa-"));
const fixture=resolve("scripts/ik-monthly-qa");
const exec=promisify(execFile);
const chrome=process.env.CHROME_BIN||["google-chrome","google-chrome-stable","chromium","chromium-browser"].map(name=>{try{return execFileSync("which",[name],{encoding:"utf8",timeout:2000}).trim()}catch{return ""}}).find(Boolean);
if(!chrome)throw Error("Chromium missing: UI acceptance cannot be marked PASS");
const mime={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".json":"application/json",".svg":"image/svg+xml",".woff2":"font/woff2"};
let server;
try{
 await build({configFile:false,publicDir:false,plugins:[{name:"ik-qa-only",enforce:"pre",resolveId(source){if(/\/services\/ik\/monthlyApi(?:\.js)?$/.test(source))return resolve(fixture,"api.js");if(/\/context\/AuthContext(?:\.jsx)?$/.test(source))return resolve(fixture,"auth.js");if(/\/services\/printService(?:\.js)?$/.test(source)||/\/utils\/excelExport(?:\.js)?$/.test(source))return resolve(fixture,"outputs.js")}},react()],build:{outDir:temp,emptyOutDir:true,rollupOptions:{input:resolve(fixture,"index.html")}}});
 const html=join(temp,"scripts/ik-monthly-qa/index.html");
 if(!existsSync(html))throw Error("Fixture output missing");
 server=createServer((req,res)=>{
  const url=new URL(req.url,"http://127.0.0.1");
  const path=url.pathname==="/"?html:resolve(temp,"."+decodeURIComponent(url.pathname));
  if(!path.startsWith(temp+"/")||!existsSync(path)||!statSync(path).isFile()){res.writeHead(404);res.end();return}
  res.writeHead(200,{"Content-Type":mime[extname(path)]||"application/octet-stream","Cache-Control":"no-store"});res.end(readFileSync(path));
 });
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 for(const [name,size,role] of [["desktop","1365,900","SUPER_ADMIN"],["mobile","390,844","SUPER_ADMIN"],["company-admin","1365,900","COMPANY_ADMIN"],["accountant","390,844","ACCOUNTANT"]]){
  const profile=mkdtempSync(join(tmpdir(),"kyerp-ik-profile-"));
  try{
   const {stdout}=await exec(chrome,["--headless=new","--no-sandbox","--disable-gpu","--disable-dev-shm-usage","--disable-background-networking","--no-first-run","--hide-scrollbars","--window-size="+size,"--user-data-dir="+profile,"--virtual-time-budget=22000","--dump-dom","http://127.0.0.1:"+server.address().port+"/?role="+role],{timeout:65000,maxBuffer:8*1024*1024});
   const encoded=stdout.match(/<pre id="qa-proof"[^>]*>([A-Za-z0-9+/=]+)<\/pre>/)?.[1];
   const proof=encoded?JSON.parse(Buffer.from(encoded,"base64").toString("utf8")):null;
   if(!proof||!stdout.includes('data-status="PASS"'))throw Error(name+" UI acceptance failed: "+JSON.stringify(proof||{status:stdout.match(/data-status="[^"]+"/)?.[0],length:stdout.length}));
   console.log(name+" PASS "+JSON.stringify({sections:proof.sections,modals:proof.modals,actions:proof.actions,inventory:proof.inventory.map(x=>({section:x.section,visibleButtons:x.buttons.length})),role:proof.role,viewport:proof.viewport}));
  }finally{rmSync(profile,{recursive:true,force:true})}
 }
}finally{if(server)await new Promise(resolve=>server.close(resolve));rmSync(temp,{recursive:true,force:true})}

import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
// Real workerd runtime at the exact production compatibility date and flags.
// Request construction alone reproduces the unsupported option: no network,
// no credentials, no production binding, no real PDF or invoice.
test("production-compatible workerd rejects redirect:error before HTTP; manual is valid",async()=>{
 const config=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8"));
 assert.equal(config.compatibility_date,"2026-07-11");
 assert.ok(!config.compatibility_flags.includes("fetch_redirect_error"));
 const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:`export default {async fetch(){
  const target="https://www.googleapis.com/drive/v3/files/fixture?alt=media";
  let oldMode="ACCEPTED";try{new Request(target,{redirect:"error"})}catch(e){oldMode=e.name}
  const safe=new Request(target,{redirect:"manual"});
  return Response.json({oldMode,manualMode:safe.redirect});
 }};`,compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags}));
 try{const response=await mf.dispatchFetch("http://localhost/");assert.equal(response.status,200);assert.deepEqual(await response.json(),{oldMode:"TypeError",manualMode:"manual"})}finally{await mf.dispose()}
});

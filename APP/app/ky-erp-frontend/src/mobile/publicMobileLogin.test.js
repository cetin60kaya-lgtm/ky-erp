import test from "node:test";
import assert from "node:assert/strict";
import {publicMobileRequest} from "./publicMobileLogin.js";
test("public company lookup and personnel login never attach manager credentials",async()=>{
 const calls=[];const original=globalThis.fetch;
 globalThis.fetch=async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify({ok:true,data:[]}),{status:200,headers:{"Content-Type":"application/json"}});};
 try{
  assert.equal((await publicMobileRequest("https://api.kyerp.net/api","employee-portal/companies")).ok,true);
  assert.equal((await publicMobileRequest("https://api.kyerp.net/api","auth/login",{body:{username:"example--test",password:"test-only",turnstileToken:"test"}})).ok,true);
  for(const {options} of calls){assert.equal(options.credentials,"omit");assert.equal(options.cache,"no-store");assert.equal(options.headers.Authorization,undefined);assert.equal(options.headers["X-KYERP-Tenant-Slug"],undefined);}
  assert.deepEqual(calls[0].options.headers,{Accept:"application/json"});
  assert.equal(calls[1].options.method,"POST");
  await assert.rejects(publicMobileRequest("https://api.kyerp.net/api","employee-portal/account"));
 }finally{globalThis.fetch=original;}
});
test("public login returns visible error instead of empty success on network failure",async()=>{
 const original=globalThis.fetch;globalThis.fetch=async()=>{throw Error("network")};
 try{const r=await publicMobileRequest("https://api.kyerp.net/api","employee-portal/companies");assert.equal(r.ok,false);assert.equal(r.status,0);assert.ok(r.message);}
 finally{globalThis.fetch=original;}
});

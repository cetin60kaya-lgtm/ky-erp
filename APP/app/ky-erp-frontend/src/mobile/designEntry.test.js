import test from "node:test";
import {setImmediate} from "node:timers";
import assert from "node:assert/strict";
import {designQrPath,designDeviceApproved,designRoleAllowed,createDesignImageGate,designEntryRoute,designDeviceKind} from "./designEntry.js";
test("only official canonical model QR, no external redirects or token query",()=>{
  assert.equal(designQrPath("https://kyerp.net/mobile/desen/model-1234"),"/mobile/desen/model-1234");
  for(const v of ["https://example.org/mobile/desen/model-1234","https://kyerp.net.evil.test/mobile/desen/model-1234","https://kyerp.net/mobile/desen/model-1234?token=abc","https://kyerp.net/?modelId=model-1234","javascript:alert(1)","https://kyerp.net/mobile/desen/short"])assert.equal(designQrPath(v),"");
});
test("account, occupation, device state and device type must all agree",()=>{
 const a={accountApproved:true,occupation:"MAKINACI",mobileEnabled:true,devices:[{id:"d",kind:"MOBILE",status:"APPROVED"}]},d={deviceId:"d"};
 assert.equal(designDeviceApproved(a,d),true);
 assert.equal(designDeviceApproved({...a,occupation:"PERSONEL"},d),false);
 assert.equal(designDeviceApproved({...a,mobileEnabled:false},d),false);
 assert.equal(designDeviceApproved({...a,accountApproved:false},d),false);
 assert.equal(designDeviceApproved({...a,employeeActive:false},d),false);
 assert.equal(designDeviceApproved({...a,devices:[{...a.devices[0],status:"REVOKED"}]},d),false);
 assert.equal(designDeviceApproved(a,{deviceId:"other"}),false);
 assert.equal(designDeviceApproved({...a,devices:[{...a.devices[0],revoked_at:"2026-12-07T00:00:00Z"}]},d),false);
 assert.equal(designRoleAllowed("MAKİNACI"),true);
});

test("image concurrency is limited to four and queued cancellation never starts",async()=>{
 const gate=createDesignImageGate(4),release=[],controller=new AbortController();
 let active=0,peak=0,started=0;
 const work=()=>{started++;active++;peak=Math.max(peak,active);return new Promise(resolve=>release.push(()=>{active--;resolve();}));};
 const jobs=Array.from({length:4},()=>gate(work));
 const canceled=gate(work,controller.signal);
 const rejected=assert.rejects(canceled,{name:"AbortError"});
 const next=gate(work);
 await Promise.resolve();
 assert.equal(started,4);
 controller.abort();await rejected;
 release.shift()();await jobs[0];await new Promise(resolve=>setImmediate(resolve));
 assert.equal(started,5);assert.equal(peak,4);
 release.splice(0).forEach(f=>f());await Promise.all([...jobs,next]);
});
test("image gate frees the slot after failure and rejects pre-aborted calls",async()=>{
 const gate=createDesignImageGate(1),controller=new AbortController();
 controller.abort();
 await assert.rejects(gate(()=>{throw Error("must not start");},controller.signal),{name:"AbortError"});
 await assert.rejects(gate(()=>Promise.reject(Error("network"))),/network/);
 assert.equal(await gate(()=>42),42);
});

test("Cloudflare clean URL and canonical QR resolve without navigation loops",()=>{
  for(const path of ["/desen","/desen.html","/mobile/desen","/mobile/desen/"])assert.deepEqual(designEntryRoute(path),{modelId:"",canonicalPath:"/mobile/desen"});
  assert.deepEqual(designEntryRoute("/mobile/desen/model-1234"),{modelId:"model-1234",canonicalPath:"/mobile/desen/model-1234"});
  assert.equal(designEntryRoute("/mobile/desen/short"),null);
  assert.equal(designEntryRoute("/mobile/desen/../../other"),null);
});

test("Android, iPhone and desktop-mode iPad enroll as mobile; desktop and touch Windows stay workplace",()=>{
 for(const ua of ["Mozilla Android","Mozilla iPhone","Mozilla iPad","Mozilla iPod"])assert.equal(designDeviceKind({userAgent:ua}),"MOBILE");
 assert.equal(designDeviceKind({userAgent:"Mozilla Macintosh",platform:"MacIntel",maxTouchPoints:5}),"MOBILE");
 assert.equal(designDeviceKind({userAgent:"Mozilla Macintosh",platform:"MacIntel",maxTouchPoints:0}),"WORKPLACE");
 assert.equal(designDeviceKind({userAgent:"Mozilla Windows",platform:"Win32",maxTouchPoints:10}),"WORKPLACE");
});

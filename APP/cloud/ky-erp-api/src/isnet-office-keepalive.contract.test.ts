import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("native keepalive is negotiated and never dispatches work even during a server rollback", ()=>{
 const agent=readFileSync(new URL("../../../../TOOLS/isnet/office-agent.mjs",import.meta.url),"utf8");
 const route=readFileSync(new URL("./isnet-office-routes.ts",import.meta.url),"utf8");
 const start=agent.indexOf("async function whileKeepingReadLease");
 const end=agent.indexOf("async function sendClaimed",start);
 const helper=agent.slice(start,end);
 assert.match(agent,/keepAliveSupported=v\.data\.leaseKeepaliveProtocol===1/);
 assert.match(helper,/if\(!keepAliveSupported\)return op\(\)/);
 assert.match(helper,/sleep\(25000/);
 assert.match(helper,/JSON\.stringify\(\{leaseOnly:true,liveProbe:freshProbe\}\)/);
 assert.doesNotMatch(helper,/sendProtocol|prepareProtocol|readProtocol|readReport|reconcileProtocol/);
 assert.match(helper,/finally\{stopRenewal\.abort\(\);await renew\}/);
 const safe=route.indexOf("if(leaseOnly)return c.json");
 assert.ok(safe>route.indexOf("authorizeOfficeDevice(officeRegistry")&&safe<route.indexOf("await nextLiveOfficeSend"));
 assert.ok(safe<route.indexOf("await officeIntakeTick"));
 assert.match(route,/if\(leaseOnly\)return c\.json\(\{ok:true,data:\{role:result\.role,leaseKeepaliveProtocol:1,providerAuthorized:false,sendEnabled:false\}\}\);/);
});

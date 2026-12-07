import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { createMailGatewayCors } from "./mail-gateway-cors.ts";

const allowedOrigin=(origin:string)=>origin==="https://kyerp.net"?origin:undefined;
const path="/api/employee-portal/design-viewer/catalog";
const requested="authorization,content-type,x-kyerp-employee-device,x-kyerp-employee-timestamp,x-kyerp-employee-nonce,x-kyerp-employee-signature";
function request(origin="https://kyerp.net",headers=requested){
 return new Request("https://api.kyerp.net"+path,{method:"OPTIONS",headers:{Origin:origin,"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":headers}});
}
function gateway(){
 const app=new Hono();
 app.use("/api/*",createMailGatewayCors(allowedOrigin));
 app.all("*",c=>c.json({ok:false,error:{code:"UNAUTHORIZED"}},401));
 return app;
}
test("production outer gateway terminates browser DESEN preflight with every signed header",async()=>{
 const source=readFileSync(new URL("./main-entry-mail.ts",import.meta.url),"utf8");
 assert.match(source,/gateway\.use\("\/api\/\*", createMailGatewayCors\(allowedOrigin\)\)/);
 assert.ok(source.indexOf('gateway.use("/api/*", createMailGatewayCors')<source.indexOf('gateway.all("*"'));
 const app=gateway(),r=await app.fetch(request());
 assert.equal(r.status,204);
 assert.equal(r.headers.get("access-control-allow-origin"),"https://kyerp.net");
 const allowed=(r.headers.get("access-control-allow-headers")||"").toLowerCase().split(/\s*,\s*/);
 for(const header of requested.split(","))assert.ok(allowed.includes(header),header+" absent");
 assert.match(r.headers.get("access-control-allow-methods")||"",/POST/);
 assert.equal(r.headers.get("access-control-allow-credentials"),"true");
});
test("preflight is not authorization and cannot reflect an untrusted origin or arbitrary headers",async()=>{
 const app=gateway();
 const unknownOrigin=await app.fetch(request("https://untrusted.example"));
 assert.notEqual(unknownOrigin.headers.get("access-control-allow-origin"),"https://untrusted.example");
 const extra=await app.fetch(request("https://kyerp.net",requested+",x-untrusted-admin"));
 assert.ok(!(extra.headers.get("access-control-allow-headers")||"").toLowerCase().includes("x-untrusted-admin"));
 const denied=await app.fetch(new Request("https://api.kyerp.net"+path,{method:"POST",headers:{Origin:"https://kyerp.net","Content-Type":"application/json"},body:"{}"}));
 assert.equal(denied.status,401);
});

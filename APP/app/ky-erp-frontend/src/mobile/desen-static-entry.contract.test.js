import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=(path)=>readFileSync(new URL(path,import.meta.url),"utf8");
test("DESEN production route has an isolated static entry and no lazy bootstrap",()=>{
 const html=read("../../desen.html"),entry=read("design-main.jsx"),vite=read("../../vite.config.js"),routes=read("../../public/_redirects");
 assert.ok(html.includes('href="/ky-desen.webmanifest"'));
 assert.ok(html.includes('src="/src/mobile/design-main.jsx"'));
 assert.ok(entry.includes('import DesignViewer from "./DesignViewer.jsx"'));
 assert.ok(entry.includes('import "./mobile.css"'));
 assert.ok(!entry.includes("import("));
 assert.ok(!entry.includes("location.replace("));
 assert.ok(entry.includes("history.replaceState("));
 assert.ok(!routes.includes("/desen.html 200"));
 assert.ok(entry.includes('modelId={route.modelId}'));
 assert.ok(vite.includes('new URL("./desen.html",import.meta.url)'));
 const routeLines=routes.trim().split(/\r?\n/);
 assert.ok(routeLines.indexOf("/mobile/desen /desen 200")>=0);
 assert.ok(routeLines.indexOf("/mobile/desen/* /desen 200")<routeLines.indexOf("/* /index.html 200"));
});

test("DESEN transport has bounded requests and preserves caller cancellation",()=>{
 const api=read("../services/employeePortalApi.js");
 assert.ok(api.includes("const controller=new AbortController();let timedOut=false"));
 assert.ok(api.includes("clearTimeout(timer);signal?.removeEventListener"));
 assert.ok(api.includes('code:"REQUEST_TIMEOUT"'));
 assert.ok(api.includes('code:"NETWORK_ERROR"'));
 assert.ok(api.includes('X-KYERP-Employee-Signature'));
});

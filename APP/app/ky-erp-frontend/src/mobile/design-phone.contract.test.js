import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
test("standalone DESEN scroll override is scoped and phone layout supports safe areas",()=>{
 const html=read("../../desen.html"),css=read("design-viewer.css"),view=read("DesignViewer.jsx"),login=read("MobileLogin.jsx");
 assert.match(html,/ky-desen-document/);
 assert.match(html,/viewport-fit=cover/);
 assert.match(css,/html\.ky-desen-document #root\{[\s\S]*?min-height:100dvh/);
 assert.match(css,/overflow:visible/);
 assert.match(css,/env\(safe-area-inset-bottom,0px\)/);
 assert.match(css,/@media\(max-width:360px\)/);
 assert.match(css,/height:100dvh;max-height:100dvh;border-radius:0/);
 assert.match(view,/className="kd-search-actions"/);
 assert.match(view,/className="kd-filter-grid"/);
 assert.match(view,/designDeviceKind\(navigator\)/);
 assert.match(view,/aria-label="Büyüt"/);
 assert.match(login,/widgetSize=designMode/);
 assert.match(login,/\?"compact":"flexible"/);
 assert.match(login,/className=\{designMode\?"kd-login":undefined\}/);
});
test("phone device-management dialog retains same controls and avoids horizontal table scrolling",()=>{
 const css=read("../styles/ky-desen-device-management.css"),view=read("../pages/admin/DesenSharedAccess.jsx");
 assert.match(css,/\.kdd-dialog\{width:100%;max-width:100%;max-height:100dvh;height:100dvh/);
 assert.match(css,/\.kdd-table-wrap\{overflow-x:visible\}/);
 assert.match(css,/\.kdd-password label\{flex-basis:100%\}/);
 assert.match(view,/decide\(d.id,"APPROVE"\)/);
 assert.match(view,/decision:"REVOKE"/);
});

import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {allowedAssistantShortcuts,assistantShortcut} from "../pages/modules/aiErpShortcuts.js";
import {MODULES} from "../app/moduleRegistry.js";

test("all offered shortcuts target existing tabs; untrusted targets aren't accepted",()=>{
 const owner={role:"SUPER_ADMIN"};
 const links=allowedAssistantShortcuts(owner);
 assert.equal(links.length,4);
 for(const link of links){
  const m=MODULES.find(m=>m.key===link.module);
  assert.ok(m?.groups.some(g=>g.tabs.some(t=>t[0]===link.tabKey)),link.tabKey);
 }
 assert.equal(assistantShortcut("/e-belge/muhasebe-onayi",owner),null);
 assert.equal(assistantShortcut({code:"INVOICE_DRAFT"},owner),null);
});
test("DESEN read is independent from accounting, and no write permission elevates to navigation without view",()=>{
 const user={role:"VIEWER",permissions:[{moduleKey:"DESEN",canView:true},{moduleKey:"MUHASEBE",canView:"0",canCreate:true}]};
 assert.deepEqual(allowedAssistantShortcuts(user).map(x=>x.code),["DESIGN_LOOKUP"]);
 const accounting={role:"VIEWER",permissions:[{module_key:"MUHASEBE",can_view:1}]};
 assert.deepEqual(allowedAssistantShortcuts(accounting).map(x=>x.code),["INVOICE_DRAFT","DISPATCH_DRAFT","INVOICE_FROM_DISPATCH"]);
});
test("rendered workflow navigation is click-only, not a record action; cross-mode delivery uses user permissions",()=>{
 const ui=readFileSync(new URL("../pages/modules/AiAssistantPage.jsx",import.meta.url),"utf8");
 const block=ui.slice(ui.indexOf("function WorkflowShortcut"),ui.indexOf("function Message({"));
 assert.match(block,/onClick=\{\(\)=>openModule\(module,\{tabKey\}\)\}/);
 assert.doesNotMatch(block,/actionContext|createDraft|apiPost|confirm/);
 assert.match(ui,/assistantShortcut\(message.shortcut,user\)/);
 assert.match(ui,/yalnız ekranı açar\. Taslak kaydetmez/);
});

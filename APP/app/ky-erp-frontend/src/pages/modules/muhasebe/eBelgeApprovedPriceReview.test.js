import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {findModule,getModuleGroups,getVisibleModuleTabs} from "../../../app/moduleRegistry.js";
const file=name=>readFileSync(new URL(name,import.meta.url),"utf8");
test("reconciled menu has pricing and existing dispatch workflow in the correct group",()=>{assert.equal(getVisibleModuleTabs(findModule("muhasebe")).filter(t=>t[0]==="fiyatlandirma").length,1);assert.ok(getModuleGroups(findModule("e-belge")).find(g=>g.label==="e-İrsaliye").tabs.some(t=>t[0]==="is-akislari"))});
test("source approved price component never mutates draft or accepts transfer permission",()=>{const s=file("./EBelgeApprovedPriceReview.jsx");assert.match(s,/apiGet\("\/muhasebe\/pricing\/source-line-reference"/);assert.match(s,/d.transferAllowed!==false/);assert.match(s,/apiPost\("\/muhasebe\/pricing\/source-line-reference\/approve"/);assert.match(s,/d.transferAllowed!==false/);assert.doesNotMatch(s,/apiPatch|onUsePrice|changeLine/);assert.match(file("./EBelgeDraftWorkspace.jsx"),/invoice&&l.sourceLineId&&!l.freeKind&&<EBelgeApprovedPriceReview/)});
test("dual role evidence is shown without opening source action",()=>{const s=file("./IncomingDispatchBillingWorkspace.jsx");assert.match(s,/row.documentRoleReview/);assert.match(s,/row.companyType==="CUSTOMER"&&row.companyCardRole==="CUSTOMER"/)});

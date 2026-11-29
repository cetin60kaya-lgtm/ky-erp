import "../pages/imalat/productionDraftJournal.test.js";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=(name)=>readFileSync(new URL("../pages/imalat/"+name,import.meta.url),"utf8");
test("both serial UIs persist request before sending and use scoped draft",()=>{
 for(const name of ["ProductionDirectEntryPanel.jsx","ProductionSmartEntryDrawer.jsx"]){
  const s=read(name);
  assert.match(s,/useProductionDraft\(/);
  const mark=s.indexOf("markProductionPending(current,payload)");
  const send=s.indexOf("await createProductionSerialEntries(activeMainCompany,payload)");
  assert.ok(mark>0&&send>mark);
  assert.match(s,/applyProductionReceipt\(current(?:\.rows)?,payload,result\)/);
 }
 const page=read("ProductionControlCenterPageV2.jsx");
 assert.match(page,/productionDraftKey\(ownerId,tenantKey,"direct"\)/);
 assert.match(page,/productionDraftKey\(ownerId,tenantKey,"smart"\)/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { defaultModelLinkDates, validModelLinkDates, nextModelLinkRow } from "./productionModelLinkQueue.js";
const read = path => readFileSync(new URL(path,import.meta.url),"utf8");
const ui = read("./ProductionModelLinkQueue.jsx"), host = read("./ProductionControlCenterPageV2.jsx"), shared = read("../modules/muhasebe/EBelgeInvoiceModelLink.jsx");

test("İmalat queue defaults to the last 30 Turkey calendar days, with a 93-day inclusive bound",()=>{
  assert.deepEqual(defaultModelLinkDates(new Date("2026-12-20T22:00:00Z")),{from:"2026-11-22",to:"2026-12-21"});
  assert.equal(validModelLinkDates({from:"2026-01-01",to:"2026-04-03"}),true);
  for (const scope of [{from:"2026-01-01",to:"2026-04-04"},{from:"2026-02-31",to:"2026-03-10"},{from:"2026-02-09",to:"2026-02-08"},{from:"",to:"2026-02-08"}]) assert.equal(validModelLinkDates(scope),false);
});
test("next selection keys by document and line instead of colliding across documents, without looping",()=>{
  const rows=[{documentId:"incoming",lineId:"one"},{documentId:"outgoing",lineId:"one"},{documentId:"outgoing",lineId:"two"}];
  assert.equal(nextModelLinkRow(rows,rows[0]),rows[1]);
  assert.equal(nextModelLinkRow(rows,rows[1]),rows[2]);
  assert.equal(nextModelLinkRow(rows,rows[2]),null);
  assert.equal(nextModelLinkRow(rows,{documentId:"other",lineId:"one"}),null);
});
test("The single Imalat entry point keeps canonical preview and manual linking distinct from bulk writes",()=>{
  assert.match(host,/pool === "FATURA" && auditTenant \? <ProductionModelLinkQueue/);
  assert.match(ui,/selectOriginalEBelgeFiles\(detail.files, detail\)/);
  assert.match(ui,/%PDF-/);
  assert.match(ui,/role="alert"/);
  assert.match(ui,/apiPut\(path, \{ mainCompanySlug:tenant, \.\.\.dates, token:snapshot.token, confirm:true \}/);
  assert.match(ui,/!snapshot\?\.canApply \|\| !snapshot\?\.token \|\| !snapshot.ready.length/);
  assert.match(ui,/token:null/);
  assert.match(shared,/lineVersion:view.lineVersion,confirm:true/);
  assert.match(shared,/productionQueue\?"Bağla ve sonraki":"Seçili modeli bağla"/);
});

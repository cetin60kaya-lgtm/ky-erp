import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=name=>readFileSync(new URL(name,import.meta.url),"utf8");
const page=read("./ProductionControlCenterPageV2.jsx"),card=read("./ProductionBoyahaneReviewCard.jsx");
test("open-work total and Boyahane card survive a cleared production queue",()=>{
 assert.match(page,/summary\.documentReviewTotalCount\}>0|Number\(summary\.documentReviewTotalCount\)>0/);
 assert.match(page,/\{dataReady&&<ProductionBoyahaneReviewCard summary=\{summary\} tenant=\{auditTenant\} \/>\}/);
 assert.match(card,/summary\.boyahaneDocumentReviewCount/);
 assert.doesNotMatch(card,/\bsummary\.documentReviewCount\b/);
 assert.doesNotMatch(card,/LEGACY_TRANSITION/);
});
test("Boyahane keeps one canonical e-İrsaliye link for each source and no write actions",()=>{
 assert.match(card,/e-belge\/gelen-irsaliyeler\?firma=/);
 assert.match(card,/encodeURIComponent\(tenant\).*encodeURIComponent\(id\)/);
 assert.match(card,/boyahaneDocumentReviewDocuments/);
 assert.match(card,/LOT numarası tek başına stok girişi sayılmaz/);
 assert.doesNotMatch(card,/apiPut|apiPost|apiPatch|\.fetch\(/);
});

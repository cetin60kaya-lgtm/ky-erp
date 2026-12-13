import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source=readFileSync(new URL("./e-belge-center-cloud.ts",import.meta.url),"utf8");

test("e-Belge dashboard bugun sayacini Istanbul takvim gununden uretir",()=>{
  assert.match(source,/date\(issue_date\)=\?/);
  assert.match(source,/date\(issue_date\) BETWEEN \? AND \?/);
  assert.match(source,/documentDateSql\("issue_date",start\)/);
});

test("e-Belge günlük akışta fiziksel hard-delete açmaz ve posted belgeyi canonical kayıtta korur",()=>{
  assert.doesNotMatch(source,/app\.delete\("\/api\/e-belge\/documents\/:id"/);
  assert.match(source,/d\.deleted_at IS NULL/);
  assert.match(source,/status='POSTED'/);
  assert.match(source,/posted_at/);
  assert.match(source,/idempotent:true/);
});

test("e-Belge havuzu gelen ve giden belgeleri server tarafinda yon + tenant kosuluyla sayfalar", () => {
  assert.match(source, /direction=upper\(c\.req\.query\("direction"\)\)/);
  assert.match(source, /if\(direction==="INCOMING"\|\|direction==="OUTGOING"\)/);
  assert.match(source, /where\.push\("d\.direction=\?"\);args\.push\(direction\)/);
  assert.match(source, /"d\.main_company_slug=\?"/);
  assert.match(source, /OFFSET \?/);
});

test("İşNet oturum kontrolünün başarısızlığı entegrasyon durumunu çökertmez",()=>{assert.match(source,/verifyIsnetReadOnlySession\(c,slug\)\.catch/);assert.match(source,/status:"CHECK_UNAVAILABLE",connected:false/);});

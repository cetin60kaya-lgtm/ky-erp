import assert from "node:assert/strict";
import { readIkContractFile as readFileSync } from "../../../app/ky-erp-frontend/src/pages/modules/ik/monthly/ikContractSource.mjs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const cloud = (name: string) => readFileSync(resolve(here, name), "utf8");
const frontend = (name: string) =>
  readFileSync(resolve(here, "../../../app/ky-erp-frontend/src", name), "utf8");
const localBackend = (name: string) =>
  readFileSync(resolve(here, "../../../app/ky-erp-backend/src/ik", name), "utf8");

test("IK monthly preparation is persisted server-side and survives reopen", () => {
  const relational = cloud("ik-relational-cloud.ts");
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  const api = frontend("services/ik/monthlyApi.js");

  assert.match(relational, /IK_MONTH_PREPARED_ACTION = "MONTH_PREPARED"/);
  assert.match(relational, /\/api\/ik\/advanced\/period-state/);
  assert.match(relational, /\/api\/ik\/advanced\/period-prepare/);
  assert.match(relational, /hr_monthly_audit_logs/);

  assert.match(api, /getIkAdvancedPeriodState/);
  assert.match(api, /prepareIkAdvancedPeriod/);
  assert.match(page, /getIkAdvancedPeriodState/);
  assert.match(page, /authoritativePrepared/);
  assert.match(page, /prepareIkAdvancedPeriod\(\{ mainCompanyId: companyId, year, month \}\)/);
  assert.match(page, /The D1 period-state endpoint is the single source of truth/);
  assert.doesNotMatch(page, /readPreparedPeriods|ikPreparedStorageKey|preparedForView/);
  assert.doesNotMatch(page, /if \(authoritativePrepared === false && periodPrepared\)/);
  assert.match(page, /firma bazında sunucuya kaydedilir ve tekrar hazırlanmaz/);
});

test("IK main data remains visible while unverified period state never creates a local payroll", () => {
  const page = frontend("pages/modules/ik/monthly/IkAdvancedMonthly.jsx");
  assert.match(page, /Promise\.allSettled/);
  assert.match(page, /if \(resultState\.status !== "fulfilled"\) throw resultState\.reason/);
  assert.ok(page.indexOf("setLoadedScope(requestKey);") < page.indexOf("await periodResults"), "verified roster must paint before payroll");
  assert.match(page, /periodStateFailed/);
  assert.match(page, /const payrollReady = periodPrepared && !periodLoading/);
  assert.match(page, /const includePayroll = authoritativePrepared/);
  assert.match(page, /periodCheckFailed/);
  assert.match(page, /const payrollReady = periodPrepared/);
  assert.match(page, /const payrollRows = useMemo\(\(\) => payrollReady \?/);
  assert.match(page, /payrollFailed/);
});

test("local Nest backend exposes the same persistent period contract", () => {
  const controller = localBackend("ik-advanced.controller.ts");
  const service = localBackend("ik-advanced.service.ts");

  assert.match(controller, /@Get\("period-state"\)/);
  assert.match(controller, /@Post\("period-prepare"\)/);
  assert.match(service, /async periodState\(/);
  assert.match(service, /async preparePeriod\(/);
  assert.match(service, /"MONTH_PREPARED"/);
  assert.match(service, /FROM ik_audit_logs/);
});

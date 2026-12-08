import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("./ik-relational-cloud.ts", import.meta.url), "utf8");
test("finance guards both source and target period plus paid snapshots", () => {
 const update = source.slice(source.indexOf("async function updateAdvancedFinance"), source.indexOf("async function deleteAdvancedFinance"));
 assert.match(update, /rejectIkLockedRange\(c, companyId, sourceDate, sourceDate\)/);
 assert.match(update, /rejectIkPaidFinance\(c, companyId, \[text\(current.employee_id\)\], sourceDate\)/);
 assert.match(update, /rejectIkPaidFinance\(c, companyId, \[employeeId\], targetDate\)/);
 const create = source.slice(source.indexOf("async function saveAdvancedFinance"), source.indexOf("async function updateAdvancedFinance"));
 assert.match(create, /rejectIkPaidFinance\(c, companyId, employeeIds, date\)/);
 assert.match(create, /statements.push\(ikAuditStatement/);
 assert.match(create, /await c.env.DB.batch\(statements\)/);
});
test("leave guards original and full date range, including default approval", () => {
 assert.match(source, /\(period_year\*100\+period_month\) BETWEEN \? AND \?/);
 assert.match(source, /rejectIkLockedRange\(c, companyId, startDate, endDate\)/);
 assert.match(source, /rejectIkLockedRange\(c, companyId, annualStart, text\(preview.lastLeaveDate\)\)/);
 assert.match(source, /rejectIkLockedRange\(c, companyId, text\(existingPlan.start_date\), text\(existingPlan.end_date\)\)/);
 assert.match(source, /rejectIkLockedRange\(c, companyId, planStart, hrDateOnly\(plan.end_date\)\)/);
 assert.match(source, /if \(status !== "PLANNED"\) \{\s*const approvalAccess = await requireIkWriteAccess/);
});

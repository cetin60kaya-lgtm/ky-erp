import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { PAYROLL_ATOMIC_TRANSITION_SQL } from "./ik-relational-cloud.ts";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE hr_payrolls_v2(id TEXT PRIMARY KEY,main_company_id TEXT,year INTEGER,month INTEGER,status TEXT,updated_at TEXT);
    CREATE TABLE ik_monthly_close(main_company_id TEXT,period_year INTEGER,period_month INTEGER,is_locked INTEGER);
    INSERT INTO hr_payrolls_v2 VALUES ('a','firm',2026,12,'CALCULATED','v1'),('b','firm',2026,12,'CALCULATED','v1'),('other','other-firm',2026,12,'CALCULATED','v1');`);
  const snapshot = () => db.prepare("SELECT id,status,updated_at FROM hr_payrolls_v2 ORDER BY id").all().map(r=>[r.id,r.status,r.updated_at]);
  const apply = (ids = [{ id: "a", version: "v1" }, { id: "b", version: "v1" }]) => db.prepare(PAYROLL_ATOMIC_TRANSITION_SQL).run(JSON.stringify(ids), "firm", 2026, 12, "firm", 2026, 12, "PAID", "v2");
  return { db, snapshot, apply };
}
test("all matching payroll rows transition atomically", () => {
  const { db, snapshot, apply } = fixture();
  try { assert.equal(Number(apply().changes), 2); assert.deepEqual(snapshot(), [["a","PAID","v2"],["b","PAID","v2"],["other","CALCULATED","v1"]]); } finally { db.close(); }
});
for (const [label, change] of [
  ["stale version", "UPDATE hr_payrolls_v2 SET updated_at='new' WHERE id='b'"],
  ["already paid", "UPDATE hr_payrolls_v2 SET status='PAID' WHERE id='b'"],
  ["period locked", "INSERT INTO ik_monthly_close VALUES ('firm',2026,12,1)"],
  ["missing row", "DELETE FROM hr_payrolls_v2 WHERE id='b'"],
]) test(label + " blocks entire payroll transition", () => {
  const { db, snapshot, apply } = fixture();
  try { db.exec(change); const before = snapshot(); assert.equal(Number(apply().changes),0); assert.deepEqual(snapshot(),before); } finally { db.close(); }
});
test("foreign tenant row blocks all selected payroll writes", () => {
  const { db, snapshot, apply } = fixture();
  try { const before = snapshot(); assert.equal(Number(apply([{id:"a",version:"v1"},{id:"other",version:"v1"}]).changes),0); assert.deepEqual(snapshot(),before); } finally { db.close(); }
});

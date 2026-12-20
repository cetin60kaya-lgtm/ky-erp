import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const migration = (name:string) => readFileSync(new URL("../migrations/" + name, import.meta.url), "utf8");
test("IsNet normalized ETTN and dated review use independent indexes without changing records", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(migration("0034_accounting_document_core.sql"));
    db.exec(`INSERT INTO accounting_documents(id,main_company_slug,uuid,issue_date,direction,created_at,updated_at,deleted_at) VALUES
      ('a','firm-a',' AbC ','2026-12-15','INCOMING','now','now',NULL),
      ('b','firm-a','abc','2026-12-15','OUTGOING','now','now',NULL),
      ('old','firm-a','ABC','2026-12-15','INCOMING','now','now','deleted'),
      ('other','firm-b','abc','2026-12-15','INCOMING','now','now',NULL)`);
    const byId = "SELECT d.id FROM accounting_documents d WHERE d.main_company_slug=? AND d.deleted_at IS NULL AND (d.record_scope IS NULL OR d.record_scope='OFFICIAL') AND lower(trim(d.uuid)) IN (?,?)";
    const byDate = "SELECT d.id FROM accounting_documents d WHERE d.main_company_slug=? AND d.deleted_at IS NULL AND (d.record_scope IS NULL OR d.record_scope='OFFICIAL') AND d.issue_date>=? AND d.issue_date<=? AND d.direction IN ('INCOMING','OUTGOING') ORDER BY d.issue_date,d.id LIMIT 5001";
    const args1 = ["firm-a","abc","nope"];
    const args2 = ["firm-a","2026-12-14","2026-12-20"];
    const rows = (sql:string, args:string[]) => db.prepare(sql).all(...args).map(x=>x.id).sort();
    const plan = (sql:string, args:string[]) => db.prepare("EXPLAIN QUERY PLAN " + sql).all(...args).map(x=>x.detail).join(" ");
    const baseline = rows(byId,args1);
    assert.deepEqual(baseline,["a","b"]);
    const patch = migration("0065_isnet_difference_lookup_indexes.sql");
    db.exec(patch);
    db.exec(patch);
    assert.deepEqual(rows(byId,args1),baseline);
    assert.deepEqual(rows(byDate,args2),baseline);
    assert.match(plan(byId,args1), /ix_ebelge_live_tenant_ettn_normalized/);
    assert.match(plan(byDate,args2), /ix_ebelge_live_tenant_date_order/);
  } finally { db.close(); }
});

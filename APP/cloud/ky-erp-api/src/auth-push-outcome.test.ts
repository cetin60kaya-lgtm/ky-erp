import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { AUTH_SECURITY_SCOPES, recordSecurityPushOutcome } from "./auth-security-core.ts";

const scope = AUTH_SECURITY_SCOPES.DEVICE;
const device = { id: "synthetic", securityApp: true, isActive: true, deviceTokenHash: "test-hash", pushEndpoint: "https://example.invalid/old", managerApprovalEnabled: false, pushReachable: true };

function fixture(initial: Record<string, any> = device) {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE json_store (id TEXT PRIMARY KEY, scope TEXT, file_name TEXT, data TEXT, updated_at TEXT)");
  db.prepare("INSERT INTO json_store VALUES (?,?,?,?,?)").run("row", scope, device.id, JSON.stringify(initial), "2026-01-01");
  const read = () => JSON.parse(String(db.prepare("SELECT data FROM json_store WHERE id='row'").get()?.data));
  const write = (value: Record<string, any>) => db.prepare("UPDATE json_store SET data=? WHERE id='row'").run(JSON.stringify(value));
  let beforeUpdate: (() => void) | undefined;
  const c = { env: { DB: { prepare(sql: string) {
    return { bind(...args: any[]) {
      return {
        async first() { return db.prepare(sql).get(...args); },
        async run() { if (beforeUpdate) { const hook = beforeUpdate; beforeUpdate = undefined; hook(); } return { meta: { changes: db.prepare(sql).run(...args).changes } }; }
      };
    } };
  } } } };
  return { c, db, read, write, intercept: (fn: () => void) => { beforeUpdate = fn; } };
}

test("provider 410 marks the transport unreachable but preserves trusted device and privileges", async () => {
  const f = fixture();
  try {
    await recordSecurityPushOutcome(f.c, device, false, "HTTP 410", true);
    const actual = f.read();
    assert.equal(actual.isActive, true);
    assert.equal(actual.managerApprovalEnabled, false);
    assert.equal(actual.pushChannel.reachable, false);
    assert.equal(actual.pushReachable, false);
    assert.ok(actual.pushInvalidAt);
  } finally { f.db.close(); }
});

test("revoked, rotated and replaced devices reject a late provider response", async () => {
  for (const initial of [
    { ...device, isActive: false, retiredAt: "2026-01-01" },
    { ...device, pushEndpoint: "https://example.invalid/new" },
    { ...device, deviceTokenHash: "rotated-hash" },
  ]) {
    const f = fixture(initial);
    try {
      await recordSecurityPushOutcome(f.c, device, true, "", false);
      assert.deepEqual(f.read(), initial);
    } finally { f.db.close(); }
  }
});

test("a concurrent revocation between read and update is not overwritten", async () => {
  const f = fixture();
  try {
    const revoked = { ...device, isActive: false, retiredAt: "2026-01-01", retiredReason: "test" };
    f.intercept(() => { f.write(revoked); });
    await recordSecurityPushOutcome(f.c, device, true, "", false);
    assert.deepEqual(f.read(), revoked);
  } finally { f.db.close(); }
});

import test from "node:test";
import assert from "node:assert/strict";
import { ikSyncDecision } from "./ikLiveSync.js";

test("changed fingerprint triggers refresh even when maximum timestamp stays identical or regresses", () => {
  const previous = { companyId: "qa-a", version: "audit:2026-12-07:5|employee:2026-12-06:3" };
  assert.equal(ikSyncDecision(previous, "qa-a", "audit:2026-12-07:5|employee:2026-12-06:2"), "refresh");
  assert.equal(ikSyncDecision(previous, "qa-a", "audit:2026-12-06:4|employee:2026-12-06:3"), "refresh");
  assert.equal(ikSyncDecision(previous, "qa-a", previous.version), "ignore");
});
test("empty responses do not replace baseline and firm switches establish independent baseline", () => {
  assert.equal(ikSyncDecision(null, "qa-a", "v1"), "baseline");
  assert.equal(ikSyncDecision({companyId:"qa-a",version:"v1"}, "qa-b", "v1"), "baseline");
  assert.equal(ikSyncDecision({companyId:"qa-a",version:"v1"}, "qa-a", ""), "ignore");
});

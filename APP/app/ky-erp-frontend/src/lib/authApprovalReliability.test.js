import assert from "node:assert/strict";
import test from "node:test";
import { approvalFailureKind, approvalRetryDelay, beginPhoneAction } from "./authApprovalReliability.js";

test("temporary transport and gateway failures preserve the same approval", () => {
  for (const code of ["NETWORK_ERROR", "REQUEST_TIMEOUT"]) assert.equal(approvalFailureKind({ code, status: 0 }), "TEMPORARY");
  for (const status of [408, 429, 500, 502, 503, 504]) assert.equal(approvalFailureKind({ code: "AUTH_HTTP_ERROR", status }), "TEMPORARY");
});

test("consumed, denied, expired and invalid factors are not retried as transport errors", () => {
  for (const code of ["PHONE_APPROVAL_CONSUMED", "APPROVAL_CONSUMED"]) assert.equal(approvalFailureKind({ code, status: 409 }), "CONSUMED");
  for (const code of ["PHONE_APPROVAL_INVALID", "PHONE_APPROVAL_EXPIRED", "AUTH_VERSION_MISMATCH", "SECURITY_LOGIN_CODE_INVALID", "AUTH_INVALID_RESPONSE"]) assert.equal(approvalFailureKind({ code, status: 403 }), "TERMINAL");
  assert.equal(approvalFailureKind({ code: "AUTH_HTTP_ERROR", status: 401 }), "TERMINAL");
  assert.equal(approvalFailureKind({ code: "USER_UNAVAILABLE", status: 403 }), "TERMINAL");
});

test("poll backoff is bounded and does not extend the challenge lifetime", () => {
  assert.deepEqual([1, 2, 3, 4, 99].map(approvalRetryDelay), [2200, 4400, 8800, 15000, 15000]);
});

test("server internal errors are transient only when HTTP confirms a server failure", () => {
  assert.equal(approvalFailureKind({code:"INTERNAL_ERROR",status:500}),"TEMPORARY");
  assert.equal(approvalFailureKind({code:"INTERNAL_ERROR",status:403}),"TERMINAL");
});

test("explicit phone action waits for in-flight poll and blocks a duplicate action", async () => {
  let finish;
  const state={actionBusy:false,pollDone:new Promise(resolve=>{finish=resolve})};
  const first=beginPhoneAction(state,()=>true);
  assert.equal(state.actionBusy,true);
  assert.equal(await beginPhoneAction(state,()=>true),false);
  finish();
  assert.equal(await first,true);
});

test("successful or canceled poll prevents a queued explicit action", async () => {
  let finish;
  const state={actionBusy:false,settled:false,pollDone:new Promise(resolve=>{finish=resolve})};
  const action=beginPhoneAction(state,()=>!state.settled);
  state.settled=true;
  finish();
  assert.equal(await action,false);
  assert.equal(state.actionBusy,false);
});

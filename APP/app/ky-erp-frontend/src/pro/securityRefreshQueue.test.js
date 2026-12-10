import test from "node:test";
import assert from "node:assert/strict";
import {createSecurityRefreshQueue} from "./securityRefreshQueue.js";

test("simultaneous wakes before the first request starts share one pass",async()=>{
  let calls=0;
  const queue=createSecurityRefreshQueue(async()=>{calls++});
  const first=queue.request();
  assert.equal(queue.request(),first);
  await first;
  assert.equal(calls,1);
  assert.equal(queue.isRunning(),false);
});

test("a decision or push arriving mid-read waits for a fresh follow-up without overlap",async()=>{
  let calls=0,active=0,maxActive=0,finish;
  const queue=createSecurityRefreshQueue(async()=>{
    calls++;active++;maxActive=Math.max(maxActive,active);
    if(calls===1)await new Promise(resolve=>{finish=resolve});
    active--;
  });
  const first=queue.request();
  await Promise.resolve();
  assert.equal(calls,1);
  assert.equal(queue.isRunning(),true);
  const afterDecision=queue.request();
  assert.equal(queue.request(),afterDecision);
  finish();
  await afterDecision;
  assert.equal(calls,2);
  assert.equal(maxActive,1);
  assert.equal(queue.isRunning(),false);
  await first;
});

test("failed refresh releases the queue for the next explicit read",async()=>{
  let calls=0;
  const queue=createSecurityRefreshQueue(async()=>{if(++calls===1)throw new Error("offline")});
  await assert.rejects(queue.request(),/offline/);
  assert.equal(queue.isRunning(),false);
  await queue.request();
  assert.equal(calls,2);
});

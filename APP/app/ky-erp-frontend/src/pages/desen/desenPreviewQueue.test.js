import test from "node:test";
import {setImmediate} from "node:timers";
import assert from "node:assert/strict";
import {createDesenPreviewQueue} from "./desenPreviewQueue.js";
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test("bounded preview fanout and immediate cancellation of queued cards",async()=>{
 const queue=createDesenPreviewQueue(2),controllers=Array.from({length:5},()=>new AbortController());
 let running=0,peak=0;const started=[],releases=[];
 const jobs=controllers.map((c,i)=>queue(c.signal,()=>new Promise(resolve=>{
   started.push(i);running++;peak=Math.max(peak,running);
   releases[i]=()=>{running--;resolve(i);};
 })));
 const results=Promise.allSettled(jobs);
 await tick();assert.deepEqual(started,[0,1]);
 controllers[2].abort();controllers[3].abort();
 releases[0]();await tick();assert.deepEqual(started,[0,1,4]);
 releases[1]();releases[4]();
 const done=await results;assert.equal(peak,2);
 assert.equal(done[2].reason.name,"AbortError");assert.equal(done[3].reason.name,"AbortError");
 assert.equal(done[4].value,4);
});
test("pre-aborted and synchronous failures release the queue",async()=>{
 const queue=createDesenPreviewQueue(1),a=new AbortController(),b=new AbortController();
 a.abort();await assert.rejects(queue(a.signal,()=>assert.fail("must not start")),{name:"AbortError"});
 await assert.rejects(queue(b.signal,()=>{throw Error("fetch failed");}),/fetch failed/);
 assert.equal(await queue(b.signal,()=>42),42);
});

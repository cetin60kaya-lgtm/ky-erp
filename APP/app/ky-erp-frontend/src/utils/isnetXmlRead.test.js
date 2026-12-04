import test from "node:test";
import assert from "node:assert/strict";
import {awaitIsnetXmlRead} from "./isnetXmlRead.js";
const timeout=()=>Object.assign(Error("private transport payload"),{code:"REQUEST_TIMEOUT"});
const network=()=>Object.assign(Error("private server detail"),{code:"NETWORK_ERROR"});
const ack=(state,stage="SCOPE_CANDIDATE")=>({state,stage,id:"positive-receipt"});
const options={onProgress:()=>{},alive:()=>true,delay:async()=>{}};
test("ambiguous start recovers after multiple delayed GETs and never re-POSTs",async()=>{
 let starts=0,reads=0;const visible=[],diagnostics=[];
 const outcome=await awaitIsnetXmlRead({...options,start:async()=>{starts++;throw timeout()},read:async()=>{
   reads++;if(reads===1||reads===3||reads===6)throw timeout();
   if(reads===2)throw Object.assign(Error("old worker"),{status:404});
   if(reads<8)return null;
   return ack(reads===9?"VERIFIED":"RUNNING");
 },onProgress:x=>visible.push(x.state),onTransport:x=>diagnostics.push(x)});
 assert.equal(starts,1);assert.equal(reads,9);assert.equal(outcome.job.state,"VERIFIED");assert.deepEqual(visible,["RUNNING","VERIFIED"]);
 assert.equal(diagnostics[0].code,"ISNET_XML_RECEIPT_DELAYED");assert.doesNotMatch(JSON.stringify(diagnostics),/private transport|old worker/);
});
test("accepted work retains the last real receipt while status is delayed",async()=>{
 let starts=0,reads=0;const visible=[];
 const outcome=await awaitIsnetXmlRead({...options,start:async()=>{starts++;return ack("QUEUED")},read:async()=>{reads++;throw network()},onProgress:q=>visible.push(q),maxPolls:5});
 assert.equal(starts,1);assert.equal(reads,5);assert.deepEqual(visible,[ack("QUEUED")]);
 assert.equal(outcome.job.state,"QUEUED");assert.equal(outcome.transport.code,"ISNET_XML_STATUS_PENDING");
});
test("resume reads only; a missing acknowledgement is never represented as queued",async()=>{
 let reads=0;const visible=[];
 const missing=await awaitIsnetXmlRead({...options,start:async()=>{throw timeout()},read:async()=>{reads++;return null},onProgress:x=>visible.push(x),maxPolls:6});
 assert.equal(reads,6);assert.deepEqual(visible,[]);assert.equal(missing.job,null);assert.equal(missing.transport.code,"ISNET_XML_RECEIPT_UNCONFIRMED");
 const resumed=await awaitIsnetXmlRead({...options,start:null,read:async()=>ack("REVIEW_REQUIRED","ERP_STAGING")});
 assert.equal(resumed.job.stage,"ERP_STAGING");
});
test("wall time is bounded and unauthorised status never solicits more reads",async()=>{
 let calls=0, time=0;
 const result=await awaitIsnetXmlRead({...options,start:null,read:async()=>{calls++;time+=400;throw timeout()},now:()=>time,delay:async()=>{time+=240},windowMs:1000});
 assert.equal(calls,2);assert.equal(result.transport.code,"ISNET_XML_RECEIPT_UNCONFIRMED");
 calls=0;
 const blocked=await awaitIsnetXmlRead({...options,start:null,read:async()=>{calls++;throw Object.assign(Error("private"),{status:403})}});
 assert.equal(calls,1);assert.equal(blocked.transport.code,"ISNET_XML_STATUS_AUTH_REQUIRED");assert.equal(blocked.transport.blocked,true);
});

test("a second disconnected GET-only window retains the original confirmed receipt",async()=>{
 const prior=ack("RUNNING","DRIVE_ORIGINAL");
 const outcome=await awaitIsnetXmlRead({...options,start:null,knownJob:prior,read:async()=>{throw timeout()},maxPolls:3});
 assert.equal(outcome.job,prior);
 assert.equal(outcome.transport.code,"ISNET_XML_STATUS_PENDING");
});

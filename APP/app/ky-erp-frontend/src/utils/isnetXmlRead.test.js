import test from "node:test";
import assert from "node:assert/strict";
import {awaitIsnetXmlRead} from "./isnetXmlRead.js";
test("lost start response reads the existing request once rather than posting again",async()=>{
 let starts=0,reads=0;const visible=[];
 const result=await awaitIsnetXmlRead({start:async()=>{starts++;throw Error("timeout")},read:async()=>({state:++reads===3?"VERIFIED":"RUNNING"}),onProgress:x=>visible.push(x.state),alive:()=>true,delay:async()=>{}});
 assert.equal(starts,1);assert.equal(reads,3);assert.equal(result.state,"VERIFIED");assert.deepEqual(visible,["RUNNING","RUNNING","VERIFIED"]);
});
test("bounded poll leaves accepted progress recoverable",async()=>{
 let starts=0,reads=0;
 const result=await awaitIsnetXmlRead({start:async()=>{starts++;return{state:"QUEUED"}},read:async()=>{reads++;throw Error("transient")},onProgress:()=>{},alive:()=>true,delay:async()=>{},maxPolls:2});
 assert.equal(starts,1);assert.equal(reads,2);assert.equal(result.state,"QUEUED");
});

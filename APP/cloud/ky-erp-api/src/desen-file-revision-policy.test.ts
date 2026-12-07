import test from "node:test";
import assert from "node:assert/strict";
import {transitionDesignRevision,type RevisionGroup} from "./desen-file-revision-policy.ts";
const scope={tenantId:"tenant",modelId:"model",groupId:"PLACEMENT:FRONT:K"};
const first:RevisionGroup={...scope,version:0,entries:[{id:"r1",assetId:"a1",sha256:"a".repeat(64),state:"APPROVED"}]};
const add=()=>transitionDesignRevision(first,scope,0,{type:"ADD",entry:{id:"r2",assetId:"a2",sha256:"b".repeat(64),state:"CANDIDATE"}});
test("new candidate preserves approval; explicit approval archives previous asset",()=>{
 const g=add();assert.deepEqual(g.entries.map(e=>e.state),["APPROVED","CANDIDATE"]);
 const a=transitionDesignRevision(g,scope,1,{type:"APPROVE",id:"r2"});
 assert.deepEqual(a.entries.map(e=>e.state),["HISTORY","APPROVED"]);
 assert.deepEqual(a.entries.map(e=>e.assetId),["a1","a2"]);
 assert.deepEqual(transitionDesignRevision(a,scope,2,{type:"APPROVE",id:"r1"}).entries.map(e=>e.state),["APPROVED","HISTORY"]);
 assert.equal(first.entries[0].state,"APPROVED");
});
test("detach keeps source identity and restore returns a candidate, not approval",()=>{
 const d=transitionDesignRevision(add(),scope,1,{type:"DETACH",id:"r2"});
 assert.equal(d.entries[1].assetId,"a2");assert.equal(d.entries[1].state,"DETACHED");
 assert.throws(()=>transitionDesignRevision(d,scope,2,{type:"APPROVE",id:"r2"}),/UNVERIFIED/);
 assert.equal(transitionDesignRevision(d,scope,2,{type:"RESTORE",id:"r2"}).entries[1].state,"CANDIDATE");
 assert.throws(()=>transitionDesignRevision(first,scope,0,{type:"DETACH",id:"r1"}),/REPLACEMENT_REQUIRED/);
});
test("scope, stale version, duplicate request and missing hash are guarded",()=>{
 const g=add();
 assert.throws(()=>transitionDesignRevision(g,{...scope,groupId:"PLACEMENT:BACK:K"},1,{type:"APPROVE",id:"r2"}),/SCOPE_CONFLICT/);
 assert.throws(()=>transitionDesignRevision(g,scope,0,{type:"APPROVE",id:"r2"}),/STALE/);
 assert.equal(transitionDesignRevision(g,scope,1,{type:"ADD",entry:g.entries[1]}),g);
 assert.throws(()=>transitionDesignRevision(g,scope,1,{type:"ADD",entry:{...g.entries[1],id:"r3"}}),/ASSET_CONFLICT/);
 assert.throws(()=>transitionDesignRevision(g,scope,1,{type:"ADD",entry:{id:"r3",assetId:"a3",sha256:"",state:"CANDIDATE"}}),/UNVERIFIED/);
});

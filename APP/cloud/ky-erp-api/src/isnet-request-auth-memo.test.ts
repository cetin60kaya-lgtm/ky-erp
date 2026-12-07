import test from "node:test";
import assert from "node:assert/strict";
import {archiveRequestAuthMemo} from "./isnet-request-auth-memo.ts";
test("same HTTP archive request shares auth once; separate request and explicit tokens do not",async()=>{const memo=archiveRequestAuthMemo<number>(),db={},req=new Request("https://api.kyerp.net/api/isnet/office/archive-job",{method:"POST"});let loads=0;const load=async()=>++loads;assert.deepEqual(await Promise.all([memo(req,db,load),memo(req,db,load),memo(req,db,load)]),[1,1,1]);assert.equal(await memo(new Request(req),db,load),2);assert.equal(await memo(req,db,load,true),3);assert.equal(await memo(req,{},load),4);assert.equal(await memo(new Request("https://api.kyerp.net/api/auth/me"),db,load),5)});
test("authorization denial is never converted into a granted user",async()=>{const memo=archiveRequestAuthMemo<null>(),req=new Request("https://api.kyerp.net/api/isnet/office/archive-job",{method:"POST"}),db={};let reads=0;const deny=async()=>{reads++;return null};assert.equal(await memo(req,db,deny),null);assert.equal(await memo(req,db,deny),null);assert.equal(reads,1)});

test("only the XML status GET shares auth within one request; parallel actors and DBs stay separate",async()=>{
 const memo=archiveRequestAuthMemo<number>(), db={}, url="https://api.kyerp.net/api/isnet/office/archive-xml-proof?proofId=test";
 let loads=0;const load=async()=>++loads;
 const get=new Request(url);
 assert.deepEqual(await Promise.all([memo(get,db,load),memo(get,db,load),memo(get,db,load)]),[1,1,1]);
 assert.equal(await memo(new Request(get),db,load),2);
 assert.equal(await memo(get,{},load),3);
 assert.equal(await memo(get,db,load,true),4);
 const post=new Request(url,{method:"POST"});
 assert.equal(await memo(post,db,load),5);assert.equal(await memo(post,db,load),6);
});

test("DESEN list requests share auth only within one request; mutations and explicit tokens stay independent",async()=>{
 const memo=archiveRequestAuthMemo<number>(),db={};let reads=0;const load=async()=>++reads;
 for(const [path,method] of [["account","GET"],["admin/desen-shared","GET"],["design-viewer/catalog","POST"]]){
  const req=new Request("https://api.kyerp.net/api/employee-portal/"+path,{method});const before=reads;
  assert.equal(await memo(req,db,load),before+1);assert.equal(await memo(req,db,load),before+1);
  assert.equal(await memo(req,db,load,true),before+2);assert.equal(await memo(new Request(req),db,load),before+3);
 }
 const mutation=new Request("https://api.kyerp.net/api/employee-portal/admin/desen-shared",{method:"POST"});const before=reads;
 assert.equal(await memo(mutation,db,load),before+1);assert.equal(await memo(mutation,db,load),before+2);
});

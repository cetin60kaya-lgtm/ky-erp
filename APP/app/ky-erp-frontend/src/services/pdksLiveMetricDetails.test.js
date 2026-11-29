import test from "node:test";
import assert from "node:assert/strict";
import {pdksMetricCount,pdksMetricList} from "./pdksLiveMetricDetails.js";
test("A valid count has the exact matching unique person list",()=>{
 const details={inside:[{employeeId:"1"},{employeeId:"2"}]};
 assert.equal(pdksMetricCount(2,true),2);
 assert.deepEqual(pdksMetricList(details,"inside",2,true),details.inside);
 assert.equal(pdksMetricList(details,"inside",3,true),null);
 assert.equal(pdksMetricList(details,"inside",2,false),null);
 assert.equal(pdksMetricList({inside:[{employeeId:"1"},{employeeId:"1"}]},"inside",2,true),null);
});
test("Unavailable data is not zero; genuine zero uses an empty list",()=>{
 for(const value of [undefined,null,"0",NaN,-1])assert.equal(pdksMetricCount(value,true),"—");
 assert.equal(pdksMetricCount(1,false),"—");
 assert.equal(pdksMetricList({},"inside",0,true),null);
 assert.deepEqual(pdksMetricList({inside:[]},"inside",0,true),[]);
});

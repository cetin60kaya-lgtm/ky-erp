import test from "node:test";
import assert from "node:assert/strict";
import {validateSerialInput,validSerialDate} from "./production-serial-input.ts";
const row={date:"2026-11-29",quantity:100,printDefectQty:2,fabricDefectQty:3,shift:"Gündüz",machineId:"m",operatorName:"operator",printRegion:"Ön"};
const model={id:"model",printRegions:[{regionName:"Ön"}]};
const machines=[{id:"m",isActive:true}];
test("valid serial entry and leap date",()=>{assert.deepEqual(validateSerialInput(row,model,machines),[]);assert.equal(validSerialDate("2024-02-29"),true);assert.equal(validSerialDate("2026-02-29"),false)});
test("server rejects incorrect machine, region, date, fractional or negative quantities",()=>{
 for(const patch of [{date:"2026-11-31"},{quantity:1.2},{quantity:"10abc"},{quantity:true},{printDefectQty:-1},{fabricDefectQty:101},{shift:"bad"},{machineId:"other"},{printRegion:"Arka"},{operatorName:""}])assert.ok(validateSerialInput({...row,...patch},model,machines).length);
 assert.ok(validateSerialInput(row,model,[{id:"m",isActive:false}]).length);
});

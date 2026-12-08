import test from "node:test";
import assert from "node:assert/strict";
import {mergeConfirmedMasterCard} from "./ikMasterCard.js";
test("confirmed card immediately updates all master views but never changes paid or historical month",()=>{
 const before={masterEmployees:[{id:"a",version:"1",bankAmount:30000,cashAmount:20000,sgkStatus:"VAR"}],employees:[{id:"a",bankAmount:30000}],payroll:[{id:"paid",bankAmount:30000}]};
 const receipt={saved:true,mainCompanyId:"firm",employeeId:"a",version:"2",masterCard:{id:"a",version:"2",bankAmount:0,cashAmount:50000,paymentType:"Elden",sgkStatus:"YOK"}};
 const next=mergeConfirmedMasterCard(before,receipt,"firm","a");
 assert.equal(next.masterEmployees[0].bankAmount,0);assert.equal(next.masterEmployees[0].cashAmount,50000);assert.equal(next.masterEmployees[0].sgkStatus,"VAR");
 assert.equal(next.employees,before.employees);assert.equal(next.payroll,before.payroll);
 assert.equal(mergeConfirmedMasterCard(before,receipt,"other","a"),before);
 assert.equal(mergeConfirmedMasterCard(before,{...receipt,saved:false},"firm","a"),before);
});

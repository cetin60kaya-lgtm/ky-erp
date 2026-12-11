import test from "node:test";
import assert from "node:assert/strict";
import { frozenEmployee, financeAuditSource, selectMonthlyOutputRows, isCurrentPersonnel } from "./ikMonthlySafety.js";

test("historical paid employee remains protected across every editor entry",()=>{
 const rows=[{employee:{id:"a"},paidLocked:true,saved:{status:"PAID"}},{employee:{id:"b"},paidLocked:false}];
 assert.equal(frozenEmployee(rows,"a"),true);
 assert.equal(frozenEmployee(rows,"b"),false);
 assert.equal(frozenEmployee(rows,"missing"),false);
 assert.equal(frozenEmployee([{employee:{id:"a"},saved:{status:"PAID"}}],"a"),true);
});
test("audit correction requires an exact current employee, period and movement identity",()=>{
 const row={id:"move-1",employeeId:"a",date:"2026-11-03",type:"Avans"};
 const log={entityType:"HAREKET",action:"FINANCE_CREATE",employeeId:"a",period:"2026-11",details:{movementIds:["move-1"]}};
 assert.equal(financeAuditSource(log,[row]),row);
 assert.equal(financeAuditSource({...log,employeeId:"b"},[row]),null);
 assert.equal(financeAuditSource({...log,period:"2026-12"},[row]),null);
 assert.equal(financeAuditSource({...log,details:{}},[row]),null);
 assert.equal(financeAuditSource({...log,action:"FINANCE_DELETE"},[row]),null);
 assert.equal(financeAuditSource({...log,action:"FINANCE_UPDATE",details:{id:"move-1"}},[row]),row);
});
test("bank preparation excludes paid and zero-bank rows; empty selected scope never expands to all",()=>{
 const rows=[{employee:{id:"a"},bank:10,cash:0,saved:{status:"PAID"}},{employee:{id:"b"},bank:20,cash:5},{employee:{id:"c"},bank:0,cash:40}];
 assert.deepEqual(selectMonthlyOutputRows(rows,"ALL",[],"BANK_LIST"),[rows[1]]);
 assert.deepEqual(selectMonthlyOutputRows(rows,"SELECTED",[],"REPORT"),[]);
 assert.deepEqual(selectMonthlyOutputRows(rows,"ALL",[],"REPORT"),rows);
 assert.deepEqual(selectMonthlyOutputRows(rows,"SELECTED",["a"],"BANK_LIST"),[]);
});

test("current roster excludes passive staff and ended employment regardless of selected historical month",()=>{
 const today="2026-12-08";
 assert.equal(isCurrentPersonnel({status:"Pasif",hireDate:"2020-01-01"},today),false);
 assert.equal(isCurrentPersonnel({status:"ACTIVE",activePassive:"PASİF"},today),false);
 assert.equal(isCurrentPersonnel({status:"AKTIF",exitDate:"2026-11-25"},today),false);
 assert.equal(isCurrentPersonnel({status:"AKTIF",exitDate:today},today),false);
 assert.equal(isCurrentPersonnel({status:"AKTIF",hireDate:"2027-01-01"},today),false);
 assert.equal(isCurrentPersonnel({status:"AKTIF",hireDate:"2020-01-01"},today),true);
});

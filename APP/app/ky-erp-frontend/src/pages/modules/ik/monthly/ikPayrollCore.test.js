import test from "node:test";
import assert from "node:assert/strict";
import { calculatePayrollAmounts, resolveReferencePay, splitPayment } from "../../../../../../../shared/ik-payroll-core.mjs";
test("canonical EK is included exactly once for reference and independent salary",()=>{
 const r=resolveReferencePay(48100,45500,2600,true);
 assert.equal(r.actualSalary,48100);
 assert.deepEqual(calculatePayrollAmounts({...r,road:1680}),{earnings:49780,net:49780});
 assert.deepEqual(splitPayment("Banka + Elden",49780,28075),{bank:28075,cash:21705,mode:"BANKA_ELDEN"});
 assert.equal(calculatePayrollAmounts({...resolveReferencePay(45500,null,2600,false),road:1680}).net,49780);
});
test("channel split includes deductions and preserves whole net",()=>{
 assert.deepEqual(splitPayment("Banka + Elden",1000,800,100),{bank:700,cash:300,mode:"BANKA_ELDEN"});
 assert.deepEqual(splitPayment("Banka",1000,800),{bank:1000,cash:0,mode:"BANKA"});
 assert.deepEqual(splitPayment("Elden",1000,800),{bank:0,cash:1000,mode:"ELDEN"});
 assert.deepEqual(splitPayment("Banka + Elden",1000,2000),{bank:1000,cash:0,mode:"BANKA_ELDEN"});
 assert.equal(calculatePayrollAmounts({salary:100,advance:200}).net,0);
});

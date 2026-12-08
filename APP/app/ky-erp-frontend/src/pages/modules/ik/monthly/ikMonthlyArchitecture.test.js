import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const files = ["Overview","Personnel","Compensation","Movements","Leave","Payroll","Documents"];
const read = name => readFileSync(new URL(name, import.meta.url),"utf8");
test("all seven monthly views have one canonical controller and no independent data writes",()=>{
 const controller=read("./IkAdvancedMonthly.jsx");
 for(const name of files){
  const id="IkMonthly"+name+"View";
  assert.match(controller,new RegExp("import "+id+" from"));
  assert.match(controller,new RegExp("return <"+id+" "));
  const view=read("./views/"+id+".jsx");
  assert.match(view,new RegExp("export default function "+id));
  assert.doesNotMatch(view,/from ["'][^"']*(monthlyApi|personnelApi)|\bfetch\(/);
 }
 assert.ok(controller.split("\n").length<4000);
});
test("monthly and worker use same canonical money core",()=>{
 const controller=read("./IkAdvancedMonthly.jsx");
 const worker=read("../../../../../../../cloud/ky-erp-api/src/ik-relational-cloud.ts");
 assert.match(controller,/shared\/ik-payroll-core\.mjs/);
 assert.match(worker,/shared\/ik-payroll-core\.mjs/);
 assert.match(controller,/corePayrollAmounts\(/);
 assert.match(worker,/corePayrollAmounts\(/);
});

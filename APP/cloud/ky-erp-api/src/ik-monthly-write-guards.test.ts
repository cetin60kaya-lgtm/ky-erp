import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { IK_FINANCE_PERIOD_GUARD_SQL, IK_FINANCE_SNAPSHOT_GUARD_SQL, IK_LEAVE_RANGE_GUARD_SQL, IK_CLOSE_AUDIT_GUARD_SQL, financeMutationAuditId } from "./ik-monthly-write-guards.ts";
function fixture(){
 const db=new DatabaseSync(":memory:");
 db.exec(`CREATE TABLE hr_monthly_employees(id TEXT PRIMARY KEY,main_company_id TEXT NOT NULL,full_name TEXT NOT NULL);
 CREATE TABLE ik_monthly_close(main_company_id TEXT,period_year INTEGER,period_month INTEGER,is_locked INTEGER);
 CREATE TABLE hr_payrolls_v2(main_company_id TEXT,year INTEGER,month INTEGER,status TEXT,employee_id TEXT);
 CREATE TABLE hr_monthly_adjustments_v2(id TEXT PRIMARY KEY,employee_id TEXT,date TEXT,adjustment_type TEXT,hour_or_day REAL,amount REAL,payment_method TEXT,payroll_effect TEXT,note TEXT,status TEXT,created_at TEXT);
 CREATE TABLE hr_monthly_audit_logs(id TEXT PRIMARY KEY,main_company_id TEXT);
 INSERT INTO hr_monthly_employees VALUES('p','f','Test');
 INSERT INTO hr_monthly_adjustments_v2 VALUES('m','p','2026-11-01','Avans',0,100,'Elden','Bordro',NULL,'APPROVED','v1');`);
 return db;
}
test("atomic finance period guard blocks locked and paid even after initial read",()=>{
 const db=fixture();try{
 const args=["guard","f","f",2026,11,"f",2026,11,'["p"]'];
 assert.equal(Number(db.prepare(IK_FINANCE_PERIOD_GUARD_SQL).run(...args).changes),0);
 db.exec("INSERT INTO ik_monthly_close VALUES('f',2026,11,1)");
 assert.throws(()=>db.prepare(IK_FINANCE_PERIOD_GUARD_SQL).run(...args),/NOT NULL/);
 db.exec("DELETE FROM ik_monthly_close; INSERT INTO hr_payrolls_v2 VALUES('f',2026,11,'PAID','p')");
 assert.throws(()=>db.prepare(IK_FINANCE_PERIOD_GUARD_SQL).run(...args),/NOT NULL/);
 }finally{db.close();}
});
test("concurrent update invalidates source snapshot",()=>{
 const db=fixture();try{
 const args=["guard","f","m","f","p","2026-11-01","Avans",0,100,"Elden","Bordro",null,"APPROVED","v1"];
 assert.equal(Number(db.prepare(IK_FINANCE_SNAPSHOT_GUARD_SQL).run(...args).changes),0);
 db.exec("UPDATE hr_monthly_adjustments_v2 SET amount=200 WHERE id='m'");
 assert.throws(()=>db.prepare(IK_FINANCE_SNAPSHOT_GUARD_SQL).run(...args),/NOT NULL/);
 }finally{db.close();}
});
test("range and closure audit guards reject changes",()=>{
 const db=fixture();try{
 assert.equal(Number(db.prepare(IK_LEAVE_RANGE_GUARD_SQL).run("guard","f","f",202611,202701).changes),0);
 db.exec("INSERT INTO ik_monthly_close VALUES('f',2026,12,1)");
 assert.throws(()=>db.prepare(IK_LEAVE_RANGE_GUARD_SQL).run("guard","f","f",202611,202701),/NOT NULL/);
 assert.equal(Number(db.prepare(IK_CLOSE_AUDIT_GUARD_SQL).run("guard","f","f",0).changes),0);
 db.exec("INSERT INTO hr_monthly_audit_logs VALUES('a','f')");
 assert.throws(()=>db.prepare(IK_CLOSE_AUDIT_GUARD_SQL).run("guard","f","f",0),/NOT NULL/);
 }finally{db.close();}
});
test("operation identity is stable and tenant scoped",async()=>{
 assert.equal(await financeMutationAuditId("f","key"),await financeMutationAuditId("f","key"));
 assert.notEqual(await financeMutationAuditId("f","key"),await financeMutationAuditId("g","key"));
});

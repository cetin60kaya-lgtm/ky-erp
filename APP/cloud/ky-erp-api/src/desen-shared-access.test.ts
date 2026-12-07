import test from "node:test";
import assert from "node:assert/strict";
import {isSharedDesenAccount,sharedDesenEmployeeId,sharedDesenManagerScope,canSetSharedDesenPassword,validSharedDesenPassword,SHARED_DESEN_PASSWORD_MIN} from "./desen-shared-access.ts";
test("shared account marker never aliases a real employee",()=>{
 const row={occupation:"DESEN_VIEWER",username_local:"desen",main_company_slug:"a",employee_id:sharedDesenEmployeeId("a")};
 assert.equal(isSharedDesenAccount(row),true);
 assert.equal(isSharedDesenAccount({...row,employee_id:"real-employee"}),false);
 assert.equal(isSharedDesenAccount({...row,main_company_slug:"b"}),false);
 assert.equal(isSharedDesenAccount({...row,occupation:"MAKINACI"}),false);
});
test("device approver scope never crosses companies, never includes personnel or audit",()=>{
 for(const role of ["COMPANY_ADMIN","MUHASEBE","VIEWER"]){assert.equal(sharedDesenManagerScope({role,mainCompanySlug:"a"},"a"),"a");assert.equal(sharedDesenManagerScope({role,mainCompanySlug:"a"},"b"),"");}
 for(const role of ["PERSONNEL","DENETIM","AUDIT",""])assert.equal(sharedDesenManagerScope({role,mainCompanySlug:"a"},"a"),"");
 assert.equal(sharedDesenManagerScope({role:"MUHASEBE",mainCompanySlug:""},"a"),"");
 assert.equal(canSetSharedDesenPassword("ACCOUNTING"),true);assert.equal(canSetSharedDesenPassword("MUHASEBE"),true);assert.equal(canSetSharedDesenPassword("VIEWER"),false);
});

test("only the shared viewer can use a shorter password, with unsafe obvious choices rejected",()=>{
 assert.equal(SHARED_DESEN_PASSWORD_MIN,8);
 assert.equal(validSharedDesenPassword("Example9"),true);
 for(const value of ["",null,"seven77","12345678","desen123","aaaaaaaa"," password ","x".repeat(73)])assert.equal(validSharedDesenPassword(value),false);
});

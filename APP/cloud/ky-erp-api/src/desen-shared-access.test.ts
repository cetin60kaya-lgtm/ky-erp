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

import {sharedDesenPrincipal,sharedDesenSessionPathAllowed} from "./desen-shared-access.ts";
test("DESEN restricted session only admits active reserved viewer and device routes",()=>{
 const user={id:"u",username:"a--desen",main_company_slug:"a",role:"PERSONNEL",is_active:1,login_policy:"ANY_MFA",session_seconds:36000,approval_required:0,mfa_enabled:0,google_mfa_enabled:0,microsoft_mfa_enabled:0};
 const row={auth_user_id:"u",occupation:"DESEN_VIEWER",username_local:"desen",main_company_slug:"a",employee_id:sharedDesenEmployeeId("a"),is_active:1,activated_at:"now",mobile_enabled:1};
 assert.equal(sharedDesenPrincipal(user,row),true);
 for(const override of [{role:"ADMIN"},{role_override:"COMPANY_ADMIN"},{main_company_slug:"b"},{google_mfa_enabled:1},{approval_required:1},{is_active:0},{login_policy:"PASSWORD_ONLY"}])assert.equal(sharedDesenPrincipal({...user,...override},row),false);
 for(const override of [{activated_at:null},{auth_user_id:"other"},{is_active:0},{mobile_enabled:0},{occupation:"MAKINACI"}])assert.equal(sharedDesenPrincipal(user,{...row,...override}),false);
 assert.equal(sharedDesenSessionPathAllowed("GET","/api/employee-portal/account"),true);
 assert.equal(sharedDesenSessionPathAllowed("POST","/api/employee-portal/devices/register"),true);
 assert.equal(sharedDesenSessionPathAllowed("GET","/api/employee-portal/design-viewer/model/files/image"),true);
 assert.equal(sharedDesenSessionPathAllowed("POST","/api/employee-portal/design-viewer/catalog"),true);
 for(const path of ["/api/auth/refresh","/api/auth/mfa/setup","/api/muhasebe","/api/employee-portal/me","/api/employee-portal/work","/api/employee-portal/admin/desen-shared"])assert.equal(sharedDesenSessionPathAllowed("GET",path),false);
 assert.equal(sharedDesenSessionPathAllowed("POST","/api/employee-portal/design-viewer/model/files/image"),false);
});

import test from "node:test";
import assert from "node:assert/strict";
import {accountingAccess} from "./accounting-access-policy.ts";
const transfer="/api/muhasebe/pricing/source-line-reference/transfer";
const user=(view:number,create:number,update:number,approve=0)=>({role:"VIEWER",permissions:[{moduleKey:"MUHASEBE",canView:view,canCreate:create,canUpdate:update,canApprove:approve}]});
test("only exact controlled price transfer POST uses update permission at the common gate",()=>{assert.equal(accountingAccess(user(1,0,1),"POST",transfer),true);assert.equal(accountingAccess(user(1,1,0),"POST",transfer),false);assert.equal(accountingAccess(user(0,1,1),"POST",transfer),false);assert.equal(accountingAccess(user(1,0,1),"POST",transfer+"-other"),false);assert.equal(accountingAccess(user(1,0,1),"POST","/api/e-belge/operator-drafts"),false);assert.equal(accountingAccess(user(1,1,1),"POST","/api/e-belge/operator-incoming-source-review/approve"),false);assert.equal(accountingAccess(user(1,0,0,1),"POST","/api/e-belge/operator-incoming-source-review/approve"),true)});

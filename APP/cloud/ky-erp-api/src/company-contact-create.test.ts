import test from "node:test";
import assert from "node:assert/strict";
import {prepareCompanyContact,preserveLinkedContact} from "./company-contact-management.ts";
import {projectCompanyContacts} from "./company-contact-directory.ts";
const company={id:"c1",name:"Test Firma",main_company_slug:"t1",deleted_at:null,is_active:1};
const input={firstName:"A",lastName:"B",phone:"",recipientKind:"TO",active:true,email:"a@example.invalid",departmentCode:"planlama"};
function row(data:unknown){return {file_name:"p1",main_company_slug:"t1",scope:"MUHASEBE_INVOICE_MAIL_CONTACT",data:JSON.stringify(data)};}
test("new shared contact preserves canonical ID and general department",()=>{const data=prepareCompanyContact("t1","c1",input,[company],[],[]);assert.equal(data.companyId,"c1");assert.equal(data.groupCode,"PLANLAMA");assert.equal(projectCompanyContacts("t1",[company],[],[row(data)]).contacts[0]?.departmentCode,"PLANLAMA");});
test("linked contact does not follow reassigned name",()=>{const data=prepareCompanyContact("t1","c1",input,[company],[],[]);assert.equal(projectCompanyContacts("t1",[{...company,id:"c2"}],[],[row(data)]).contacts.length,0);});
test("duplicate email even in another group or legacy alias needs review",()=>{assert.throws(()=>prepareCompanyContact("t1","c1",input,[company],[],[row({email:"A@example.invalid",customerName:"Other",active:false})]),/EMAIL_REVIEW/);});
test("inactive or foreign company and injected identity rejected",()=>{assert.throws(()=>prepareCompanyContact("t1","c1",input,[{...company,is_active:0}],[],[]),/COMPANY_INVALID/);assert.throws(()=>prepareCompanyContact("t2","c1",input,[company],[],[]),/COMPANY_INVALID/);assert.throws(()=>prepareCompanyContact("t1","c1",{...input,companyId:"c2"},[company],[],[]),/CREATE_INVALID/);});
test("legacy edit cannot erase or reassign linked identity",()=>{const data=prepareCompanyContact("t1","c1",input,[company],[],[]);const {companyId,...old}=data;assert.equal(preserveLinkedContact(data,{...old,firstName:"C"}).companyId,companyId);assert.throws(()=>preserveLinkedContact(data,{...old,groupCode:"X"}),/IDENTITY_LOCKED/);});

import test from "node:test";
import assert from "node:assert/strict";
import {addDirectoryRecipient} from "./companyContactRecipients.js";
const form={to:"first@example.invalid",cc:"",bcc:"",subject:"preserve"};
test("explicit target appends and preserves other draft fields",()=>assert.deepEqual(addDirectoryRecipient(form,"other@example.invalid","cc"),{...form,cc:"other@example.invalid"}));
test("existing email not duplicated or silently moved across TO CC BCC",()=>{for(const target of ["to","cc","bcc"])assert.equal(addDirectoryRecipient(form,"FIRST@example.invalid",target),form);});
test("invalid email and target do not alter draft",()=>{assert.equal(addDirectoryRecipient(form,"a,b@example.invalid","to"),form);assert.equal(addDirectoryRecipient(form,"other@example.invalid","subject"),form);});

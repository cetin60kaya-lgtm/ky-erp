import test from "node:test";
import assert from "node:assert/strict";
import { resolveResponsibleMailRoute, resolveResponsiblePackageRoute, isResponsibleMailSent } from "./e-belge-responsible-mail-routing.ts";
const base = {
  companyId: "c1", modelId: "m1",
  mappings: [{ companyId: "c1", modelId: "m1", departmentCode: "165-2", responsibleContactId: "r1" }],
  departments: [{ firmId: "c1", departmentCode: "165-2" }],
  contacts: [
    { id: "r1", firmId: "c1", departmentCode: "165-2", invoiceRecipientContactIds: ["p1"], dispatchRecipientContactIds: ["p1"] },
    { id: "p1", firmId: "c1", departmentCode: "165-2", email: "one@example.invalid", canReceiveInvoiceMail: true, canReceiveDispatchMail: true },
    { id: "p2", firmId: "c1", departmentCode: "165-2", email: "two@example.invalid", canReceiveInvoiceMail: true, canReceiveDispatchMail: true },
  ]
};
test("only responsible person's configured recipients, not all department contacts", () => {
  const result = resolveResponsibleMailRoute(base);
  assert.equal(result.ready, true);
  assert.deepEqual(result.combinedRecipients, ["one@example.invalid"]);
});
test("no model name fallback or company fallback", () => {
  assert.equal(resolveResponsibleMailRoute({ ...base, companyId: "c2" }).ready, false);
  assert.equal(resolveResponsibleMailRoute({ ...base, modelId: "m2" }).ready, false);
});
test("ambiguity and missing route fail closed", () => {
  assert.equal(resolveResponsibleMailRoute({ ...base, mappings: [...base.mappings, ...base.mappings] }).ready, false);
  assert.equal(resolveResponsibleMailRoute({ ...base, contacts: base.contacts.slice(1) }).ready, false);
  assert.equal(resolveResponsibleMailRoute({ ...base, contacts: [{ ...base.contacts[0], invoiceRecipientContactIds: [] }, ...base.contacts.slice(1)] }).ready, false);
});
test("separate document permissions never leak PDFs via recipient union", () => {
  const result = resolveResponsibleMailRoute({ ...base, contacts: [{ ...base.contacts[0], dispatchRecipientContactIds: ["p2"] }, ...base.contacts.slice(1)] });
  assert.equal(result.reason, "SEPARATE_PACKAGES_REQUIRED");
  assert.deepEqual(result.combinedRecipients, []);
  assert.deepEqual(result.dispatchRecipients, ["two@example.invalid"]);
});
test("inactive or unauthorized contacts block route", () => {
  assert.equal(resolveResponsibleMailRoute({ ...base, contacts: [base.contacts[0], { ...base.contacts[1], isActive: false }] }).ready, false);
  assert.equal(resolveResponsibleMailRoute({ ...base, contacts: [base.contacts[0], { ...base.contacts[1], canReceiveInvoiceMail: false }] }).ready, false);
});
const expected = { accountId: "a1", recipients: ["one@example.invalid"], pdfHashes: ["a".repeat(64), "b".repeat(64)] };
const sent = { accountId: "a1", folderType: "SENT", providerMessageId: "provider-1", sentAt: "2026-11-30T00:00:00Z", recipients: ["ONE@example.invalid"], verifiedPdfHashes: [...expected.pdfHashes] };
test("sent requires matching account, recipients and verified PDFs", () => {
  assert.equal(isResponsibleMailSent(expected, sent), true);
  assert.equal(isResponsibleMailSent(expected, { ...sent, folderType: "DRAFTS" }), false);
  assert.equal(isResponsibleMailSent(expected, { ...sent, accountId: "a2" }), false);
  assert.equal(isResponsibleMailSent(expected, { ...sent, recipients: ["two@example.invalid"] }), false);
  assert.equal(isResponsibleMailSent(expected, { ...sent, verifiedPdfHashes: [expected.pdfHashes[0]] }), false);
  assert.equal(isResponsibleMailSent(expected, { ...sent, removed: true }), false);
  assert.equal(isResponsibleMailSent(expected, { ...sent, sentAt: "" }), false);
});

test("department defaults apply to every assigned model without copying contacts", () => {
  const responsible = { id: "r1", firmId: "c1", departmentCode: "165-2" };
  const departments = [{ ...base.departments[0], invoiceRecipientContactIds: ["p1"], dispatchRecipientContactIds: ["p1"] }];
  const input = { ...base, departments, contacts: [responsible, ...base.contacts.slice(1)] };
  assert.deepEqual(resolveResponsibleMailRoute(input).combinedRecipients, ["one@example.invalid"]);
  const updated = { ...input, modelId: "m2", mappings: [{ ...base.mappings[0], modelId: "m2" }],
    departments: [{ ...departments[0], invoiceRecipientContactIds: ["p2"], dispatchRecipientContactIds: ["p2"] }] };
  assert.deepEqual(resolveResponsibleMailRoute(updated).combinedRecipients, ["two@example.invalid"]);
});
test("responsible override is explicit, empty override does not fall back", () => {
  const departments = [{ ...base.departments[0], invoiceRecipientContactIds: ["p2"], dispatchRecipientContactIds: ["p2"] }];
  assert.deepEqual(resolveResponsibleMailRoute({ ...base, departments }).combinedRecipients, ["one@example.invalid"]);
  assert.equal(resolveResponsibleMailRoute({ ...base, departments, contacts: [{ ...base.contacts[0], invoiceRecipientContactIds: [] }, ...base.contacts.slice(1)] }).ready, false);
});
test("165 and 165-2 are independent exact department groups", () => {
  const departments = [{ firmId: "c1", departmentCode: "165", invoiceRecipientContactIds: ["p1"], dispatchRecipientContactIds: ["p1"] }];
  assert.equal(resolveResponsibleMailRoute({ ...base, departments }).ready, false);
});

test("one multi-model package requires exact same recipients and never unions departments",()=>{
 const mappings=[...base.mappings,{...base.mappings[0],modelId:"m2"}];
 const ok=resolveResponsiblePackageRoute({...base,mappings,modelIds:["m1","m2"]});
 assert.equal(ok.ready,true);
 assert.deepEqual(ok.recipients,["one@example.invalid"]);
 assert.equal(resolveResponsiblePackageRoute({...base,mappings,modelIds:["m1","m3"]}).ready,false);
 const other={...base.contacts[0],id:"r2",invoiceRecipientContactIds:["p2"],dispatchRecipientContactIds:["p2"]};
 const conflict=resolveResponsiblePackageRoute({...base,modelIds:["m1","m2"],mappings:[base.mappings[0],{...base.mappings[0],modelId:"m2",responsibleContactId:"r2"}],contacts:[...base.contacts,other]});
 assert.equal(conflict.ready,false);
 assert.equal(conflict.reason,"PACKAGE_RECIPIENT_CONFLICT");
});

// Recipient selection for the canonical e-Belge mail flow. No name matching or
// cross-company/department fallback. Callers must supply tenant-scoped rows.
type Row = Record<string, unknown>;
const txt = (v: unknown) => String(v ?? "").trim();
const email = (v: unknown) => txt(v).toLowerCase();
const validEmail = (v: string) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(v);
const ids = (v: unknown): string[] => Array.isArray(v) ? [...new Set(v.map(txt).filter(Boolean))] : [];

// Used by both read-time routing and write-time validation. No implicit all-contact default.
export function validateRecipientContactIds(value: unknown, contacts: Row[], kind: "invoice" | "dispatch") {
  if (!Array.isArray(value) || value.some(v => typeof v !== "string" || !txt(v))) return null;
  const selected = ids(value);
  if (!selected.length || selected.length > 100) return null;
  const flag = kind === "invoice" ? "canReceiveInvoiceMail" : "canReceiveDispatchMail";
  const addresses: string[] = [];
  for (const id of selected) {
    const rows = contacts.filter(r => r.isActive !== false && txt(r.id || r.fileName) === id);
    if (rows.length !== 1 || rows[0][flag] !== true) return null;
    const address = email(rows[0].email);
    if (!validEmail(address)) return null;
    addresses.push(address);
  }
  return { contactIds: selected, addresses: [...new Set(addresses)].sort() };
}

export function resolveResponsibleMailRoute(input: {
  companyId: string; modelId: string; mappings: Row[]; departments: Row[]; contacts: Row[];
}) {
  const fail = (reason: string) => ({ ready: false as const, reason, invoiceRecipients: [] as string[], dispatchRecipients: [] as string[], combinedRecipients: [] as string[] });
  const company = txt(input.companyId), model = txt(input.modelId);
  if (!company || !model) return fail("IDENTITY_REQUIRED");
  const mappings = input.mappings.filter(r => r.active !== false && txt(r.companyId) === company && txt(r.modelId) === model);
  if (mappings.length !== 1) return fail("MODEL_MAPPING_REQUIRED_OR_AMBIGUOUS");
  const dept = txt(mappings[0].departmentCode), responsibleId = txt(mappings[0].responsibleContactId);
  if (!dept || !responsibleId) return fail("RESPONSIBLE_REQUIRED");
  const scope = (r: Row) => r.isActive !== false && txt(r.firmId) === company && txt(r.departmentCode) === dept;
  const departments = input.departments.filter(scope);
  if (departments.length !== 1) return fail("DEPARTMENT_REQUIRED_OR_AMBIGUOUS");
  const department = departments[0];
  const contacts = input.contacts.filter(scope);
  const contactId = (r: Row) => txt(r.id || r.fileName);
  const people = contacts.filter(r => contactId(r) === responsibleId);
  if (people.length !== 1) return fail("RESPONSIBLE_REQUIRED_OR_AMBIGUOUS");
  const responsible = people[0];
  function recipients(kind: "invoice" | "dispatch"): string[] | null {
    const key = kind === "invoice" ? "invoiceRecipientContactIds" : "dispatchRecipientContactIds";
    // Explicit responsible lists override the exact department default; an empty
    // or invalid override is not permission to silently widen the recipient set.
    const selected = Object.prototype.hasOwnProperty.call(responsible, key) ? responsible[key] : department[key];
    return validateRecipientContactIds(selected, contacts, kind)?.addresses ?? null;
  }
  const invoiceRecipients = recipients("invoice"), dispatchRecipients = recipients("dispatch");
  if (!invoiceRecipients || !dispatchRecipients) return fail("RECIPIENT_ROUTE_REQUIRED");
  // A combined PDF package is only safe if both document types have identical
  // authorized recipient sets. Otherwise use separate packages, never a union.
  const combined = invoiceRecipients.length === dispatchRecipients.length &&
    invoiceRecipients.every((v, i) => v === dispatchRecipients[i]);
  return { ready: true as const, reason: combined ? "READY" : "SEPARATE_PACKAGES_REQUIRED",
    companyId: company, modelId: model, departmentCode: dept, responsibleContactId: responsibleId,
    invoiceRecipients, dispatchRecipients, combinedRecipients: combined ? invoiceRecipients : [] };
}

// Pure evidence guard: inputs must be built from provider Sent Items and
// canonical attachment verification, never from a browser's sent flag.
export function isResponsibleMailSent(expected: {
  accountId: string; recipients: string[]; pdfHashes: string[];
}, actual: {
  accountId: string; folderType: string; providerMessageId: string; sentAt: string;
  removed?: boolean; recipients: string[]; verifiedPdfHashes: string[];
}) {
  const same = (a: string[], b: string[], normalize: (v: string) => string) => {
    const aa = [...new Set(a.map(normalize))].sort(), bb = [...new Set(b.map(normalize))].sort();
    return aa.length > 0 && aa.length === bb.length && aa.every((v, i) => v === bb[i]);
  };
  return Boolean(txt(expected.accountId) && expected.accountId === actual.accountId &&
    txt(actual.folderType).toUpperCase() === "SENT" && !actual.removed &&
    txt(actual.providerMessageId) && Number.isFinite(Date.parse(actual.sentAt)) &&
    expected.recipients.every(v => validEmail(email(v))) &&
    expected.pdfHashes.every(v => /^[0-9a-f]{64}$/i.test(txt(v))) &&
    same(expected.recipients, actual.recipients, email) &&
    same(expected.pdfHashes, actual.verifiedPdfHashes, v => txt(v).toLowerCase()));
}

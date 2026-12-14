// Pure pricing domain. No mail, database or network writes.
export type PriceKind = "HISTORICAL" | "CUSTOMER_REPORTED" | "PRICE_REJECTED" | "TARGET" | "DRAFT" | "OFFER_SENT" | "CUSTOMER_APPROVAL" | "PHONE_DECLARATION" | "ASSIGNMENT" | "INVOICED";
export type PriceUnit = "PIECE" | "SET" | "POSITION";
export type TaxMode = "EXCLUDED" | "INCLUDED";
export type PriceScope = {
  tenant: string; customer: string; model: string; variant: string; technique: string;
  // Canonical identifiers; use explicit NONE only when confirmed in source.
  specification: string; season: string; productionYear: number;
  unit: PriceUnit; currency: string; tax: TaxMode;
  minQty: number; maxQty: number;
};
export type PriceEvent = {
  scope: PriceScope; caseId: string; round: number; kind: PriceKind;
  // Integer in 1/10000 currency units, decimal string to avoid floating point.
  amount: string; sourceAccount: string; sourceMessage: string; sourceRow: string;
  occurredAt: string;
};
const nonempty = (value: string) => typeof value === "string" && value.trim().length > 0;
const positiveInt = (value: number) => Number.isSafeInteger(value) && value > 0;
const kinds: ReadonlySet<string> = new Set(["HISTORICAL","CUSTOMER_REPORTED","PRICE_REJECTED","TARGET","DRAFT","OFFER_SENT","CUSTOMER_APPROVAL","PHONE_DECLARATION","ASSIGNMENT","INVOICED"]);
export function parseTurkishPrice(value: string): string {
  // A decimal comma is explicit; dot-only numbers are deliberately rejected.
  const input = value.trim();
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+,\d{1,4})(?:,\d{1,4})?$/.test(input) || (input.match(/,/g)||[]).length > 1)
    throw new Error("PRICE_FORMAT_UNCONFIRMED");
  const [whole, fraction = ""] = input.replace(/\./g, "").split(",");
  return (BigInt(whole) * 10000n + BigInt(fraction.padEnd(4,"0"))).toString();
}
export function readPriceAmount(value: string): bigint {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d*)$/.test(value)) throw new Error("PRICE_AMOUNT_INVALID");
  return BigInt(value);
}
export function validScope(s: PriceScope): boolean {
  return [s.tenant,s.customer,s.model,s.variant,s.technique,s.specification,s.season].every(nonempty)
    && Number.isInteger(s.productionYear) && s.productionYear >= 1900 && s.productionYear <= 2200
    && ["PIECE","SET","POSITION"].includes(s.unit) && /^[A-Z]{3}$/.test(s.currency)
    && ["EXCLUDED","INCLUDED"].includes(s.tax)
    && positiveInt(s.minQty) && positiveInt(s.maxQty) && s.minQty <= s.maxQty;
}
export function validateEvent(e: PriceEvent): void {
  if (!validScope(e.scope) || ![e.caseId,e.sourceAccount,e.sourceMessage,e.sourceRow].every(nonempty)
    || !positiveInt(e.round) || !kinds.has(e.kind)
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(e.occurredAt)
    || !Number.isFinite(Date.parse(e.occurredAt))) throw new Error("PRICE_EVIDENCE_INCOMPLETE");
  readPriceAmount(e.amount);
}
// Idempotency is tenant and mailbox scoped. Persistent enforcement is a later DB gate.
export function priceEventKey(e: PriceEvent): string {
  validateEvent(e);
  return JSON.stringify([e.scope.tenant,e.sourceAccount,e.sourceMessage,e.sourceRow,e.scope.customer,e.scope.model,e.scope.variant,e.scope.technique,e.scope.specification,e.caseId,e.round,e.kind]);
}
export function sameCommercialScope(a: PriceScope, b: PriceScope): boolean {
  if (!validScope(a) || !validScope(b)) return false;
  return a.tenant===b.tenant && a.customer===b.customer && a.model===b.model
    && a.variant===b.variant && a.technique===b.technique && a.specification===b.specification
    && a.season===b.season && a.productionYear===b.productionYear && a.unit===b.unit
    && a.currency===b.currency && a.tax===b.tax;
}
export function comparableAt(a: PriceScope,b: PriceScope,qty: number): boolean {
  return sameCommercialScope(a,b) && positiveInt(qty)
    && qty>=a.minQty && qty<=a.maxQty && qty>=b.minQty && qty<=b.maxQty;
}
// Do not treat target, approval, phone declaration or assignment as a sent offer.
// Ambiguous simultaneous contradictory evidence is not resolved by array order.
export function latestPrice(events: readonly PriceEvent[], caseId: string, scope: PriceScope, qty: number, kind: PriceKind): PriceEvent | null {
  const candidates=events.filter(e=>e.caseId===caseId && e.kind===kind && comparableAt(e.scope,scope,qty));
  candidates.forEach(validateEvent);
  candidates.sort((a,b)=>b.round-a.round || Date.parse(b.occurredAt)-Date.parse(a.occurredAt));
  const latest=candidates[0];
  if (!latest) return null;
  if (candidates.some(e=>e.round===latest.round && Date.parse(e.occurredAt)===Date.parse(latest.occurredAt) && e.amount!==latest.amount))
    throw new Error("PRICE_EVIDENCE_CONFLICT");
  return latest;
}
// Only compare aligned units and conditions, never split a set into pieces.
export function priceDifference(reference: PriceEvent, actual: PriceEvent, qty: number): {unitDelta: string; totalDelta: string} {
  validateEvent(reference); validateEvent(actual);
  if (reference.caseId!==actual.caseId || !comparableAt(reference.scope,actual.scope,qty)) throw new Error("PRICE_NOT_COMPARABLE");
  const difference=readPriceAmount(actual.amount)-readPriceAmount(reference.amount);
  return {unitDelta:difference.toString(),totalDelta:(difference*BigInt(qty)).toString()};
}
const ceilDiv = (a: bigint,b: bigint) => (a+b-1n)/b;
export function calculateCostQuote(input: {quantity:number; setup:string; variablePerUnit:string; marginBasisPoints:number}): {costPerUnit:string; quotePerUnit:string; totalQuote:string} {
  if (!positiveInt(input.quantity) || !Number.isInteger(input.marginBasisPoints) || input.marginBasisPoints<0 || input.marginBasisPoints>=10000)
    throw new Error("PRICE_COST_INPUT_INVALID");
  const qty=BigInt(input.quantity);
  const total=readPriceAmount(input.setup)+readPriceAmount(input.variablePerUnit)*qty;
  const cost=ceilDiv(total,qty);
  const quote=ceilDiv(total*10000n,qty*BigInt(10000-input.marginBasisPoints));
  return {costPerUnit:cost.toString(),quotePerUnit:quote.toString(),totalQuote:(quote*qty).toString()};
}

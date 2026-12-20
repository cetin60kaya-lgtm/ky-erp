const day = 86_400_000;
const iso = date => date.toISOString().slice(0,10);
const turkeyTime = new Intl.DateTimeFormat("en-CA", { timeZone:"Europe/Istanbul", year:"numeric",month:"2-digit",day:"2-digit" });
export function defaultModelLinkDates(now = new Date()) {
  const parts = Object.fromEntries(turkeyTime.formatToParts(now).map(p=>[p.type,p.value]));
  const to = parts.year+"-"+parts.month+"-"+parts.day;
  return { from:iso(new Date(Date.parse(to)-29*day)), to };
}
export function validModelLinkDates({from,to}) {
  const match = value => /^\d{4}-\d{2}-\d{2}$/.test(value || "") && Number.isFinite(Date.parse(value)) && iso(new Date(value))===value;
  return match(from) && match(to) && to >= from && Date.parse(to)-Date.parse(from) < 93*day;
}
export const modelLinkRowKey = row => row.documentId + ":" + row.lineId;
export function nextModelLinkRow(rows, active) {
  if (!active) return null;
  const n = rows.findIndex(row=>modelLinkRowKey(row)===modelLinkRowKey(active));
  return n < 0 ? null : (rows[n+1] || null);
}

// Model 360 host consumes the identity query and rechecks tenant access.
export const model360PreviewUrl = id => "?modelId=" + encodeURIComponent(id);

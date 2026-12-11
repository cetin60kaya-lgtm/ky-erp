// Currency values remain exact strings (1/10000 of the displayed unit).
export function scaledPrice(value) {
  const s = String(value ?? "").trim();
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,4})?$/.test(s) || (s.includes(".") && !s.includes(","))) throw Error("Fiyatı virgüllü biçimde girin (ör. 8,50).");
  const [whole, fraction = ""] = s.replaceAll(".", "").split(",");
  if (whole.length > 20) throw Error("Fiyat çok büyük.");
  const n = BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, "0"));
  if (n <= 0n || n.toString().length > 24) throw Error("Sıfırdan büyük fiyat gerekli.");
  return n.toString();
}
export function displayPrice(value) {
  if (typeof value !== "string" || !/^\d{1,24}$/.test(value)) return "—";
  const n = BigInt(value), whole = n / 10000n, fraction = (n % 10000n).toString().padStart(4, "0").replace(/0+$/, "").padEnd(2, "0");
  return `${whole.toLocaleString("tr-TR")},${fraction}`;
}
export function draftPayload(tenant, job, values, requestId) {
  const quantity = Number(values.quantity), round = Number(values.round), year = Number(values.productionYear);
  if (!tenant || !job?.id || !job.customer_id || !job.model_id || !job.variant_key || !job.operation_key || !requestId) throw Error("Fiyat işi seçin.");
  if (!Number.isSafeInteger(quantity) || quantity < 1 || !Number.isSafeInteger(round) || round < 1 || !Number.isInteger(year) || year < 1900 || year > 2200) throw Error("Adet, tur ve üretim yılı gerekli.");
  const specification = String(values.specification || "").trim(), season = String(values.season || "").trim();
  if (!specification || !season || !["PIECE","SET","POSITION"].includes(values.unit) || !["TRY","USD","EUR"].includes(values.currency) || !["INCLUDED","EXCLUDED"].includes(values.tax)) throw Error("Teknik kapsam, sezon, birim, para birimi ve KDV seçin.");
  return {mainCompanySlug:tenant,requestId,round,amount:scaledPrice(values.price),scope:{tenant,customer:job.customer_id,model:job.model_id,variant:job.variant_key,technique:job.operation_key,specification,season,productionYear:year,unit:values.unit,currency:values.currency,tax:values.tax,minQty:quantity,maxQty:quantity}};
}
export function sourceFolderAllowed(folder) {
  const type = String(folder?.folder_type || "").toUpperCase();
  const name = String(folder?.name || "").trim().toLocaleLowerCase("tr-TR");
  return ["INBOX", "SENT"].includes(type) || name === "fiyat verilmeyenler";
}

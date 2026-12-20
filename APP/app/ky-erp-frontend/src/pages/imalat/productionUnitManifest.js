const required = ["Belge no", "PDF SHA-256", "Satır no", "Kanonik miktar", "PDF miktar ve birim", "XML kaynak birimi", "XML SHA-256"];
const sha = /^[a-f0-9]{64}$/;
function pieces(text) {
  return /^\d+$/.test(text) && Number.isSafeInteger(Number(text)) && +text > 0 ? +text : 0;
}
// Excel-friendly BOM UTF-8 semicolon CSV, including quoted descriptions/newlines.
function parseRows(csv) {
  const rows = [];
  let row = [], value = "", quoted = false, closed = false;
  const cell = () => { row.push(value.trim()); value = ""; closed = false; };
  const line = () => { cell(); if (row.some(Boolean)) rows.push(row); row = []; };
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (quoted) {
      if (ch === '"' && csv[i+1] === '"') { value += '"'; i++; }
      else if (ch === '"') { quoted = false; closed = true; }
      else value += ch;
    } else if (ch === ";") cell();
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && csv[i+1] === "\n") i++; line(); }
    else if (!value && !closed && ch === '"') quoted = true;
    else if (closed || ch === '"') throw new Error("CSV alanı kapatılamadı.");
    else value += ch;
  }
  if (quoted) throw new Error("CSV tırnağı kapatılmamış.");
  line();
  return rows;
}
export function parseProductionUnitManifest(text) {
  if (typeof text !== "string" || text.length > 131072) throw new Error("CSV dosyası 128 KB sınırını aşıyor.");
  const [head, ...rows] = parseRows(text.replace(/^\uFEFF/, ""));
  if (!head || !required.every(k => head.filter(h => h === k).length === 1) || !rows.length || rows.length > 50)
    throw new Error("Kanıt CSV başlıkları veya satır sayısı geçersiz (en çok 50).");
  const groups = new Map();
  for (const row of rows) {
    if (row.length !== head.length) throw new Error("CSV sütun dizilimi bozulmuş.");
    const get = k => row[head.indexOf(k)];
    const documentNo = get(required[0]), pdfSha = get(required[1]).toLowerCase(), lineNo = pieces(get(required[2])),
      qty = pieces(get(required[3])), xmlUnit = get(required[5]), xmlSha = get(required[6]).toLowerCase();
    const printed = get(required[4]).match(/^(\d+|\d{1,3}(?:\.\d{3})+)[ \u00a0]*Adet$/i);
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(documentNo) || !sha.test(pdfSha) || !sha.test(xmlSha) || !lineNo || !qty || xmlUnit !== "NIU" ||
      !printed || pieces(printed[1].replace(/\./g, "")) !== qty) throw new Error(`${documentNo || "Belge"}: CSV PDF Adet / miktar / SHA kanıtı geçersiz.`);
    const lines = groups.get(documentNo) || [];
    if (lines.length >= 10 || lines.some(i => i.lineNo === lineNo)) throw new Error(`${documentNo}: mükerrer satır veya belge başına 10 satır sınırı.`);
    groups.set(documentNo,[...lines,{lineNo,qty,pdfSha,xmlSha,xmlUnit,pdfPrintedUnit:"ADET"}]);
  }
  if (groups.size > 30) throw new Error("Toplu işlemde en çok 30 belge seçilebilir.");
  return [...groups].map(([documentNo, lines]) => ({documentNo, lines}));
}
export async function productionUnitFingerprint(tokens) {
  const hash = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(tokens)));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

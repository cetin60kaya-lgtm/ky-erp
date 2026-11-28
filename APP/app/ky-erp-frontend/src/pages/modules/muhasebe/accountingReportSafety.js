// Read-only report helpers. Date-only filters use the Istanbul business calendar.
export function monthRange(day) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error("Geçersiz tarih.");
  const stamp = Date.parse(day + "T00:00:00Z");
  if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== day) throw Error("Geçersiz tarih.");
  const year = Number(day.slice(0,4)), month = Number(day.slice(5,7));
  if (year < 1900 || year > 9998) throw Error("Geçersiz yıl.");
  return {dateFrom:day.slice(0,7)+"-01",dateTo:new Date(Date.UTC(year,month,0)).toISOString().slice(0,10)};
}
export function istanbulReportDay(now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
}
export function istanbulReportMonth(now = new Date()) {
  return monthRange(istanbulReportDay(now));
}
export function vatReportPeriod(from,to) {
  const range=monthRange(from);
  if(from!==range.dateFrom||to!==range.dateTo) throw Error("KDV raporu tam bir takvim ayı için alınır. Ayın ilk ve son gününü seçin.");
  return {year:Number(from.slice(0,4)),month:Number(from.slice(5,7))};
}
export function reportRowsForFirm(rows,firmId) {
  return firmId ? rows.filter(row=>String(row.firmId??"")===String(firmId)) : rows;
}
export function reportCsvCell(value) {
  let text=String(value??"");
  // Spreadsheet formulas can also start after whitespace or control characters.
  if(typeof value==="string"&&(/^[\s\uFEFF]*[=+\-@]/u.test(text)||/^[\t\r\n]/u.test(text)))text="'"+text;
  return '"'+text.replace(/"/g,'""')+'"';
}
export function documentReportPage(payload) {
  const rows=Array.isArray(payload?.data)?payload.data:null;
  const p=payload?.pagination;
  if(!rows||!p||!Number.isSafeInteger(p.total)||p.total<0||!Number.isSafeInteger(p.offset)||p.offset<0||p.limit!==500||rows.length>500)
    throw Error("Belge raporunun sayfalama bilgisi doğrulanamadı.");
  return {rows,total:p.total,offset:p.offset};
}
export async function completeDocumentReport(fetchPage, maxRows=10000) {
  const rows=[],ids=new Set();
  let total=null;
  do {
    const page=documentReportPage(await fetchPage(rows.length));
    if(total===null)total=page.total;
    if(total>maxRows)throw Error("Rapor çok geniş. Daha kısa tarih aralığı seçin.");
    if(page.total!==total||page.offset!==rows.length||page.rows.length!==Math.min(500,total-rows.length))
      throw Error("Belge listesi rapor hazırlanırken değişti. Yeniden önizleyin.");
    for(const row of page.rows){
      const id=String(row?.id??"");
      if(!id||ids.has(id))throw Error("Belge raporunda kayıt kimliği doğrulanamadı. Yeniden önizleyin.");
      ids.add(id);rows.push(row);
    }
  }while(rows.length<total);
  return rows;
}

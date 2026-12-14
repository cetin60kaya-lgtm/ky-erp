// Date-only range; inclusive maximum 31 calendar days, same as the Worker.
export function officeTransferRangeError(from,to){
  const valid=value=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+"T00:00:00Z"))&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
  if(!valid(from)||!valid(to))return "Geçerli başlangıç ve bitiş tarihi seçin.";
  const days=(Date.parse(to+"T00:00:00Z")-Date.parse(from+"T00:00:00Z"))/86400000;
  if(days<0)return "Bitiş tarihi başlangıçtan önce olamaz.";
  if(days>30)return "Tek sorguda en fazla 31 gün. Tarih aralığını daraltın.";
  return "";
}

// The exact displayed dates are captured once. Quick mode explicitly means the last seven days.
export function officeCanaryScope({from,to,selected,source,startDate}){
  if(officeTransferRangeError(from,to)||startDate&&from<startDate)throw Error("Geçerli seçili tarih aralığı gerekli.");
  if(!["INVOICE_IN","DISPATCH_IN"].includes(source)||!Array.isArray(selected)||!selected.includes(source))throw Error("Önce ilgili gelen belge türünü seçin.");
  return {from,to,sources:[source],intakeCanary:true,canaryScope:{from,to,source}};
}

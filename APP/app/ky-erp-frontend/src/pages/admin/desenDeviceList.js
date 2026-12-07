
export const DEVICE_FILTERS=[["ALL","Tümü"],["PENDING","Onay bekliyor"],["APPROVED","Onaylı"],["DENIED","Reddedilen"],["REVOKED","Kaldırılan"]];
export const deviceStatus=d=>d.revoked_at?"REVOKED":d.status;
export function deviceLabelParts(d){
 const label=String(d.label||"").trim();
 const parts=label.split(/\s+[-–—]\s+/);
 const person=parts.length>1?parts.shift():label;
 const device=parts.join(" – ")||(d.kind==="WORKPLACE"?"Bilgisayar":"Telefon");
 return {person:person||"İsimsiz cihaz",device,kind:d.kind==="WORKPLACE"?"Bilgisayar":"Telefon"};
}
const normalize=v=>String(v||"").normalize("NFC").toLocaleLowerCase("tr-TR").trim();
export function filteredDevices(devices,filter,search){
 const query=normalize(search);
 return devices.filter(d=>(filter==="ALL"||deviceStatus(d)===filter)&&(!query||normalize(d.label+" "+deviceLabelParts(d).device).includes(query)));
}
export function deviceCounts(devices){
 const counts={ALL:devices.length,PENDING:0,APPROVED:0,DENIED:0,REVOKED:0};
 for(const d of devices){const s=deviceStatus(d);if(s in counts&&s!=="ALL")counts[s]++;}
 return counts;
}

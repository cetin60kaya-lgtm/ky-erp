type Row=Record<string,any>;
const text=(v:unknown)=>String(v??"").trim();
const count=(v:unknown,required=false)=>{
 if(v==null||v==="")return !required;
 if(typeof v==="boolean"||!/^\d+$/.test(text(v)))return false;
 const n=Number(v);return Number.isSafeInteger(n)&&n>=(required?1:0);
};
export function validSerialDate(v:unknown){
 const s=text(v);if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
 const d=new Date(s+"T00:00:00.000Z");return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;
}
const norm=(v:unknown)=>text(v).toLocaleUpperCase("tr-TR");
const defaults=["Ön","Arka","Kol","Sağ Kol","Sol Kol","Yan","Ön + Arka","Kol + Arka"];
export function validateSerialInput(row:Row,card:Row|undefined,machines:Row[]){
 const errors:string[]=[];
 if(!card||card.isVirtual)errors.push("Kayıtlı model seçilmelidir.");
 if(!validSerialDate(row.date))errors.push("Geçerli üretim tarihi zorunludur.");
 if(!count(row.quantity,true)||![row.printDefectQty,row.fabricDefectQty,row.testQty].every(v=>count(v)))errors.push("Adetler negatif olmayan tam sayı olmalıdır; üretim sıfırdan büyük olmalıdır.");
 if(Number(row.printDefectQty||0)+Number(row.fabricDefectQty||0)+Number(row.testQty||0)>Number(row.quantity))errors.push("Sakat ve test toplamı brüt adedi aşamaz.");
 const machine=text(row.machineId);
 if(!machine||!machines.some(m=>text(m.id)===machine&&m.isActive!==false&&m.isActive!==0))errors.push("Aktif makine seçilmelidir.");
 if(!["Gündüz","Gece"].includes(text(row.shift)))errors.push("Geçerli vardiya seçilmelidir.");
 if(!text(row.operatorName))errors.push("Makinacı seçilmelidir.");
 const regions=(Array.isArray(card?.printRegions)?card.printRegions:[]).map(r=>text(typeof r==="string"?r:r?.regionName||r?.name)).filter(Boolean);
 if(!(regions.length?regions:defaults).some(r=>norm(r)===norm(row.printRegion)))errors.push("Model için geçerli baskı bölgesi seçilmelidir.");
 return errors;
}

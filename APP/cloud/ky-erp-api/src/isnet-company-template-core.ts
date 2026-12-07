type Row=Record<string,any>;
const clean=(v:unknown)=>String(v??"").trim();
function str(v:unknown,max:number){if(typeof v!=="string"||v.length>max||/[\u0000-\u001f]/.test(v))throw Error("Şablon metin alanı geçersiz.");return v.trim()}
export function validIban(v:unknown){const s=clean(v).replace(/\s/g,"").toUpperCase();if(!/^TR\d{24}$/.test(s))return false;const digits=(s.slice(4)+s.slice(0,4)).replace(/[A-Z]/g,c=>String(c.charCodeAt(0)-55));let n=0;for(const c of digits)n=(n*10+Number(c))%97;return n===1}
export function templateSettings(v:Row){
 const logo=clean(v.logo);
 if(logo&&(!/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(logo)||logo.length>180000))throw Error("Logo yalnız PNG/JPEG ve en fazla 130 KB olabilir.");
 if(logo){const raw=atob(logo.split(",")[1]);if(!(logo.startsWith("data:image/png")?raw.startsWith("\x89PNG\r\n\x1a\n"):raw.startsWith("\xff\xd8\xff")))throw Error("Logo dosya içeriği geçersiz.")}
 if(!Array.isArray(v.banks)||v.banks.length>8)throw Error("En fazla sekiz banka hesabı tanımlanabilir.");
 const banks=v.banks.map((x:Row)=>{const iban=clean(x.iban).replace(/\s/g,"").toUpperCase(),name=str(x.name,160),currency=clean(x.currency).toUpperCase();if(!name||/[|]|\[BANKA\]/i.test(name)||!validIban(iban)||!/^[A-Z]{3}$/.test(currency))throw Error("Banka adı, geçerli TR IBAN ve para birimi gerekli.");return{iban,name,currency}});
 if(new Set(banks.map((x:Row)=>x.iban)).size!==banks.length)throw Error("Aynı IBAN birden fazla eklenemez.");
 const footer=str(v.footer??"",500);if(/\[BANKA\]/i.test(footer))throw Error("Banka bilgileri yalnız onaylı banka hesabı alanından girilir.");
 return {logo,banks,footer};
}

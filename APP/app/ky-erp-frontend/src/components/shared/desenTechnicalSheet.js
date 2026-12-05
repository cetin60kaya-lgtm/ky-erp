import {canonicalModelQr,renderLocalModelQr} from "./model360Qr.js";

export const SHEET_PIXELS = {width:2480,height:3508};
export const SHEET_POINTS = {width:595.2756,height:841.8898};
export const PREVIEW_ONLY = "ÖNİZLEME · KALIP VE ÜRETİM ÇIKTISI DEĞİL";
const validId = v => typeof v === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(v);
const list = v => Array.isArray(v) ? v : [];
const text = v => typeof v === "string" ? v.replace(/\p{Cc}/gu," ").trim() : "";
const upper = v => text(v).toLocaleUpperCase("tr-TR").normalize("NFD").replace(/[\u0300-\u036f]/g,"");
const ordered = (rows) => rows.map((row,index)=>({row,index}))
  .sort((a,b)=>(Number(a.row?.sequence)||a.index+1)-(Number(b.row?.sequence)||b.index+1)||a.index-b.index)
  .map(item=>item.row);
const IMAGE_TYPES = new Set(["image/jpeg","image/png","image/webp"]);

export function sheetAreas(design,modelId) {
  if (design?.id !== modelId) return [];
  return ordered(list(design.operations)).filter(row=>validId(row?.id));
}

export function sheetOriginalSource(design,modelId,tenant) {
  const file = design?.mainImage;
  if (design?.id !== modelId || !validId(modelId) || !validId(file?.id) || file.role !== "MODEL_IMAGE" ||
      !IMAGE_TYPES.has(file.contentType) || !list(design.files).some(row=>row?.id===file.id&&row.role==="MODEL_IMAGE")) return null;
  if (file.fileHubAssetId === file.id && /^[0-9a-f]{64}$/i.test(file.sourceSha256 || "")) {
    return {path:"/model-files/"+encodeURIComponent(modelId)+"/file/"+encodeURIComponent(file.id),mime:file.contentType,sha256:file.sourceSha256.toLowerCase()};
  }
  if (!file.fileHubAssetId && tenant && file.storageKey?.startsWith("desen/models/"+tenant+"/"+modelId+"/"+file.id+"-") &&
      file.previewUrl === "/api/desen/workflow/files/"+encodeURIComponent(file.id)+"/preview") {
    return {path:file.previewUrl.slice(4),mime:file.contentType,sha256:""};
  }
  return null;
}

export function buildTechnicalSheet({identity,modelId,design,areaId,plates,originalReady}) {
  const qr = canonicalModelQr(identity,modelId);
  const operation = sheetAreas(design,modelId).find(row=>row.id===areaId);
  if (!qr || !operation) return null;
  const channels = ordered(list(operation.channels)).filter(row=>row && row.included!==false).map(row=>{
    const label = text(row.rawName||row.normalizedName);
    const code = text(row.colorCode);
    return {label:label||"Adı kayıtlı değil",extra:["TRANSPARENT","WHITE_BASE"].includes(upper(row.channelType)),
      pantone:/^(?:PANTONE\s+)?(?:\d{2}-\d{4}(?:\s*(?:TCX|TPX|TPG|C|U))?|\d{3,4}\s+(?:C|U))$/i.test(code)?code:""};
  });
  const area = new Set([upper(operation.printAreaCode),upper(operation.printAreaName)].filter(Boolean));
  const dimensions = new Map();
  const measuredRevisions = new Set();
  for (const plate of plates?.modelId===modelId?list(plates.plates):[]) {
    if (plate?.sourceRevised!==false || !Number.isSafeInteger(plate?.revision) || plate.revision<1) continue;
    for (const entry of list(plate.entries)) {
      if (entry?.modelId!==modelId || !area.has(upper(entry.printArea))) continue;
      const width=Number(entry.widthCm),height=Number(entry.heightCm);
      if (![width,height].every(v=>Number.isFinite(v)&&v>0&&v<=1000)) continue;
      const garment = entry.allGarmentSizes===true?"Tüm bedenler":list(entry.garmentSizes).map(text).filter(Boolean).join(", ");
      if(!garment)continue;
      const row={width,height,part:text(entry.artworkPart),variant:text(entry.sizeLabel),garment};
      dimensions.set(JSON.stringify(row),row);
      measuredRevisions.add(plate.revision);
    }
  }
  const spots = channels.filter(row=>!row.extra).length;
  const overflow = spots>14 || channels.length-spots>2 || channels.length>16 || dimensions.size>10;
  const measurementRevisions = [...measuredRevisions].sort((a,b)=>a-b).join(", ");
  const notes = ["Gerçek PSD spot maskeleri bu önizlemede doğrulanmaz."];
  if (!channels.length) notes.push("Bu baskı bölgesinde kayıtlı kanal yok.");
  if (!dimensions.size) notes.push("Bu baskı bölgesinde doğrulanmış en × boy kaydı yok.");
  notes.push("Üretim dosyası revizyonu bu önizlemede doğrulanmaz.");
  if (!originalReady) notes.push("Bağlı RGB kaynak görseli okunamadı veya mevcut değil.");
  if (overflow) notes.push("Tek A4 sınırı: en çok 14 spot + 2 fon ve 10 ölçü. Kayıtlar kesilmez; dışa aktarma kapalı.");
  return {qr,modelId,name:text(identity.modelName),code:text(identity.modelCode),company:text(identity.companyName),measurementRevisions,
    area:text(operation.printAreaName||operation.printAreaCode),channels,dimensions:[...dimensions.values()],notes,overflow};
}

export function containImage(iw,ih,x,y,w,h) {
  if (![iw,ih,w,h].every(v=>Number.isFinite(v)&&v>0)) return null;
  const scale = Math.min(w/iw,h/ih);
  const width = iw*scale, height = ih*scale;
  return {x:x+(w-width)/2,y:y+(h-height)/2,width,height};
}

export function renderTechnicalSheet({canvas,sheet,rgb,document,qrRenderer}) {
  if (!sheet || sheet.overflow || !validId(sheet.modelId) ||
      sheet.qr !== "https://kyerp.net/mobile/desen/"+encodeURIComponent(sheet.modelId)) throw Error("Tek A4 teknik föy hazırlanamadı.");
  const qrTarget=document.createElement("div");
  if (!renderLocalModelQr(qrTarget,sheet.qr,qrRenderer,300)) throw Error("Resmî QR çizilemedi.");
  const qr=qrTarget.querySelector("canvas");
  if (!qr) throw Error("Bu tarayıcı yerel QR tuvalini desteklemiyor.");
  const {width,height}=SHEET_PIXELS;
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext("2d",{alpha:false});
  if (!ctx) throw Error("A4 önizleme tuvali açılamadı.");
  const ink="#20232a", muted="#525d6a", accent="#8e2415";
  const box=(x,y,w,h,color)=>{ctx.fillStyle=color;ctx.fillRect(x,y,w,h);};
  const str=(val,x,y,max,size=34,color=ink,bold=false)=>{
    ctx.fillStyle=color;ctx.font=(bold?"700 ":"400 ")+size+"px Arial, sans-serif";
    let s=val;
    if(ctx.measureText(s).width>max){
      const chars=Array.from(s);
      while(chars.length&&ctx.measureText(chars.join("")+"…").width>max)chars.pop();
      s=chars.join("")+"…";
    }
    ctx.fillText(s,x,y);
  };
  box(0,0,width,height,"#fff");box(0,0,width,18,accent);
  str("KY ERP / DESEN · STD-02 FÖY ÖNİZLEMESİ",92,106,2290,42,accent,true);
  str(sheet.name||"Model",92,228,2290,91,ink,true);
  str("Firma: "+(sheet.company||"—")+"   ·   Kod: "+(sheet.code||"—"),92,305,2290,50,ink,true);
  str("Baskı: "+sheet.area+"   ·   Kalıp ölçü kaydı rev.: "+(sheet.measurementRevisions||"doğrulanmadı"),92,371,2290,37,muted);
  box(92,400,2296,4,"#d5dae2");
  const left=92,right=1122,lw=990,rw=1266;
  box(left,449,lw,82,ink);box(right,449,rw,82,ink);
  str("KAYITLI KANALLAR / PSD SIRASI DOĞRULANMADI",left+21,501,lw-42,32,"#fff",true);
  str("BAĞLI RGB KAYNAK GÖRSELİ",right+21,501,rw-42,35,"#fff",true);
  if(sheet.channels.length){
    const step=Math.min(124,Math.floor(1860/sheet.channels.length));
    for(const [i,row] of sheet.channels.entries()){
      const y=551+i*step;
      box(left,y,lw,step-6,i%2?"#f3f6f9":"#fafbfc");
      str(String(i+1).padStart(2,"0"),left+18,y+47,64,36,muted,true);
      str(row.label,left+94,y+47,850,38,ink,true);
      str((row.pantone?"Pantone: "+row.pantone+"  ·  ":"")+"PSD maskesi doğrulanmadı",left+94,y+89,850,29,muted);
    }
  } else str("Doğrulanmış kanal listesi yok.",left+22,615,lw-44,34,muted);
  box(right,551,rw,1860,"#f5f7fa");
  const fitted=rgb&&containImage(rgb.width||rgb.naturalWidth,rgb.height||rgb.naturalHeight,right+18,569,rw-36,1824);
  if(fitted)ctx.drawImage(rgb,fitted.x,fitted.y,fitted.width,fitted.height);
  else str("Kaynak RGB mevcut değil / doğrulanamadı",right+32,635,rw-64,40,muted,true);
  box(92,2450,2296,4,"#d5dae2");
  str("BASKI ÖLÇÜLERİ / CM · ÖNİZLEME ÖLÇEKLİ DEĞİLDİR",92,2504,2296,38,ink,true);
  if(!sheet.dimensions.length) str("Onaylı en × boy bulunamadı.",92,2572,2296,38,muted);
  const cm=new Intl.NumberFormat("tr-TR",{maximumFractionDigits:3});
  for(const [i,row] of sheet.dimensions.entries()){
    const display=[row.variant,row.part,cm.format(row.width)+" × "+cm.format(row.height)+" cm",row.garment].filter(Boolean).join("  ·  ");
    str(display,92+(i%2)*1160,2572+Math.floor(i/2)*63,1126,33,ink);
  }
  box(92,2930,2296,5,accent);
  str(PREVIEW_ONLY,92,3009,1810,46,accent,true);
  for(const [i,note] of sheet.notes.entries())str(note,92,3075+i*57,1795,31,muted);
  str("MODEL 360 / ONAYLI PERSONEL",92,3413,1790,38,ink,true);
  box(2000,3000,388,388,"#fff");
  ctx.imageSmoothingEnabled=false;
  ctx.drawImage(qr,2044,3044,300,300);
  ctx.imageSmoothingEnabled=true;
  str("KY DESEN",2077,3430,300,36,ink,true);
}

const ascii = value => new TextEncoder().encode(value);
export function makeSheetPdf(jpeg) {
  if(!(jpeg instanceof Uint8Array)||jpeg[0]!==255||jpeg[1]!==216)throw Error("PDF için JPEG önizleme geçersiz.");
  const parts=[], offsets=[0];
  let length=0;
  const add=x=>{const bytes=typeof x==="string"?ascii(x):x;parts.push(bytes);length+=bytes.byteLength;};
  const obj=(n,...chunks)=>{offsets[n]=length;add(n+" 0 obj\n");chunks.forEach(add);add("\nendobj\n");};
  add("%PDF-1.4\n");
  const w=SHEET_POINTS.width,h=SHEET_POINTS.height;
  const stream="q "+w+" 0 0 "+h+" 0 0 cm /Card Do Q\n";
  obj(1,"<< /Type /Catalog /Pages 2 0 R >>");
  obj(2,"<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  obj(3,"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 "+w+" "+h+"] /Resources << /XObject << /Card 4 0 R >> >> /Contents 5 0 R >>");
  obj(4,"<< /Type /XObject /Subtype /Image /Width "+SHEET_PIXELS.width+" /Height "+SHEET_PIXELS.height+
    " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length "+jpeg.byteLength+" >>\nstream\n",jpeg,"\nendstream");
  obj(5,"<< /Length "+stream.length+" >>\nstream\n"+stream+"endstream");
  const xref=length;
  add("xref\n0 6\n0000000000 65535 f \n"+offsets.slice(1).map(x=>String(x).padStart(10,"0")+" 00000 n \n").join("")+
    "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n");
  return new Blob(parts,{type:"application/pdf"});
}

export function setSheetJpegDensity(bytes) {
  if (!(bytes instanceof Uint8Array)||bytes[0]!==255||bytes[1]!==216) throw Error("JPEG çıktısı okunamadı.");
  // Insert a standard JFIF header if the browser did not emit one (96 dpi is
  // browser default otherwise). Change metadata only, not pixels.
  if (bytes.length>=20&&bytes[2]===255&&bytes[3]===224&&String.fromCharCode(...bytes.slice(6,11))==="JFIF\x00") {
    const result=bytes.slice();result.set([1,1,44,1,44],13);return result;
  }
  const app0=Uint8Array.of(255,224,0,16,74,70,73,70,0,1,1,1,1,44,1,44,0,0);
  const result=new Uint8Array(bytes.length+app0.length);
  result.set(bytes.subarray(0,2));result.set(app0,2);result.set(bytes.subarray(2),20);
  return result;
}

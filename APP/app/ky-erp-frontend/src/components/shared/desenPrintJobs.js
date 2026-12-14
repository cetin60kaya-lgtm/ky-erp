import {canonicalModelQr,renderLocalModelQr} from "./model360Qr.js";
export const JOB_STAGES={COLLECTION:"Koleksiyon",SAMPLE:"Onay numunesi",PRODUCTION:"İmalat"};
export const JOB_STATUS={OPEN:"İş açık",DTF_PDF_LINKED:"PDF bağlı · teknik kontrol bekliyor",DTF_PDF_OPERATOR_CHECKED:"PDF · operatör spot teyidi",DTF_RIP_OPERATOR_CHECKED:"PRT · operatör RIP teyidi",DTF_TEST_PRT_LINKED:"Deneme PRT · üretim değil",EMP_PSD_LINKED:"PSD bağlı",EMP_PSD_MOLD_LINKED:"PSD ve kalıp bağlı",PRINT_OPERATOR_REPORTED:"Baskı · operatör kaydı",SOURCE_CHANGED_REVIEW:"Kaynak değişmiş · incele",WITHDRAWN:"Geri alındı"};
export const JOB_KINDS={EMP:["JPEG","PSD","MOLD","PANTONE_SHEET"],DTF:["JPEG","PDF","PRT","TEST_PRT","LAYOUT","PANTONE_SHEET"]};
export function latestJobs(revisions){
 const jobs=new Map();
 for(const r of Array.isArray(revisions)?revisions:[]){if(!r?.jobId||!Number.isInteger(r.revision))continue;const prior=jobs.get(r.jobId);if(!prior||r.revision>prior.revision)jobs.set(r.jobId,r);}
 return [...jobs.values()];
}
export function jobOptionAllowed(type,kind,p){
 const role=p.role,ext=p.extension,dtf=p.isDtf===true;
 if(!["EMP","DTF"].includes(type)||(p.confirmedPrintType&&p.confirmedPrintType!==type))return false;
 if(kind==="JPEG")return ["JPG","JPEG"].includes(ext)&&(type==="DTF"?role==="DTF_IMAGE"&&dtf:!dtf&&["MODEL_IMAGE","REVISION_IMAGE"].includes(role));
 if(kind==="PANTONE_SHEET")return ["PDF","JPG","JPEG","PNG","PSD","PSB"].includes(ext)&&!["DTF_IMAGE","RIP_PDF","MODEL_IMAGE","REVISION_IMAGE"].includes(role)&&(type==="DTF"?dtf:!dtf);
 if(type==="DTF"&&kind==="LAYOUT")return ["PLACEMENT","PLACEMENT_PDF","PLACEMENT_IMAGE","PLACEMENT_FILE"].includes(role)&&["PDF","JPG","JPEG","PNG","WEBP"].includes(ext)&&p.confirmedPrintType!=="EMP";
 if(type==="DTF")return dtf&&(kind==="PDF"?role==="RIP_PDF"&&ext==="PDF":["PRT","TEST_PRT"].includes(kind)&&role==="DTF_SOURCE"&&ext==="PRT");
 return !dtf&&(kind==="PSD"?["MODEL_SOURCE","SOURCE_PSD","OUTGOING_DESIGN"].includes(role)&&["PSD","PSB"].includes(ext):kind==="MOLD"&&["PLACEMENT","PLACEMENT_PDF","PLACEMENT_IMAGE","PLACEMENT_FILE"].includes(role));
}
export function parsePantoneLines(value){
 return String(value||"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean).map(line=>{
  const [slot,code,coords,...extra]=line.split("|").map(x=>x.trim());
  if(!slot||!code||extra.length)throw Error("Her satır: baskı bölgesi/renk adı | Pantone kodu | isteğe bağlı x,y,en,boy (0-1)");
  const sample=coords?coords.split(",").map(Number):null;
  if(sample&&(!sample.every(Number.isFinite)||sample.length!==4||sample[0]<0||sample[1]<0||sample[2]<=0||sample[3]<=0||sample[0]+sample[2]>1||sample[1]+sample[3]>1))throw Error("Renk alanı 0-1 arasında ve föy sınırları içinde olmalı.");
  return {slot,code,sample};
 });
}
export function jobSheetSpec(identity,modelId,revision){
 if(!canonicalModelQr(identity,modelId)||revision?.modelId!==modelId||revision.withdrawn||revision.status==="SOURCE_CHANGED_REVIEW")return null;
 const image=revision.evidence?.find(e=>e.kind==="JPEG"&&e.current===true&&e.mime==="image/jpeg"&&/^[a-f0-9]{64}$/.test(e.sha256));
 if(!image)return null;
 const sheet=revision.evidence?.find(e=>e.kind==="PANTONE_SHEET"&&e.current===true&&["image/jpeg","image/png"].includes(e.mime)&&/^[a-f0-9]{64}$/.test(e.sha256));
 const pantone=revision.pantone||{status:"PENDING",codes:[]};
 return {image,sheet,pantone,qr:identity.qrUrl,title:identity.modelName,fields:revision.fields,revision:revision.revision};
}
export function drawJobSheet(canvas,spec,motif,source,document,qrRenderer){
 const target=document.createElement("div");
 if(!renderLocalModelQr(target,spec.qr,qrRenderer,180))throw Error("Canonical QR çizilemedi.");
 const qr=target.querySelector("canvas");if(!qr)throw Error("QR tuvali bulunamadı.");
 const codes=spec.pantone.codes||[],rows=Math.max(1,Math.ceil(codes.length/3));
 canvas.width=1800;canvas.height=1500+rows*130;
 const ctx=canvas.getContext("2d",{alpha:false});if(!ctx)throw Error("JPEG tuvali yok.");
 ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle="#111827";ctx.font="bold 42px Arial";
 ctx.fillText(String(spec.title||"").slice(0,55),60,70,1440);
 ctx.font="28px Arial";ctx.fillText(spec.fields.type+" · "+JOB_STAGES[spec.fields.stage]+" · REV "+spec.revision,60,120,1440);
 ctx.fillText([spec.fields.part,spec.fields.size,spec.fields.variant].join(" / "),60,165,1440);
 ctx.drawImage(qr,1560,35,180,180);
 const scale=Math.min(1680/motif.width,1090/motif.height),w=motif.width*scale,h=motif.height*scale;
 ctx.drawImage(motif,(1800-w)/2,240+(1090-h)/2,w,h);
 ctx.fillStyle="#111827";ctx.font="bold 30px Arial";
 ctx.fillText(spec.pantone.status==="CONFLICT"?"Pantone çelişkisi · teyit bekliyor":spec.pantone.status==="OPERATOR_CONFIRMED"?"Pantone · operatörün bağlı föy teyidi":"Pantone teyidi bekliyor",60,1390);
 if(!codes.length){ctx.font="28px Arial";ctx.fillText("Baskı Pantone kodu doğrulanmadı.",60,1450);}
 codes.forEach((item,i)=>{
  const x=60+(i%3)*560,y=1430+Math.floor(i/3)*130;
  ctx.strokeStyle="#64748b";ctx.strokeRect(x,y,95,95);
  if(source&&spec.pantone.status==="OPERATOR_CONFIRMED"&&Array.isArray(item.sample)){
   const [a,b,c,d]=item.sample;
   ctx.drawImage(source,a*source.width,b*source.height,c*source.width,d*source.height,x+2,y+2,91,91);
  }else{ctx.fillStyle="#475569";ctx.font="20px Arial";ctx.fillText("Teyit",x+8,y+53);}
  ctx.fillStyle="#111827";ctx.font="bold 27px Arial";ctx.fillText(item.code,x+115,y+35,420);
  ctx.font="24px Arial";ctx.fillText(item.slot,x+115,y+69,420);
 });
 ctx.font="24px Arial";ctx.fillStyle="#475569";ctx.fillText("ÖNİZLEME · ekran renk referansı, fiziksel Pantone / baskı onayı değildir.",60,canvas.height-25,1680);
}

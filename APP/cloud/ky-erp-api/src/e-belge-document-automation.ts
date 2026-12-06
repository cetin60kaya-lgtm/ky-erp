// KY ERP: deterministic archive-name → canonical model identity. No fuzzy auto-merge.
import { exactPackageKg } from "./e-belge-exact-product.ts";
type Row = Record<string, any>;
const txt=(v:unknown)=>v==null?"":String(v).trim();
export const modelKey=(value:unknown)=>txt(value).toLocaleUpperCase("tr-TR")
  .replace(/İ/g,"I").replace(/ı/g,"I").normalize("NFD").replace(/[\u0300-\u036f]/g,"")
  .replace(/[^A-Z0-9]+/g," ").trim().replace(/\s+/g," ");

export function archiveDocumentIdentity(fileName:unknown) {
  const stem=txt(fileName).split(/[\\/]/).pop()?.replace(/\.(?:pdf|xml)$/i,"").trim()||"";
  const cleaned=stem.replace(/\s*(?:-|_)?\s*Kopya(?:\s*\(\d+\))?$/i,"").trim();
  const match=cleaned.match(/^(DDM|HKN)\s*([0-9]{8,})(?:\s+(.+))?$/i);
  return match?{series:match[1].toUpperCase(),documentNo:match[1].toUpperCase()+match[2],modelName:(match[3]||"").trim()}:null;
}
export function modelHintFromArchiveName(fileName:unknown) {
  const identity=archiveDocumentIdentity(fileName);
  return identity?.modelName?identity:null;
}

export function chooseCanonicalDocumentModels(input:{
  models:Row[]; lines:Row[]; fileName?:string; companyId?:string; documentNo?:string; explicitModelName?:string; documentNote?:string;
}) {
  const companyId=txt(input.companyId),rows=input.models.filter(m=>!txt(m.deleted_at)&&txt(m.id));
  const eligible=rows.filter(m=>!companyId||!txt(m.company_id||m.customer_id)||txt(m.company_id||m.customer_id)===companyId);
  const hint=modelHintFromArchiveName(input.fileName);
  const declaredModel=txt(input.explicitModelName);
  const find=(name:unknown)=>{
    const key=modelKey(name);
    if(!key)return [];
    return eligible.filter(m=>modelKey(m.model_name)===key||modelKey(m.model_code)===key);
  };
  const evidence=(values:unknown[])=>{
    const ids=new Map<string,Row>();
    for(const value of values){
      const name=txt(value),key=modelKey(name);
      if(!key)continue;
      const explicit=name.match(/(?:^|\s)(?:MODEL|MODEL ADI)\s*[:=-]\s*([^;|,]+)(?:$|[;|,])/i);
      const exact=[...find(name),...(explicit?find(explicit[1]):[])];
      for(const m of exact)ids.set(txt(m.id),m);
      // Complete normalized tokens only; never substring/fuzzy. Embedded
      // hints require an identified customer and a customer-owned model.
      if(!companyId)continue;
      for(const m of eligible){
        if(txt(m.company_id||m.customer_id)!==companyId)continue;
        const keys=[modelKey(m.model_name),modelKey(m.model_code)].filter(k=>k.length>=4&&/[A-Z]/.test(k));
        if(keys.some(k=>(" "+key+" ").includes(" "+k+" ")))ids.set(txt(m.id),m);
      }
    }
    return [...ids.values()];
  };
  const lineMatches=input.lines.map(line=>{
    let raw:Row={};
    try{raw=typeof line.raw_metadata==="string"?JSON.parse(line.raw_metadata):line.raw_metadata||{}}catch{}
    const found=evidence([line.description,line.itemName,line.itemDescription,line.lineNote,raw.itemName,raw.itemDescription,raw.lineNote]);
    return found.length===1?{id:txt(found[0].id),name:txt(found[0].model_name),source:"LINE_EXACT"}:
      {id:"",name:"",source:found.length>1?"AMBIGUOUS":"UNMATCHED"};
  });
  const fileMatches=[...new Map([
    ...(hint&&(!input.documentNo||modelKey(hint.documentNo)===modelKey(input.documentNo))?evidence([hint.modelName]):[]),
    ...(declaredModel?find(declaredModel):[]),
    ...evidence([input.documentNote]),
  ].map(m=>[txt(m.id),m])).values()];
  const fileModel=fileMatches.length===1?fileMatches[0]:null;
  const lineIds=new Set(lineMatches.map(x=>x.id).filter(Boolean));
  const conflict=Boolean(fileModel&&lineIds.size&&[...lineIds].some(id=>id!==txt(fileModel.id)));
  const ambiguous=Boolean(fileMatches.length>1||lineMatches.some(x=>x.source==="AMBIGUOUS"));
  const effectiveLines=lineMatches.map(m=>m.id?m:fileModel&&!conflict?{id:txt(fileModel.id),name:txt(fileModel.model_name),source:"FILE_NAME_EXACT"}:m);
  const ids=new Set(effectiveLines.map(x=>x.id).filter(Boolean));
  const one=ids.size===1?[...ids][0]:"";
  const selected=eligible.find(m=>txt(m.id)===one);
  return {
    status:conflict?"CONFLICT":ambiguous?"AMBIGUOUS":one?"MATCHED":hint||declaredModel||txt(input.documentNote)?"MODEL_NOT_FOUND":"NO_MODEL_HINT",
    modelId:!conflict&&!ambiguous?one:"",
    modelName:!conflict&&!ambiguous?txt(selected?.model_name):"",
    models:effectiveLines,
    multipleModels:ids.size>1,
    fileHint:hint?.modelName||declaredModel,
    documentNoHint:hint?.documentNo||"",
  };
}

export function packageWeightFromItem(description:unknown,quantity:unknown,unit:unknown) {
  const each=exactPackageKg(description);
  const count=Number(quantity);
  const unitCode=txt(unit).toLocaleUpperCase("tr-TR");
  const isPackageUnit=["C62","AD","ADET","PCE","PCS","PK","PAK","PAKET","BX","BOX","KUTU","KOLI","KOLİ"].includes(unitCode);
  const packages=isPackageUnit&&Number.isFinite(count)&&count>0?count:0;
  // Quantities in KGM/KG are already mass; never multiply kg by package weight.
  return {
    packageWeightKg:each,
    packageCount:each>0?packages:0,
    calculatedKg:each>0&&packages>0?Math.round(each*packages*1000)/1000:0,
    requiresStockUnitReview:each>0&&packages>0,
  };
}

export function dispatchInvoiceQuantity(dispatchQty:unknown,invoicedQty:unknown,productionQty?:unknown) {
  const d=Number(dispatchQty),i=Number(invoicedQty),p=productionQty==null?NaN:Number(productionQty);
  if(!Number.isFinite(d)||!Number.isFinite(i)||d<0||i<0)throw new Error("DOCUMENT_QUANTITY_INVALID");
  return {dispatchQuantity:d,invoicedQuantity:i,remaining:Math.max(0,d-i),
    overInvoiced:Math.max(0,i-d),productionQuantity:Number.isFinite(p)&&p>=0?p:null,
    productionDifference:Number.isFinite(p)&&p>=0?p-d:null,
    status:i>d+0.00001?"EXTRA_DISPATCH_REQUIRED":i===0?"INVOICE_WAITING":i<d-0.00001?"PARTIAL":"COMPLETED"};
}

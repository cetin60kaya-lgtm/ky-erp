import {hasDtfImageSuffix} from "./desen-dtf-image-hint.ts";
type Row=Record<string,any>;
const text=(v:unknown)=>String(v??"").trim();
const rgb=/\.(?:jpe?g|png|webp)$/i;
const normalize=(v:unknown)=>text(v).normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[ıİ]/g,"I").toUpperCase();
export function technicalPreviewName(value:unknown){
 const name=normalize(value).replace(/\.[^.]+$/,"").replace(/[^A-Z0-9]+/g," ").trim();
 return /(?:^| )(?:[KB](?: [KB])? BOY|[KB]BOY|KUCUK BOY|BUYUK BOY|KALIP|YERLESIM|PSD|PSB|RIP|KANAL|SEPARATION|SPOT|PANTONE ONIZLEME|MODEL ?360 (?:ONIZLEME|PREVIEW))(?: |$)/.test(name);
}
export function isDesignCover(file:Row|null|undefined){
 if(!file||file.role!=="MODEL_IMAGE"||file.isDtf===true)return false;
 const name=text(file.fileName),path=text(file.sourceRelativePath).replace(/\\/g,"/");
 if(!rgb.test(name)||hasDtfImageSuffix(name)||technicalPreviewName(name)||technicalPreviewName(path.split("/").pop())||/(?:^|\/)(?:Giden Desenler|Yerleşim Dosyaları)(?:\/|$)/iu.test(path))return false;
 const mime=text(file.contentType||file.mimeType).toLowerCase();
 if(mime&&!["image/jpeg","image/png","image/webp"].includes(mime))return false;
 const original=text(file.originalFileName||file.sourceFileName||file.derivedFromFileName||file.metadata?.sourceFileName||file.metadata?.derivedFromFileName);
 if(/\.(?:psd|psb|tif|tiff)$/i.test(original)||technicalPreviewName(original))return false;
 return !!(file.fileHubAssetId||file.storageKey||file.id)&&!!(file.previewUrl||file.thumbnailUrl||file.storageKey);
}
export function selectDesignCover(model:Row){
 const files=Array.isArray(model.files)?model.files:[];
 if(model.metadata?.model360CoverManaged===true||model.model360CoverManaged===true){const id=text(model.metadata?.model360ApprovedCoverId??model.model360ApprovedCoverId);return id?files.find(f=>text(f.fileHubAssetId||f.id)===id&&isDesignCover(f))||(text(model.mainImage?.fileHubAssetId||model.mainImage?.id)===id&&isDesignCover(model.mainImage)?model.mainImage:null):null;}
 return files.find(isDesignCover)||(isDesignCover(model.mainImage)?model.mainImage:null);
}
export function latestDesignFile(model:Row,files:Row[]){
 // File addition and provider dates are distinct from a model edit or repeated index scan.
 const rows=files.filter(f=>!!text(f.id||f.fileHubAssetId)&&!!text(f.fileName)).map(f=>{
 const stamp=text(f.firstLinkedAt||f.createdAt);
 const ms=Date.parse(stamp);
 return {fileName:text(f.fileName),role:text(f.role),addedAt:stamp,sourceModifiedAt:text(f.sourceModifiedAt),ms};
 }).filter(f=>Number.isFinite(f.ms)).sort((a,b)=>b.ms-a.ms||a.fileName.localeCompare(b.fileName,"tr"));
 return rows[0]||{fileName:"",role:"",addedAt:"",sourceModifiedAt:"",ms:0};
}

// The first verified source creation is the model's chronological reference, not a later import/revision.
export function modelSourceCreation(row:Row){
 const values=[row.originalCreatedAt,row.anySourceCreatedAt];
 for(const v of values){const stamp=text(v);if(stamp&&Number.isFinite(Date.parse(stamp)))return stamp;}
 return "";
}

// @ts-nocheck
// Central model-card drop target for DESEN, IMALAT and MUHASEBE.
// Existing File Hub cloud connection and explicit writable bindings only.
// A file drop NEVER finalizes financial records or sends official documents.
import type { Context, Hono } from "hono";
import { folderCandidates, folderError, folderSnapshot, INSERT_SELECTED_FOLDER_RELATIONS, isInModelFolder, MAX_FOLDER_SELECTION, MODEL_FOLDER_INDEX_FILTER, modelFolderIndexSegments, parseFolderSelection, selectedFolderRows } from "./model-folder-selection.ts";
import { normalizeModelBoy, normalizeModelPrintArea } from "./model-file-boy";
import { getAuthenticatedUser } from "./auth-cloud";
import { archiveFileToCloudConnection, readFileHubAssetForMail,readReadyDesignDrivePng } from "./file-hub-cloud-oauth";
import { syncFileHubDesignModel } from "./file-hub-design-sync";
import { DESIGN_REVISION_ROLES, revisionInfo, revisionRole, mutateDesignRevision } from "./desen-model-file-revisions";
import { technicalPreviewName } from "./desen-cover-policy";
import {hasDtfImageSuffix} from "./desen-dtf-image-hint.ts";
import {PLACEMENT_READ_ROLES,PLACEMENT_READ_SQL,placementReadProof,verifyPlacementRead} from "./desen-placement-read-proof.ts";
import { verifiedDesignImageSignature } from "./desen-source-health-core.ts";
import { viewerPsdProof } from "./file-hub-psd-proof.ts";
import { readyDrivePreview } from "./desen-drive-ready-preview.ts";
import { archiveDocumentIdentity } from "./e-belge-document-automation.ts";
import { ingestIndexedFileHubEBelge } from "./e-belge-center-cloud.ts";

type AppEnv={ Bindings:Cloudflare.Env; Variables:{requestId:string} };
type Row=Record<string,any>;
const text=(v:unknown)=>v==null?"":String(v).trim();
const upper=(v:unknown)=>text(v).toUpperCase();
const stamp=()=>new Date().toISOString();
const err=(code:string,message:string)=>({ok:false,error:{code,message}});
const LIMIT=24*1024*1024;
const ROLE_TO_BINDING:Record<string,[string,string]>={
  INVOICE:["MUHASEBE","INVOICE"],
  DELIVERY_NOTE:["MUHASEBE","DELIVERY_NOTE"],
  MODEL_SOURCE:["DESEN","MODEL_SOURCE"],
  OUTGOING_DESIGN:["DESEN","OUTGOING_DESIGN"],
  MODEL_IMAGE:["DESEN","MODEL_IMAGE"],
  PLACEMENT:["DESEN","PLACEMENT"],
};
function safeName(value:unknown){
  return text(value).replace(/[\\/:*?"<>|\x00-\x1f]+/g," ").replace(/\s+/g," ").replace(/^\.+/,"").trim().slice(0,120);
}
function safeSubfolder(value:unknown){
  const input=text(value).replace(/\\/g,"/");
  if(!input)return "";
  const parts=input.split("/");
  if(parts.length>8||parts.some(p=>!p||p==="."||p===".."||safeName(p)!==p))
    throw Object.assign(new Error("Alt klasör yolu güvenli değil."),{code:"MODEL_FOLDER_INVALID",status:422});
  return parts.join("/");
}
function modelSourcePath(root:string,modelName:string,subfolder:string,fileName:string){
  return [root,modelName,...(subfolder?subfolder.split("/"):[]),fileName].join("/");
}
function chooseFile(fileName:string, requestedRole=""){
  const ext=upper(fileName.split(".").pop()),document=archiveDocumentIdentity(fileName);
  const role=upper(requestedRole);
  if(role && ROLE_TO_BINDING[role]){
    const accepted:Record<string,string[]>={INVOICE:["PDF","XML"],DELIVERY_NOTE:["PDF","XML"],MODEL_IMAGE:["JPG","JPEG","PNG","WEBP"],MODEL_SOURCE:["PSD","PSB","AI","SVG","EPS","ZIP","PDF","TIF","TIFF","JPG","JPEG","PNG","WEBP"],OUTGOING_DESIGN:["PSD","PSB","PDF"],PLACEMENT:["PDF","JPG","JPEG","PNG","WEBP"]};
    if(!accepted[role]?.includes(ext))throw Object.assign(new Error("Bu dosya bu kategoriye yüklenemez."),{code:"FILE_ROLE_MISMATCH",status:422});
    if((role==="INVOICE"||role==="DELIVERY_NOTE")&&document&&((role==="INVOICE"&&document.series!=="HKN")||(role==="DELIVERY_NOTE"&&document.series!=="DDM")))
      throw Object.assign(new Error("DDM/HKN numarası belge türüyle uyuşmuyor."),{code:"DOCUMENT_ROLE_CONFLICT",status:409});
    return {role,ext,document};
  }
  if(["PDF","XML"].includes(ext)&&document?.series==="HKN")return{role:"INVOICE",ext,document};
  if(["PDF","XML"].includes(ext)&&document?.series==="DDM")return{role:"DELIVERY_NOTE",ext,document};
  if(["PSD","PSB","AI","SVG","EPS","ZIP","TIF","TIFF"].includes(ext))return{role:"MODEL_SOURCE",ext,document:null};
  if(["JPG","JPEG","PNG","WEBP"].includes(ext))return{role:"MODEL_IMAGE",ext,document:null};
  if(ext==="PDF")return{role:"PLACEMENT",ext,document:null};
  throw Object.assign(new Error("Bu dosya formatı model kartına otomatik ayrılamıyor."),{code:"FILE_TYPE_UNSUPPORTED",status:422});
}
function mime(ext:string) {
  return ({PDF:"application/pdf",XML:"application/xml",PSD:"image/vnd.adobe.photoshop",
    PSB:"application/octet-stream",AI:"application/postscript",SVG:"image/svg+xml",
    EPS:"application/postscript",ZIP:"application/zip",JPG:"image/jpeg",JPEG:"image/jpeg",
    PNG:"image/png",WEBP:"image/webp",TIF:"image/tiff",TIFF:"image/tiff"} as Record<string,string>)[ext]||"application/octet-stream";
}
async function scope(c:Context<AppEnv>,moduleKeys:string[],write=false) {
  const user=await getAuthenticatedUser(c) as Row|null;
  const header=text(c.req.header("X-KYERP-Tenant-Slug")),query=text(c.req.query("mainCompanySlug"));
  if(header&&query&&header!==query)throw Object.assign(Error("Firma kapsamı uyuşmuyor."),{code:"TENANT_SCOPE_CONFLICT",status:403});
  const slug=header||query;
  if(!user||!slug)throw Object.assign(new Error("Oturum ve ana firma gereklidir."),{code:"UNAUTHORIZED",status:401});
  const own=text(user.mainCompanySlug||user.main_company_slug),role=upper(user.role);
  if(role!=="SUPER_ADMIN"&&(!own||own!==slug))throw Object.assign(new Error("Başka firmanın kartına erişilemez."),{code:"TENANT_FORBIDDEN",status:403});
  const admin=["SUPER_ADMIN","COMPANY_ADMIN","ADMIN","OWNER","COMPANY_OWNER"].includes(role);
  const permitted=moduleKeys.some(key=>{const p=(Array.isArray(user.permissions)?user.permissions:[]).find((x:Row)=>upper(x.moduleKey||x.module_key)===key);return admin||Boolean(write?(p?.canCreate||p?.canUpdate):p?.canView)});
  if(!permitted)throw Object.assign(new Error("Bu modülde dosya yetkiniz yok."),{code:"MODULE_FORBIDDEN",status:403});
  return{slug,user};
}
function assignList(raw:unknown,primary:string){
  let data:any;try{data=JSON.parse(text(raw)||"[]")}catch{throw Object.assign(new Error("Model bağlantıları okunamadı."),{code:"MODEL_ASSIGNMENTS_INVALID",status:422})}
  if(!Array.isArray(data)||data.length>30)throw Object.assign(new Error("Bir dosya en çok 30 model-boy bağlantısı içerebilir."),{code:"MODEL_ASSIGNMENTS_INVALID",status:422});
  const result=(data.length?data:[{modelId:primary}]).map((v:Row)=>{
    const modelId=text(v.modelId),boy=normalizeModelBoy(v.boy),printArea=normalizeModelPrintArea(v.printArea);
    if(!/^[a-zA-Z0-9_-]{8,72}$/.test(modelId)||(data.length>0&&!boy))throw Object.assign(new Error("Model ve BOY seçilmelidir."),{code:"MODEL_ASSIGNMENT_INCOMPLETE",status:422});
    return{modelId,boy,printArea};
  });
  const seen=new Set<string>();
  return result.filter(x=>{const k=x.modelId+"|"+x.boy+"|"+x.printArea;if(seen.has(k))return false;seen.add(k);return true});
}
const DESEN_FILE_ROLES=["REVISION_IMAGE","MODEL_IMAGE","MODEL_SOURCE","OUTGOING_DESIGN","PLACEMENT","SOURCE_PSD","SOURCE_AI","SOURCE_FILE","PLACEMENT_PDF","PLACEMENT_IMAGE","PLACEMENT_FILE"];
const ACCOUNTING_FILE_ROLES=["INVOICE","DELIVERY_NOTE"];
function allowedFileRoles(user:Row):string[]|null {
  const role=upper(user.role);
  if(["SUPER_ADMIN","COMPANY_ADMIN","ADMIN","OWNER","COMPANY_OWNER"].includes(role))return null;
  const permitted=new Set((Array.isArray(user.permissions)?user.permissions:[])
    .filter((p:Row)=>p.canView===true||p.can_view===true)
    .map((p:Row)=>upper(p.moduleKey||p.module_key)));
  const visible=new Set<string>();
  if(["DESEN","IMALAT","BOYAHANE"].some(key=>permitted.has(key)))DESEN_FILE_ROLES.forEach(key=>visible.add(key));
  if(permitted.has("DESEN"))["DTF_IMAGE","DTF_SOURCE","RIP_PDF","JOB_PANTONE_PREVIEW"].forEach(key=>visible.add(key));
  if(["MUHASEBE","E_BELGE"].some(key=>permitted.has(key)))ACCOUNTING_FILE_ROLES.forEach(key=>visible.add(key));
  return [...visible];
}
function parseRelationMetadata(value:unknown):Row{
  try{const row=JSON.parse(text(value)||"{}");return row&&typeof row==="object"&&!Array.isArray(row)?row:{}}catch{return{}}
}
async function relateAssetToModels(c:Context<AppEnv>,slug:string,assetId:string,role:string,assignments:Row[],fileName:string,sha:string){
  const time=stamp();
  for(const linkedModelId of [...new Set(assignments.map(x=>x.modelId))]){
    const variants=assignments.filter(x=>x.modelId===linkedModelId).map(x=>({boy:x.boy,printArea:x.printArea}));
    const row=await c.env.DB.prepare("SELECT id,metadata FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? AND entity_type='MODEL' AND entity_id=? AND relation_type=? LIMIT 1")
      .bind(slug,assetId,linkedModelId,role).first<Row>();
    if(row){
      const existing=parseRelationMetadata(row.metadata);
      if(existing.designRevision?.state==="DETACHED")throw Object.assign(Error("Bu bağlantı kaldırılmış. Önce geri alın."),{code:"REVISION_DETACHED",status:409});
      const unique=new Map<string,Row>();
      for(const item of [...(Array.isArray(existing.variants)?existing.variants:[]),...variants]){
        if(!item||typeof item!=="object")continue;
        const value={boy:text(item.boy),printArea:text(item.printArea)};
        unique.set(value.boy+"|"+value.printArea,value);
      }
      const merged=[...unique.values()];
      if(JSON.stringify(merged)===JSON.stringify(existing.variants||[]))continue;
      if(existing.designRevision?.state==="APPROVED"||existing.designRevision?.state==="HISTORY")throw Object.assign(Error("Onaylı/geçmiş dosyanın BOY ve bölgesi değiştirilemez; ayrı revizyon ekleyin."),{code:"REVISION_VARIANT_CONFLICT",status:409});
      const changed=await c.env.DB.prepare("UPDATE file_hub_relations SET metadata=?,updated_at=? WHERE id=? AND main_company_slug=? AND COALESCE(metadata,'')=?")
        .bind(JSON.stringify({...existing,variants:merged}),time,row.id,slug,String(row.metadata??"")).run();
      if(Number(changed.meta?.changes||0)!==1)throw Object.assign(Error("Dosya ilişkisi değişti. Yenileyin."),{code:"REVISION_STALE",status:409});
      continue;
    }
    await c.env.DB.prepare("INSERT INTO file_hub_relations (id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,is_primary,confidence,source,metadata,created_at,updated_at) VALUES (?,?,?,?,?,?,1,1,'MODEL_CARD_DROP',?,?,?)")
      .bind(crypto.randomUUID(),slug,assetId,"MODEL",linkedModelId,role,JSON.stringify({originalName:fileName,sha256:sha,variants}),time,time).run();
  }
}
async function syncLinkedDesignModels(c:Context<AppEnv>,slug:string,assetId:string,role:string,assignments:Row[],details:Row){
  if(ACCOUNTING_FILE_ROLES.includes(role))return;
  for(const linkedModelId of [...new Set(assignments.map(x=>x.modelId))]){
    const linked=await model(c,slug,linkedModelId);
    await syncFileHubDesignModel(c,{slug,modelName:text(linked.model_name),fileAssetId:assetId,
      canonicalModelId:linkedModelId,companyId:text(linked.company_id||linked.customer_id),purposeCode:role,extension:text(details.extension),fileName:text(details.fileName),
      mimeType:text(details.mimeType),sizeBytes:Number(details.sizeBytes||0),
      sha256:text(details.sha256),sourceModifiedAt:text(details.sourceModifiedAt),createdAt:text(details.createdAt),providerType:"GOOGLE_DRIVE",
      storageConnectionId:text(details.storageConnectionId),relativePath:text(details.relativePath)});
  }
}
async function model(c:Context<AppEnv>,slug:string,id:string){
  const row=await c.env.DB.prepare("SELECT id,model_name,model_code,company_id,customer_id,status,deleted_at FROM model_records WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1").bind(id,slug).first<Row>();
  if(!row)throw Object.assign(new Error("Kayıtlı model kartı bulunamadı."),{code:"MODEL_NOT_FOUND",status:404});
  return row;
}
async function binding(c:Context<AppEnv>,slug:string,role:string){
  const [module,purpose]=ROLE_TO_BINDING[role]||[];
  const rows=(await c.env.DB.prepare(
    "SELECT b.storage_connection_id,b.root_path,c.provider_type,c.sync_mode FROM file_hub_bindings b JOIN file_hub_connections c ON c.id=b.storage_connection_id AND c.main_company_slug=b.main_company_slug WHERE b.main_company_slug=? AND b.module_code=? AND b.purpose_code=? AND b.write_enabled=1 AND b.sync_enabled=1 AND c.is_active=1 AND c.sync_mode='CLOUD_API'"
  ).bind(slug,module,purpose).all<Row>()).results||[];
  if(rows.length!==1||!text(rows[0].root_path))
    throw Object.assign(new Error("Bu belge türü için tam bir yazılabilir Drive klasörü atanmalı. Orijinal dosya başka klasöre gönderilmedi."),{code:"ARCHIVE_BINDING_REQUIRED",status:409});
  if(upper(rows[0].provider_type)!=="GOOGLE_DRIVE")
    throw Object.assign(new Error("Üzerine yazmama güvencesi için bu otomatik yol şu anda Google Drive bağlantısında kullanılabilir."),{code:"GOOGLE_DRIVE_REQUIRED",status:409});
  return rows[0];
}
async function digest(buffer:ArrayBuffer){
  const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",buffer));
  return [...bytes].map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function upload(c:Context<AppEnv>,id:string){
  const form=await c.req.formData(),file=form.get("file");
  if(!(file instanceof File)||file.size<1||file.size>LIMIT)
    throw Object.assign(new Error("Boş dosya veya 24 MB üzeri dosya bu doğrudan yükleme yöntemiyle alınmaz."),{code:"FILE_SIZE_INVALID",status:413});
  const picked=chooseFile(file.name,text(form.get("fileRole"))),role=picked.role,originalName=safeName(file.name);
  const {slug,user}=await scope(c,["INVOICE","DELIVERY_NOTE"].includes(role)?["MUHASEBE","E_BELGE"]:["DESEN"],true);
  const m=await model(c,slug,id);
  if(upper(m.status)==="ARCHIVE")throw Object.assign(new Error("Arşiv modeline yeni dosya eklemek için önce kartı etkinleştirin."),{code:"ARCHIVED_MODEL",status:409});
  const assignments=assignList(form.get("assignments"),id);
  if(!assignments.some(a=>a.modelId===id)||role!=="OUTGOING_DESIGN"&&assignments.some(a=>a.modelId!==id))throw Object.assign(Error("Dosya seçilen model kartına ait olmalıdır."),{code:"MODEL_ASSIGNMENT_SCOPE",status:422});
  const sourceSubfolder=role==="MODEL_SOURCE"?safeSubfolder(form.get("sourceSubfolder")):"";
  if(["INVOICE","DELIVERY_NOTE"].includes(role)&&assignments.some(x=>x.modelId!==id))
    throw Object.assign(new Error("Çok modelli fatura için belge kalemleri tek tek kontrol edilmelidir."),{code:"INVOICE_MULTIMODEL_REVIEW",status:409});
  for(const item of assignments){const assigned=await model(c,slug,item.modelId);if(["ARCHIVE","ARCHIVED","CANCELLED","IPTAL"].includes(upper(assigned.status)))throw Object.assign(Error("Arşiv veya iptal modeline dosya eklenemez."),{code:"ARCHIVED_MODEL",status:409});}
  const target=await binding(c,slug,role);
  const modelName=safeName(m.model_name);
  if(!modelName)throw Object.assign(new Error("Model adı boş."),{code:"MODEL_NAME_REQUIRED",status:422});
  const buffer=await file.arrayBuffer(),sha=await digest(buffer);
  const bytes=new Uint8Array(buffer);
  if(role==="MODEL_IMAGE"&&(hasDtfImageSuffix(file.name)||technicalPreviewName(file.name)||file.size>8*1024*1024||!verifiedDesignImageSignature(bytes,mime(picked.ext))))throw Object.assign(Error("Gerçek model JPEG/PNG/WebP görseli (en fazla 8 MB) gerekli."),{code:"MODEL_IMAGE_INVALID",status:422});
  if(role==="PLACEMENT"&&(picked.ext==="PDF"?new TextDecoder().decode(bytes.slice(0,5))!=="%PDF-":file.size>8*1024*1024||!verifiedDesignImageSignature(bytes,mime(picked.ext))))throw Object.assign(Error("Geçerli PDF veya JPEG/PNG/WebP yerleşim görseli (görsel en fazla 8 MB) gerekli."),{code:"PLACEMENT_FILE_INVALID",status:422});
  const revisionOf=text(form.get("revisionOf"));let revisionParent=null;
  if(revisionOf){const admin=["SUPER_ADMIN","COMPANY_ADMIN","ADMIN","OWNER","COMPANY_OWNER"].includes(upper(user.role));if(!admin&&!(Array.isArray(user.permissions)?user.permissions:[]).some(p=>upper(p.moduleKey||p.module_key)==="DESEN"&&(p.canUpdate===true||Number(p.can_update||0)===1)))throw Object.assign(Error("Desen düzenleme yetkisi gerekli."),{code:"DESEN_EDIT_FORBIDDEN",status:403});if(!DESIGN_REVISION_ROLES.includes(role)||assignments.some(a=>a.modelId!==id))throw Object.assign(Error("Revizyon tek model ve teknik dosya olmalıdır."),{code:"REVISION_SCOPE_CONFLICT",status:422});revisionParent=await c.env.DB.prepare("SELECT id,relation_type,metadata,updated_at FROM file_hub_relations WHERE main_company_slug=? AND entity_type='MODEL' AND entity_id=? AND id=?").bind(slug,id,revisionOf).first();if(!revisionParent||revisionRole(revisionParent.relation_type)!==role||parseRelationMetadata(revisionParent.metadata).designRevision?.state==="DETACHED"||text(form.get("revisionParentUpdatedAt"))!==text(revisionParent.updated_at))throw Object.assign(Error("Önceki dosya değişti. Yenileyin."),{code:"REVISION_STALE",status:409});}
  // Same physical source should be linked to additional model+BOY rows, not uploaded twice.
  // File name is part of the key so identical technical sheets with different names remain distinct.
  const finishRevision=async(assetId)=>{
    const relation=await c.env.DB.prepare("SELECT id,updated_at,metadata FROM file_hub_relations WHERE main_company_slug=? AND entity_type='MODEL' AND entity_id=? AND file_asset_id=? AND relation_type=? LIMIT 1").bind(slug,id,assetId,role).first();
    if(!relation)return{relationId:null,revisionLinked:false,revisionError:"Dosya bağlantısı doğrulanamadı."};
    const result={relationId:relation.id,relationUpdatedAt:relation.updated_at,revisionOf:revisionParent?.id||null};
    if(!revisionParent)return result;
    if(relation.id===revisionParent.id)return{...result,revisionLinked:true,unchanged:true};
    const rev=parseRelationMetadata(relation.metadata).designRevision,parentGroup=parseRelationMetadata(revisionParent.metadata).designRevision?.groupId||(role==="MODEL_IMAGE"?"COVER":revisionParent.id);
    if(rev?.groupId===parentGroup&&rev?.state!=="DETACHED")return{...result,revisionLinked:true};
    try{await mutateDesignRevision(c,slug,id,text(user.id),{action:"GROUP",relationId:relation.id,parentRelationId:revisionParent.id,expectedUpdatedAt:relation.updated_at,parentUpdatedAt:revisionParent.updated_at});return{...result,revisionLinked:true};}
    catch(e){return{...result,revisionLinked:false,revisionError:text(e.code)?text(e.message):"Dosya kaydedildi; revizyon grubuna bağlantı için listeyi yenileyin."};}
  };
  const duplicate=await c.env.DB.prepare(
    `SELECT a.id,a.file_name,a.extension,a.mime_type,a.size_bytes,l.relative_path,l.storage_connection_id
       FROM file_hub_assets a JOIN file_hub_relations r ON r.file_asset_id=a.id AND r.main_company_slug=a.main_company_slug
       JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1
       WHERE a.main_company_slug=? AND r.entity_type='MODEL' AND r.relation_type=?
         AND json_extract(a.metadata,'$.sha256')=? AND json_extract(a.metadata,'$.originalName')=?
         AND a.status='AVAILABLE' AND a.source_type='CLOUD_API' LIMIT 1`
  ).bind(slug,role,sha,file.name).first<Row>();
  if(duplicate){
    await relateAssetToModels(c,slug,text(duplicate.id),role,assignments,file.name,sha);
    await syncLinkedDesignModels(c,slug,text(duplicate.id),role,assignments,{
      extension:duplicate.extension,fileName:duplicate.file_name,mimeType:duplicate.mime_type,
      sizeBytes:duplicate.size_bytes,sha256:sha,storageConnectionId:duplicate.storage_connection_id,
      relativePath:duplicate.relative_path});
    return{assetId:text(duplicate.id),...(!ACCOUNTING_FILE_ROLES.includes(role)?await finishRevision(text(duplicate.id)):{}),fileName:text(duplicate.file_name),role,
      linkedModels:[...new Set(assignments.map(x=>x.modelId))].length,duplicate:true,archived:true};
  }
  const stem=picked.document?picked.document.documentNo:
    safeName(file.name.replace(/\.[^.]+$/,""));
  // Gelen model dosyası/klasöründeki gerçek isim değiştirilmez (ör. MAMBI FT ÖLÇÜ.pdf).
  const name=revisionParent?safeName(stem).slice(0,85)+" REV-"+sha.slice(0,12)+"."+picked.ext.toLowerCase():["OUTGOING_DESIGN","MODEL_SOURCE","PLACEMENT"].includes(role)
    ? originalName : safeName(stem)+" "+modelName+"."+picked.ext.toLowerCase();
  const root=text(target.root_path).replace(/\\/g,"/").replace(/^\/+|\/+$/g,"");
  const relativePath=role==="MODEL_SOURCE"
    ?modelSourcePath(root,modelName,sourceSubfolder,name)
    :root+"/"+name;
  // CREATE_ONLY. Existing Drive PDF is never changed, including if the archive has not been indexed.
  const stored=await archiveFileToCloudConnection(c,slug,text(target.storage_connection_id),{
    relativePath,fileName:name,mimeType:mime(picked.ext),bytes:buffer,noOverwrite:true,
  });
  const ts=stamp(),assetId=crypto.randomUUID();
  const verifiedDesign=DESIGN_REVISION_ROLES.includes(role)&&text(stored.sha256).toLowerCase()===sha&&Number(stored.size)===file.size&&!!text(stored.modifiedAt);
  if(!text(stored.id))throw Object.assign(Error("Drive dosya kimliği doğrulanamadı."),{code:"ARCHIVE_SOURCE_UNVERIFIED",status:409});
  if(DESIGN_REVISION_ROLES.includes(role)&&!verifiedDesign)throw Object.assign(Error("Drive dosyası yüklenmiş olabilir fakat SHA-256 ve kaynak sürümü doğrulanamadı. File Hub kaydını inceleyin; yeniden otomatik yüklenmedi."),{code:"ARCHIVE_SOURCE_UNVERIFIED",status:409});
  await c.env.DB.batch([c.env.DB.prepare("INSERT INTO file_hub_assets (id,main_company_slug,logical_key,file_name,extension,mime_type,size_bytes,status,source_type,preview_status,metadata,first_seen_at,last_seen_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,'AVAILABLE','CLOUD_API','NONE',?,?,?,?,?)")
    .bind(assetId,slug,"GOOGLE_DRIVE:"+text(target.storage_connection_id)+":"+text(stored.id),name,picked.ext,mime(picked.ext),file.size,
      JSON.stringify({provider:"GOOGLE_DRIVE",providerFileId:stored.id,sha256:sha,...(verifiedDesign?{providerSha256:sha,providerCreatedAt:stored.createdAt||null}:{}),originalName:file.name,
        modelId:id,modelName:text(m.model_name),sourceSubfolder,modelSelectedBy:text(user.id),createdFrom:"MODEL_CARD_DROP",webUrl:text(stored.webUrl)}),
      ts,ts,ts,ts),
  c.env.DB.prepare("INSERT INTO file_hub_locations (id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,location_role,is_available,provider_modified_at,last_seen_at,created_at,updated_at) VALUES (?,?,?,?,?,?,'PRIMARY',1,?,?,?,?)")
    .bind(crypto.randomUUID(),slug,assetId,text(target.storage_connection_id),text(stored.id),relativePath,verifiedDesign?text(stored.modifiedAt):ts,ts,ts,ts)]);
  await relateAssetToModels(c,slug,assetId,role,assignments,file.name,sha);
  let documentStatus="NOT_APPLICABLE",documentId="";
  if(role==="INVOICE"||role==="DELIVERY_NOTE"){
    try{
      const result=await ingestIndexedFileHubEBelge(c.env,slug,assetId);
      documentId=text(result.documentId);
      documentStatus="REVIEW_REQUIRED";
    }catch(error:any){documentStatus="NEEDS_REVIEW:"+text(error?.code||"PARSER_UNAVAILABLE");}
    await c.env.DB.prepare("UPDATE file_hub_assets SET metadata=json_set(metadata,'$.accountingImportState',?,'$.accountingImportUpdatedAt',?) WHERE id=? AND main_company_slug=?")
      .bind(documentId?"STAGED":"NEEDS_REVIEW",stamp(),assetId,slug).run();
  }else{
    await syncLinkedDesignModels(c,slug,assetId,role,assignments,{
      extension:picked.ext,fileName:name,mimeType:mime(picked.ext),sizeBytes:file.size,
      sha256:sha,sourceModifiedAt:text(stored.modifiedAt),createdAt:text(stored.createdAt),storageConnectionId:text(target.storage_connection_id),relativePath});
  }
  return{assetId,...(!ACCOUNTING_FILE_ROLES.includes(role)?await finishRevision(assetId):{}),fileName:name,role,relativePath,documentId,documentStatus,linkedModels:[...new Set(assignments.map(x=>x.modelId))].length,archived:true,duplicate:false};
}
async function list(c:Context<AppEnv>,id:string){
  const {slug,user}=await scope(c,["DESEN","IMALAT","BOYAHANE","MUHASEBE","E_BELGE"],false);const modelRow=await c.env.DB.prepare("SELECT id,image_url,raw FROM model_records WHERE main_company_slug=? AND id=? AND deleted_at IS NULL").bind(slug,id).first();if(!modelRow)throw Object.assign(Error("Model bulunamadı."),{status:404});
  const workflowRow=await c.env.DB.prepare("SELECT data FROM json_store WHERE main_company_slug=? AND scope='DESEN_WORKFLOW_MODEL' AND file_name=? LIMIT 1").bind(slug,id).first();
  const workflow=parseRelationMetadata(workflowRow?.data);
  const allowed=allowedFileRoles(user);
  const rows=await c.env.DB.prepare(
    "SELECT a.id,a.file_name,a.extension,a.size_bytes,a.created_at,a.status,a.preview_status,a.preview_storage_key,r.id relation_id,r.file_asset_id asset_id,r.updated_at relation_updated_at,r.relation_type,r.metadata relation_metadata,l.relative_path, d.id document_id,d.document_no,d.status document_status FROM file_hub_relations r JOIN file_hub_assets a ON a.id=r.file_asset_id AND a.main_company_slug=r.main_company_slug LEFT JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1 LEFT JOIN file_hub_relations dr ON dr.file_asset_id=a.id AND dr.main_company_slug=a.main_company_slug AND dr.entity_type='DOCUMENT' LEFT JOIN accounting_documents d ON d.id=dr.entity_id AND d.main_company_slug=dr.main_company_slug AND d.deleted_at IS NULL WHERE r.main_company_slug=? AND r.entity_type='MODEL' AND r.entity_id=? AND (a.status='AVAILABLE' OR json_extract(CASE WHEN json_valid(r.metadata) THEN r.metadata ELSE '{}' END,'$.designRevision.state') IS NOT NULL) ORDER BY a.created_at DESC LIMIT 500"
  ).bind(slug,id).all<Row>();
  const canEdit=["SUPER_ADMIN","COMPANY_ADMIN","ADMIN","OWNER","COMPANY_OWNER"].includes(upper(user.role))||(Array.isArray(user.permissions)?user.permissions:[]).some(p=>upper(p.moduleKey||p.module_key)==="DESEN"&&(p.canUpdate===true||p.can_update===true||p.can_update===1));
  const indexed=[...new Map((rows.results||[]).map(a=>[a.relation_id,a])).values()].filter((a:Row)=>(allowed===null||allowed.includes(upper(a.relation_type)))&&(canEdit||parseRelationMetadata(a.relation_metadata).designRevision?.state!=="DETACHED")).map((a:Row)=>({id:a.id,fileName:a.file_name,role:a.relation_type,
    ...(DESIGN_REVISION_ROLES.includes(a.relation_type)?{revision:revisionInfo(a,modelRow,workflow),revisionEditable:canEdit,relationUpdatedAt:a.relation_updated_at}:{}),
    status:a.status,previewReady:a.preview_status==="READY"&&!!a.preview_storage_key,relativePath:a.relative_path||"",variants:(()=>{try{return JSON.parse(a.relation_metadata||"{}").variants||[]}catch{return[]}})(),size:Number(a.size_bytes||0),documentId:a.document_id||null,
    documentNo:a.document_no||null,documentStatus:a.document_status||null,createdAt:a.created_at}));
  // Only explicitly model-scoped legacy R2 previews, not unknown keys or original PSDs.
  const linkedIds=new Set((rows.results||[]).map(a=>String(a.id)));
  const legacy=(allowed===null||allowed.includes("MODEL_IMAGE"))?(Array.isArray(workflow.files)?workflow.files:[]).filter(f=>!f.fileHubManaged&&!linkedIds.has(String(f.id))&&["MODEL_IMAGE","REVISION_IMAGE","PLACEMENT_IMAGE","PLACEMENT_PDF","PLACEMENT_FILE","MODEL_SOURCE","SOURCE_PSD","SOURCE_AI","SOURCE_FILE","OUTGOING_DESIGN"].includes(f.role)&&text(f.storageKey).startsWith("desen/models/"+slug+"/"+id+"/")&&/^[A-Za-z0-9_-]{8,160}$/.test(text(f.id))).map(f=>({id:f.id,fileName:f.fileName,role:revisionRole(f.role),legacy:true,revisionEditable:false,previewReady:false,status:"LEGACY_R2",size:Number(f.size||0),createdAt:f.createdAt||""})):[];
  return [...indexed,...legacy];
}
/** Attach only explicitly selected indexed assets from this exact model folder. */
async function linkExistingModelFolder(c:Context<AppEnv>,id:string,preview=false){
  const {slug}=await scope(c,["DESEN"],!preview);
  const selection=preview?null:parseFolderSelection(await c.req.json().catch(()=>null));
  const m=await model(c,slug,id),name=safeName(m.model_name),company=String(m.company_id||m.customer_id||"");
  if(!name)throw folderError("MODEL_NAME_REQUIRED","Model adı boş.",422);
  if(upper(m.status)==="ARCHIVE")throw folderError("ARCHIVED_MODEL","Arşiv modeline yeni dosya bağlamak için önce kartı etkinleştirin.");
  const bindingRows=(await c.env.DB.prepare(`SELECT b.id,b.storage_connection_id,b.root_path
    FROM file_hub_bindings b JOIN file_hub_connections sc ON sc.id=b.storage_connection_id
      AND sc.main_company_slug=b.main_company_slug AND sc.is_active=1
    WHERE b.main_company_slug=? AND b.module_code='DESEN' AND b.purpose_code='MODEL_SOURCE'
      AND b.read_enabled=1 AND b.sync_enabled=1 AND sc.sync_mode='CLOUD_API' AND sc.provider_type='GOOGLE_DRIVE'`)
    .bind(slug).all<Row>()).results||[];
  if(bindingRows.length!==1||!text(bindingRows[0].root_path))
    throw folderError("MODEL_FOLDER_BINDING_REQUIRED","Mevcut Drive model kaynağı için tek etkin salt-okunur File Hub ataması gereklidir.");
  const b=bindingRows[0],connectionId=text(b.storage_connection_id);
  const prefix=text(b.root_path).replace(/\\/g,"/").replace(/^\/+|\/+$/g,"")+"/"+name+"/";
  const select=`SELECT a.id,a.file_name,a.extension,a.mime_type,a.size_bytes,a.updated_at asset_updated_at,
      l.id location_id,l.relative_path,l.provider_file_id,l.provider_modified_at,l.updated_at location_updated_at,
      EXISTS (SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=a.main_company_slug
             AND r.file_asset_id=a.id AND r.entity_type='MODEL' AND r.entity_id=?) already_linked,
      EXISTS (SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=a.main_company_slug AND r.file_asset_id=a.id
             AND (r.entity_type='DOCUMENT' OR r.relation_type IN ('INVOICE','DELIVERY_NOTE'))) accounting_file
    FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id
      AND a.main_company_slug=l.main_company_slug AND a.status='AVAILABLE'
    WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.is_available=1`;
  const indexSegments=modelFolderIndexSegments(prefix),rows:Row[]=[];
  const query=c.env.DB.prepare(select+MODEL_FOLDER_INDEX_FILTER);
  let lastPath="",lastId="",checked=0;
  // Cap only the conservative SQL candidate work, never the entire Drive index.
  // Read every scoped match for duplicate/path ambiguity before preview or insert.
  for (;;) {
    const page=(await query.bind(id,slug,connectionId,indexSegments,lastPath,lastId).all<Row>()).results||[];
    checked+=page.length;
    for(const row of page)if(isInModelFolder(row.relative_path,prefix))rows.push(row);
    if(rows.length>500||page.length<251)break;
    if(checked>=5020)throw folderError("MODEL_FOLDER_INDEX_TOO_LARGE","Bu model klasörünün Unicode yol eşleşmeleri güvenle daraltılamadı. Model klasör adını ve Drive indeksini kontrol edin.");
    const cursor=page.at(-1);
    lastPath=String(cursor.relative_path);lastId=String(cursor.location_id);
  }
  if(rows.length>500)throw folderError("MODEL_FOLDER_TOO_LARGE","Bu klasörde 500'den fazla indeks satırı var.");
  const candidates=folderCandidates(rows,prefix,name=>Boolean(archiveDocumentIdentity(name)));
  const snapshot=await folderSnapshot([slug,id,company,String(m.model_name),upper(m.status),b.id,connectionId,b.root_path,prefix],candidates.fingerprint);
  const base={found:candidates.files.length,folder:prefix,source:"FILE_HUB_EXISTING_DRIVE",copied:0,preview};
  if(preview)return {...base,linked:0,alreadyLinked:candidates.files.filter(x=>x.alreadyLinked).length,
    files:candidates.files,snapshot,selectionLimit:MAX_FOLDER_SELECTION};
  const selected=selectedFolderRows(selection,snapshot,candidates);
  const pending=selected.filter(x=>!x.candidate.alreadyLinked);
  if(pending.length){
    const approved=pending.map(({row,candidate})=>({
      relationId:crypto.randomUUID(),assetId:candidate.id,locationId:row.location_id,
      providerFileId:row.provider_file_id,relativePath:row.relative_path,fileName:row.file_name,
      assetUpdatedAt:row.asset_updated_at??"",locationUpdatedAt:row.location_updated_at??"",
      providerModifiedAt:row.provider_modified_at??"",
      relationMetadata:JSON.stringify({originalRelativePath:row.relative_path,folderPrefix:prefix,linkedFromExistingDrive:true}),
    }));
    const result=await c.env.DB.prepare(INSERT_SELECTED_FOLDER_RELATIONS)
      .bind(JSON.stringify(approved),slug,id,b.id,connectionId,b.root_path,String(m.model_name),company,stamp()).run();
    if(Number(result.meta?.changes??0)!==pending.length)
      throw folderError("MODEL_FOLDER_SNAPSHOT_CHANGED","Kaynak dosya veya klasör değişti. Yeniden tarayıp yalnız uygun dosyaları seçin.");
    // ModelFilesPanel reads this canonical relation. Do not infer or rewrite a
    // second DESEN workflow/model by name, nor mutate a File Hub asset or Drive.
  }
  return {...base,linked:pending.length,alreadyLinked:selected.length-pending.length};
}

async function outgoingBinding(c:Context<AppEnv>,slug:string){
  const rows=(await c.env.DB.prepare(`SELECT b.storage_connection_id,b.root_path
    FROM file_hub_bindings b JOIN file_hub_connections co
      ON co.id=b.storage_connection_id AND co.main_company_slug=b.main_company_slug
    WHERE b.main_company_slug=? AND b.module_code='DESEN' AND b.purpose_code='OUTGOING_DESIGN'
      AND b.read_enabled=1 AND b.sync_enabled=1 AND co.is_active=1
      AND co.sync_mode='CLOUD_API' AND co.provider_type='GOOGLE_DRIVE'`)
    .bind(slug).all<Row>()).results||[];
  if(rows.length!==1||!text(rows[0].root_path))throw Object.assign(new Error("Giden PSD klasörü henüz okunabilir Drive kaynağına bağlanmamış. File Hub'da DESEN / OUTGOING_DESIGN atamasını tamamlayın."),{code:"OUTGOING_DRIVE_BINDING_REQUIRED",status:409});
  return rows[0];
}
async function existingOutgoingCandidates(c:Context<AppEnv>){
  const {slug}=await scope(c,["DESEN"],false),binding=await outgoingBinding(c,slug);
  const q=text(c.req.query("q")).slice(0,100);
  if(q.length<2)return{items:[],queryRequired:true};
  const term="%"+q.replace(/[\\%_]/g,v=>"\\"+v)+"%";
  const indexed=(await c.env.DB.prepare(`SELECT a.id,a.file_name,a.extension,a.size_bytes,l.relative_path,l.storage_connection_id
    FROM file_hub_assets a JOIN file_hub_locations l ON l.file_asset_id=a.id
      AND l.main_company_slug=a.main_company_slug AND l.is_available=1
    WHERE a.main_company_slug=? AND l.storage_connection_id=? AND a.status='AVAILABLE'
      AND UPPER(a.extension) IN ('PSD','PSB') AND a.file_name LIKE ? ESCAPE '\\'
    ORDER BY a.updated_at DESC LIMIT 250`)
    .bind(slug,text(binding.storage_connection_id),term).all<Row>()).results||[];
  const root=text(binding.root_path).replace(/\\/g,"/").replace(/^\/+|\/+$/g,"")+"/";
  const norm=(v:string)=>text(v).replace(/\\/g,"/").normalize("NFKC").toLocaleUpperCase("tr-TR");
  const unique=new Map<string,Row>();
  for(const row of indexed){
    if(!norm(text(row.relative_path)).startsWith(norm(root)))continue;
    if(!unique.has(text(row.id)))unique.set(text(row.id),{id:row.id,fileName:row.file_name,size:Number(row.size_bytes||0)});
    if(unique.size===50)break;
  }
  return{items:[...unique.values()],source:"EXISTING_DRIVE_INDEX",copied:0};
}
async function linkExistingOutgoing(c:Context<AppEnv>,id:string){
  const {slug}=await scope(c,["DESEN"],true);
  await model(c,slug,id);
  const input=await c.req.json().catch(()=>({})) as Row;
  const assetId=text(input.assetId),assignments=assignList(JSON.stringify(input.assignments||[]),id);
  if(!assetId||!Array.isArray(input.assignments)||!input.assignments.length||assignments.some(a=>!a.boy))
    throw Object.assign(new Error("Giden PSD dosyası ve her modelin BOY bilgisi seçilmelidir."),{code:"OUTGOING_LINK_INCOMPLETE",status:422});
  for(const item of assignments)await model(c,slug,item.modelId);
  const binding=await outgoingBinding(c,slug);
  const found=await c.env.DB.prepare(`SELECT a.id,a.file_name,a.extension,a.mime_type,a.size_bytes,l.relative_path,l.storage_connection_id
    FROM file_hub_assets a JOIN file_hub_locations l ON l.file_asset_id=a.id
      AND l.main_company_slug=a.main_company_slug AND l.is_available=1
    WHERE a.id=? AND a.main_company_slug=? AND l.storage_connection_id=?
      AND a.status='AVAILABLE' AND UPPER(a.extension) IN ('PSD','PSB') LIMIT 1`)
    .bind(assetId,slug,text(binding.storage_connection_id)).first<Row>();
  const root=text(binding.root_path).replace(/\\/g,"/").replace(/^\/+|\/+$/g,"")+"/";
  const norm=(v:string)=>text(v).replace(/\\/g,"/").normalize("NFKC").toLocaleUpperCase("tr-TR");
  if(!found||!norm(text(found.relative_path)).startsWith(norm(root)))
    throw Object.assign(new Error("Seçilen PSD izin verilen giden desenler klasöründe bulunamadı."),{code:"OUTGOING_ASSET_NOT_FOUND",status:404});
  await relateAssetToModels(c,slug,assetId,"OUTGOING_DESIGN",assignments,text(found.file_name),"");
  await syncLinkedDesignModels(c,slug,assetId,"OUTGOING_DESIGN",assignments,{
    extension:found.extension,fileName:found.file_name,mimeType:found.mime_type,sizeBytes:found.size_bytes,
    storageConnectionId:found.storage_connection_id,relativePath:found.relative_path});
  return{assetId,fileName:found.file_name,linkedModels:[...new Set(assignments.map(x=>x.modelId))].length,copied:0,source:"EXISTING_DRIVE_INDEX"};
}
export function registerModelFileTransferRoutes(app:Hono<AppEnv>){
  app.get("/api/model-files/library/outgoing",async c=>{
    try{return c.json({ok:true,data:await existingOutgoingCandidates(c)});}
    catch(e:any){return c.json(err(text(e.code)||"OUTGOING_LIBRARY_FAILED",text(e.message)),Number(e.status)||409);}
  });
  app.post("/api/model-files/:modelId/link-existing-outgoing",async c=>{
    try{return c.json({ok:true,data:await linkExistingOutgoing(c,c.req.param("modelId"))});}
    catch(e:any){return c.json(err(text(e.code)||"OUTGOING_LINK_FAILED",text(e.message)),Number(e.status)||409);}
  });
  app.get("/api/model-files/:modelId/folder-preview",async c=>{
    c.header("Cache-Control","private,no-store");
    try{return c.json({ok:true,data:await linkExistingModelFolder(c,c.req.param("modelId"),true)});}
    catch(e:any){return c.json(err(text(e.code)||"MODEL_FOLDER_PREVIEW_FAILED",text(e.message)),Number(e.status)||409);}
  });
  app.post("/api/model-files/:modelId/link-existing-folder",async c=>{
    try{return c.json({ok:true,data:await linkExistingModelFolder(c,c.req.param("modelId"))});}
    catch(e:any){return c.json(err(text(e.code)||"MODEL_FOLDER_LINK_FAILED",text(e.message)),Number(e.status)||409);}
  });
  app.get("/api/model-files/:modelId",async c=>{
    try{return c.json({ok:true,data:await list(c,c.req.param("modelId"))});}
    catch(e:any){return c.json(err(text(e.code)||"MODEL_FILES_FAILED",text(e.message)),Number(e.status)||409);}
  });
  app.post("/api/model-files/:modelId/upload",async c=>{
    try{return c.json({ok:true,data:await upload(c,c.req.param("modelId"))});}
    catch(e:any){return c.json(err(text(e.code)||"MODEL_UPLOAD_FAILED",text(e.message)||"Dosya yüklenemedi."),Number(e.status)||409);}
  });
  app.post("/api/model-files/:modelId/revision",async c=>{
    try{const {slug,user}=await scope(c,["DESEN"],true);const admin=["SUPER_ADMIN","COMPANY_ADMIN","ADMIN","OWNER","COMPANY_OWNER"].includes(upper(user.role));if(!admin&&!(Array.isArray(user.permissions)?user.permissions:[]).some(p=>upper(p.moduleKey||p.module_key)==="DESEN"&&(p.canUpdate===true||p.can_update===true||p.can_update===1)))throw Object.assign(Error("Desen düzenleme yetkisi gerekli."),{code:"DESEN_EDIT_FORBIDDEN",status:403});return c.json({ok:true,data:await mutateDesignRevision(c,slug,c.req.param("modelId"),text(user.id),await c.req.json())});}
    catch(e){return c.json(err(text(e.code)||"DESEN_REVISION_FAILED",text(e.code)?text(e.message):"Kaynak veya sürüm doğrulanamadı. Dosya bilgilerini kontrol edin."),Number(e.status)||409);}
  });
  app.get("/api/model-files/:modelId/file/:fileId",async c=>{
    try{
      const {slug,user}=await scope(c,["DESEN","IMALAT","BOYAHANE","MUHASEBE","E_BELGE"],false),id=c.req.param("modelId"),assetId=c.req.param("fileId");
      await model(c,slug,id);
      const linked=await c.env.DB.prepare("SELECT relation_type,metadata FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? AND entity_type='MODEL' AND entity_id=? LIMIT 1")
        .bind(slug,assetId,id).first<Row>();
      const allowed=allowedFileRoles(user);
      if(!linked&&(allowed===null||allowed.includes("MODEL_IMAGE"))){
        const record=await c.env.DB.prepare("SELECT data FROM json_store WHERE main_company_slug=? AND scope='DESEN_WORKFLOW_MODEL' AND file_name=? LIMIT 1").bind(slug,id).first();
        const files=parseRelationMetadata(record?.data).files||[];
        const legacy=Array.isArray(files)?files.find(f=>f.id===assetId&&!f.fileHubManaged&&["MODEL_IMAGE","REVISION_IMAGE","PLACEMENT_IMAGE","PLACEMENT_PDF","PLACEMENT_FILE","MODEL_SOURCE","SOURCE_PSD","SOURCE_AI","SOURCE_FILE","OUTGOING_DESIGN"].includes(f.role)&&text(f.storageKey).startsWith("desen/models/"+slug+"/"+id+"/")):null;
        if(legacy){const ext=upper(text(legacy.fileName).split(".").pop());if(!["JPG","JPEG","PNG","WEBP","PDF"].includes(ext))throw Object.assign(Error("Eski kaynağın doğrulanmış önizlemesi yok; orijinal PSD gönderilmez."),{code:"LEGACY_PREVIEW_REQUIRED",status:409});
          const object=await c.env.FILES.get(text(legacy.storageKey));if(!object||object.size>24*1024*1024)throw Object.assign(Error("Eski önizleme bulunamadı."),{code:"LEGACY_PREVIEW_MISSING",status:404});
          const bytes=new Uint8Array(await object.arrayBuffer());const type=mime(ext);
          if(ext==="PDF"?new TextDecoder().decode(bytes.slice(0,5))!=="%PDF-":!verifiedDesignImageSignature(bytes,type))throw Object.assign(Error("Eski önizleme biçimi doğrulanamadı."),{code:"LEGACY_PREVIEW_INVALID",status:409});
          return new Response(bytes,{headers:{"Content-Type":type,"Cache-Control":"private,no-store","X-Content-Type-Options":"nosniff","Content-Disposition":"inline; filename*=UTF-8''"+encodeURIComponent(text(legacy.fileName))}});}
      }
      if(!linked||parseRelationMetadata(linked.metadata).designRevision?.state==="DETACHED"||(allowed!==null&&!allowed.includes(upper(linked.relation_type))))
        throw Object.assign(new Error("Dosya bu modelde yetkinizle erişilebilir değil."),{code:"FILE_FORBIDDEN",status:404});
      const asset=await c.env.DB.prepare("SELECT extension,file_name,source_type FROM file_hub_assets WHERE main_company_slug=? AND id=? AND status='AVAILABLE'").bind(slug,assetId).first();
      if(!asset)throw Object.assign(Error("Dosya bulunamadı."),{status:404,code:"FILE_NOT_FOUND"});
      if(["PSD","PSB"].includes(upper(asset.extension))){
        const sources=(await c.env.DB.prepare("SELECT a.id asset_id,a.main_company_slug,a.extension,a.file_name,a.size_bytes,a.metadata asset_metadata,a.preview_status,a.preview_storage_key,l.provider_file_id,l.storage_connection_id,l.provider_modified_at,l.relative_path,json_extract(CASE WHEN json_valid(a.metadata) THEN a.metadata ELSE '{}' END,'$.providerSha256') publication_sha256 FROM file_hub_assets a JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1 WHERE a.main_company_slug=? AND a.id=? AND a.status='AVAILABLE' LIMIT 2").bind(slug,assetId).all()).results||[];
        const proof=sources.length===1?viewerPsdProof(sources[0]):null;
        const preview=proof?await c.env.FILES.get(sources[0].preview_storage_key):null;
        let body=proof&&preview&&preview.size===proof.bytes?preview.body:null;
        if(!body&&sources.length===1){const row={...sources[0],relation_type:linked.relation_type,relation_metadata:linked.metadata};const ready=readyDrivePreview(row);if(ready){try{body=(await readReadyDesignDrivePng(c,slug,row,ready)).bytes;}catch{throw Object.assign(Error("Hazır PNG kaynağı değişmiş; güncel dosyayı bağlayın."),{code:"PSD_PREVIEW_REQUIRED",status:409});}}}
        if(!body)throw Object.assign(Error("Doğrulanmış tam PNG önizlemesi hazır değil."),{code:"PSD_PREVIEW_REQUIRED",status:409});
        return new Response(body,{headers:{"Content-Type":"image/png","Content-Disposition":"attachment; filename*=UTF-8''"+encodeURIComponent(text(asset.file_name).replace(/\.[^.]+$/,"")+"_ONIZLEME.png"),"Cache-Control":"private,no-store","X-Content-Type-Options":"nosniff"}});
      }
      const placement=upper(asset.source_type)==="CLOUD_API"&&PLACEMENT_READ_ROLES.includes(upper(linked.relation_type))&&["PDF","JPG","JPEG","PNG","WEBP"].includes(upper(asset.extension));
      const readPlacement=async()=>placementReadProof((await c.env.DB.prepare(PLACEMENT_READ_SQL).bind(slug,id,assetId).all<Row>()).results||[]);
      const before=placement?await readPlacement():null;
      if(placement&&!before)throw Object.assign(Error("Yerleşim kaynağının doğrulanmış hash/konum kaydı yok."),{status:409,code:"PLACEMENT_PROOF_REQUIRED"});
      const item=await readFileHubAssetForMail(c,slug,assetId,25*1024*1024);
      if(placement&&!await verifyPlacementRead(before,await readPlacement(),item.bytes,item.mimeType))throw Object.assign(Error("Yerleşim kaynağı değişmiş veya dosya doğrulanamadı."),{status:409,code:"PLACEMENT_READ_UNVERIFIED"});
      return new Response(item.bytes,{headers:{"Content-Type":item.mimeType,"Content-Disposition":"inline; filename*=UTF-8''"+encodeURIComponent(item.fileName),"Cache-Control":"private,no-store","X-Content-Type-Options":"nosniff"}});
    }catch(e:any){return c.json(err(text(e.code)||"FILE_DOWNLOAD_FAILED",text(e.message)),Number(e.status)||409);}
  });
}

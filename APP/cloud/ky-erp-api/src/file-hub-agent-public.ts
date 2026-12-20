// @ts-nocheck
import { isDriveArchiveAsset } from "./e-belge-document-period.ts";
import {isDesignPreviewPath} from "./desen-drive-ready-preview.ts";
import type { Context, Hono } from "hono";
import { syncFileHubDesignModel } from "./file-hub-design-sync";
import { acceptedPsdDevice,isPsdDeviceClaim,isPsdDeviceKey,recordPsdDevicePoll } from "./file-hub-psd-agent-credential.ts";
import { verifyFileHubAgentCredential } from "./file-hub-agent-auth";
import { streamCloudPsdPreviewSource } from "./file-hub-cloud-oauth";
import { fullCanvasKey, isSha256, parsePsdClaim, pngCanvasInfo, psdSha256 } from "./file-hub-psd-proof.ts";

// Public transport contract stays X-KYERP-Agent-Key. Validation is now tenant-scoped.
type Bindings = Cloudflare.Env & { FILE_HUB_AGENT_KEY?: string };
type Variables = { requestId: string };
type AppEnv = { Bindings: Bindings; Variables: Variables };
type Row = Record<string, any>;

const IMAGE_MAX_BYTES = 12_000_000;
const PDF_MAX_BYTES = 25_000_000;
const text = (v: unknown) => v == null ? "" : String(v).trim();
const upper = (v: unknown) => text(v).toLocaleUpperCase("tr-TR");
const now = () => new Date().toISOString();
const json = (v: unknown): Row => {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as Row;
  try { const parsed = JSON.parse(text(v) || "{}"); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}; }
  catch { return {}; }
};
async function bodyOf(c: Context<AppEnv>): Promise<Row> { try { const b=await c.req.json(); return b&&typeof b==="object"&&!Array.isArray(b)?b as Row:{}; } catch { return {}; } }
function slugOf(c: Context<AppEnv>, b: Row = {}) { return text(b.mainCompanySlug||b.main_company_slug||c.req.header("X-KYERP-Tenant-Slug")||"").toLocaleLowerCase("tr-TR"); }
function err(code:string,message:string,details?:unknown){return{ok:false,success:false,error:{code,message,...(details===undefined?{}:{details})}};}
async function findAsset(c:Context<AppEnv>,slug:string,connectionId:string,relativePath:string){return c.env.DB.prepare(`SELECT a.*,l.id location_id,l.provider_file_id,l.relative_path,l.location_role,l.is_available,l.provider_modified_at FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.relative_path=? LIMIT 1`).bind(slug,connectionId,relativePath).first<Row>();}
async function logEvent(c:Context<AppEnv>,slug:string,type:string,data:Row){await c.env.DB.prepare(`INSERT INTO file_hub_events(id,main_company_slug,storage_connection_id,file_asset_id,event_type,actor_type,device_name,details,created_at) VALUES(?,?,?,?,?,'AGENT',?,?,?)`).bind(crypto.randomUUID(),slug,text(data.storageConnectionId)||null,text(data.fileAssetId)||null,type,text(data.deviceName)||null,JSON.stringify(data.details||{}),now()).run();}

const normPath=(v:unknown)=>text(v).replace(/\\/g,"/").replace(/^\/+|\/+$/g,"").toLocaleLowerCase("tr-TR");
function bindingMatches(rootPath:string,relativePath:string){const root=normPath(rootPath),rel=normPath(relativePath);if(!root)return true;if(rel.startsWith(root))return true;const first=rel.split("/")[0];return Boolean(first&&(root===first||root.endsWith(`/${first}`)));}
function modelIdentity(value:unknown){return upper(value).replace(/\.[A-Z0-9]+$/i,"").replace(/\b(YERLEŞİM|YERLESIM|KALIP|PLACEMENT|GÖRSEL|GORSEL|RIP|SOURCE|KAYNAK|FINAL|SON)\b.*$/i,"").replace(/\s+/g," ").trim();}
async function insertRelation(c:Context<AppEnv>,slug:string,fileAssetId:string,entityType:string,entityId:string,relationType:string,source="AUTO_RULE",metadata:Row={}){
  if(!entityId)return;
  const ts=now();
  await c.env.DB.prepare(`INSERT OR IGNORE INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,is_primary,confidence,source,metadata,created_at,updated_at) VALUES(?,?,?,?,?,?,0,?,?,?, ?,?)`).bind(crypto.randomUUID(),slug,fileAssetId,entityType,entityId,relationType,1,source,JSON.stringify(metadata),ts,ts).run();
}
async function autoLink(c:Context<AppEnv>,slug:string,connectionId:string,fileAssetId:string,relativePath:string,b:Row){
  if(isDesignPreviewPath(relativePath))return null;
  const result=await c.env.DB.prepare(`SELECT module_code,purpose_code,root_path FROM file_hub_bindings WHERE main_company_slug=? AND storage_connection_id=? AND sync_enabled=1 ORDER BY LENGTH(root_path) DESC`).bind(slug,connectionId).all<Row>();
  const binding=(result.results||[]).find(row=>bindingMatches(text(row.root_path),relativePath));
  if(!binding)return null;
  const moduleCode=upper(binding.module_code),purposeCode=upper(binding.purpose_code),logical=modelIdentity(b.logicalKey||b.fileName);
  // Never turn İşNet internal QA, state or competing PDF revisions into
  // canonical financial documents. They remain in Drive for protected review.
  const internalParts=normPath(relativePath).split("/");
  if((moduleCode==="ISNET"||moduleCode==="E_BELGE"||moduleCode==="EBELGE"||(moduleCode==="MUHASEBE"&&["INVOICE","DELIVERY_NOTE","E_DOCUMENT"].includes(purposeCode)))&&await isDriveArchiveAsset(c.env.DB,slug,fileAssetId))return null;
  if(["ISNET","E_BELGE","EBELGE"].includes(moduleCode) &&
     internalParts.some(part=>["_inceleme","_durum","_uygulama"].includes(part)))return null;

  const modelPurposes=new Set(["MODEL_IMAGE","MODEL_SOURCE","PLACEMENT","OUTGOING_DESIGN","RIP_PDF"]);
  if((moduleCode==="DESEN"||moduleCode==="DTF"||moduleCode==="IMALAT")&&modelPurposes.has(purposeCode)&&logical){
    await insertRelation(c,slug,fileAssetId,"MODEL",logical,purposeCode,"AUTO_RULE",{moduleCode,purposeCode});
  }
  if(purposeCode==="OUTGOING_DESIGN"){
    const parts=normPath(relativePath).split("/");parts.pop();const parent=parts.join("/")||"root";
    const packageId=`${connectionId}:${parent}`.toLocaleUpperCase("tr-TR");
    await insertRelation(c,slug,fileAssetId,"OUTGOING_PACKAGE",packageId,"PACKAGE_MEMBER","AUTO_RULE",{moduleCode,purposeCode,parent});
  }
  if(moduleCode==="ISNET"&&purposeCode==="E_DOCUMENT"&&logical){
    await insertRelation(c,slug,fileAssetId,"DOCUMENT",logical,"E_DOCUMENT","AUTO_RULE",{moduleCode,purposeCode});
  }
  if(moduleCode==="MUHASEBE"&&["INVOICE","DELIVERY_NOTE","PAYMENT_DOCUMENT","E_DOCUMENT"].includes(purposeCode)&&logical){
    await insertRelation(c,slug,fileAssetId,"DOCUMENT",logical,purposeCode,"AUTO_RULE",{moduleCode,purposeCode});
  }
  return { moduleCode, purposeCode, logical };
}

async function heartbeat(c:Context<AppEnv>){
  const b=await bodyOf(c),slug=slugOf(c,b);
  if(!(await verifyFileHubAgentCredential(c,slug)).ok)return c.json(err("AGENT_UNAUTHORIZED","Bu firma için File Agent anahtarı geçersiz."),401);
  const device=text(b.deviceName)||"windows",ts=now();const old=await c.env.DB.prepare(`SELECT id FROM file_hub_agent_status WHERE main_company_slug=? AND device_name=?`).bind(slug,device).first<Row>();
  if(old)await c.env.DB.prepare(`UPDATE file_hub_agent_status SET version=?,status='ONLINE',watched_connections=?,last_seen_at=?,last_error=?,metadata=?,updated_at=? WHERE id=?`).bind(text(b.version),JSON.stringify(b.watchedConnections||[]),ts,text(b.lastError)||null,JSON.stringify(b.metadata||{}),ts,old.id).run();
  else await c.env.DB.prepare(`INSERT INTO file_hub_agent_status(id,main_company_slug,device_name,version,status,watched_connections,last_seen_at,last_error,metadata,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),slug,device,text(b.version),"ONLINE",JSON.stringify(b.watchedConnections||[]),ts,text(b.lastError)||null,JSON.stringify(b.metadata||{}),ts,ts).run();
  return c.json({ok:true,data:{lastSeenAt:ts}});
}

async function ingest(c:Context<AppEnv>){
  const b=await bodyOf(c),slug=slugOf(c,b);
  if(!(await verifyFileHubAgentCredential(c,slug)).ok)return c.json(err("AGENT_UNAUTHORIZED","Bu firma için File Agent anahtarı geçersiz."),401);
  const connectionId=text(b.storageConnectionId),relativePath=text(b.relativePath).replace(/\\/g,"/"),fileName=text(b.fileName)||relativePath.split("/").pop()||"",ts=now();
  if(!connectionId||!relativePath||!fileName)return c.json(err("REQUIRED","storageConnectionId, relativePath ve fileName zorunludur."),422);
  const conn=await c.env.DB.prepare(`SELECT * FROM file_hub_connections WHERE id=? AND main_company_slug=? AND is_active=1`).bind(connectionId,slug).first<Row>();if(!conn)return c.json(err("INVALID_CONNECTION","Depolama bağlantısı bulunamadı."),422);
  const existing=await findAsset(c,slug,connectionId,relativePath);let assetId=text(existing?.id),revisionChanged=false;
  if(!assetId){
    assetId=crypto.randomUUID();
    await c.env.DB.prepare(`INSERT INTO file_hub_assets(id,main_company_slug,logical_key,file_name,extension,mime_type,sha256,size_bytes,status,source_type,metadata,first_seen_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(assetId,slug,text(b.logicalKey)||null,fileName,upper(b.extension||fileName.split(".").pop()),text(b.mimeType)||null,text(b.sha256)||null,Number(b.sizeBytes||0),"AVAILABLE",upper(conn.provider_type),JSON.stringify(b.metadata||{}),ts,ts,ts,ts).run();
    await c.env.DB.prepare(`INSERT INTO file_hub_locations(id,main_company_slug,file_asset_id,storage_connection_id,provider_file_id,relative_path,location_role,is_available,provider_modified_at,last_seen_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),slug,assetId,connectionId,text(b.providerFileId)||null,relativePath,upper(b.locationRole)||"PRIMARY",1,text(b.modifiedAt)||null,ts,ts,ts).run();
    await c.env.DB.prepare(`INSERT INTO file_hub_revisions(id,main_company_slug,file_asset_id,revision_no,sha256,size_bytes,provider_modified_at,metadata,created_at) VALUES(?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),slug,assetId,1,text(b.sha256)||null,Number(b.sizeBytes||0),text(b.modifiedAt)||null,JSON.stringify({initial:true}),ts).run();
    await logEvent(c,slug,"DISCOVERED",{deviceName:b.deviceName,storageConnectionId:connectionId,fileAssetId:assetId,details:{relativePath}});
  }else{
    const oldHash=text(existing.sha256),newHash=text(b.sha256);revisionChanged=Boolean(newHash&&oldHash&&newHash!==oldHash);
    if(revisionChanged){const rr=await c.env.DB.prepare(`SELECT COALESCE(MAX(revision_no),0)+1 n FROM file_hub_revisions WHERE main_company_slug=? AND file_asset_id=?`).bind(slug,assetId).first<Row>();await c.env.DB.prepare(`INSERT INTO file_hub_revisions(id,main_company_slug,file_asset_id,revision_no,sha256,size_bytes,provider_modified_at,metadata,created_at) VALUES(?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),slug,assetId,Number(rr?.n||1),newHash,Number(b.sizeBytes||0),text(b.modifiedAt)||null,JSON.stringify({agent:true}),ts).run();}
    await c.env.DB.prepare(`UPDATE file_hub_assets SET file_name=?,logical_key=?,extension=?,mime_type=?,sha256=?,size_bytes=?,status='AVAILABLE',source_type=?,metadata=?,last_seen_at=?,updated_at=? WHERE id=? AND main_company_slug=?`).bind(fileName,text(b.logicalKey)||existing.logical_key,upper(b.extension||fileName.split(".").pop()),text(b.mimeType)||existing.mime_type,newHash||existing.sha256,Number(b.sizeBytes??existing.size_bytes),upper(conn.provider_type),JSON.stringify({...json(existing.metadata),...(b.metadata||{})}),ts,ts,assetId,slug).run();
    await c.env.DB.prepare(`UPDATE file_hub_locations SET provider_file_id=?,is_available=1,provider_modified_at=?,last_seen_at=?,updated_at=? WHERE id=?`).bind(text(b.providerFileId)||existing.provider_file_id,text(b.modifiedAt)||existing.provider_modified_at,ts,ts,existing.location_id).run();
    await logEvent(c,slug,revisionChanged?"UPDATED":"SEEN",{deviceName:b.deviceName,storageConnectionId:connectionId,fileAssetId:assetId,details:{relativePath,revisionChanged}});
  }
  const binding=await autoLink(c,slug,connectionId,assetId,relativePath,{...b,fileName});
  let designModel=null;
  if(binding?.logical && ["DESEN","DTF","IMALAT"].includes(binding.moduleCode) && ["MODEL_IMAGE","MODEL_SOURCE","PLACEMENT","RIP_PDF","OUTGOING_DESIGN"].includes(binding.purposeCode)){
    designModel=await syncFileHubDesignModel(c,{slug,fileAssetId:assetId,modelName:binding.logical,purposeCode:binding.purposeCode,fileName,extension:upper(b.extension||fileName.split(".").pop()),mimeType:text(b.mimeType),sizeBytes:Number(b.sizeBytes||0),sha256:text(b.sha256),relativePath,providerType:upper(conn.provider_type),storageConnectionId:connectionId});
  }
  await c.env.DB.prepare(`UPDATE file_hub_connections SET connection_status='CONNECTED',last_sync_at=?,last_error=NULL,updated_at=? WHERE id=? AND main_company_slug=?`).bind(ts,ts,connectionId,slug).run();
  return c.json({ok:true,data:{fileAssetId:assetId,revisionChanged,binding,designModel,previewRequired:["JPG","JPEG","PNG","WEBP","PDF"].includes(upper(b.extension||fileName.split(".").pop()))}});
}

async function previewCredential(c:Context<AppEnv>,slug:string){
  const key=text(c.req.header("X-KYERP-Agent-Key"));
  if(isPsdDeviceKey(key))return {ok:await acceptedPsdDevice(c,slug,key),previewOnly:true};
  return {ok:(await verifyFileHubAgentCredential(c,slug)).ok,previewOnly:false};
}
async function previewUpload(c:Context<AppEnv>){
  const form=(await c.req.parseBody({all:true})) as Record<string,any>;
  const slug=text(form.mainCompanySlug||form.main_company_slug||c.req.header("X-KYERP-Tenant-Slug")||"").toLocaleLowerCase("tr-TR"),fileAssetId=text(form.fileAssetId),candidate=form.file;
  const access=await previewCredential(c,slug);
  if(!access.ok)return c.json(err("AGENT_UNAUTHORIZED","Bu firma için File Agent anahtarı geçersiz."),401);
  const file=candidate instanceof File?candidate:Array.isArray(candidate)?candidate.find((x:any)=>x instanceof File):null;
  if(!fileAssetId||!file)return c.json(err("REQUIRED","fileAssetId ve file zorunludur."),422);
  const asset=await c.env.DB.prepare(`SELECT id,file_name,mime_type,extension,status,preview_status,metadata FROM file_hub_assets WHERE id=? AND main_company_slug=? LIMIT 1`).bind(fileAssetId,slug).first<Row>();
  if(!asset)return c.json(err("NOT_FOUND","Dosya indeksi bulunamadı."),404);
  const derivedPsd=["PSD","PSB"].includes(upper(asset.extension));
  const meta=json(asset.metadata),claim=derivedPsd?parsePsdClaim(meta.psdPreviewClaim):null;
  if(access.previewOnly&&(!derivedPsd||!claim))return c.json(err("PSD_DEVICE_SCOPE","Doğrulanmış PSD önizleme işi gerekli."),403);
  if(derivedPsd&&(meta.psdPreviewClaim&&!claim||text(form.claimId)!==(claim?.claimId||"")||claim&&(text(form.sourceSha256)!==claim.sourceSha256||meta.providerSha256!==claim.sourceSha256||asset.status!=="AVAILABLE")))
    return c.json(err("PREVIEW_JOB_MISMATCH","Kaynak sürümü veya iş kimliği değişti."),409);
  if (derivedPsd && (upper(asset.preview_status)!=="PROCESSING" || file.type!=="image/png"))
    return c.json(err("PREVIEW_JOB_MISMATCH","PSD işleme görevi güncel değil."),409);
  if (derivedPsd) {
    const header=new Uint8Array(await file.slice(0,33).arrayBuffer());
    if (!pngCanvasInfo(header))
      return c.json(err("PREVIEW_INVALID_PNG","Önizleme PNG imzası veya boyutu hatalı."),422);
  }
  const type=text(file.type||asset.mime_type).toLowerCase();
  const isImage=["image/jpeg","image/png","image/webp"].includes(type),isPdf=type==="application/pdf";
  if(!isImage&&!isPdf)return c.json(err("UNSUPPORTED_PREVIEW","Yalnız JPEG, PNG, WebP ve PDF web cache'e alınabilir."),415);
  const max=isPdf?PDF_MAX_BYTES:IMAGE_MAX_BYTES;
  if(file.size>max)return c.json(err("PREVIEW_TOO_LARGE","Web önizleme boyut sınırını aşıyor.",{maxBytes:max}),413);
  if(claim){
    const bytes=await file.arrayBuffer(),canvas=pngCanvasInfo(new Uint8Array(bytes));
    if(!canvas)return c.json(err("PREVIEW_INVALID_PNG","Tam tuval PNG doğrulanamadı."),422);
    const proof={...claim,...canvas,bytes:bytes.byteLength,previewSha256:await psdSha256(bytes)};
    const key=fullCanvasKey(slug,fileAssetId,claim),ts=now();
    await c.env.FILES.put(key,bytes,{httpMetadata:{contentType:"image/png"},customMetadata:{fileAssetId,mainCompanySlug:slug,role:"PSD_FULL_CANVAS_V1",claimId:claim.claimId,sourceSha256:claim.sourceSha256,previewSha256:proof.previewSha256}});
    // Revalidate after the R2 put. A stale worker can only leave an unreferenced
    // derivative under its own unique key, never publish an old source revision.
    const saved=await c.env.DB.prepare(`UPDATE file_hub_assets SET preview_status='READY',preview_storage_key=?,metadata=json_set(json_remove(metadata,'$.psdPreviewClaim'),'$.psdPreviewProof',json(?)),updated_at=?
      WHERE id=? AND main_company_slug=? AND status='AVAILABLE' AND preview_status='PROCESSING' AND json_valid(metadata)
      AND json_extract(metadata,'$.psdPreviewClaim.claimId')=? AND json_extract(metadata,'$.providerSha256')=?
      AND EXISTS(SELECT 1 FROM file_hub_locations l JOIN file_hub_connections sc ON sc.id=l.storage_connection_id AND sc.main_company_slug=l.main_company_slug AND sc.is_active=1 AND sc.provider_type='GOOGLE_DRIVE' WHERE l.file_asset_id=file_hub_assets.id AND l.main_company_slug=file_hub_assets.main_company_slug AND l.is_available=1 AND l.provider_file_id=? AND l.storage_connection_id=? AND l.provider_modified_at=?)`)
      .bind(key,JSON.stringify(proof),ts,fileAssetId,slug,claim.claimId,claim.sourceSha256,claim.providerFileId,claim.connectionId,claim.providerModifiedAt).run();
    if(Number(saved.meta?.changes||0)!==1)return c.json(err("PREVIEW_JOB_MISMATCH","Önizleme hazırlanırken kaynak sürümü değişti."),409);
    await logEvent(c,slug,"PREVIEW_READY",{deviceName:form.deviceName,fileAssetId,details:{contentType:"image/png",size:proof.bytes,proofVersion:1}});
    return c.json({ok:true,data:{fileAssetId,previewUrl:`/api/file-hub/files/${encodeURIComponent(fileAssetId)}/preview?mainCompanySlug=${encodeURIComponent(slug)}`,contentType:"image/png",size:proof.bytes}});
  }
  const safeName=text(asset.file_name||file.name).replace(/[\\/:*?"<>|]+/g,"-");
  const key=`file-hub/previews/${slug}/${fileAssetId}/${derivedPsd ? "full-canvas.png" : safeName}`;
  await c.env.FILES.put(key,file.stream(),{httpMetadata:{contentType:type},customMetadata:{fileAssetId,mainCompanySlug:slug,role:"PREVIEW_CACHE"}});
  const ts=now();
  const saved=await c.env.DB.prepare(`UPDATE file_hub_assets SET preview_status='READY',preview_storage_key=?,updated_at=? WHERE id=? AND main_company_slug=?${derivedPsd?" AND preview_status='PROCESSING' AND json_extract(CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,'$.psdPreviewClaim') IS NULL":""}`).bind(key,ts,fileAssetId,slug).run();
  if(derivedPsd&&Number(saved.meta?.changes||0)!==1)return c.json(err("PREVIEW_JOB_MISMATCH","Önizleme işi değişti."),409);
  await logEvent(c,slug,"PREVIEW_READY",{deviceName:form.deviceName,fileAssetId,details:{contentType:type,size:file.size}});
  return c.json({ok:true,data:{fileAssetId,previewUrl:`/api/file-hub/files/${encodeURIComponent(fileAssetId)}/preview?mainCompanySlug=${encodeURIComponent(slug)}`,contentType:type,size:file.size}});
}

// Existing tenant-scoped File Hub Agent key, not a new service/token.
async function claimPsdPreview(c:Context<AppEnv>){
  const b=await bodyOf(c),slug=slugOf(c,b);
  const access=await previewCredential(c,slug);
  if(!access.ok)return c.json(err("AGENT_UNAUTHORIZED","Agent yetkisi geçersiz."),401);
  // Recover an interrupted job without permanent PROCESSING limbo.
  // A real error reported by the worker stays FAILED until the user requests retry.
  const staleAt=new Date(Date.now()-45*60*1000).toISOString();
  await c.env.DB.prepare(
    "UPDATE file_hub_assets SET preview_status='PENDING',metadata=json_remove(CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,'$.psdPreviewClaim'),updated_at=? WHERE main_company_slug=? AND source_type='CLOUD_API' AND UPPER(extension) IN ('PSD','PSB') AND preview_status='PROCESSING' AND updated_at<?"
  ).bind(now(),slug,staleAt).run();
  if(access.previewOnly&&b.proofVersion!==1)return c.json(err("PSD_DEVICE_SCOPE","Doğrulanmış PSD önizleme işi gerekli."),403);
  if(access.previewOnly)await recordPsdDevicePoll(c.env.DB,slug,now());
  const targetAsset=access.previewOnly?text(b.fileAssetId):"";
  if(targetAsset&&!/^[a-z0-9-]{16,}$/i.test(targetAsset))return c.json(err("PSD_DEVICE_SCOPE","Geçerli dosya kimliği gerekli."),422);
  if(b.proofVersion===1){
    const candidate=await c.env.DB.prepare(`SELECT a.id,a.updated_at,json_extract(CASE WHEN json_valid(a.metadata) THEN a.metadata ELSE '{}' END,'$.providerSha256') source_sha,l.provider_file_id,l.storage_connection_id,l.provider_modified_at
      FROM file_hub_assets a JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1
      JOIN file_hub_connections sc ON sc.id=l.storage_connection_id AND sc.main_company_slug=l.main_company_slug AND sc.is_active=1 AND sc.provider_type='GOOGLE_DRIVE'
      JOIN file_hub_cloud_connection_accounts x ON x.connection_id=sc.id AND x.main_company_slug=sc.main_company_slug
      WHERE a.main_company_slug=? AND a.status='AVAILABLE' AND a.source_type='CLOUD_API' AND UPPER(a.extension) IN ('PSD','PSB') AND a.preview_status='PENDING' AND (?='' OR a.id=?)
      AND length(json_extract(CASE WHEN json_valid(a.metadata) THEN a.metadata ELSE '{}' END,'$.providerSha256'))=64
      AND json_extract(CASE WHEN json_valid(a.metadata) THEN a.metadata ELSE '{}' END,'$.providerSha256') NOT GLOB '*[^a-f0-9]*'
      AND COALESCE(l.provider_file_id,'')<>'' AND COALESCE(l.provider_modified_at,'')<>''
      AND EXISTS(SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=a.main_company_slug AND r.file_asset_id=a.id AND r.entity_type='MODEL')
      ORDER BY a.updated_at,l.id LIMIT 1`).bind(slug,targetAsset,targetAsset).first<Row>();
    const claim=candidate&&parsePsdClaim({version:1,claimId:crypto.randomUUID(),sourceSha256:text(candidate.source_sha),providerFileId:text(candidate.provider_file_id),connectionId:text(candidate.storage_connection_id),providerModifiedAt:text(candidate.provider_modified_at)});
    if(candidate&&claim&&isSha256(claim.sourceSha256)){
      const result=await c.env.DB.prepare(`UPDATE file_hub_assets SET preview_status='PROCESSING',preview_storage_key=NULL,metadata=json_set(json_remove(metadata,'$.psdPreviewProof'),'$.psdPreviewClaim',json(?)),updated_at=?
        WHERE id=? AND main_company_slug=? AND status='AVAILABLE' AND preview_status='PENDING' AND updated_at=? AND json_extract(CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,'$.providerSha256')=?
        AND EXISTS(SELECT 1 FROM file_hub_locations l JOIN file_hub_connections sc ON sc.id=l.storage_connection_id AND sc.main_company_slug=l.main_company_slug AND sc.is_active=1 AND sc.provider_type='GOOGLE_DRIVE' WHERE l.file_asset_id=file_hub_assets.id AND l.main_company_slug=file_hub_assets.main_company_slug AND l.is_available=1 AND l.provider_file_id=? AND l.storage_connection_id=? AND l.provider_modified_at=?)`)
        .bind(JSON.stringify(claim),now(),candidate.id,slug,candidate.updated_at,claim.sourceSha256,claim.providerFileId,claim.connectionId,claim.providerModifiedAt).run();
      if(!result.meta?.changes)return c.json({ok:true,data:{job:null}});
      return c.json({ok:true,data:{job:{fileAssetId:text(candidate.id),claimId:claim.claimId,sourceSha256:claim.sourceSha256}}});
    }
  }
  if(access.previewOnly)return c.json({ok:true,data:{job:null}});
  const row=await c.env.DB.prepare(
    "SELECT a.id FROM file_hub_assets a WHERE a.main_company_slug=? AND a.status='AVAILABLE' AND a.source_type='CLOUD_API' AND UPPER(a.extension) IN ('PSD','PSB') AND a.preview_status='PENDING' AND COALESCE(json_extract(CASE WHEN json_valid(a.metadata) THEN a.metadata ELSE '{}' END,'$.psdStaffProofRequired'),0)<>1 AND EXISTS(SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=a.main_company_slug AND r.file_asset_id=a.id AND r.entity_type='MODEL') ORDER BY a.updated_at LIMIT 1"
  ).bind(slug).first<Row>();
  if(!row)return c.json({ok:true,data:{job:null}});
  const result=await c.env.DB.prepare(
    "UPDATE file_hub_assets SET preview_status='PROCESSING',metadata=json_remove(CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,'$.psdPreviewClaim','$.psdPreviewProof'),updated_at=? WHERE id=? AND main_company_slug=? AND preview_status='PENDING' AND COALESCE(json_extract(CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,'$.psdStaffProofRequired'),0)<>1"
  ).bind(now(),row.id,slug).run();
  if(!result.meta?.changes)return c.json({ok:true,data:{job:null}});
  return c.json({ok:true,data:{job:{fileAssetId:text(row.id)}}});
}

async function sourcePsdPreview(c:Context<AppEnv>){
  const slug=slugOf(c);
  const access=await previewCredential(c,slug);
  if(!access.ok)return c.json(err("AGENT_UNAUTHORIZED","Agent yetkisi geçersiz."),401);
  try{
    const id=c.req.param("assetId"),claimId=text(c.req.header("X-KYERP-Preview-Claim"));
    const asset=await c.env.DB.prepare("SELECT metadata FROM file_hub_assets WHERE id=? AND main_company_slug=? AND preview_status='PROCESSING'").bind(id,slug).first<Row>();
    const meta=json(asset?.metadata),claim=parsePsdClaim(meta.psdPreviewClaim);
    if(access.previewOnly&&!claim)return c.json(err("PSD_DEVICE_SCOPE","Doğrulanmış PSD önizleme işi gerekli."),403);
    if(!asset||(meta.psdPreviewClaim&&!claim)||claimId!==(claim?.claimId||"")||(claim&&claim.sourceSha256!==meta.providerSha256))return c.json(err("SOURCE_NOT_READY","Önizleme işinin kaynak sürümü değişti."),409);
    return await streamCloudPsdPreviewSource(c,slug,id,claim||undefined);
  }
  catch(error:any){return c.json(err(text(error?.code)||"SOURCE_FAILED","PSD kaynağı geçici olarak alınamadı."),Number(error?.status)||502);}
}

async function failPsdPreview(c:Context<AppEnv>){
  const b=await bodyOf(c),slug=slugOf(c,b),id=text(b.fileAssetId);
  const access=await previewCredential(c,slug);
  if(!access.ok)return c.json(err("AGENT_UNAUTHORIZED","Agent yetkisi geçersiz."),401);
  if(!id)return c.json(err("REQUIRED","Dosya kimliği gerekli."),422);
  if(access.previewOnly&&!isPsdDeviceClaim(text(b.claimId)))return c.json(err("PSD_DEVICE_SCOPE","Doğrulanmış PSD önizleme işi gerekli."),403);
  const code=/^[A-Z0-9_]{3,64}$/.test(text(b.code))?text(b.code):"PREVIEW_FAILED";
  const result=await c.env.DB.prepare(
    "UPDATE file_hub_assets SET preview_status='FAILED',metadata=json_remove(CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,'$.psdPreviewClaim'),updated_at=? WHERE id=? AND main_company_slug=? AND preview_status='PROCESSING' AND UPPER(extension) IN ('PSD','PSB') AND COALESCE(json_extract(CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,'$.psdPreviewClaim.claimId'),'')=?"
  ).bind(now(),id,slug,text(b.claimId)).run();
  if(result.meta?.changes)await logEvent(c,slug,"PREVIEW_FAILED",{fileAssetId:id,deviceName:b.deviceName,details:{code}});
  return c.json({ok:true,data:{failed:Boolean(result.meta?.changes)}});
}

async function missing(c:Context<AppEnv>){
  const b=await bodyOf(c),slug=slugOf(c,b);
  if(!(await verifyFileHubAgentCredential(c,slug)).ok)return c.json(err("AGENT_UNAUTHORIZED","Bu firma için File Agent anahtarı geçersiz."),401);
  const connectionId=text(b.storageConnectionId),relativePath=text(b.relativePath).replace(/\\/g,"/"),ts=now(),x=await findAsset(c,slug,connectionId,relativePath);if(!x)return c.json({ok:true,data:{ignored:true}});
  await c.env.DB.prepare(`UPDATE file_hub_locations SET is_available=0,updated_at=? WHERE id=?`).bind(ts,x.location_id).run();const any=await c.env.DB.prepare(`SELECT COUNT(*) n FROM file_hub_locations WHERE main_company_slug=? AND file_asset_id=? AND is_available=1`).bind(slug,x.id).first<Row>();if(Number(any?.n||0)===0)await c.env.DB.prepare(`UPDATE file_hub_assets SET status='MISSING',updated_at=? WHERE id=?`).bind(ts,x.id).run();await logEvent(c,slug,"MISSING",{deviceName:b.deviceName,storageConnectionId:connectionId,fileAssetId:x.id,details:{relativePath}});return c.json({ok:true});
}

export function registerPublicFileHubAgentRoutes(app:Hono<AppEnv>){
  app.post("/api/auth/file-hub-agent/heartbeat",heartbeat);
  app.post("/api/auth/file-hub-agent/ingest",ingest);
  app.post("/api/auth/file-hub-agent/preview",previewUpload);
  app.post("/api/auth/file-hub-agent/missing",missing);
  app.post("/api/auth/file-hub-agent/psd-preview/claim",claimPsdPreview);
  app.post("/api/auth/file-hub-agent/psd-preview/fail",failPsdPreview);
  app.get("/api/auth/file-hub-agent/psd-preview/source/:assetId",sourcePsdPreview);
}

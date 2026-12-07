import {syncFileHubDesignModel} from "./file-hub-design-sync";
import {parsePlacementVision,PLACEMENT_VISION_PROMPT} from "./desen-placement-engine.ts";
import {interpretPlacementText} from "./desen-placement-measurement.ts";
import {checkCompanyAiAllowance,recordCompanyAiUsage} from "./company-billing-cloud";
import {DESIGN_VISION_MODEL,designImageDataUri} from "./desen-vision-index.ts";
import {readDesenSourceOverview,verifyDesenFolderCardSource} from "./desen-source-overview";
import {canonicalModelKey} from "./canonical-model-identity";
import {reviewDesenArchiveFile,linkDesenArchiveReviewed,publishDesenArchiveReviewed,bindReadyDesignPng,readDesenArchiveComparison} from "./desen-archive-link";
import { readDesenArchivePreview } from "./desen-archive-preview";
import type { Context, Hono } from "hono";
import { getAuthenticatedUser } from "./auth-cloud";
import { analyzeAndSave, runFreshDesignAiForModel } from "./desen-workflow";
import { indexStd02DriveFile } from "./file-hub-cloud-oauth";
import { ensureCanonicalModel } from "./canonical-model-identity";
import { accountingTenantCandidates, accountingTenantReadAllowed } from "./accounting-access-policy";
import { std02Id, std02Customer, std02Match, std02Result } from "./desen-std02-core";

type Bindings = Cloudflare.Env;
type Variables = { requestId: string };
type AppEnv = { Bindings: Bindings; Variables: Variables };
type Row = Record<string, any>;

const MODEL_SCOPE = "DESEN_WORKFLOW_MODEL";
const BRIDGE_SCOPE = "DESEN_BRIDGE_STATUS";
const PREVIEW_MAX_BYTES = 2_500_000;
const THUMB_MAX_BYTES = 600_000;
const ONLINE_WINDOW_MS = 120_000;

const text = (value: unknown) =>
  value === undefined || value === null ? "" : String(value).trim();
const num = (value: unknown) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};
const nowIso = () => new Date().toISOString();
const upper = (value: unknown) => text(value).toLocaleUpperCase("tr-TR");
const normalize = (value: unknown) =>
  upper(value)
    .replace(/İ/g, "I")
    .replace(/[^A-Z0-9ÇĞÖŞÜ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

function objectOf(value: unknown): Row {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Row;
  if (typeof value !== "string" || !value.trim()) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function slugOf(c: Context<AppEnv>, body: Row = {}) {
  return text(
    body.mainCompanySlug ||
      body.main_company_slug ||
      c.req.query("mainCompanySlug") ||
      c.req.query("mainCompanyId") ||
      "mecit-hakan",
  );
}

function errorBody(code: string, message: string, details?: unknown) {
  return {
    ok: false,
    success: false,
    error: { code, message, ...(details === undefined ? {} : { details }) },
  };
}

function safeName(value: unknown) {
  return text(value)
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
}

function areaName(code: string) {
  return ({
    FRONT: "Ön",
    BACK: "Arka",
    NECK: "Ense",
    NECK_LABEL: "Ense Etiket",
    LEFT_SLEEVE: "Sol Kol",
    RIGHT_SLEEVE: "Sağ Kol",
    LEFT_LEG: "Sol Paça",
    RIGHT_LEG: "Sağ Paça",
    POCKET: "Cep",
  } as Record<string, string>)[code] || "Ön";
}

async function bodyOf(c: Context<AppEnv>): Promise<Row> {
  try {
    const payload = await c.req.json();
    return payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Row)
      : {};
  } catch {
    return {};
  }
}

async function modelRows(c: Context<AppEnv>, slug: string): Promise<Row[]> {
  const result = await c.env.DB.prepare(
    `SELECT id, file_name, data, created_at, updated_at
       FROM json_store
      WHERE scope = ?
        AND main_company_slug = ?
      ORDER BY updated_at DESC, id DESC`,
  )
    .bind(MODEL_SCOPE, slug)
    .all<Row>();
  return (result.results || []).map((row) => ({
    ...objectOf(row.data),
    storeId: text(row.id),
    fileName: text(row.file_name),
    createdAt: text(objectOf(row.data).createdAt || row.created_at),
    updatedAt: text(objectOf(row.data).updatedAt || row.updated_at),
  }));
}

async function saveModel(c: Context<AppEnv>, slug: string, model: Row): Promise<Row> {
  const timestamp = nowIso();
  const payload = {
    ...model,
    id: text(model.id),
    updatedAt: timestamp,
    createdAt: text(model.createdAt || timestamp),
  };
  const existing = await c.env.DB.prepare(
    `SELECT id FROM json_store
      WHERE scope = ? AND file_name = ?
        AND main_company_slug = ?
      LIMIT 1`,
  )
    .bind(MODEL_SCOPE, payload.id, slug)
    .first<Row>();

  if (existing?.id) {
    await c.env.DB.prepare("UPDATE json_store SET data = ?, updated_at = ? WHERE id = ?")
      .bind(JSON.stringify(payload), timestamp, existing.id)
      .run();
  } else {
    await c.env.DB.prepare(
      `INSERT INTO json_store
        (id, scope, main_company_slug, file_name, data, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        crypto.randomUUID(),
        MODEL_SCOPE,
        slug,
        payload.id,
        JSON.stringify(payload),
        timestamp,
        timestamp,
      )
      .run();
  }
  return payload;
}

async function saveBridgeStatus(c: Context<AppEnv>, slug: string, deviceName: string, data: Row) {
  const fileName = safeName(deviceName || "windows") || "windows";
  const timestamp = nowIso();
  const payload = {
    deviceName: fileName,
    ...data,
    lastSeenAt: timestamp,
    updatedAt: timestamp,
  };
  const existing = await c.env.DB.prepare(
    `SELECT id, data FROM json_store
      WHERE scope = ? AND file_name = ?
        AND main_company_slug = ?
      LIMIT 1`,
  )
    .bind(BRIDGE_SCOPE, fileName, slug)
    .first<Row>();
  const merged = { ...objectOf(existing?.data), ...payload };
  if (existing?.id) {
    await c.env.DB.prepare("UPDATE json_store SET data = ?, updated_at = ? WHERE id = ?")
      .bind(JSON.stringify(merged), timestamp, existing.id)
      .run();
  } else {
    await c.env.DB.prepare(
      `INSERT INTO json_store
        (id, scope, main_company_slug, file_name, data, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        crypto.randomUUID(),
        BRIDGE_SCOPE,
        slug,
        fileName,
        JSON.stringify(merged),
        timestamp,
        timestamp,
      )
      .run();
  }
  return merged;
}

async function bridgeStatuses(c: Context<AppEnv>, slug: string) {
  const result = await c.env.DB.prepare(
    `SELECT file_name, data, updated_at
       FROM json_store
      WHERE scope = ?
        AND main_company_slug = ?
      ORDER BY updated_at DESC`,
  )
    .bind(BRIDGE_SCOPE, slug)
    .all<Row>();
  const now = Date.now();
  const devices = (result.results || []).map((row) => {
    const payload = objectOf(row.data);
    const lastSeenAt = text(payload.lastSeenAt || row.updated_at);
    const lastSeenMs = Date.parse(lastSeenAt);
    return {
      ...payload,
      deviceName: text(payload.deviceName || row.file_name),
      lastSeenAt,
      online: Number.isFinite(lastSeenMs) && now - lastSeenMs <= ONLINE_WINDOW_MS,
    };
  });
  return {
    online: devices.some((row) => row.online),
    deviceCount: devices.length,
    onlineDeviceCount: devices.filter((row) => row.online).length,
    latest: devices[0] || null,
    devices,
  };
}

async function requireUser(c: Context<AppEnv>) {
  const user = await getAuthenticatedUser(c);
  if (!user) return null;
  const role = upper(user.role);
  const permission = Array.isArray(user.permissions)
    ? user.permissions.find((row: Row) => upper(row.moduleKey) === "DESEN")
    : null;
  if (role !== "ADMIN" && !permission?.canCreate && !permission?.canUpdate) return null;
  return user;
}

function formFile(form: Record<string, any>, name: string) {
  const candidate = form[name];
  if (candidate instanceof File) return candidate;
  if (Array.isArray(candidate)) return candidate.find((row) => row instanceof File) || null;
  return null;
}

function buildOperation(code: string, name: string, sequence: number) {
  return {
    id: crypto.randomUUID(),
    printAreaCode: code,
    printAreaName: name,
    sequence,
    moldType: "UNDEFINED",
    placementStatus: "WAITING",
    dyehouseStatus: "WAITING",
    productionReady: false,
    channels: [],
    colorGroups: [],
  };
}

async function deleteR2File(c: Context<AppEnv>, file: Row) {
  const keys = [text(file.storageKey), text(file.thumbnailStorageKey)].filter(Boolean);
  await Promise.all(keys.map((key) => c.env.FILES.delete(key).catch(() => {})));
}


// Existing authenticated DESEN bridge, not an independent model database.
async function std02Scope(c:Context<AppEnv>,body:Row={}){
  const user=await getAuthenticatedUser(c) as Row|null;
  const tenants=accountingTenantCandidates(text(c.req.query("mainCompanySlug")),text(c.req.header("X-KYERP-Tenant-Slug")),body);
  if(!user||tenants.length!==1||!accountingTenantReadAllowed(user,tenants[0]))return null;
  return {user,slug:tenants[0]};
}
function std02Permission(user:Row,action:"view"|"create"|"update"){
  if(["SUPER_ADMIN","ADMIN"].includes(upper(user.role)))return true;
  const p=(Array.isArray(user.permissions)?user.permissions:[]).find((row:Row)=>upper(row.moduleKey||row.module_key)==="DESEN");
  const key=action[0].toUpperCase()+action.slice(1);
  return p?.["can"+key]===true||Number(p?.["can_"+action]||0)===1;
}
async function std02Companies(c:Context<AppEnv>,slug:string){
  const rows=await c.env.DB.prepare("SELECT id,name,company_type,type FROM companies WHERE main_company_slug=? AND deleted_at IS NULL AND COALESCE(is_active,1)=1 ORDER BY name").bind(slug).all<Row>();
  return (rows.results||[]).filter(std02Customer);
}
async function std02ModelRead(c:Context<AppEnv>,slug:string,id:string){
  return c.env.DB.prepare("SELECT id,model_name,model_code,company_id,customer_id,customer_name,status,image_url FROM model_records WHERE main_company_slug=? AND id=? AND deleted_at IS NULL LIMIT 1").bind(slug,id).first<Row>();
}
function registerStd02BridgeRoutes(app:Hono<AppEnv>){
  app.post("/api/desen/bridge/placement-analyze",async c=>{
    const body=await bodyOf(c),scope=await std02Scope(c,body);
    if(!scope||!std02Permission(scope.user,"view")||!std02Permission(scope.user,"update"))return c.json(errorBody("DESEN_FORBIDDEN","Desen düzenleme yetkisi gerekli."),403);
    const model=await std02ModelRead(c,scope.slug,text(body.modelId));
    if(!model)return c.json(errorBody("NOT_FOUND","Model bulunamadı."),404);
    c.header("Cache-Control","private, no-store");
    const page=Number(body.page),sourceText=text(body.sourceText).slice(0,30000),jpeg=text(body.jpegBase64);
    if(!Number.isSafeInteger(page)||page<1||page>100||(!sourceText&&!jpeg))return c.json(errorBody("PLACEMENT_INPUT_INVALID","PDF sayfası okunamadı."),422);
    const nativeRows=interpretPlacementText(sourceText);
    if(!jpeg)return c.json({ok:true,data:{page,nativeRows,rows:[],uncertain:["Konum ölçülerini PDF üzerinde doğrulayın."],source:"UNVERIFIED_PDF_TEXT"}});
    if(jpeg.length>2_800_000||!(/^[A-Za-z0-9+/]+={0,2}$/).test(jpeg))return c.json(errorBody("PLACEMENT_INPUT_INVALID","Görsel sınırı aşıldı."),422);
    try{
      const bytes=Uint8Array.from(atob(jpeg),ch=>ch.charCodeAt(0));
      if(bytes.length<4||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)throw Error("PLACEMENT_INPUT_INVALID");
      const allowance=await checkCompanyAiAllowance(c.env.DB,scope.slug);
      if(!allowance.allowed)throw Error("AI_BLOCKED");
      const ai=(c.env as any).AI;if(!ai?.run)throw Error("AI_UNAVAILABLE");
      const result=await ai.run(DESIGN_VISION_MODEL,{task:"query",image:designImageDataUri(bytes,"image/jpeg"),question:PLACEMENT_VISION_PROMPT,reasoning:false,temperature:0.05,top_p:0.1,max_tokens:7000},{gateway:{id:text((c.env as any).AI_GATEWAY_ID)||"default",skipCache:true,collectLog:false}});
      const actual=Number(result?.usage?.total_tokens);
      if(Number.isFinite(actual)&&actual>0)await recordCompanyAiUsage(c.env.DB,{mainCompanySlug:scope.slug,usage:{total_tokens:actual},actorUserId:text(scope.user.id),model:DESIGN_VISION_MODEL,note:"Yerleşim PDF sayfası teknik öneri"}).catch(()=>{});
      return c.json({ok:true,data:{page,nativeRows,...parsePlacementVision(result?.answer||result?.response||result?.text)}});
    }catch(e){return c.json({ok:true,data:{page,nativeRows,rows:[],uncertain:["API görsel okuması doğrulanamadı: "+(e instanceof Error&&["AI_BLOCKED","AI_UNAVAILABLE"].includes(e.message)?e.message:"PLACEMENT_VISION_FAILED"),"Kaynak PDF ve manuel ölçü girişini kullanın."],source:"UNVERIFIED_PDF_TEXT"}});}
  });

  app.post("/api/desen/bridge/source-overview",async c=>{
    const body=await bodyOf(c),scope=await std02Scope(c,body);
    if(!scope||!std02Permission(scope.user,"view"))return c.json(errorBody("DESEN_FORBIDDEN","Yetkili Desen oturumu gerekli."),403);
    c.header("Cache-Control","private, no-store");
    try{return c.json({ok:true,data:await readDesenSourceOverview(c,scope.slug,body.offset)});}
    catch{return c.json(errorBody("SOURCE_INDEX_UNVERIFIED","Drive indeks özeti okunamadı; sıfır dosya olduğu anlamına gelmez."),409);}
  });
  app.post("/api/desen/bridge/source-card",async c=>{
    const body=await bodyOf(c),scope=await std02Scope(c,body);
    if(!scope||!std02Permission(scope.user,"view")||!std02Permission(scope.user,"create"))return c.json(errorBody("DESEN_FORBIDDEN","Model açma yetkisi gerekli."),403);
    const companyId=text(body.companyId);
    const company=(await std02Companies(c,scope.slug)).find(r=>text(r.id)===companyId);
    if(!company)return c.json(errorBody("SOURCE_COMPANY_REQUIRED","Gerçek müşteri kartı seçilmeli."),409);
    try{
      const source=await verifyDesenFolderCardSource(c,scope.slug,body);
      const rows=(await c.env.DB.prepare("SELECT id,model_name,model_code,company_id,customer_id,status FROM model_records WHERE main_company_slug=? AND deleted_at IS NULL LIMIT 10001").bind(scope.slug).all<Row>()).results||[];
      if(rows.length>10000)throw Error("SOURCE_MODEL_LIMIT");
      const same=rows.filter(r=>canonicalModelKey(r.model_name)===canonicalModelKey(source.name)||canonicalModelKey(r.model_code)===canonicalModelKey(source.name));
      if(same.some(r=>text(r.company_id||r.customer_id)!==companyId))throw Error("SOURCE_MODEL_COMPANY_CONFLICT");
      const match=std02Match(rows,companyId,source.name,"");
      if(match.error)throw Error("SOURCE_MODEL_IDENTITY_REVIEW");
      const links=(await c.env.DB.prepare("SELECT entity_id FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? AND entity_type='MODEL' LIMIT 2").bind(scope.slug,source.assetId).all<Row>()).results||[];
      if(links.length>1||links.some(r=>text(r.entity_id)!==text(match.row?.id)))throw Error("SOURCE_FILE_MODEL_CONFLICT");
      const result=match.row?{id:text(match.row.id),created:false}:await ensureCanonicalModel(c,scope.slug,{modelName:source.name,modelCode:source.name,companyId,companyName:text(company.name),sourceModule:"DESEN_DRIVE_REVIEW"});
      const actual=await std02ModelRead(c,scope.slug,result.id);
      if(!actual||text(actual.company_id||actual.customer_id)!==companyId)throw Error("SOURCE_MODEL_READBACK_FAILED");
      const stamp=nowIso(),p=source.proof;
      const insert=await c.env.DB.prepare("INSERT OR IGNORE INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,is_primary,confidence,source,metadata,created_at,updated_at) SELECT ?,?,?,'MODEL',?,'MODEL_SOURCE',0,1,'DESEN_SOURCE_REVIEW',?,?,? WHERE EXISTS(SELECT 1 FROM model_records m WHERE m.id=? AND m.main_company_slug=? AND coalesce(nullif(m.company_id,''),m.customer_id)=? AND m.deleted_at IS NULL AND upper(m.status) NOT IN ('ARCHIVE','ARCHIVED','CANCELLED','IPTAL')) AND EXISTS(SELECT 1 FROM file_hub_assets a JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug JOIN file_hub_bindings b ON b.storage_connection_id=l.storage_connection_id AND b.main_company_slug=l.main_company_slug WHERE a.id=? AND a.main_company_slug=? AND a.status='AVAILABLE' AND a.size_bytes=? AND json_extract(a.metadata,'$.providerSha256')=? AND l.storage_connection_id=? AND l.provider_file_id=? AND l.provider_modified_at=? AND l.relative_path=? AND l.is_available=1 AND b.id=? AND b.module_code='DESEN' AND b.purpose_code='MODEL_SOURCE' AND b.root_path=? AND b.read_enabled=1 AND b.sync_enabled=1) AND NOT EXISTS(SELECT 1 FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? AND (entity_type='DOCUMENT' OR (entity_type='MODEL' AND (entity_id<>? OR relation_type<>'MODEL_SOURCE'))))").bind(crypto.randomUUID(),scope.slug,source.assetId,result.id,JSON.stringify({providerSha256:p.sha256,providerModifiedAt:p.providerModifiedAt}),stamp,stamp,result.id,scope.slug,companyId,source.assetId,scope.slug,p.sizeBytes,p.sha256,source.storageConnectionId,p.providerFileId,p.providerModifiedAt,p.relativePath,p.bindingId,p.rootPath,scope.slug,source.assetId,result.id).run();
      const proof=await c.env.DB.prepare("SELECT id FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? AND entity_type='MODEL' AND entity_id=? AND relation_type='MODEL_SOURCE' LIMIT 1").bind(scope.slug,source.assetId,result.id).first<Row>();
      if(!proof||!insert.success)throw Error("SOURCE_RELATION_READBACK_FAILED");
      const linked=await syncFileHubDesignModel(c,{slug:scope.slug,canonicalModelId:result.id,companyId,modelName:source.name,fileAssetId:source.assetId,purposeCode:"MODEL_SOURCE",extension:text(source.fileName).split(".").pop(),fileName:source.fileName,sizeBytes:source.proof.sizeBytes,sha256:source.proof.sha256,sourceModifiedAt:source.proof.providerModifiedAt,providerType:"GOOGLE_DRIVE",storageConnectionId:source.storageConnectionId,relativePath:source.proof.relativePath});
      if(!linked||linked.modelId!==result.id)throw Error("SOURCE_MODEL_SYNC_REVIEW");
      return c.json({ok:true,data:{modelId:result.id,created:result.created,linked:true}});
    }catch(e){const code=text(e instanceof Error?e.message:"");return c.json(errorBody(/^(SOURCE|ARCHIVE)_[A-Z_]+$/.test(code)?code:"SOURCE_CARD_REVIEW","Model kartı ve kaynak bağlantısı birlikte doğrulanamadı. Mevcut kaydı tekrar kontrol edin; orijinal dosya ve kapak korunur."),409);}
  });
  app.post("/api/desen/bridge/archive-preview",async c=>{
    const body=await bodyOf(c),scope=await std02Scope(c,body);
    if(!scope||!std02Permission(scope.user,"view")||!std02Permission(scope.user,"update"))return c.json(errorBody("DESEN_FORBIDDEN","Yetkili Desen oturumu gerekli."),403);
    const modelId=text(body.modelId);
    if(!/^[A-Za-z0-9_-]{8,80}$/.test(modelId))return c.json(errorBody("INVALID_REQUEST","Model kimliği geçersiz."),400);
    const model=await std02ModelRead(c,scope.slug,modelId);
    if(!model||text(model.company_id||model.customer_id)!==text(body.companyId))return c.json(errorBody("MODEL_ID_CONFLICT","Model ve firma doğrulanamadı."),409);
    c.header("Cache-Control","private, no-store");
    try{return c.json({ok:true,data:await readDesenArchivePreview(c,scope.slug,model,body)});}
    catch(e){const code=text(e instanceof Error?e.message:"");return c.json(errorBody(/^ARCHIVE_[A-Z_]+$/.test(code)?code:"ARCHIVE_PREVIEW_FAILED","Arşiv önizlemesi doğrulanamadı."),409);}
  });


  app.post("/api/desen/bridge/archive-compare",async c=>{
    const body=await bodyOf(c),scope=await std02Scope(c,body);
    if(!scope||!std02Permission(scope.user,"view")||!std02Permission(scope.user,"update"))return c.json(errorBody("DESEN_FORBIDDEN","Yetkili Desen oturumu gerekli."),403);
    const model=await std02ModelRead(c,scope.slug,text(body.modelId));
    if(!model||text(model.company_id||model.customer_id)!==text(body.companyId))return c.json(errorBody("MODEL_ID_CONFLICT","Model ve firma doğrulanamadı."),409);
    try{return await readDesenArchiveComparison(c,scope.slug,model,body);}
    catch(e){const code=text(e instanceof Error?e.message:"");return c.json(errorBody(/^ARCHIVE_[A-Z_]+$/.test(code)?code:"ARCHIVE_COMPARE_FAILED","Güncel PDF kaynağı veya model ilişkisi doğrulanamadı."),409);}
  });

  app.post("/api/desen/bridge/ready-png",async c=>{
    const body=await bodyOf(c),scope=await std02Scope(c,body);
    if(!scope||!std02Permission(scope.user,"view")||!std02Permission(scope.user,"update"))return c.json(errorBody("DESEN_FORBIDDEN","Yetkili Desen oturumu gerekli."),403);
    if(body.confirmedContent!==true)return c.json(errorBody("ARCHIVE_READY_PNG_CONFIRM_REQUIRED","PNG'nin güncel PSD'nin tam tuvali olduğunu doğrulayın."),400);
    const model=await std02ModelRead(c,scope.slug,text(body.modelId));
    if(!model)return c.json(errorBody("MODEL_NOT_FOUND","Model bulunamadı."),404);
    c.header("Cache-Control","private, no-store");
    try{return c.json({ok:true,data:await bindReadyDesignPng(c,scope.slug,text(scope.user.id),model,text(body.assetId))});}
    catch{return c.json(errorBody("ARCHIVE_READY_PNG_UNVERIFIED","Önce PSD'nin personel yayınını doğrulayın. Giden Desenler / PSD Önizleme içinde aynı adlı, güncel, tek PNG (en çok 2400 px / 12 MB) bulunmalı."),409);}
  });
  for(const action of ["archive-review","archive-bind","archive-publish"] as const){
    app.post("/api/desen/bridge/"+action,async c=>{
      const body=await bodyOf(c),scope=await std02Scope(c,body);
      if(!scope||!std02Permission(scope.user,"view")||!std02Permission(scope.user,"update"))return c.json(errorBody("DESEN_FORBIDDEN","Yetkili Desen oturumu gerekli."),403);
      const modelId=text(body.modelId);
      if(!/^[A-Za-z0-9_-]{8,80}$/.test(modelId))return c.json(errorBody("INVALID_REQUEST","Model kimliği geçersiz."),400);
      const model=await std02ModelRead(c,scope.slug,modelId);
      if(!model||text(model.company_id||model.customer_id)!==text(body.companyId))return c.json(errorBody("MODEL_ID_CONFLICT","Model ve firma doğrulanamadı."),409);
      c.header("Cache-Control","private, no-store");
      try{
        const fn=action==="archive-review"?reviewDesenArchiveFile:action==="archive-bind"?linkDesenArchiveReviewed:publishDesenArchiveReviewed;
        return c.json({ok:true,data:await fn(c,scope.slug,text(scope.user.id),model,body)});
      }catch(e){const code=text(e instanceof Error?e.message:"");return c.json(errorBody(/^ARCHIVE_[A-Z_]+$/.test(code)?code:"ARCHIVE_PROOF_FAILED","Arşiv kanıtı doğrulanamadı. Dosyayı yeniden inceleyin; otomatik yayın yapılmadı."),409);}
    });
  }
  app.get("/api/desen/bridge/companies",async c=>{
    const scope=await std02Scope(c);
    if(!scope||!std02Permission(scope.user,"view"))return c.json(errorBody("DESEN_FORBIDDEN","Yetkili Desen oturumu gerekli."),403);
    c.header("Cache-Control","private, no-store");
    return c.json({ok:true,data:(await std02Companies(c,scope.slug)).map(row=>({companyId:text(row.id),companyName:text(row.name)}))});
  });
  app.post("/api/desen/bridge/model-card/resolve",async c=>{
    const body=await bodyOf(c),scope=await std02Scope(c,body);
    const fail=(code:string,http:400|403|404|409|503=409)=>c.json({ok:false,data:std02Result({requestId:body.requestId,companyId:body.companyId,errors:[{code}],status:http===503?"RETRYABLE":"REVIEW_REQUIRED"})},http);
    if(!scope||!std02Permission(scope.user,"view"))return fail("DESEN_FORBIDDEN",403);
    const requestId=text(body.requestId),companyId=text(body.companyId),modelName=text(body.modelName),requestedId=text(body.modelId),mode=upper(body.mode);
    if(!std02Id(requestId)||!companyId||companyId.length>160||modelName.length>160||requestedId&&!/^[A-Za-z0-9_-]{8,80}$/.test(requestedId)||!["LOOKUP","ENSURE"].includes(mode))return fail("INVALID_REQUEST",400);
    const company=(await std02Companies(c,scope.slug)).find(row=>text(row.id)===companyId);
    if(!company)return fail("CUSTOMER_NOT_FOUND",404);
    const rows=await c.env.DB.prepare("SELECT id,model_name,model_code,company_id,customer_id,status FROM model_records WHERE main_company_slug=? AND deleted_at IS NULL").bind(scope.slug).all<Row>();
    const match=std02Match(rows.results||[],companyId,modelName,requestedId);
    if(match.error)return fail(match.error);
    let id=text(match.row?.id);
    if(!id){
      if(mode==="LOOKUP")return fail("MODEL_NOT_FOUND",404);
      if(!std02Permission(scope.user,"create"))return fail("MODEL_CREATE_FORBIDDEN",403);
      try{
        const resolved=await ensureCanonicalModel(c,scope.slug,{modelName,modelCode:text(body.modelCode||modelName).slice(0,160),companyId,companyName:text(company.name),sourceModule:"DESEN_STD02"});
        id=resolved.id;
      }catch{return fail("MODEL_IDENTITY_REVIEW");}
    }
    const actual=await std02ModelRead(c,scope.slug,id);
    if(!actual||text(actual.company_id||actual.customer_id)!==companyId)return fail("MODEL_READBACK_FAILED",503);
    const data=std02Result({requestId,companyId,companyName:company.name,modelId:actual.id,modelName:actual.model_name,status:"MODEL_VERIFIED"});
    if(!data.qrUrl)return fail("MODEL_ID_INVALID");
    c.header("Cache-Control","private, no-store");
    return c.json({ok:true,data});
  });
  app.post("/api/desen/bridge/model-card/:modelId/files",async c=>{
    const body=await bodyOf(c),scope=await std02Scope(c,body),modelId=text(c.req.param("modelId")),requestId=text(body.requestId);
    const fail=(code:string,http:400|403|404|409|503=409)=>c.json({ok:false,data:std02Result({requestId,errors:[{code}],status:http===503?"RETRYABLE":"REVIEW_REQUIRED"})},http);
    if(!scope||!std02Permission(scope.user,"view")||!std02Permission(scope.user,"update"))return fail("DESEN_UPDATE_FORBIDDEN",403);
    if(!std02Id(requestId)||!/^[A-Za-z0-9_-]{8,80}$/.test(modelId)||text(body.modelId)!==modelId)return fail("INVALID_REQUEST",400);
    const model=await std02ModelRead(c,scope.slug,modelId);
    if(!model||text(model.company_id||model.customer_id)!==text(body.companyId))return fail("MODEL_ID_CONFLICT");
    try{
      const proof=await indexStd02DriveFile(c,scope.slug,{...body,modelId});
      const imageReady=proof.relationType==="MODEL_IMAGE"&&proof.role==="MODEL_IMAGE";
      // Persisted file priority is the recovery path if immediate AI is interrupted.
      // A separate chat or client button is never required to start the analysis.
      if(imageReady){
        const analysisTask=runFreshDesignAiForModel(c,scope.slug,modelId).catch(()=>{console.warn("STD02_IMMEDIATE_AI_FAILED");});
        try{c.executionCtx.waitUntil(analysisTask);}catch{await analysisTask;}
      }
      const data=std02Result({requestId,companyId:model.company_id||model.customer_id,companyName:model.customer_name,modelId,modelName:model.model_name,
        modelFolderId:proof.modelFolderId,imageFileId:imageReady?proof.providerFileId:null,imageIndexStatus:imageReady?"INDEX_RELATION_VERIFIED":proof.role==="REVISION_IMAGE"?"REVISION_REVIEW":"PENDING",
        status:proof.role==="REVISION_IMAGE"?"REVIEW_REQUIRED":"FILE_VERIFIED",files:[proof],errors:proof.role==="REVISION_IMAGE"?[{code:"PRIMARY_IMAGE_REVIEW"}]:[]});
      c.header("Cache-Control","private, no-store");return c.json({ok:proof.role!=="REVISION_IMAGE",data});
    }catch(e:any){
      const code=text(e?.code||e?.message);
      const safe=/^[A-Z0-9_]{3,80}$/.test(code)?code:"FILE_INDEX_UNVERIFIED";
      return fail(safe,["FILE_HUB_BUSY","MODEL_SYNC_CONFLICT","FILE_RELATION_READBACK_FAILED","MODEL_FILE_WRITE_UNVERIFIED","MODEL_IMAGE_READBACK_FAILED","FILE_INDEX_UNVERIFIED"].includes(safe)?503:409);
    }
  });
  app.get("/api/desen/bridge/model-card/:modelId",async c=>{
    const scope=await std02Scope(c);
    const requestId=text(c.req.query("requestId")),id=text(c.req.param("modelId"));
    if(!scope||!std02Permission(scope.user,"view"))return c.json(errorBody("DESEN_FORBIDDEN","Yetkili Desen oturumu gerekli."),403);
    if(!std02Id(requestId)||!/^[A-Za-z0-9_-]{8,80}$/.test(id))return c.json(errorBody("INVALID_REQUEST","İşlem veya model kimliği geçersiz."),400);
    const row=await std02ModelRead(c,scope.slug,id);
    if(!row)return c.json({ok:false,data:std02Result({requestId,status:"REVIEW_REQUIRED",errors:[{code:"MODEL_NOT_FOUND"}]})},404);
    const files=await c.env.DB.prepare("SELECT a.id asset_id,a.file_name,a.status,a.sha256,l.provider_file_id,l.storage_connection_id,l.relative_path,r.relation_type,r.metadata relation_metadata FROM file_hub_relations r JOIN file_hub_assets a ON a.id=r.file_asset_id AND a.main_company_slug=r.main_company_slug JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1 WHERE r.main_company_slug=? AND r.entity_type='MODEL' AND r.entity_id=? AND a.status='AVAILABLE' ORDER BY r.relation_type,a.updated_at DESC LIMIT 101").bind(scope.slug,id).all<Row>();
    const found=files.results||[];
    const expected=text(c.req.query("imageFileId"));
    const exact=expected?found.filter(f=>text(f.provider_file_id)===expected&&f.relation_type==="MODEL_IMAGE"):[];
    const verified=exact.length===1&&found.length<=100&&text(row.image_url)==="/api/file-hub/files/"+encodeURIComponent(text(exact[0].asset_id))+"/preview";
    // File publication proof remains separate from model identity and index status.
    const folderIds=[...new Set(found.map(f=>text(objectOf(f.relation_metadata).modelFolderId)).filter(Boolean))];
    const data=std02Result({requestId,companyId:row.company_id||row.customer_id,companyName:row.customer_name,modelId:id,modelName:row.model_name,
      modelFolderId:folderIds.length===1?folderIds[0]:null,imageFileId:verified?expected:null,imageIndexStatus:verified?"INDEX_RELATION_VERIFIED":"PENDING",status:verified?"INDEX_RELATION_VERIFIED":"MODEL_VERIFIED",
      files:found.slice(0,100),errors:found.length>100?[{code:"FILE_RESULT_TRUNCATED"}]:expected&&!verified?[{code:"IMAGE_RELATION_NOT_VERIFIED"}]:[]});
    c.header("Cache-Control","private, no-store");return c.json({ok:true,data});
  });
}

export function registerDesenBridgeRoutes(app: Hono<AppEnv>) {
  registerStd02BridgeRoutes(app);
  app.get("/api/desen/bridge/status", async (c) => {
    const data = await bridgeStatuses(c, slugOf(c));
    return c.json({ ok: true, success: true, data });
  });

  app.post("/api/desen/bridge/heartbeat", async (c) => {
    const user = await requireUser(c);
    if (!user) return c.json(errorBody("UNAUTHORIZED", "Desen köprüsü için yetkili oturum gerekli."), 401);
    const body = await bodyOf(c);
    const slug = slugOf(c, body);
    const deviceName = text(body.deviceName || "windows");
    const data = await saveBridgeStatus(c, slug, deviceName, {
      rootName: text(body.rootName),
      version: text(body.version || "2.0"),
      startedAt: text(body.startedAt),
      lastSyncAt: text(body.lastSyncAt),
      lastModelName: text(body.lastModelName),
      lastModelId: text(body.lastModelId),
      userId: text(user.id),
      username: text(user.username),
    });
    return c.json({ ok: true, success: true, data });
  });

  app.post("/api/desen/bridge/ingest", async (c) => {
    const user = await requireUser(c);
    if (!user) return c.json(errorBody("UNAUTHORIZED", "Desen köprüsü için yetkili oturum gerekli."), 401);

    const form = (await c.req.parseBody({ all: true })) as Record<string, any>;
    const slug = text(form.mainCompanySlug || form.mainCompanyId || "mecit-hakan");
    const modelName = text(form.modelName);
    const preview = formFile(form, "preview");
    const thumbnail = formFile(form, "thumbnail");
    const sourceSha256 = text(form.sourceSha256).toLowerCase();
    const sourceOriginalName = text(form.sourceOriginalName);
    const sourceRelativePath = text(form.sourceRelativePath);
    const sourceLocalSize = num(form.sourceLocalSize);
    const sourceModifiedAt = text(form.sourceModifiedAt);
    const printAreaCode = upper(form.printAreaCode || "FRONT") || "FRONT";
    const printAreaName = text(form.printAreaName || areaName(printAreaCode));

    if (!modelName) return c.json(errorBody("MODEL_NAME_REQUIRED", "Dosya adından model adı çıkarılamadı."), 400);
    if (!preview || !thumbnail) {
      return c.json(errorBody("WEB_IMAGES_REQUIRED", "Preview ve thumbnail WebP dosyaları zorunludur."), 400);
    }
    if (preview.type !== "image/webp" || thumbnail.type !== "image/webp") {
      return c.json(errorBody("WEBP_REQUIRED", "Canlı depoya yalnız WebP preview ve thumbnail kabul edilir."), 415);
    }
    if (preview.size > PREVIEW_MAX_BYTES || thumbnail.size > THUMB_MAX_BYTES) {
      return c.json(
        errorBody("WEB_IMAGE_TOO_LARGE", "Canlı desen görselleri boyut sınırını aşıyor.", {
          previewMaxBytes: PREVIEW_MAX_BYTES,
          thumbnailMaxBytes: THUMB_MAX_BYTES,
        }),
        413,
      );
    }

    const rows = await modelRows(c, slug);
    let current = rows.find(
      (row) => normalize(row.modelName || row.modelCode) === normalize(modelName) && upper(row.status) !== "ARCHIVE",
    );
    const created = !current;
    if (!current) {
      current = {
        id: crypto.randomUUID(),
        modelName,
        modelCode: modelName,
        companyId: "",
        companyName: "",
        status: "NEW_ARRIVAL",
        sourceType: "UXP_FOLDER_BRIDGE",
        operations: [],
        files: [],
        metadata: {},
        createdAt: nowIso(),
      };
    }

    const files = Array.isArray(current.files) ? current.files : [];
    const duplicate = sourceSha256
      ? files.find((row: Row) => text(row.sourceSha256).toLowerCase() === sourceSha256)
      : null;
    if (duplicate) {
      const status = await saveBridgeStatus(c, slug, text(c.req.header("X-KYERP-Device") || "windows"), {
        version: "2.0",
        lastSyncAt: nowIso(),
        lastModelName: current.modelName,
        lastModelId: current.id,
        username: text(user.username),
      });
      return c.json({
        ok: true,
        success: true,
        data: {
          duplicate: true,
          created: false,
          modelId: current.id,
          modelName: current.modelName,
          fileId: duplicate.id,
          bridge: status,
        },
      });
    }

    const fileId = crypto.randomUUID();
    const rootKey = `desen/models/${slug}/${current.id}/live`;
    const previewKey = `${rootKey}/${fileId}.webp`;
    const thumbKey = `${rootKey}/${fileId}-thumb.webp`;
    const metadata = {
      modelId: text(current.id),
      modelName: safeName(modelName),
      printAreaCode,
      source: "UXP_FOLDER_BRIDGE",
      sourceOriginalName: safeName(sourceOriginalName),
      sourceSha256: sourceSha256.slice(0, 64),
      uploadedAt: nowIso(),
    };

    await c.env.FILES.put(previewKey, preview.stream(), {
      httpMetadata: { contentType: "image/webp" },
      customMetadata: metadata,
    });
    try {
      await c.env.FILES.put(thumbKey, thumbnail.stream(), {
        httpMetadata: { contentType: "image/webp" },
        customMetadata: { ...metadata, variant: "thumbnail" },
      });
    } catch (error) {
      await c.env.FILES.delete(previewKey).catch(() => {});
      throw error;
    }

    const newFile: Row = {
      id: fileId,
      fileName: `${safeName(modelName)}.webp`,
      storageKey: previewKey,
      thumbnailStorageKey: thumbKey,
      thumbnailUrl: `/api/desen/bridge/files/${encodeURIComponent(fileId)}/thumb`,
      role: "MODEL_IMAGE",
      printAreaCode,
      contentType: "image/webp",
      size: preview.size,
      thumbnailSize: thumbnail.size,
      bridgeManaged: true,
      sourceSha256,
      sourceOriginalName,
      sourceRelativePath,
      sourceLocalSize,
      sourceModifiedAt,
      uploadedBy: text(user.username),
      createdAt: nowIso(),
    };

    const revised = files.map((row: Row) =>
      text(row.printAreaCode || "FRONT") === printAreaCode && text(row.role) === "MODEL_IMAGE"
        ? { ...row, role: "REVISION_IMAGE" }
        : row,
    );
    const areaRevisions = revised
      .filter(
        (row: Row) =>
          row.bridgeManaged === true &&
          text(row.printAreaCode || "FRONT") === printAreaCode &&
          text(row.role) === "REVISION_IMAGE",
      )
      .sort((a: Row, b: Row) => text(b.createdAt).localeCompare(text(a.createdAt)));
    const keepRevisionIds = new Set(areaRevisions.slice(0, 2).map((row: Row) => text(row.id)));
    const dropped = revised.filter(
      (row: Row) =>
        row.bridgeManaged === true &&
        text(row.printAreaCode || "FRONT") === printAreaCode &&
        text(row.role) === "REVISION_IMAGE" &&
        !keepRevisionIds.has(text(row.id)),
    );
    const retained = revised.filter((row: Row) => !dropped.includes(row));

    const operations = Array.isArray(current.operations) ? [...current.operations] : [];
    if (!operations.some((row: Row) => text(row.printAreaCode) === printAreaCode)) {
      operations.push(buildOperation(printAreaCode, printAreaName, operations.length + 1));
    }

    const saved = await saveModel(c, slug, {
      ...current,
      id: current.id,
      modelName: text(current.modelName || modelName),
      modelCode: text(current.modelCode || modelName),
      status: text(current.status || "NEW_ARRIVAL"),
      sourceType: text(current.sourceType || "UXP_FOLDER_BRIDGE"),
      operations,
      files: [newFile, ...retained],
      metadata: {
        ...objectOf(current.metadata),
        bridge: {
          enabled: true,
          lastSourceOriginalName: sourceOriginalName,
          lastSourceRelativePath: sourceRelativePath,
          lastSourceSha256: sourceSha256,
          lastSyncAt: nowIso(),
          liveStoragePolicy: "WEBP_PREVIEW_THUMB_ONLY",
          previewMaxPx: 1600,
          thumbnailMaxPx: 420,
          retainedRevisionsPerArea: 2,
        },
      },
    });

    try {
      // Same tenant-scoped, revision-aware metadata-only update as the web workflow.
      await analyzeAndSave(c, saved, slug);
    } catch (error) {
      console.error("DESEN_AUTO_AI_FAILED", error);
    }

    await Promise.all(dropped.map((row: Row) => deleteR2File(c, row)));
    const status = await saveBridgeStatus(c, slug, text(c.req.header("X-KYERP-Device") || "windows"), {
      version: "2.0",
      lastSyncAt: nowIso(),
      lastModelName: saved.modelName,
      lastModelId: saved.id,
      username: text(user.username),
    });

    return c.json(
      {
        ok: true,
        success: true,
        data: {
          duplicate: false,
          created,
          modelId: saved.id,
          modelName: saved.modelName,
          fileId,
          previewBytes: preview.size,
          thumbnailBytes: thumbnail.size,
          removedOldRevisionCount: dropped.length,
          bridge: status,
        },
      },
      created ? 201 : 200,
    );
  });

  app.get("/api/desen/bridge/files/:id/thumb", async (c) => {
    const slug = slugOf(c);
    const rows = await modelRows(c, slug);
    let file: Row | null = null;
    for (const model of rows) {
      file = (Array.isArray(model.files) ? model.files : []).find(
        (row: Row) => text(row.id) === c.req.param("id"),
      ) || null;
      if (file) break;
    }
    const key = text(file?.thumbnailStorageKey || file?.storageKey);
    if (!key) return c.json(errorBody("NOT_FOUND", "Desen küçük görseli bulunamadı."), 404);
    const object = await c.env.FILES.get(key);
    if (!object) return c.json(errorBody("NOT_FOUND", "R2 küçük görseli bulunamadı."), 404);
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("etag", object.httpEtag);
    headers.set("cache-control", "private, max-age=86400");
    return new Response(object.body, { headers });
  });
}

// @ts-nocheck
import {isDesignPreviewPath} from "./desen-drive-ready-preview.ts";
import {hasDtfImageSuffix,dtfImageNameCandidate} from "./desen-dtf-image-hint.ts";
import {isDesignCover,technicalPreviewName,selectDesignCover} from "./desen-cover-policy.ts";
import type { Context } from "hono";
import { ensureCanonicalModel, canonicalModelKey } from "./canonical-model-identity.ts";

type Bindings = Cloudflare.Env;
type Variables = { requestId: string };
type AppEnv = { Bindings: Bindings; Variables: Variables };
type Row = Record<string, any>;

const MODEL_SCOPE = "DESEN_WORKFLOW_MODEL";
const text = (v: unknown) => v == null ? "" : String(v).trim();
const upper = (v: unknown) => text(v).toLocaleUpperCase("tr-TR");
const now = () => new Date().toISOString();
const objectOf = (v: unknown): Row => {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as Row;
  try { const parsed = JSON.parse(text(v) || "{}"); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}; }
  catch { return {}; }
};
const normalize = canonicalModelKey;

/** Bir PSD/PDF kaynağının senkronu mevcut RGB model görselini boşaltamaz. */
export function preserveCanonicalImageUrl(...candidates: unknown[]): string | null {
  // Canonical alan boş kalsa da eski raw.imageUrl/mainImage geçerli olabilir.
  // Yalnız gerçek, dolu model kaydı URL'lerinden ilkini koru; yeni URL uydurma.
  return candidates.map(text).find(Boolean) || null;
}

// Model görseli ana firmada model kartı açar, müşteri firmasını JPEG adından
// tahmin etmez. Müşteri eşleşmesi yalnız mevcut canonical kart veya onaylı
// model/fatura/irsaliye ilişkisi üzerinden gelir.
async function defaultDesignCompany(_c: Context<AppEnv>, _slug: string) {
  return { companyId: "", companyName: "" };
}

// Desen JSON kaydı henüz yoksa mevcut imalat/model ana kartını tekrar oluşturma.
// Canonical lookup is tenant-scoped and uses the same normalization as model creation.
const canonicalRowsCache = new WeakMap<object,Map<string,Promise<Row[]>>>();
async function canonicalRows(c: Context<AppEnv>, slug: string) {
  let cache=canonicalRowsCache.get(c);
  if(!cache){cache=new Map();canonicalRowsCache.set(c,cache);}
  if(!cache.has(slug))cache.set(slug,(async()=>{
    const result=await c.env.DB.prepare(
      "SELECT id,model_name,model_code,company_id,customer_id,customer_name,status,raw,created_at,image_url FROM model_records WHERE main_company_slug=? AND deleted_at IS NULL"
    ).bind(slug).all<Row>();
    return result.results || [];
  })());
  return await cache.get(slug)!;
}
async function existingCanonicalModel(c: Context<AppEnv>, slug: string, modelName: string) {
  const key=normalize(modelName);
  const candidates=(await canonicalRows(c,slug)).filter((row:Row)=>
    key && (normalize(row.model_name)===key || normalize(row.model_code)===key));
  if(candidates.length>1 || candidates.some((row:Row)=>upper(row.status)==="ARCHIVE")) return {ambiguous:true};
  return candidates[0] || null;
}

async function upsertCanonicalModelRecord(c: Context<AppEnv>, slug: string, model: Row) {
  const info = await c.env.DB.prepare('PRAGMA table_info("model_records")').all<Row>();
  const columns = new Set((info.results || []).map((row: Row) => text(row.name)).filter(Boolean));
  if (!columns.has("id") || !columns.has("model_name")) return;

  const mainImage = selectDesignCover(model);
  // Kaynak PDF/AI/PSD ayrı senkron olduğunda workflow files içinde ana JPEG
  // bulunmayabilir. Bu, model_records üzerindeki mevcut görseli SİLME sebebi olamaz.
  const existing = await c.env.DB.prepare(
    "SELECT id,image_url,raw FROM model_records WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1",
  ).bind(text(model.id), slug).first<Row>();
  const existingRaw = objectOf(existing?.raw);
  const workflowRaw = objectOf(model.raw);
  const managedCover=existingRaw.model360CoverManaged===true;
  const canonicalImage = preserveCanonicalImageUrl(...(managedCover?[existing?.image_url]:[
    mainImage?.thumbnailUrl, mainImage?.previewUrl,
    existing?.image_url,
    existingRaw.imageUrl, existingRaw.thumbnailUrl,
    existingRaw.mainImage?.thumbnailUrl, existingRaw.mainImage?.previewUrl,
    workflowRaw.imageUrl, workflowRaw.thumbnailUrl,
    workflowRaw.mainImage?.thumbnailUrl, workflowRaw.mainImage?.previewUrl,
  ]));
  const raw = {
    ...objectOf(model.raw),
    ...existingRaw,
    workflowModelId:text(model.id),
    modelName:text(model.modelName),
    modelCode:text(model.modelCode || model.modelName),
    companyId:text(model.companyId),
    companyName:text(model.companyName),
    imageUrl:canonicalImage || "",
    ...(managedCover?{model360CoverManaged:true,model360ApprovedCoverId:text(existingRaw.model360ApprovedCoverId),mainImage:existingRaw.mainImage||null,thumbnailUrl:canonicalImage||""}:{}),
    sourceType:text(model.sourceType || "FILE_HUB"),
    workflowStatus:text(model.status || "NEW_ARRIVAL"),
    updatedAt:now(),
  };
  const payload: Row = {
    id:text(model.id),
    main_company_slug:slug,
    model_name:text(model.modelName),
    model_code:text(model.modelCode || model.modelName),
    company_id:text(model.companyId) || null,
    customer_id:text(model.companyId) || null,
    customer_name:text(model.companyName) || null,
    image_url:canonicalImage,
    status:text(model.status || "NEW_ARRIVAL"),
    raw:JSON.stringify(raw),
    created_at:text(model.createdAt || now()),
    updated_at:now(),
  };
  // The model identity/tenant/customer/status belongs to model_records, not a file scan.
  // ensureCanonicalModel has already created the row if needed; never recreate an orphan here.
  if (!existing?.id) throw new Error("MODEL_FILE_SYNC_IDENTITY_MISSING");
  const update = Object.entries(payload).filter(([key]) => columns.has(key) && ["image_url","raw"].includes(key));
  if (update.length) {
    await c.env.DB.prepare(`UPDATE model_records SET ${update.map(([key]) => key==="image_url"?"image_url=CASE WHEN json_extract(CASE WHEN json_valid(raw) THEN raw ELSE '{}' END,'$.model360CoverManaged')=1 THEN image_url ELSE ? END":"raw=CASE WHEN json_extract(CASE WHEN json_valid(raw) THEN raw ELSE '{}' END,'$.model360CoverManaged')=1 THEN json_set(?,'$.model360CoverManaged',1,'$.model360ApprovedCoverId',json_extract(raw,'$.model360ApprovedCoverId'),'$.mainImage',json_extract(raw,'$.mainImage'),'$.imageUrl',COALESCE(image_url,''),'$.thumbnailUrl',COALESCE(image_url,'')) ELSE ? END").join(",")} WHERE id=? AND main_company_slug=? AND deleted_at IS NULL`)
      .bind(...update.flatMap(([key,value])=>key==="raw"?[value,value]:[value]), payload.id, slug).run();
  }

}

// Bir senkron batch'inde aynı yüzlerce model kartını her dosyada tekrar okuma.
const modelRowsCache = new WeakMap<object,Map<string,Promise<Row[]>>>();
async function modelRows(c: Context<AppEnv>, slug: string) {
  let cache=modelRowsCache.get(c);
  if(!cache){cache=new Map();modelRowsCache.set(c,cache);}
  if(!cache.has(slug))cache.set(slug,(async()=>{
    const result = await c.env.DB.prepare(
      `SELECT id,file_name,data,created_at,updated_at
         FROM json_store
        WHERE scope=? AND main_company_slug=?
        ORDER BY updated_at DESC`,
    ).bind(MODEL_SCOPE, slug).all<Row>();
    return (result.results || []).map((row: Row) => ({ ...objectOf(row.data), storeId:row.id, fileName:row.file_name }));
  })());
  return await cache.get(slug)!;
}

async function saveModel(c: Context<AppEnv>, slug: string, model: Row, expected?:{id:string;data:string}|null) {
  const ts = now();
  const payload = { ...model, id:text(model.id), createdAt:text(model.createdAt || ts), updatedAt:ts };
  const existing = await c.env.DB.prepare(
    `SELECT id,data FROM json_store WHERE scope=? AND file_name=? AND main_company_slug=? LIMIT 1`,
  ).bind(MODEL_SCOPE, payload.id, slug).first<Row>();
  if(expected!==undefined){
    if(expected===null && existing?.id || expected && (!existing || text(existing.id)!==expected.id || String(existing.data)!==expected.data))throw Error("MODEL_SYNC_CONFLICT");
    const result=expected
      ? await c.env.DB.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND file_name=? AND main_company_slug=? AND data=?").bind(JSON.stringify(payload),ts,expected.id,MODEL_SCOPE,payload.id,slug,expected.data).run()
      : await c.env.DB.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM json_store WHERE scope=? AND main_company_slug=? AND file_name=?)").bind(crypto.randomUUID(),MODEL_SCOPE,slug,payload.id,JSON.stringify(payload),ts,ts,MODEL_SCOPE,slug,payload.id).run();
    if(Number(result.meta?.changes||0)!==1)throw Error("MODEL_SYNC_CONFLICT");
  }else if (existing?.id) {
    await c.env.DB.prepare(`UPDATE json_store SET data=?,updated_at=? WHERE id=?`).bind(JSON.stringify(payload),ts,existing.id).run();
  } else {
    await c.env.DB.prepare(`INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),MODEL_SCOPE,slug,payload.id,JSON.stringify(payload),ts,ts).run();
  }
  // Başarılı upsert sonrası aynı request'teki snapshot da güncellenir.
  const cache=modelRowsCache.get(c)?.get(slug);
  if(cache){
    const rows=await cache;
    const i=rows.findIndex((row:Row)=>text(row.id)===payload.id);
    if(i>=0) rows[i]={...payload,storeId:rows[i].storeId,fileName:payload.id};
    else rows.unshift({...payload,storeId:existing?.id||"",fileName:payload.id});
  }
  return payload;
}

function roleFor(purposeCode: string, extension: string, isDtf = false) {
  if(purposeCode==="DTF_IMAGE")return "DTF_IMAGE";
  if(isDtf)return extension==="PDF" ? "RIP_PDF" : "DTF_SOURCE";
  if (purposeCode === "MODEL_IMAGE") return "MODEL_IMAGE";
  if (purposeCode === "PLACEMENT") return extension === "PDF" ? "PLACEMENT_PDF" : ["JPG","JPEG","PNG","WEBP"].includes(extension)?"PLACEMENT_IMAGE":"PLACEMENT_FILE";
  if (purposeCode === "RIP_PDF") return "RIP_PDF";
  if (purposeCode === "OUTGOING_DESIGN") return "OUTGOING_DESIGN";
  if (purposeCode === "MODEL_SOURCE" && ["PSD","PSB"].includes(extension)) return "SOURCE_PSD";
  if (purposeCode === "MODEL_SOURCE" && extension === "AI") return "SOURCE_AI";
  if (purposeCode === "MODEL_SOURCE") return "SOURCE_FILE";
  return purposeCode || "OTHER";
}

export async function syncFileHubDesignModel(c: Context<AppEnv>, input: Row) {
  const slug = text(input.slug), modelName = text(input.modelName), fileAssetId = text(input.fileAssetId);
  const purposeCode = upper(input.purposeCode), extension = upper(input.extension);
  if (!slug || !modelName || !fileAssetId) return null;
  // The generic cover sync cannot turn a DTF hint into an EMP cover or a second model.
  if(purposeCode==="MODEL_IMAGE"&&hasDtfImageSuffix(input.fileName))return null;
  if(purposeCode==="MODEL_IMAGE"&&(!["JPG","JPEG","PNG","WEBP"].includes(extension)||isDesignPreviewPath(input.relativePath)||technicalPreviewName(input.fileName)||technicalPreviewName(modelName)||/\.(?:psd|psb|tif|tiff)$/i.test(text(input.originalFileName||input.derivedFromFileName))))return null;

  const explicitId=text(input.canonicalModelId);
  const dtfImage=purposeCode==="DTF_IMAGE";
  if(dtfImage&&(!explicitId||input.isDtf!==true||!dtfImageNameCandidate(input.fileName)||!["JPG","JPEG"].includes(extension)||!text(input.companyId)||!(/^[a-f0-9]{64}$/i.test(text(input.sha256)))||!text(input.sourceModifiedAt)||text(input.mimeType).toLowerCase()!=="image/jpeg"))return null;
  let explicitSnapshot:{id:string;data:string}|null|undefined;
  let current:Row|null;
  let canonical:Row|null;
  if(explicitId){
    canonical=await c.env.DB.prepare("SELECT id,model_name,model_code,company_id,customer_id,customer_name,status,raw,created_at,image_url FROM model_records WHERE main_company_slug=? AND id=? AND deleted_at IS NULL LIMIT 1").bind(slug,explicitId).first<Row>();
    if(!canonical || !text(input.companyId) || text(canonical.company_id||canonical.customer_id)!==text(input.companyId) || upper(canonical.status)==="ARCHIVE")return null;
    const stored=await c.env.DB.prepare("SELECT id,data FROM json_store WHERE scope=? AND main_company_slug=? AND file_name=? LIMIT 2").bind(MODEL_SCOPE,slug,explicitId).all<Row>();
    const snapshots=stored.results||[];
    if(snapshots.length>1)throw Error("MODEL_WORKFLOW_DUPLICATE");
    explicitSnapshot=snapshots.length?{id:text(snapshots[0].id),data:String(snapshots[0].data)}:null;
    current=explicitSnapshot?{...objectOf(explicitSnapshot.data),id:explicitId}:null;
  }else{
    const rows = await modelRows(c, slug);
    const matching=rows.filter((row:Row)=>(normalize(row.modelName) === normalize(modelName) || normalize(row.modelCode) === normalize(modelName)) && upper(row.status)!=="ARCHIVE");
    if(matching.length>1)return null;
    current=matching[0]||null;
    canonical=await existingCanonicalModel(c,slug,modelName);
  }
  if(canonical?.ambiguous)return null;
  // Even a cached workflow hit must be checked against the authoritative record.
  if(current && (!canonical || text(current.id)!==text(canonical.id)))return null;
  if(current && canonical)current={...current,
    modelName:text(canonical.model_name),modelCode:text(canonical.model_code||canonical.model_name),
    companyId:text(canonical.company_id||canonical.customer_id),companyName:text(canonical.customer_name),
    status:text(canonical.status||current.status),
  };
  // Modeli otomatik AÇAN dosya yalnız görseldir. PSD/PDF/AI mevcut modele
  // bağlanabilir, ancak tek başına yeni ve eksik hayalet model üretmez.
  if (!current && !canonical && purposeCode !== "MODEL_IMAGE") return null;
  let created = false;
  if (!current) {
    const defaultCompany = await defaultDesignCompany(c, slug);
    // Görsel geldiğinde ilk model kartı aynı merkezi kimlik motorunda açılır.
    // Kaynak PDF/AI/PSD, tek başına model oluşturamaz.
    const identity = await ensureCanonicalModel(c, slug, {
      modelName: text(canonical?.model_name) || modelName,
      modelCode: text(canonical?.model_code) || modelName,
      companyId: text(canonical?.company_id || canonical?.customer_id) || defaultCompany.companyId,
      companyName: text(canonical?.customer_name) || defaultCompany.companyName,
      sourceModule: "FILE_HUB",
      requestedId: text(canonical?.id),
    });
    created = identity.created && !canonical;
    if(created)canonicalRowsCache.get(c)?.delete(slug);
    const oldRaw = objectOf(canonical?.raw);
    current = {
      ...oldRaw,
      id: identity.id,
      modelName:identity.modelName,
      modelCode:text(canonical?.model_code) || identity.modelName,
      companyId:identity.companyId || defaultCompany.companyId,
      companyName:text(canonical?.customer_name) || defaultCompany.companyName,
      status:text(canonical?.status) || (purposeCode === "MODEL_IMAGE" ? "NEW_ARRIVAL" : "MODEL_INFO_MISSING"),
      sourceType:text(oldRaw.sourceType) || "FILE_HUB",
      operations:Array.isArray(oldRaw.operations) && oldRaw.operations.length
        ? oldRaw.operations : [{
          id:crypto.randomUUID(), printAreaCode:"FRONT", printAreaName:"Ön", sequence:1,
          moldType:"UNDEFINED", placementStatus:"WAITING", dyehouseStatus:"WAITING",
          productionReady:false, channels:[], colorGroups:[],
        }],
      files:Array.isArray(oldRaw.files) ? oldRaw.files : [],
      metadata:objectOf(oldRaw.metadata),
      raw:oldRaw,
      createdAt:text(canonical?.created_at) || now(),
    };
  }

  const revisionRows=(await c.env.DB.prepare("SELECT metadata FROM file_hub_relations WHERE main_company_slug=? AND entity_type='MODEL' AND entity_id=? AND file_asset_id=?").bind(slug,text(current.id),fileAssetId).all<Row>()).results||[];
  if(revisionRows.some(row=>["DETACHED","HISTORY"].includes(text(objectOf(row.metadata).designRevision?.state))))return null;
  const previewUrl = `/api/file-hub/files/${encodeURIComponent(fileAssetId)}/preview`;
  let role = roleFor(purposeCode, extension, input.isDtf === true);
  let files = Array.isArray(current.files) ? [...current.files] : [];
  const oldIndex = files.findIndex((row: Row) => text(row.id) === fileAssetId || text(row.fileHubAssetId) === fileAssetId);
  // A re-scan of an old revision must not silently turn it into the main image.
  // New candidates remain revisions until explicitly chosen when a primary exists.
  if(role==="MODEL_IMAGE" && ((oldIndex>=0 && files[oldIndex].role==="REVISION_IMAGE") ||
    (oldIndex<0 && (files.some((row:Row)=>row.role==="MODEL_IMAGE") || (text(canonical?.image_url)&&text(canonical?.image_url)!==previewUrl))))) role="REVISION_IMAGE";
  if(role==="MODEL_IMAGE"&&objectOf(canonical?.raw).model360CoverManaged===true&&text(objectOf(canonical?.raw).model360ApprovedCoverId)!==fileAssetId)role="REVISION_IMAGE";
  if(dtfImage&&oldIndex>=0&&files[oldIndex].role!=="DTF_IMAGE")return null;
  const previous=oldIndex>=0?files[oldIndex]:{};
  const incomingModified=text(input.sourceModifiedAt),previousModified=text(previous.sourceModifiedAt);
  const sameVersion=!incomingModified||incomingModified===previousModified;
  const incomingHash=text(input.sha256),previousHash=text(previous.sourceSha256);
  // Metadata-only backfill cannot erase a verified fingerprint of the same revision.
  const sourceHash=sameVersion&&/^[0-9a-f]{64}$/i.test(previousHash)&&!(/^[0-9a-f]{64}$/i.test(incomingHash))?previousHash:incomingHash||(sameVersion?previousHash:"");
  const fileRow = {
    id:fileAssetId,
    fileHubAssetId:fileAssetId,
    fileName:text(input.fileName),
    role,
    printAreaCode:role==="MODEL_IMAGE" ? "FRONT" : "",
    contentType:text(input.mimeType),
    size:Number(input.sizeBytes || 0),
    sourceSha256:sourceHash,
    sourceModifiedAt:incomingModified||previousModified,
    // Prioritize actual Drive delta events, not a historical archive crawl.
    ...(role === "MODEL_IMAGE" && input.freshDriveDelta === true ? { autoAnalysisPriorityAt: now() } : {}),
    sourceRelativePath:text(input.relativePath),
    sourceProvider:upper(input.providerType),
    storageConnectionId:text(input.storageConnectionId),
    isDtf:input.isDtf===true,
    ...(dtfImage?{printTypeHint:"DTF",printTypeConfirmation:"REVIEW_REQUIRED",pantoneStatus:"REVIEW_REQUIRED"}:{}),
    previewStatus:["SOURCE_PSD","DTF_SOURCE","OUTGOING_DESIGN"].includes(role) ? "NOT_GENERATED" : "PENDING",
    bridgeManaged:false,
    fileHubManaged:true,
    previewUrl: ["MODEL_IMAGE","REVISION_IMAGE","DTF_IMAGE","PLACEMENT_PDF","PLACEMENT_IMAGE","RIP_PDF"].includes(role) || ["PSD","PSB","AI","PDF","TIF","TIFF"].includes(extension) ? previewUrl : "",
    thumbnailUrl: ["MODEL_IMAGE","REVISION_IMAGE","DTF_IMAGE"].includes(role) ? previewUrl : "",
    createdAt:text(previous.createdAt||input.createdAt||now()),
    firstLinkedAt:text(previous.firstLinkedAt||previous.createdAt||now()),
    updatedAt:now(),
  };
  if (oldIndex >= 0) files[oldIndex] = { ...files[oldIndex], ...fileRow };
  else {
    files.unshift(fileRow);
  }

  const saved = await saveModel(c, slug, {
    ...current,
    modelName:text(current.modelName || modelName),
    modelCode:text(current.modelCode || modelName),
    sourceType:text(current.sourceType || "FILE_HUB"),
    status: role === "MODEL_IMAGE" && upper(current.status) === "MODEL_INFO_MISSING" ? "NEW_ARRIVAL" : text(current.status || "NEW_ARRIVAL"),
    files,
    metadata:{
      ...objectOf(current.metadata),
      fileHub:{
        enabled:true,
        lastFileAssetId:fileAssetId,
        lastPurposeCode:purposeCode,
        lastProvider:upper(input.providerType),
        lastRelativePath:text(input.relativePath),
        lastSyncAt:now(),
        physicalSourceIsProvider:true,
        r2Role:"PREVIEW_CACHE_ONLY",
      },
    },
  },explicitSnapshot);
  await upsertCanonicalModelRecord(c, slug, saved);
  return { created, modelId:saved.id, modelName:saved.modelName, role };
}

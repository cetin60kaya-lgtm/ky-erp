import type { Context } from "hono";
import { ensureCloudModelImagePreview } from "./file-hub-cloud-oauth";
import { normalizeFileHubFolder } from "./file-hub-cloud-model-binding";
import { checkCompanyAiAllowance, recordCompanyAiUsage } from "./company-billing-cloud";
import { getAuthenticatedUser } from "./auth-cloud";
import { DESIGN_VISION_MODEL, DESIGN_VISION_PROMPT, parseDesignVisionAnswer, designVisionSearchText, designImageDataUri, designPantoneCodes } from "./desen-vision-index.ts";

type Bindings = Cloudflare.Env;
type Variables = { requestId: string };
type AppEnv = { Bindings: Bindings; Variables: Variables };
type Row = Record<string, any>;

const ANALYSIS_VERSION = 5;
const ANALYSIS_MODE = "CLOUDFLARE_AI_VISION_OCR";
const MAX_DESCRIPTION = 7000;

const text = (value: unknown) =>
  value === undefined || value === null ? "" : String(value).trim();
const nowIso = () => new Date().toISOString();

function uniq(values: string[], limit = 80) {
  const seen = new Set<string>();
  const rows: string[] = [];
  for (const value of values) {
    const item = text(value).replace(/\s+/g, " ");
    if (!item) continue;
    const key = item.toLocaleUpperCase("tr-TR");
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(item);
    if (rows.length >= limit) break;
  }
  return rows;
}

function normalizeForSearch(value: unknown) {
  return text(value)
    .toLocaleLowerCase("tr-TR")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}#-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function modelText(model: Row) {
  const operationText = (Array.isArray(model.operations) ? model.operations : [])
    .flatMap((operation: Row) => [
      operation.printAreaName,
      ...(Array.isArray(operation.channels) ? operation.channels : []).flatMap((channel: Row) => [
        channel.rawName,
        channel.normalizedName,
        channel.colorCode,
        channel.groupKey,
      ]),
    ])
    .filter(Boolean)
    .join(" ");
  return [
    model.modelName,
    model.modelCode,
    model.designName,
    model.groundColor,
    model.companyName,
    model.notes,
    operationText,
  ]
    .filter(Boolean)
    .join(" ");
}

function pickAsset(model: Row): Row | null {
  const files = Array.isArray(model.files) ? model.files : [];
  // Only the explicitly designated primary RGB image. Never use a revision,
  // PSD, PDF, channel image or placement file as the primary design.
  const asset=files.find((row:Row)=>row.role==="MODEL_IMAGE") ||
    (model.mainImage?.role==="MODEL_IMAGE" ? model.mainImage : null);
  if(!asset||!/^(image\/(jpeg|png|webp))$/i.test(text(asset.contentType)) && !/\.(jpe?g|png|webp)$/i.test(text(asset.fileName)))return null;
  return asset;
}

export function designAnalysisFingerprint(model:Row) {
  const asset=pickAsset(model);
  if(!asset || !text(asset.fileHubAssetId||asset.id||asset.storageKey))return "";
  return [text(asset.fileHubAssetId||asset.id||asset.storageKey),text(asset.sourceSha256||asset.fileHash||asset.sourceModifiedAt||asset.storageKey)].join(":");
}

async function cloudPreviewKey(c:Context<AppEnv>,slug:string,model:Row,asset:Row){
  const id=text(asset.fileHubAssetId);
  if(!slug||!id||!model.id)return "";
  const read=async()=>{
    const result=await c.env.DB.prepare(
      "SELECT a.preview_storage_key,l.relative_path,l.storage_connection_id,b.root_path FROM file_hub_assets a JOIN file_hub_relations r ON r.file_asset_id=a.id AND r.main_company_slug=a.main_company_slug JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1 JOIN file_hub_connections sc ON sc.id=l.storage_connection_id AND sc.main_company_slug=l.main_company_slug AND sc.is_active=1 JOIN file_hub_bindings b ON b.main_company_slug=sc.main_company_slug AND b.storage_connection_id=sc.id WHERE a.main_company_slug=? AND a.id=? AND a.status='AVAILABLE' AND a.extension IN ('JPG','JPEG','PNG','WEBP') AND r.entity_type='MODEL' AND r.entity_id=? AND r.relation_type='MODEL_IMAGE' AND sc.provider_type='GOOGLE_DRIVE' AND b.module_code='DESEN' AND b.purpose_code='MODEL_IMAGE' AND b.read_enabled=1 AND b.sync_enabled=1"
    ).bind(slug,id,text(model.id)).all<Row>();
    return (result.results||[]).find(row=>{
      const root=normalizeFileHubFolder(row.root_path),path=normalizeFileHubFolder(row.relative_path);
      return Boolean(root)&&path.startsWith(root+"/");
    });
  };
  const row=await read();
  if(!row)return "";
  if(row.preview_storage_key)return text(row.preview_storage_key);
  if(!await ensureCloudModelImagePreview(c,slug,id,text(row.storage_connection_id)))return "";
  return text((await read())?.preview_storage_key);
}

function extFromType(contentType: string) {
  if (/webp/i.test(contentType)) return ".webp";
  if (/png/i.test(contentType)) return ".png";
  if (/jpe?g/i.test(contentType)) return ".jpg";
  if (/pdf/i.test(contentType)) return ".pdf";
  return ".webp";
}

function pantones(source: string) {
  const values = source.match(/\b\d{2}-\d{4}(?:\s*(?:TCX|TPX|TPG|C|U))?\b/gi) || [];
  return uniq(values.map((value) => value.toLocaleUpperCase("tr-TR")), 50);
}

function quotedText(source: string) {
  const result: string[] = [];
  const rx = /["“”'‘’]([^"“”'‘’\r\n]{2,160})["“”'‘’]/g;
  for (const match of source.matchAll(rx)) result.push(match[1]);
  const uppercase = source.match(/\b[A-ZÇĞİÖŞÜ0-9][A-ZÇĞİÖŞÜ0-9 '&!?.-]{3,60}\b/g) || [];
  return uniq([...result, ...uppercase], 30);
}

function matchLexicon(source: string, entries: Array<[string, RegExp]>, limit = 30) {
  return uniq(entries.filter(([, rx]) => rx.test(source)).map(([label]) => label), limit);
}

const CHARACTER_LEXICON: Array<[string, RegExp]> = [
  ["Garfield", /\bgarfield\b/i],
  ["Mickey Mouse", /\bmickey\b/i],
  ["Minnie Mouse", /\bminnie\b/i],
  ["Hello Kitty", /\bhello\s+kitty\b/i],
  ["Stitch", /\bstitch\b/i],
  ["Snoopy", /\bsnoopy\b/i],
  ["Winnie the Pooh", /\bwinnie|pooh\b/i],
  ["Tweety", /\btweety\b/i],
  ["Spider-Man", /\bspider[- ]?man\b/i],
  ["Batman", /\bbatman\b/i],
  ["Superman", /\bsuperman\b/i],
  ["Marvel", /\bmarvel\b/i],
  ["Sonic", /\bsonic\b/i],
  ["Barbie", /\bbarbie\b/i],
  ["Tom ve Jerry", /\btom\s+(?:and|ve|&)\s+jerry\b/i],
  ["Looney Tunes", /\blooney\s+tunes\b/i],
  ["Disney", /\bdisney\b/i],
];

const THEME_LEXICON: Array<[string, RegExp]> = [
  ["kedi", /\bkedi\b/i], ["köpek", /\bköpek\b/i], ["ayı", /\bayı\b/i],
  ["tavşan", /\btavşan\b/i], ["fare", /\bfare\b/i], ["kuş", /\bkuş\b/i],
  ["çiçek", /\bçiçek\b/i], ["meyve", /\bmeyve\b/i], ["çilek", /\bçilek\b/i],
  ["kelebek", /\bkelebek\b/i], ["yıldız", /\byıldız\b/i], ["kalp", /\bkalp\b/i],
  ["gökkuşağı", /\bgökkuşağı\b/i], ["bulut", /\bbulut\b/i], ["araba", /\baraba\b/i],
  ["spor", /\bspor\b/i], ["futbol", /\bfutbol\b/i], ["basketbol", /\bbasketbol\b/i],
  ["tipografi", /\btipografi|yazı tasarımı\b/i], ["çizgi film", /\bçizgi film|karikatür\b/i],
  ["çocuk", /\bçocuk\b/i], ["retro", /\bretro\b/i], ["vintage", /\bvintage\b/i],
  ["şehir", /\bşehir\b/i], ["Los Angeles", /\blos\s+angeles\b/i],
];

const SHAPE_LEXICON: Array<[string, RegExp]> = [
  ["kalp", /\bkalp\b/i], ["yıldız", /\byıldız\b/i], ["daire", /\bdaire\b/i],
  ["kare", /\bkare\b/i], ["üçgen", /\büçgen\b/i], ["çiçek", /\bçiçek\b/i],
  ["bulut", /\bbulut\b/i], ["gökkuşağı", /\bgökkuşağı\b/i],
];

const COLOR_LEXICON: Array<[string, RegExp]> = [
  ["beyaz", /\bbeyaz\b/i], ["siyah", /\bsiyah\b/i], ["kırmızı", /\bkırmızı\b/i],
  ["pembe", /\bpembe\b/i], ["mavi", /\bmavi\b/i], ["lacivert", /\blacivert\b/i],
  ["yeşil", /\byeşil\b/i], ["sarı", /\bsarı\b/i], ["turuncu", /\bturuncu\b/i],
  ["mor", /\bmor\b/i], ["kahverengi", /\bkahverengi\b/i], ["bej", /\bbej\b/i],
  ["ekru", /\bekru\b/i], ["gri", /\bgri\b/i], ["bordo", /\bbordo\b/i],
];

const STOP_WORDS = new Set(
  "bir bu şu ve veya ile için gibi olan olarak görsel görselde desen tasarım üzerinde altında üstünde yanında yer alıyor yer alan vardır bulunuyor bulunan renk renkli zemin arka plan ön arka model baskı figür resim görüntü ayrıca daha çok çoklu çeşitli bazı şekilde şeklinde the and with from image design print".split(" "),
);

function keywords(source: string) {
  const tokens = normalizeForSearch(source)
    .split(" ")
    .map((item) => item.trim())
    .filter((item) => item.length >= 3 && !STOP_WORDS.has(item) && !/^\d+$/.test(item));
  return uniq(tokens, 70);
}

function metadataFallback(model: Row, reason = "") {
  const base = modelText(model);
  const codes = pantones(base);
  return {
    pantoneCodes: codes,
    characters: [],
    themes: [],
    shapes: [],
    colors: [],
    writtenText: [],
    keywords: keywords(base),
    description: text(model.notes),
    summary: text(model.notes),
    searchText: normalizeForSearch(`${base} ${codes.join(" ")}`),
    analyzedAt: nowIso(),
    ocrStatus: "NO_IMAGE",
    visionStatus: "NO_IMAGE",
    analysisMode: "METADATA_FALLBACK",
    analysisVersion: ANALYSIS_VERSION,
    provider: "KYERP",
    note: reason || "Analiz edilecek görsel bulunamadı.",
  };
}

export function needsAiAnalysis(model: Row) {
  const analysis = model?.metadata?.analysis || {};
  return Boolean(pickAsset(model)) && (analysis.analysisMode !== ANALYSIS_MODE || Number(analysis.analysisVersion || 0) < ANALYSIS_VERSION || analysis.visionStatus!=="COMPLETED" || analysis.sourceFingerprint!==designAnalysisFingerprint(model));
}

export async function analyzeDesignWithAi(c: Context<AppEnv>, model: Row, slug: string) {
  const asset = pickAsset(model);
  if (!asset) return metadataFallback(model);
  const fingerprint=designAnalysisFingerprint(model);
  const allowance=await checkCompanyAiAllowance(c.env.DB,slug);
  if(!allowance.allowed)return {...metadataFallback(model,"Firma AI kullanımına kapalı."),visionStatus:"FAILED",analysisMode:"AI_BLOCKED",sourceFingerprint:fingerprint};
  let storageKey=text(asset.storageKey);
  let sourceQuality="PRIMARY_RGB";
  if(asset.fileHubManaged===true || asset.fileHubAssetId){
    sourceQuality="DRIVE_PREVIEW";
    try{storageKey=await cloudPreviewKey(c,slug,model,asset);}catch{storageKey="";}
  }else if(!storageKey.startsWith("desen/models/"+slug+"/"+text(model.id)+"/")) {
    // Only the tenant and model bound R2 prefix is eligible. Legacy unscoped
    // files must be resolved by File Hub, not by a guessed storage key.
    storageKey="";
  }
  if(!storageKey)return {...metadataFallback(model,"Ana görsel önizlemesi henüz alınamadı."),visionStatus:"WAITING_PREVIEW",analysisMode:"PREVIEW_PENDING",sourceFingerprint:fingerprint};

  const ai = (c.env as any).AI;
  if (!ai?.run) {
    return {
      ...metadataFallback(model, "Cloudflare Workers AI binding bulunamadı."),
      ocrStatus: "FAILED",
      visionStatus: "FAILED",
      analysisMode: "AI_UNAVAILABLE",
    };
  }

  const object = await c.env.FILES.get(storageKey);
  if (!object) {
    return {
      ...metadataFallback(model, "R2 görseli bulunamadı."),
      ocrStatus: "FAILED",
      visionStatus: "FAILED",
      analysisMode: "R2_IMAGE_MISSING",
    };
  }

  try {
    if(object.size>10_000_000)throw Error("Görsel analiz boyut sınırını aşıyor.");
    const contentType = text(object.httpMetadata?.contentType || asset.contentType || "image/webp");
    if(!/^image\/(jpeg|png|webp)$/i.test(contentType))throw Error("RGB görsel formatı doğrulanamadı.");
    const buffer = await object.arrayBuffer();
    const result = await ai.run(DESIGN_VISION_MODEL, {
      task:"query", image:designImageDataUri(new Uint8Array(buffer),contentType),
      question:DESIGN_VISION_PROMPT, reasoning:false, temperature:0.05, top_p:0.1,max_tokens:7000
    },{gateway:{id:text((c.env as any).AI_GATEWAY_ID)||"default",skipCache:true,collectLog:false}});
    const answer=text(result?.answer||result?.response||result?.text);
    const actualTokens=Number(result?.usage?.total_tokens);
    if(Number.isFinite(actualTokens)&&actualTokens>0){
      try{const actor=c.req?await getAuthenticatedUser(c).catch(()=>null):null;await recordCompanyAiUsage(c.env.DB,{mainCompanySlug:slug,usage:{total_tokens:actualTokens},actorUserId:text((actor as Row|null)?.id),model:DESIGN_VISION_MODEL,note:"Desen ayrıntılı görsel OCR"});}catch{}
    }
    const vision=parseDesignVisionAnswer(answer);
    const description=vision.description;
    const combined=designVisionSearchText(vision)+"\n"+modelText(model);
    const codes=uniq([...vision.visiblePantones,...designPantoneCodes(modelText(model))],80);
    const characters=uniq([...vision.characters,...matchLexicon(vision.rawText,CHARACTER_LEXICON)]);
    const themes=uniq([...vision.motifs,...matchLexicon(designVisionSearchText(vision),THEME_LEXICON)]);
    const shapes=matchLexicon(designVisionSearchText(vision),SHAPE_LEXICON);
    const colors=uniq([...vision.colors,...matchLexicon(vision.colors.join(" "),COLOR_LEXICON)]);
    const visibleText=uniq(vision.rawText.split(/\r?\n/),80);
    const keyRows=keywords(combined);
    const searchText=normalizeForSearch([combined,codes.join(" "),characters.join(" "),themes.join(" "),shapes.join(" "),colors.join(" "),keyRows.join(" ")].join(" "));
    return {
      pantoneCodes: codes,
      visiblePantoneCodes: vision.visiblePantones,
      metadataPantoneCodes: designPantoneCodes(modelText(model)),
      rawOcrText: vision.rawText,
      motifs: vision.motifs,
      layout: vision.layout,
      techniques: vision.techniques,
      uncertainVisualDetails: vision.uncertain,
      extractorModel: DESIGN_VISION_MODEL,
      characters,
      themes,
      shapes,
      colors,
      writtenText: visibleText,
      keywords: keyRows,
      description,
      summary: description.slice(0, 900),
      searchText,
      analyzedAt: nowIso(),
      ocrStatus: "COMPLETED",
      visionStatus: "COMPLETED",
      analysisMode: ANALYSIS_MODE,
      analysisVersion: ANALYSIS_VERSION,
      provider: "CLOUDFLARE_WORKERS_AI",
      sourceFileId: text(asset.id),
      sourceFingerprint:fingerprint,
      sourceQuality,
      tokens: Number.isFinite(actualTokens)&&actualTokens>0?actualTokens:null,
      note: sourceQuality==="DRIVE_PREVIEW" ? "Drive önizlemesi analiz edildi; küçük yazılar, spot, Pantone ve kalıp ölçüsü kesin doğrulama değildir." : "RGB görsel OCR ve aranabilir desen indeksi; teknik üretim onayı değildir.",
    };
  } catch (error) {
    const fallback = metadataFallback(model, error instanceof Error ? error.message : "Görsel analizi başarısız.");
    return {
      ...fallback,
      ocrStatus: "FAILED",
      visionStatus: "FAILED",
      analysisMode: "AI_FAILED",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

// A staff search photo is transient; it is never written to File Hub or a model.
// Same OCR/vision provider, vocabulary and tenant AI allowance as design indexing.
export async function designPhotoSearchTerms(c: Context<AppEnv>,slug:string,jpegBase64:string) {
  if(!/^[A-Za-z0-9+/]+={0,2}$/.test(jpegBase64)||jpegBase64.length>88000)throw Error("PHOTO_INVALID");
  const bytes=Uint8Array.from(atob(jpegBase64),ch=>ch.charCodeAt(0));
  if(bytes.length<4||bytes.length>66000||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)throw Error("PHOTO_INVALID");
  const allowance=await checkCompanyAiAllowance(c.env.DB,slug);
  if(!allowance.allowed)throw Error("AI_BLOCKED");
  const ai=(c.env as any).AI;
  if(!ai?.toMarkdown)throw Error("AI_UNAVAILABLE");
  const converted=await ai.toMarkdown({name:"search.jpg",blob:new Blob([bytes],{type:"image/jpeg"})},{conversionOptions:{image:{descriptionLanguage:"tr"},output:{format:"text"}}});
  const item=Array.isArray(converted)?converted[0]:converted;
  if(!item||item.format==="error"||!text(item.data))throw Error("PHOTO_ANALYSIS_FAILED");
  try{const actor=await getAuthenticatedUser(c).catch(()=>null);await recordCompanyAiUsage(c.env.DB,{mainCompanySlug:slug,usage:{total_tokens:Number(item.tokens||0)},actorUserId:text((actor as Row|null)?.id),model:"CLOUDFLARE_AI_TO_MARKDOWN",note:"Desen fotoğrafla arama"});}catch{}
  const description=text(item.data).slice(0,MAX_DESCRIPTION);
  const distinctive=[...pantones(description),...matchLexicon(description,CHARACTER_LEXICON),...quotedText(description).filter(x=>x.length<=40),...matchLexicon(description,THEME_LEXICON),...matchLexicon(description,SHAPE_LEXICON)];
  return uniq([...distinctive,...keywords(description).filter(x=>x.length>=4).slice(0,8),...matchLexicon(description,COLOR_LEXICON)],12).map(x=>x.slice(0,60));
}

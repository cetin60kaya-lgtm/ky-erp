// @ts-nocheck
import {CLOUD_RGB_PREVIEW_SOURCE_SQL,cloudRgbPreviewSource,verifyCloudRgbPreview} from "./file-hub-preview-revision.ts";
import {smallPreviewExtensionAllowed,smallPreviewSizeAllowed} from "./file-hub-small-preview-policy.ts";
import {verifiedDesignImageSignature} from "./desen-source-health-core.ts";
import type { Hono } from "hono";
import { getAuthenticatedUser } from "./auth-cloud";
import { ensureCloudModelImagePreview, readFileHubAssetForMail, readVerifiedCloudDesignImage, readOrBuildDesenSmallImage } from "./file-hub-cloud-oauth";
import {parsePsdProof,psdMetadata,fullCanvasKey} from "./file-hub-psd-proof.ts";

type Bindings = Cloudflare.Env;
type Variables = { requestId: string };
type AppEnv = { Bindings: Bindings; Variables: Variables };
type Row = Record<string, any>;

const text = (v: unknown) => v == null ? "" : String(v).trim();
const upper = (v: unknown) => text(v).toLocaleUpperCase("tr-TR");
const slugOf = (c: any) => text(c.req.header("X-KYERP-Tenant-Slug") || c.req.query("mainCompanySlug") || c.req.query("mainCompanyId") || "mecit-hakan");
// Company owner is already tenant-checked by admin-storage-cloud middleware.
const owner = (role: unknown) => ["ADMIN", "SUPER_ADMIN", "COMPANY_ADMIN"].includes(upper(role));
function permission(user: Row, moduleKey: string) {
  return Array.isArray(user?.permissions)
    ? user.permissions.find((p: Row) => upper(p.moduleKey || p.module_key) === upper(moduleKey))
    : null;
}
function canView(user: Row, moduleKey: string) {
  const record = permission(user, moduleKey);
  return record?.canView === true || Number(record?.can_view || 0) === 1;
}
function moduleForEntity(entityType: unknown) {
  return ({
    MODEL: "DESEN",
    MODEL_TEAMMATE: "DESEN",
    OUTGOING_PACKAGE: "DESEN",
    PRODUCTION: "IMALAT",
    PRODUCTION_ORDER: "IMALAT",
    DYE_RECIPE: "BOYAHANE",
    DYE_BATCH: "BOYAHANE",
    LOT: "BOYAHANE",
    STOCK_ITEM: "BOYAHANE",
    DOCUMENT: "MUHASEBE",
    INVOICE: "MUHASEBE",
    DELIVERY_NOTE: "EBELGE",
    E_DOCUMENT: "EBELGE",
    CHEQUE: "MUHASEBE",
    PAYMENT: "MUHASEBE",
    BANK_TRANSACTION: "MUHASEBE",
    ACCOUNTING_ENTRY: "MUHASEBE",
    PERSONNEL: "IK",
    EMPLOYEE: "IK",
    PAYROLL: "IK",
    LEAVE_REQUEST: "IK",
    PDKS_ATTENDANCE: "PDKS",
    AUDIT: "DENETIM",
    AUDIT_REPORT: "DENETIM",
    QUALITY_REPORT: "DENETIM",
  } as Record<string, string>)[upper(entityType)] || "";
}

export function registerFileHubPreviewRoutes(app: Hono<AppEnv>) {
  // User-triggered full-canvas PSD conversion; heavy source never enters Worker memory.
  app.post("/api/file-hub/files/:id/preview/request", async (c) => {
    const user = await getAuthenticatedUser(c) as Row | null;
    if (!user) return c.json({ok:false,error:{code:"UNAUTHORIZED",message:"Oturum gerekli."}},401);
    const slug = slugOf(c), id = c.req.param("id");
    const asset = await c.env.DB.prepare(
      "SELECT id,extension,source_type,status,preview_status,preview_storage_key,metadata FROM file_hub_assets WHERE id=? AND main_company_slug=? LIMIT 1"
    ).bind(id,slug).first<Row>();
    if (!asset) return c.json({ok:false,error:{code:"NOT_FOUND",message:"Dosya bulunamadı."}},404);
    if (!owner(user.role)) {
      const relations = await c.env.DB.prepare(
        "SELECT entity_type FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=?"
      ).bind(slug,id).all<Row>();
      const modules = [...new Set((relations.results || []).map((row:Row) => moduleForEntity(row.entity_type)))];
      if (!modules.length || !modules.every((moduleKey) => moduleKey && canView(user,moduleKey))) {
        return c.json({ok:false,error:{code:"FORBIDDEN",message:"Bu dosyayı görme yetkiniz bulunmuyor."}},403);
      }
    }
    if (!["PSD","PSB"].includes(upper(asset.extension))) {
      return c.json({ok:false,error:{code:"PREVIEW_NOT_PSD",message:"Bu işlem yalnız PSD/PSB için geçerlidir."}},422);
    }
    if (upper(asset.status) !== "AVAILABLE") {
      return c.json({ok:false,error:{code:"SOURCE_UNAVAILABLE",message:"Kaynak dosya kullanılabilir değil."}},409);
    }
    const key = text(asset.preview_storage_key);
    const status = upper(asset.preview_status);
    // Small Google thumbnails are not full-canvas PSD previews.
    const meta=psdMetadata(asset.metadata),proof=parsePsdProof(meta.psdPreviewProof);
    const requireProof=c.req.query("verified")==="1";
    const verified=Boolean(proof&&proof.sourceSha256===meta.providerSha256&&key===fullCanvasKey(slug,id,proof));
    if (status === "READY" && key && !key.startsWith("file-hub/previews/cloud/")&&(!requireProof||verified)) {
      // Stale D1 cache pointers can outlive an R2 preview object; repair on demand.
      const existing = await c.env.FILES.head(key);
      if (existing) return c.json({ok:true,data:{status:"READY",previewUrl:"/api/file-hub/files/"+encodeURIComponent(id)+"/preview"}});
    }
    if (["PROCESSING","PENDING"].includes(status)) return c.json({ok:true,data:{status}},202);
    if (upper(asset.source_type) === "CLOUD_API") {
      const linked = await c.env.DB.prepare(
        "SELECT 1 ok FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? AND entity_type='MODEL' LIMIT 1"
      ).bind(slug,id).first<Row>();
      if (!linked) return c.json({ok:false,error:{code:"MODEL_RELATION_PENDING",message:"Önizleme için önce PSD ile model dosya bağlantısı indekslenmeli."}},409);
    }
    if (upper(asset.source_type) !== "CLOUD_API") {
      return c.json({ok:false,error:{code:"AGENT_SOURCE_REQUIRED",message:"Yerel dosya önizlemesi File Hub Agent üzerinden hazırlanmalıdır."}},409);
    }
    await c.env.DB.prepare(
      "UPDATE file_hub_assets SET preview_status='PENDING',preview_storage_key=NULL,metadata=json_set(json_remove(CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,'$.psdPreviewClaim','$.psdPreviewProof'),'$.psdStaffProofRequired',CASE WHEN ?=1 THEN 1 ELSE COALESCE(json_extract(CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,'$.psdStaffProofRequired'),0) END),updated_at=? WHERE id=? AND main_company_slug=? AND preview_status NOT IN ('PENDING','PROCESSING')"
    ).bind(requireProof?1:0,new Date().toISOString(),id,slug).run();
    return c.json({ok:true,data:{status:"PENDING"}},202);
  });

  app.get("/api/file-hub/files/:id/preview", async (c) => {
    const user = await getAuthenticatedUser(c) as Row | null;
    if (!user) return c.json({ ok:false, error:{ code:"UNAUTHORIZED", message:"Oturum gerekli." } }, 401);
    const slug = slugOf(c), id = c.req.param("id");
    const asset = await c.env.DB.prepare(
      `SELECT id,file_name,extension,mime_type,preview_status,preview_storage_key,status,source_type
         FROM file_hub_assets
        WHERE id=? AND main_company_slug=? LIMIT 1`,
    ).bind(id, slug).first<Row>();
    if (!asset) return c.json({ ok:false, error:{ code:"NOT_FOUND", message:"Dosya bulunamadı." } }, 404);

    if (!owner(user.role)) {
      const relations = await c.env.DB.prepare(
        `SELECT entity_type FROM file_hub_relations
          WHERE main_company_slug=? AND file_asset_id=?`,
      ).bind(slug, id).all<Row>();
      const relationRows = relations.results || [];
      const modules = [...new Set(relationRows.map((row: Row) => moduleForEntity(row.entity_type)))];
      // Bilinmeyen ilişki tipi bir açık erişim yolu olamaz. Bir dosya hem finans hem
      // özlük kaydına bağlıysa her iki modülün görüntüleme yetkisi de gerekli.
      if (!modules.length || !modules.every((moduleKey) => moduleKey && canView(user, moduleKey))) {
        return c.json({ ok:false, error:{ code:"FORBIDDEN", message:"Bu dosyanın önizlemesini görme yetkiniz bulunmuyor." } }, 403);
      }
    }

    // An original accounting XML/PDF is not a generated File Hub thumbnail.
    // This fast path uses the already-verified document relation and exactly
    // the same viewer permissions checked above. Never rewrite the archive.
    const ext = upper(asset.extension);
    const smallOnly=c.req.query("variant")==="small";
    if(smallOnly && (!smallPreviewExtensionAllowed(ext)||upper(asset.status)!=="AVAILABLE")){
      return c.json({ok:false,error:{code:"SMALL_PREVIEW_NOT_AVAILABLE",message:"Küçük görsel için doğrulanmış kaynak gerekli."}},404);
    }
    // ERP and the approved mobile viewer share the existing #842 cloud index.
    // Private DTF candidates may be cached but a cache hit never publishes them.
    // Existing R2 previews remain available for details and agent/local files.
    if(smallOnly&&upper(asset.source_type)==="CLOUD_API"){
      try{
        const small=await readOrBuildDesenSmallImage(c,slug,id);
        if(small)return new Response(small.bytes,{headers:{"content-type":small.mime,"cache-control":"private, no-store","x-content-type-options":"nosniff"}});
      }catch{/* never download an original or use an alternate cloud small index */}
      return c.json({ok:false,error:{code:"SMALL_PREVIEW_PENDING",message:"Küçük görsel henüz indekslenmedi."}},404);
    }
    if (["PDF","XML"].includes(ext)) {
      const originalLink = await c.env.DB.prepare(
        "SELECT 1 ok FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? AND entity_type='DOCUMENT' LIMIT 1"
      ).bind(slug,id).first<Row>();
      if (originalLink) {
        if (upper(asset.status) !== "AVAILABLE") {
          return c.json({ok:false,error:{code:"ORIGINAL_NOT_AVAILABLE",message:"Orijinal belge arşiv kaynağında kullanılamıyor."}},409);
        }
        const MAX_ORIGINAL = 25 * 1024 * 1024;
        try {
          let bytes: Uint8Array;
          const source = upper(asset.source_type);
          if ((source === "E_DOCUMENT_PROVIDER" || source === "ACCOUNTING_STAGING") &&
               text(asset.preview_storage_key) &&
               !text(asset.preview_storage_key).startsWith("file-hub/previews/cloud/")) {
            const object = await c.env.FILES.get(text(asset.preview_storage_key));
            if (!object) return c.json({ok:false,error:{code:"ORIGINAL_R2_MISSING",message:"Orijinal PDF/XML dosyası arşivde bulunamadı."}},404);
            if (Number(object.size || 0) > MAX_ORIGINAL) return c.json({ok:false,error:{code:"ORIGINAL_TOO_LARGE",message:"Orijinal belge 25 MB sınırını aşıyor."}},413);
            bytes = new Uint8Array(await object.arrayBuffer());
          } else {
            // CLOUD_API assets have no R2 original. Read their real Google/Graph
            // source using the existing tenant/OAuth-aware File Hub reader.
            const original = await readFileHubAssetForMail(c,slug,id,MAX_ORIGINAL);
            bytes = original.bytes;
          }
          if (!bytes.byteLength || bytes.byteLength > MAX_ORIGINAL) {
            return c.json({ok:false,error:{code:"ORIGINAL_INVALID_SIZE",message:"Orijinal belge boş veya çok büyük."}},422);
          }
          if (ext === "PDF") {
            const signature = new TextDecoder("latin1").decode(bytes.slice(0,1024));
            if (!signature.includes("%PDF-")) {
              return c.json({ok:false,error:{code:"ORIGINAL_NOT_PDF",message:"Arşivden geçerli PDF alınamadı; PDF yerine görsel önizleme gösterilmeyecek."}},422);
            }
          }
          const headers = new Headers();
          headers.set("content-type", ext === "PDF" ? "application/pdf" : "application/xml; charset=utf-8");
          headers.set("content-disposition", `${ext === "PDF" ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(text(asset.file_name) || (ext === "PDF" ? "fatura.pdf" : "fatura.xml"))}`);
          headers.set("cache-control","private, no-store");
          headers.set("x-content-type-options","nosniff");
          return new Response(bytes,{status:200,headers});
        } catch (error: any) {
          const status = [404,409,413].includes(Number(error?.status)) ? Number(error.status) : 502;
          const detail = status === 502 ? "Orijinal dosya Drive/İşNet arşivinden okunamadı; kaynağı kontrol edin." :
            text(error?.message) || "Orijinal belgeye erişilemiyor.";
          return c.json({ok:false,error:{code:text(error?.code)||"ORIGINAL_READ_FAILED",message:detail}},status);
        }
      }
    }
    let key = text(asset.preview_storage_key);
    let status = upper(asset.preview_status);
    let object = key && status==="READY" ? await c.env.FILES.get(key) : null;
    const cloudRgb=upper(asset.source_type)==="CLOUD_API"&&smallPreviewExtensionAllowed(ext);
    let verifiedRgbBytes:Uint8Array|null=null;
    const verifyRgb=async()=>{
      if(!cloudRgb)return true;
      verifiedRgbBytes=null;
      if(!object||object.size<=0||object.size>(smallOnly?160_000:2_000_000))return false;
      const row=await c.env.DB.prepare(CLOUD_RGB_PREVIEW_SOURCE_SQL).bind(slug,id).first<Row>();
      const source=cloudRgbPreviewSource(row);
      if(!source||row?.preview_storage_key!==key||row?.preview_status!=="READY")return false;
      const bytes=new Uint8Array(await object.arrayBuffer());
      if(!verifiedDesignImageSignature(bytes,text(object.httpMetadata?.contentType))||!(await verifyCloudRgbPreview(source,key,object.customMetadata,bytes)))return false;
      const current=await c.env.DB.prepare(CLOUD_RGB_PREVIEW_SOURCE_SQL).bind(slug,id).first<Row>();
      if(current?.preview_storage_key!==key||current?.preview_status!=="READY"||JSON.stringify(cloudRgbPreviewSource(current))!==JSON.stringify(source))return false;
      verifiedRgbBytes=bytes;
      return true;
    };
    if(object&&!(await verifyRgb()))object=null;
    if ((!key || status !== "READY" || !object) && upper(asset.source_type) === "CLOUD_API" &&
        ["JPG","JPEG","PNG","WEBP","AI","PDF","TIF","TIFF"].includes(upper(asset.extension))) {
      try {
        if (await ensureCloudModelImagePreview(c,slug,id)) {
          const ready = await c.env.DB.prepare(
            "SELECT preview_storage_key,preview_status FROM file_hub_assets WHERE id=? AND main_company_slug=?",
          ).bind(id,slug).first<Row>();
          key = text(ready?.preview_storage_key);
          status = upper(ready?.preview_status);
          object = key && status==="READY" ? await c.env.FILES.get(key) : null;
          if(object&&!(await verifyRgb()))object=null;
        }
      } catch {
        // Sağlayıcı önizlemesi geçici erişilemiyorsa ana model kaydı ve dosya ilişkisi korunur.
      }
    }
    if(smallOnly){
      if(!object||!smallPreviewSizeAllowed(object.size))return c.json({ok:false,error:{code:"SMALL_PREVIEW_PENDING",message:"Küçük görsel henüz hazır değil; orijinal yalnız detayda açılır."}},404);
      const mime=text(object.httpMetadata?.contentType).split(";")[0].toLowerCase();
      const bytes=verifiedRgbBytes||new Uint8Array(await object.arrayBuffer());
      if(!smallPreviewSizeAllowed(bytes.byteLength)||!verifiedDesignImageSignature(bytes,mime))return c.json({ok:false,error:{code:"SMALL_PREVIEW_INVALID",message:"Küçük görsel doğrulanamadı."}},404);
      return new Response(bytes,{headers:{"content-type":mime,"cache-control":"private, no-store","x-content-type-options":"nosniff","etag":object.httpEtag}});
    }
    if (!object && upper(asset.source_type)==="CLOUD_API" && ["JPG","JPEG","PNG","WEBP"].includes(ext)) {
      try {
        const original=await readVerifiedCloudDesignImage(c,slug,id);
        if(original)return new Response(original.bytes,{headers:{"content-type":original.mime,"cache-control":"private, no-store","x-content-type-options":"nosniff"}});
      } catch { /* bounded original read did not verify; never show a substituted picture */ }
    }
    if (!object) return c.json({ ok:false, error:{ code:status==="READY"?"PREVIEW_MISSING":"PREVIEW_NOT_READY", message:"Dosya kayıtlı; doğrulanmış görsel önizlemesi şu anda alınamadı." } }, 404);
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("etag", object.httpEtag);
    headers.set("cache-control", ["PSD","PSB"].includes(upper(asset.extension)) ? "private, no-store" : "private, max-age=3600");
    const type = headers.get("content-type") || text(asset.mime_type) || "application/octet-stream";
    headers.set("content-type", type);
    if (type === "application/pdf") headers.set("content-disposition", `inline; filename="${text(asset.file_name).replace(/\"/g, "")}"`);
    return new Response(verifiedRgbBytes||object.body, { headers });
  });
}

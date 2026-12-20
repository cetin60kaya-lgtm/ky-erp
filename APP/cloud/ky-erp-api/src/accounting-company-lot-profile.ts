import type {Context,Hono} from "hono";
import {operatorAccess} from "./e-belge-draft-routes.ts";
import {getEBelgeSupplierProfile} from "./e-belge-product-store.ts";
import {verifiedKozbeySupplier} from "./kozbey-xml-catalog-core.ts";
import {activeSupplierRole,readSupplierLotMode,SUPPLIER_LOT_SCOPE,supplierLotId,supplierLotName} from "./supplier-lot-preference.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,any>;
const path="/api/muhasebe/firma-profilleri/:id/lot-takibi";
const error=(code:string,message:string)=>({ok:false,error:{code,message}});
const text=(v:unknown)=>String(v??"").trim();
const uuid=(v:unknown)=>/^[0-9a-z_-]{1,160}$/i.test(text(v));
const readRow=(c:Context<Env>,slug:string,id:string)=>c.env.DB.prepare("SELECT id,company_type,type,is_active,tax_no,updated_at FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL").bind(slug,id).first<Row>();
const pref=(c:Context<Env>,slug:string,id:string)=>c.env.DB.prepare("SELECT data,updated_at FROM json_store WHERE id=? AND scope=? AND main_company_slug=? AND file_name=?").bind(supplierLotId(slug,id),SUPPLIER_LOT_SCOPE,slug,supplierLotName(id)).first<Row>();
function mode(old:Row|null){
 try{return readSupplierLotMode(JSON.parse(old?.data||"{}")?.mode)}catch{return "DEFAULT";}
}
async function view(c:Context<Env>,slug:string,row:Row){
 const [profile,stored]=await Promise.all([getEBelgeSupplierProfile(c,slug,row.id),pref(c,slug,row.id)]);
 const locked=verifiedKozbeySupplier(slug,row),explicit=mode(stored);
 return {companyId:row.id,preference:locked?"NO_TRACK":explicit,version:stored?.updated_at??null,overrideStored:explicit!=="DEFAULT",
  effective:locked?"NO_TRACK":explicit!=="DEFAULT"?explicit:profile.isChemicalSupplier&&profile.requireLot?"TRACK":"BY_PRODUCT",
  source:locked?"KOZBEY_FIXED":explicit!=="DEFAULT"?"COMPANY_CARD":profile.legacySupplierLotRule?"EXISTING_PROFILE":profile.inferredFromCompanyName?"INFERRED_CHEMICAL":"CURRENT_DEFAULT",locked};
}
export function registerAccountingCompanyLotProfile(app:Hono<Env>){
 app.get(path,async c=>{
  const gate=await operatorAccess(c,"GET");
  if(!gate)return c.json(error("LOT_PROFILE_FORBIDDEN","Firma kartı görüntüleme yetkisi gereklidir."),403);
  const id=c.req.param("id");
  if(!uuid(id))return c.json(error("LOT_PROFILE_NOT_FOUND","Tedarikçi firma kartı bulunamadı."),404);
  const row=await readRow(c,gate.tenant,id);
  if(!row||!activeSupplierRole(row))return c.json(error("LOT_PROFILE_NOT_FOUND","Aktif tedarikçi firma kartı bulunamadı."),404);
  c.header("Cache-Control","private, no-store");
  return c.json({ok:true,data:await view(c,gate.tenant,row)});
 });
 app.patch(path,async c=>{
  const b=await c.req.json<Row>().catch(()=>null);
  const gate=await operatorAccess(c,"PATCH",b||{});
  if(!gate)return c.json(error("LOT_PROFILE_FORBIDDEN","Firma kartı düzenleme yetkisi gereklidir."),403);
  if(!b||b.confirm!==true||!["DEFAULT","TRACK","NO_TRACK"].includes(b.preference)||!(b.expectedVersion===null||typeof b.expectedVersion==="string"))
   return c.json(error("LOT_PROFILE_CONFIRMATION","LOT tercihini seçin ve kaydetmeyi onaylayın."),400);
  const id=c.req.param("id"),slug=gate.tenant;
  const row=uuid(id)?await readRow(c,slug,id):null;
  if(!row||!activeSupplierRole(row))return c.json(error("LOT_PROFILE_NOT_FOUND","Aktif tedarikçi firma kartı bulunamadı."),404);
  if(verifiedKozbeySupplier(slug,row))return c.json(error("LOT_PROFILE_LOCKED","Kozbey için LOT kapalı kuralı korunur."),409);
  const old=await pref(c,slug,id);
  if((old?.updated_at??null)!==b.expectedVersion)return c.json(error("LOT_PROFILE_STALE","Tercih değişmiş; firma kartını yeniden açın."),409);
  const selected=readSupplierLotMode(b.preference);
  if(mode(old)===selected)return c.json({ok:true,data:await view(c,slug,row)});
  const ts=new Date(Math.max(Date.now(),(Date.parse(text(old?.updated_at))||0)+1)).toISOString(),key=supplierLotId(slug,id),name=supplierLotName(id);
  const result=await c.env.DB.prepare(`INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at)
   SELECT ?,?,?,?,?,?,?
   WHERE EXISTS(SELECT 1 FROM companies WHERE main_company_slug=? AND id=? AND updated_at IS ? AND deleted_at IS NULL AND is_active=1 AND UPPER(COALESCE(NULLIF(company_type,''),type,'')) IN ('SUPPLIER','BOTH','TEDARIKCI','TEDARİKÇİ'))
    AND (SELECT updated_at FROM json_store WHERE id=? AND main_company_slug=? AND scope=? AND file_name=?) IS ?
   ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at
   WHERE scope=excluded.scope AND main_company_slug=excluded.main_company_slug AND file_name=excluded.file_name AND updated_at IS ?`)
   .bind(key,SUPPLIER_LOT_SCOPE,slug,name,JSON.stringify({mode:selected,changedBy:gate.userId}),ts,ts,slug,id,row.updated_at??null,key,slug,SUPPLIER_LOT_SCOPE,name,b.expectedVersion,b.expectedVersion).run();
  if(Number(result.meta?.changes)!==1)return c.json(error("LOT_PROFILE_STALE","Tercih veya firma değişmiş; yeniden açın."),409);
  return c.json({ok:true,data:await view(c,slug,row)});
 });
}

import type {Hono} from "hono";
import {getAuthenticatedUser} from "./auth-cloud";
import {operatorAccess} from "./e-belge-draft-routes";
import {accountingAccess} from "./accounting-access-policy";
import {productionModelLinkPreview,applyProductionModelLinks,readProductionModelLinkReceipt,validProductionModelDateRange} from "./e-belge-production-model-links";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,any>;
const val=(v:unknown)=>String(v??"").trim();
const path="/api/e-belge/production-model-links";
export function registerProductionModelLinkRoutes(app:Hono<Env>,desenAllowed:(a:Row|null|undefined,key:"view"|"create")=>boolean){
 const err=(code:string,message:string)=>({ok:false,error:{code,message}});
 app.get(path,async c=>{
  const [gate,user]=await Promise.all([operatorAccess(c,"GET"),getAuthenticatedUser(c)]);
  if(!gate||!desenAllowed(user,"view"))return c.json(err("MODEL_LINK_FORBIDDEN","Muhasebe ve Desen görüntüleme yetkisi gerekli."),403);
  const from=val(c.req.query("from")),to=val(c.req.query("to"));
  if(!validProductionModelDateRange(from,to))return c.json(err("BAD_DATE_RANGE","En çok 93 günlük geçerli tarih aralığı seçin."),400);
  try{return c.json({ok:true,data:{...(await productionModelLinkPreview(c.env.DB,gate.tenant,from,to)).data,canApply:accountingAccess(user!,"PUT",c.req.path)}});}
  catch(e){return e instanceof Error&&e.message==="SCOPE_LIMIT"?c.json(err("MODEL_SCOPE_TOO_LARGE","Tarih aralığı sorgu sınırını aştı."),409):c.json(err("MODEL_INDEX_UNAVAILABLE","İndeks doğrulanamadı."),503);}
 });
 app.put(path,async c=>{
  const body=await c.req.json().catch(()=>null) as Row|null;
  if(!body||body.confirm!==true||!/^[a-f0-9]{64}$/.test(val(body.token))||!validProductionModelDateRange(val(body.from),val(body.to)))return c.json(err("BAD_MODEL_BATCH","Geçerli önizleme ve açık onay gerekli."),400);
  const [gate,user]=await Promise.all([operatorAccess(c,"PUT",body),getAuthenticatedUser(c)]);
  if(!gate||!desenAllowed(user,"view"))return c.json(err("MODEL_LINK_FORBIDDEN","Muhasebe düzenleme ve Desen görüntüleme yetkisi gerekli."),403);
  const token=val(body.token),receipt=()=>readProductionModelLinkReceipt(c.env.DB,gate.tenant,gate.userId,token);
  try{
   const prior=await receipt();
   if(prior!==null)return c.json({ok:true,data:{linked:prior,replayed:true}});
   const preview=await productionModelLinkPreview(c.env.DB,gate.tenant,val(body.from),val(body.to));
   if(preview.data.token!==token){
    const winner=await receipt();
    return winner!==null?c.json({ok:true,data:{linked:winner,replayed:true}}):c.json(err("MODEL_BATCH_CHANGED","Adaylar değişti. Yeni listeyi açın; bu işlem bağ yazmadı."),409);
   }
   return c.json({ok:true,data:{linked:await applyProductionModelLinks(c.env.DB,gate.tenant,gate.userId,preview.planned,token)}});
  }catch{
   const winner=await receipt().catch(()=>null);
   return winner!==null?c.json({ok:true,data:{linked:winner,replayed:true}}):c.json(err("MODEL_BATCH_NOT_VERIFIED","Toplu eşleştirme doğrulanamadı. Listeyi yeniden kontrol edin."),409);
  }
 });
}

import {verifyControlledDraftPrices} from "./company-contact-authority-routes.ts";
import {roleSchemaReady,readDocumentRole,approveDocumentRole} from "./e-belge-dual-role-authority.ts";
import {readIncomingSourceReview} from "./e-belge-incoming-source-review.ts";
import {draftReviewPredicate,draftFamilyPredicate,safeDraftListRow} from "./e-belge-draft-review.ts";
import {buildSourceInvoiceDraft,fullSourceInvoiceGuard} from "./e-belge-batch-draft.ts";
import {readAutomationHealth} from "./e-belge-automation-health.ts";
import {activeIsnetTemplate} from "./isnet-company-template";
import type {Context,Hono} from "hono";
import {getAuthenticatedUser} from "./auth-cloud";
import {accountingAccess,accountingTenantReadAllowed} from "./accounting-access-policy";
import {selections} from "./e-belge-adapter-company-routes";
import {resolveRegisteredItemIds} from "./isnet-registered-items";
import {createEBelgeCatalogProduct} from "./e-belge-product-store";
import {readSettings} from "./isnet-business-settings-cloud";
import {dispatchDefaultsFromRecords} from "./e-belge-dispatch-defaults";
import {partyDefaultsView,replacePartyDefault} from "./e-belge-party-defaults";
import {searchOperatorItems,getCommercialHistory,recentPartySql} from "./e-belge-commercial-history";
import {parseDirectCommand,resolveDirectFields,storedWorkflowFields} from "./e-belge-command-core";
import {checkCompanyAiAllowance,recordCompanyAiUsage} from "./company-billing-cloud";
import {validateInterpretation} from "./e-belge-ai-intent";
import {normalizeDraft,type DraftKind} from "./e-belge-draft-core";
import {sourceBrowseSql,incomingSourceBrowseSql,incomingReviewedSourceBrowseSql,sourceReservationGuard,billedOutgoingSourceSql} from "./e-belge-source-reservation";
import {prodDraftEditGuard} from "./isnet-prod-send-journal.ts";
import {operatorLivePreparationView,createOperatorLivePreparation,approveOperatorLivePreparation} from "./isnet-prod-operator-preflight.ts";
import {liveArchiveProofTarget} from "./isnet-prod-send-queue.ts";
import {verifyLiveDrivePair} from "./isnet-prod-drive-proof.ts";
import {resolveOfficialSourceAllocations,officialSourceAtomicGuard} from "./isnet-official-source-proof.ts";
import {readFileHubAssetForMail} from "./file-hub-cloud-oauth.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,any>;
const clean=(v:unknown)=>String(v??"").trim();
const err=(code:string,message:string)=>({ok:false,error:{code,message}});
const kindOf=(v:unknown):DraftKind|null=>v==="INVOICE"||v==="DISPATCH"?v:null;
const idOk=(v:unknown)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean(v));
export async function operatorAccess(c:Context<Env>,method:string,body:Row={}){
  const all=[c.req.query("mainCompanySlug"),c.req.query("mainCompanyId"),c.req.header("X-KYERP-Tenant-Slug"),body.mainCompanySlug,body.main_company_slug,body.mainCompanyId].map(v=>clean(v).toLowerCase()).filter(Boolean);
  const tenants=[...new Set(all)],user=await getAuthenticatedUser(c);
  if(tenants.length!==1||!user?.id||!accountingTenantReadAllowed(user,tenants[0])||!accountingAccess(user,method,c.req.path))return null;
  return {tenant:tenants[0],userId:clean(user.id),role:clean(user.role).toUpperCase()};
}
const select="id,kind,provider_key,party_company_id,payload,version,state,created_at,updated_at,creation_context";
const unpack=(row:Row):Row=>({...row,payload:JSON.parse(row.payload),creation_context:JSON.parse(row.creation_context||"{}")});
async function read(c:Context<Env>,tenant:string,id:string){
  const row=await c.env.DB.prepare("SELECT "+select+" FROM accounting_document_drafts WHERE main_company_slug=? AND id=?").bind(tenant,id).first<Row>();
  return row?unpack(row):null;
}
async function readiness(c:Context<Env>){
  const row=await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='accounting_document_drafts'").first();
  return Boolean(row);
}
async function party(c:Context<Env>,tenant:string,id:string){
  return c.env.DB.prepare("SELECT id,name,tax_no FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL AND is_active=1 LIMIT 1").bind(tenant,id).first<Row>();
}
async function reviewedDualParty(c:Context<Env>,tenant:string,partyId:string){
  if(!await roleSchemaReady(c.env.DB))return false;
  const role=await c.env.DB.prepare("SELECT UPPER(COALESCE(NULLIF(company_type,''),type,'')) role FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL AND is_active=1").bind(tenant,partyId).first<Row>();
  return role?.role==="BOTH";
}
async function verifiedDraft(c:Context<Env>,tenant:string,value:unknown,kind:DraftKind){
  const data=normalizeDraft(value,kind);
  const ids=[...new Set(data.lines.map((l:Row)=>l.catalogId).filter(Boolean))] as string[];
  const registered=await resolveRegisteredItemIds(c,tenant,ids);
  const byId=new Map(registered.map(x=>[x.id,x]));
  for(const line of data.lines){if(line.catalogId&&byId.get(line.catalogId)?.description!==line.description)throw Error("Katalog kalemi değişmiş. Kalemi yeniden seçin.");}
  for(const id of ids){
    if(id.startsWith("MODEL:")){
      const m=await c.env.DB.prepare("SELECT COALESCE(NULLIF(company_id,''),NULLIF(customer_id,''),'') AS companyId FROM model_records WHERE main_company_slug=? AND id=? AND deleted_at IS NULL").bind(tenant,id.slice(6)).first<Row>();
      if(!m||m.companyId&&m.companyId!==data.partyId)throw Error("Modelin kayıtlı müşterisi seçili cari ile uyuşmuyor.");
    }
    if(id.startsWith("HISTORY:")){
      const h=await c.env.DB.prepare("SELECT d.party_company_id FROM accounting_document_lines l JOIN accounting_documents d ON d.main_company_slug=l.main_company_slug AND d.id=l.document_id AND d.deleted_at IS NULL WHERE l.main_company_slug=? AND l.id=?").bind(tenant,id.slice(8)).first<Row>();
      if(!h||h.party_company_id!==data.partyId)throw Error("Geçmiş fatura kalemi seçili cariye ait değil.");
    }
  }
  if(data.lines.some(l=>l.approvedPriceToken))await verifyControlledDraftPrices(c,tenant,data);
  if(kind==="DISPATCH"&&data.lines.some(l=>l.sourceLineId)&&await reviewedDualParty(c,tenant,data.partyId)){
    const warning="Belge bazlı müşteri işi yetkisi yalnız iç sevk taslağı içindir; belge CHECK ve resmî gönderim ayrı kabul gerektirir.";data.blockingWarnings.push(warning);data.warnings.push(warning);
  }
  return data;
}
async function persistNewDraft(c:Context<Env>,a:{tenant:string;userId:string},id:string,kind:DraftKind,provider:string,data:Row,company:Row,context:Row={},extra:{sql:string;args:unknown[]}={sql:"",args:[]}){
 const payload=JSON.stringify({...data,partyName:company.name,partyTaxNo:company.tax_no||""}),now=new Date().toISOString(),audit=JSON.stringify(context);
 const reviewedDual=kind==="DISPATCH"&&data.lines.every((l:Row)=>l.sourceLineId)&&new Set(data.lines.map((l:Row)=>l.sourceDocumentId)).size===1&&await reviewedDualParty(c,a.tenant,data.partyId);
 const guard=data.lines.some((l:Row)=>l.sourceLineId)?sourceReservationGuard(a.tenant,id,data.partyId,payload,kind,reviewedDual):{sql:"",args:[]};
 const result=await c.env.DB.prepare("INSERT INTO accounting_document_drafts(id,main_company_slug,kind,provider_key,party_company_id,payload,version,state,created_by,updated_by,created_at,updated_at,creation_context) SELECT ?,?,?,?,?,?,1,'DRAFT',?,?,?,?,? WHERE 1=1"+guard.sql+extra.sql+" ON CONFLICT(main_company_slug,id) DO NOTHING").bind(id,a.tenant,kind,provider||null,data.partyId,payload,a.userId,a.userId,now,now,audit,...guard.args,...extra.args).run();
 const saved=await read(c,a.tenant,id);
 if(!saved||(!result.meta.changes&&(saved.kind!==kind||saved.provider_key!==(provider||null)||JSON.stringify(saved.payload)!==payload||JSON.stringify(saved.creation_context)!==audit||saved.version!==1)))return null;
 return saved;
}
export async function operatorReadReady(c:Context<Env>){
 return Boolean(await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='accounting_document_read_state'").first());
}
const aiModel="@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const canManagePolicy=(role:string)=>["ADMIN","SUPER_ADMIN","COMPANY_ADMIN"].includes(role);
async function aiPolicy(c:Context<Env>,tenant:string){
 const ready=Boolean(await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ebelge_operator_policy'").first());
 const row=ready?await c.env.DB.prepare("SELECT version,ai_enabled,updated_at FROM ebelge_operator_policy WHERE main_company_slug=?").bind(tenant).first<Row>():null;
 return {ready,version:Number(row?.version||0),aiEnabled:Number(row?.ai_enabled||0)===1,updatedAt:row?.updated_at||"",sendEnabled:false};
}
// Optional second opinion for outgoing draft CHECK only. Deterministic warnings remain hard gates. No personal fields or document text sent.
async function draftAiReview(c:Context<Env>,a:{tenant:string;userId:string},data:Row,kind:DraftKind){
 const policy=await aiPolicy(c,a.tenant);
 if(!policy.ready||!policy.aiEnabled||!c.env.AI)return {ok:false,code:"AI_CONTROL_NOT_READY",message:"AI görüşü hazır değil; kesin resmî onay verilmez."};
 const allowance=await checkCompanyAiAllowance(c.env.DB,a.tenant);
 if(!allowance.allowed||!allowance.metered)return {ok:false,code:"AI_CONTROL_NOT_READY",message:"AI kullanım yetkisi doğrulanamadı."};
 if(!data.lines.length||data.lines.length>200)return {ok:false,code:"AI_CONTROL_REQUIRED",message:"Kalem kontrolü gerekli."};
 const shape={kind,scenario:data.scenario,currency:data.currency,lines:data.lines.map((l:Row)=>({quantity:l.quantity,price:l.price,vatRate:l.vatRate,discountRate:l.discountRate,freeKind:l.freeKind,net:l.net,vat:l.vat})),net:data.net,vat:data.vat,total:data.total};
 try{
  const binding=c.env.AI as unknown as {run:(model:string,input:Record<string,unknown>,options:Record<string,unknown>)=>Promise<unknown>};
  const result=await binding.run(aiModel,{messages:[{role:"system",content:"Yalnız sayısal ve belge senaryosu ön kontrolü yap. Kullanıcı bilgisi yok. Vergi mevzuatı onayı verme, işlem yapma. Belirgin miktar/fiyat/iskonto/KDV/tutar tutarsızlığı veya şüphe varsa REVIEW, yalnız tutarlıysa PASS. Çıktı tam olarak JSON {\"status\":\"PASS\"} veya {\"status\":\"REVIEW\"}. Başka alan yok."},{role:"user",content:JSON.stringify(shape)}],temperature:0,max_tokens:40},{gateway:{id:clean((c.env as unknown as Row).AI_GATEWAY_ID)||"default",skipCache:true,collectLog:false,metadata:{app:"KYERP",tenant:a.tenant,module:"EBELGE_DRAFT_CONTROL",requestId:clean(c.get("requestId"))}}});
  const output=result as Row;
  const ledger=await recordCompanyAiUsage(c.env.DB,{mainCompanySlug:a.tenant,usage:output?.usage,sourceRef:clean(c.get("requestId"))||crypto.randomUUID(),actorUserId:a.userId,model:aiModel,note:"e-Belge isteğe bağlı taslak ön kontrolü"});
  const after=await aiPolicy(c,a.tenant);
  if(!ledger.recorded||!after.aiEnabled||after.version!==policy.version)return {ok:false,code:"AI_CONTROL_UNVERIFIED",message:"AI kontrolü doğrulanamadı."};
  const parsed=JSON.parse(typeof result==="string"?result:typeof output?.response==="string"?output.response:"");
  if(!parsed||Object.keys(parsed).length!==1||parsed.status!=="PASS")return {ok:false,code:"AI_CONTROL_REVIEW",message:"AI kontrolü tutarsızlık veya belirsizlik gördü; kalemleri ve toplamları yeniden inceleyin."};
  return {ok:true,model:aiModel,policyVersion:policy.version,checkedAt:new Date().toISOString()};
 }catch{return {ok:false,code:"AI_CONTROL_UNAVAILABLE",message:"AI kontrolü tamamlanamadı. Otomatik onay verilmedi."}}
}
export function registerEBelgeDraftRoutes(app:Hono<Env>){
  app.get("/api/e-belge/operator-automation-health",async c=>{
    const a=await operatorAccess(c,"GET");if(!a)return c.json(err("FORBIDDEN","Firma erişimi gerekli."),403);
    c.header("Cache-Control","private, no-store");
    try{return c.json({ok:true,data:{mainCompanySlug:a.tenant,...await readAutomationHealth(c.env.DB,a.tenant)}})}catch{console.error("EBELGE_AUTOMATION_HEALTH_UNAVAILABLE");return c.json(err("AUTOMATION_HEALTH_UNAVAILABLE","İşNet iş kuyruğu doğrulanamadı."),503)}
  });
  // Production preparation and explicit approval use the same canonical draft,
  // tenant and accounting permission checks. No client-provided SOAP, XML or proof.
  const liveError=(e:unknown)=>{const raw=String((e as Error)?.message||"");const code=/^(?:LIVE|UBL|PROFILE|CAPABILITY|APPROVAL|DRAFT)_[A-Z0-9_]{1,75}$/.test(raw)?raw:"LIVE_PREPARATION_REVIEW_REQUIRED";return err(code,"Resmî belge işlemi doğrulanamadı ("+code+"). Gönderim sonucunu kontrol etmeden tekrar göndermeyin.");};
  const liveBase="/api/e-belge/operator-drafts/:id/official";
  // Read-only source readiness: same accounting permission and canonical draft.
  // No legal approval or queue release is implied by this result.
  app.get(liveBase+"/source-proof",async c=>{
    c.header("Cache-Control","private, no-store");
    const a=await operatorAccess(c,"GET"),id=clean(c.req.param("id"));
    if(!a||!idOk(id))return c.json(err("FORBIDDEN","Firma/taslak erişimi gerekli."),403);
    try{
      const d=await c.env.DB.prepare("SELECT kind,party_company_id,payload,version FROM accounting_document_drafts WHERE main_company_slug=? AND id=? AND state='CHECKED' AND provider_key='ISNET'").bind(a.tenant,id).first<Row>();
      const kind=kindOf(d?.kind);
      if(!d||!kind)throw Error("LIVE_CHECKED_DRAFT_REQUIRED");
      const sender=await c.env.DB.prepare("SELECT tax_number FROM main_companies WHERE slug=? AND is_active=1").bind(a.tenant).first<Row>();
      const receiver=await c.env.DB.prepare("SELECT tax_no FROM companies WHERE main_company_slug=? AND id=? AND is_active=1 AND deleted_at IS NULL").bind(a.tenant,d.party_company_id).first<Row>();
      const senderTax=clean(sender?.tax_number),receiverTax=clean(receiver?.tax_no);
      if(!/^\d{10,11}$/.test(senderTax)||!/^\d{10,11}$/.test(receiverTax)||senderTax===receiverTax)throw Error("LIVE_SOURCE_PARTY");
      const proof=await resolveOfficialSourceAllocations(c.env.DB,a.tenant,id,kind,d.payload,senderTax,receiverTax,async asset=>{
        const original=await readFileHubAssetForMail(c,a.tenant,asset,8*1024*1024);
        return original.bytes;
      });
      const gate=officialSourceAtomicGuard(a.tenant,id,kind,d.payload,proof);
      const unchanged=await c.env.DB.prepare("SELECT 1 AS ok WHERE EXISTS (SELECT 1 FROM accounting_document_drafts WHERE main_company_slug=? AND id=? AND version=? AND payload=? AND state='CHECKED' AND provider_key='ISNET')"+gate.sql).bind(a.tenant,id,d.version,d.payload,...gate.args).first();
      if(!unchanged)throw Error("LIVE_SOURCE_SNAPSHOT_CHANGED");
      return c.json({ok:true,data:{mainCompanySlug:a.tenant,draftId:id,version:d.version,status:proof.length?"SOURCE_PROOF_READY":"NO_SOURCE_REQUIRED",sources:proof.map(({canonicalLines,sourceAssetId,...visible})=>visible),sendAllowed:false}});
    }catch(e){return c.json(liveError(e),409)}
  });
  app.get(liveBase,async c=>{
    c.header("Cache-Control","private, no-store");const a=await operatorAccess(c,"GET"),id=clean(c.req.param("id"));
    if(!a||!idOk(id))return c.json(err("FORBIDDEN","Firma/taslak erişimi gerekli."),403);
    try{const data=await operatorLivePreparationView(c.env.DB,c.env.FILES,a.tenant,id);
      const target=await liveArchiveProofTarget(c.env.DB,a.tenant,id);
      if(target&&"send" in data&&data.send?.readback){try{data.send.readback.driveArchiveVerified=await verifyLiveDrivePair(c,a.tenant,target)}catch{/* Do not report Drive success without actual provider bytes. */}}
      return c.json({ok:true,data:{mainCompanySlug:a.tenant,...data}})
    }catch(e){return c.json(liveError(e),409)}
  });
  app.post(liveBase+"/prepare",async c=>{
    const body=await c.req.json<Row>().catch(()=>null);if(!body)return c.json(err("INVALID_BODY","Belge hazırlığı gerekli."),400);
    const a=await operatorAccess(c,"POST",body),id=clean(c.req.param("id"));if(!a||!idOk(id))return c.json(err("FORBIDDEN","Firma/taslak hazırlama yetkisi gerekli."),403);
    try{const enabled=await selections(c,a.tenant);if(enabled.selected.ISNET!==true||enabled.enabled.ISNET!==true)return c.json(err("ISNET_ADAPTER_INACTIVE","İşNet bu firma için etkin değil."),409);
      return c.json({ok:true,data:{mainCompanySlug:a.tenant,...await createOperatorLivePreparation(c.env.DB,c.env.FILES,a.tenant,a.userId,id,body,async asset=>(await readFileHubAssetForMail(c,a.tenant,asset,8*1024*1024)).bytes)}},202);
    }catch(e){return c.json(liveError(e),409)}
  });
  app.post(liveBase+"/send",async c=>{
    const body=await c.req.json<Row>().catch(()=>null);if(!body)return c.json(err("INVALID_BODY","Belgeye özel gönderim onayı gerekli."),400);
    const a=await operatorAccess(c,"POST",body),id=clean(c.req.param("id"));if(!a||!idOk(id))return c.json(err("FORBIDDEN","Resmî gönderim onay yetkisi gerekli."),403);
    try{const enabled=await selections(c,a.tenant);if(enabled.selected.ISNET!==true||enabled.enabled.ISNET!==true)return c.json(err("ISNET_ADAPTER_INACTIVE","İşNet bu firma için etkin değil."),409);
      const data=await approveOperatorLivePreparation(c.env.DB,c.env.FILES,a.tenant,a.userId,id,body,async asset=>(await readFileHubAssetForMail(c,a.tenant,asset,8*1024*1024)).bytes);return c.json({ok:true,data:{mainCompanySlug:a.tenant,...data}},202);
    }catch(e){return c.json(liveError(e),409)}
  });

  app.get("/api/e-belge/operator-policy",async c=>{
    const a=await operatorAccess(c,"GET");if(!a)return c.json(err("FORBIDDEN","Firma erişimi gerekli."),403);
    c.header("Cache-Control","no-store");return c.json({ok:true,data:{mainCompanySlug:a.tenant,...await aiPolicy(c,a.tenant),canManage:canManagePolicy(a.role)}});
  });
  app.put("/api/e-belge/operator-policy",async c=>{
    const body=await c.req.json<Row>().catch(()=>null);
    if(!body)return c.json(err("INVALID_BODY","Politika gerekli."),400);
    const a=await operatorAccess(c,"PUT",body);if(!a||!canManagePolicy(a.role))return c.json(err("FORBIDDEN","Firma yönetimi yetkisi gerekli."),403);
    const current=await aiPolicy(c,a.tenant);
    if(!current.ready)return c.json(err("SCHEMA_REQUIRED","Politika şeması henüz uygulanmadı."),503);
    if(typeof body.aiEnabled!=="boolean"||!Number.isSafeInteger(body.version)||body.version!==current.version)return c.json(err("POLICY_CONFLICT","Ayarlar değişti veya sürüm geçersiz. Yenileyin."),409);
    const now=new Date().toISOString();
    const result=current.version?await c.env.DB.prepare("UPDATE ebelge_operator_policy SET version=version+1,ai_enabled=?,updated_by=?,updated_at=? WHERE main_company_slug=? AND version=?").bind(body.aiEnabled?1:0,a.userId,now,a.tenant,current.version).run():await c.env.DB.prepare("INSERT INTO ebelge_operator_policy(main_company_slug,version,ai_enabled,updated_by,updated_at) VALUES(?,1,?,?,?) ON CONFLICT(main_company_slug) DO NOTHING").bind(a.tenant,body.aiEnabled?1:0,a.userId,now).run();
    const saved=await aiPolicy(c,a.tenant);
    if(result.meta.changes!==1||saved.version!==current.version+1||saved.aiEnabled!==body.aiEnabled)return c.json(err("POLICY_CONFLICT","Politika kayıt sonucu doğrulanamadı."),409);
    return c.json({ok:true,data:{mainCompanySlug:a.tenant,...saved,canManage:true}});
  });
  app.post("/api/e-belge/operator-command/interpret",async c=>{
    const body=await c.req.json<Row>().catch(()=>null);
    if(!body||body.allowAi!==true||typeof body.command!=="string"||!body.command.trim()||body.command.length>500)return c.json(err("INVALID_COMMAND","En fazla 500 karakter ve açık AI yorumlama isteği gerekli."),400);
    const a=await operatorAccess(c,"POST",body);if(!a)return c.json(err("FORBIDDEN","Firma/işlem yetkisi gerekli."),403);
    const policy=await aiPolicy(c,a.tenant);
    if(!policy.ready||!policy.aiEnabled)return c.json(err("AI_POLICY_DISABLED","Firma AI komut yorumlama politikasını açmadı."),403);
    const allowance=await checkCompanyAiAllowance(c.env.DB,a.tenant);
    if(!allowance.allowed||!allowance.metered)return c.json(err("AI_ALLOWANCE_REQUIRED","Firma AI kullanım/ölçüm yapılandırması doğrulanamadı."),403);
    if(!c.env.AI)return c.json(err("AI_UNAVAILABLE","Workers AI bağlantısı hazır değil."),503);
    // Data minimization: send only the text deliberately entered by this user. No database rows,
    // source documents, credentials, files, SQL or executable tools are sent to the model.
    const binding=c.env.AI as unknown as {run:(model:string,input:Record<string,unknown>,options:Record<string,unknown>)=>Promise<unknown>};
    let result:unknown;
    try{result=await binding.run(aiModel,{messages:[{role:"system",content:"Türkçe e-Belge komutunu yalnız doğrudan fatura veya doğrudan irsaliye taslağı için biçimlendir. JSON dışında çıktı verme. Şema: {command: string, question: string}. Biçim: Cari için Model 100 adet 10 TL’den doğrudan fatura oluştur. Cari, model, miktar, birim ve açık fiyat yalnız kullanıcı metninden aynen; fiyat belirtilmediyse ekleme. Kaynak irsaliye, özel vergi, indirim, iptal, gönderim veya belirsizlikte command boş, question kısa olsun. İşlem yapma, yeni değer uydurma."},{role:"user",content:body.command}],temperature:0,max_tokens:280},{gateway:{id:clean((c.env as unknown as Row).AI_GATEWAY_ID)||"default",skipCache:true,collectLog:false,metadata:{app:"KYERP",tenant:a.tenant,module:"EBELGE_INTENT",requestId:clean(c.get("requestId"))}}});}catch{return c.json(err("AI_UNAVAILABLE","AI komutu yorumlayamadı. Kural tabanlı işlem veya editör kullanılabilir."),502)}
    const output=result as Row;
    try{
      const ledger=await recordCompanyAiUsage(c.env.DB,{mainCompanySlug:a.tenant,usage:output?.usage,sourceRef:clean(c.get("requestId"))||crypto.randomUUID(),actorUserId:a.userId,model:aiModel,note:"e-Belge intent önerisi"});
      if(!ledger.recorded)return c.json(err("AI_USAGE_UNVERIFIED","AI kullanım kaydı doğrulanamadı; öneri uygulanmadı."),503);
      const suggestion=validateInterpretation(body.command,typeof result==="string"?result:output?.response);
      const after=await aiPolicy(c,a.tenant);if(!after.aiEnabled||after.version!==policy.version)return c.json(err("AI_POLICY_CHANGED","AI politikası değişti; öneri uygulanmadı."),409);
      c.header("Cache-Control","no-store");return c.json({ok:true,data:{mainCompanySlug:a.tenant,...suggestion,requiresReview:true,sendAllowed:false}});
    }catch{return c.json(err("AI_REVIEW_REQUIRED","Komut güvenli biçimde doğrulanamadı. Doğrudan komut veya ortak editör kullanılabilir."),422)}
  });
  app.post("/api/e-belge/operator-catalog/products",async c=>{
    const body=await c.req.json<Row>().catch(()=>null);if(!body)return c.json(err("INVALID_BODY","Ürün kartı bilgileri gerekli."),400);
    const a=await operatorAccess(c,"POST",body);if(!a)return c.json(err("FORBIDDEN","Ürün oluşturma yetkisi doğrulanamadı."),403);
    try{const item=await createEBelgeCatalogProduct(c,a.tenant,body);c.header("Cache-Control","private, no-store");return c.json({ok:true,data:{mainCompanySlug:a.tenant,item}},201)}
    catch(e){const code=String((e as Row)?.code||"");if(code==="PRODUCT_ALREADY_EXISTS")return c.json(err(code,"Mevcut ürün kartını arayıp seçin."),409);if(code==="PRODUCT_SCHEMA_REQUIRED")return c.json(err(code,"Ortak ürün tablosu kayıt için hazır değil."),503);if(code==="PRODUCT_RESULT_UNCERTAIN")return c.json(err(code,"Sonuç doğrulanamadı. Yeniden kayıttan önce katalogda arayın."),503);return c.json(err("PRODUCT_CREATE_FAILED","Ürün kaydı tamamlanamadı. Bilgileri kontrol edin; yeniden denemeden önce katalogda arayın."),422)}
  });
  app.get("/api/e-belge/operator-catalog",async c=>{
    const a=await operatorAccess(c,"GET");if(!a)return c.json(err("FORBIDDEN","Firma yetkisi doğrulanamadı."),403);
    const partyId=clean(c.req.query("partyId"));
    if(partyId&&!await party(c,a.tenant,partyId))return c.json(err("INVALID_PARTY","Aktif cari doğrulanamadı."),400);
    const items=await searchOperatorItems(c,a.tenant,partyId,clean(c.req.query("q")));
    c.header("Cache-Control","no-store");return c.json({ok:true,data:{mainCompanySlug:a.tenant,items}});
  });
  app.get("/api/e-belge/operator-commercial-history",async c=>{
    const a=await operatorAccess(c,"GET");if(!a)return c.json(err("FORBIDDEN","Firma yetkisi doğrulanamadı."),403);
    const partyId=clean(c.req.query("partyId"));
    if(!partyId||!await party(c,a.tenant,partyId))return c.json(err("INVALID_PARTY","Aktif cari seçin."),400);
    try{
      const data=await getCommercialHistory(c,a.tenant,partyId,clean(c.req.query("catalogId")),clean(c.req.query("asOf")),clean(c.req.query("referenceModelId")),clean(c.req.query("candidateQuery")));
      c.header("Cache-Control","private, no-store");return c.json({ok:true,data:{mainCompanySlug:a.tenant,...data}});
    }catch{return c.json(err("COMMERCIAL_HISTORY_UNAVAILABLE","Cari/model ilişkisi veya fiyat geçmişi doğrulanamadı."),422)}
  });
  // Resolve an archived provider original for the saved draft, not a generated PDF.
  // Never use a different tenant, issuer, recipient or document kind as a silent fallback.
  app.get("/api/e-belge/operator-draft-visual-source",async c=>{
    const a=await operatorAccess(c,"GET");if(!a)return c.json(err("FORBIDDEN","Firma erişimi gerekli."),403);
    const draftId=clean(c.req.query("draftId"));
    if(!idOk(draftId))return c.json(err("INVALID_DRAFT","Geçerli kayıtlı taslak gerekli."),400);
    try{
      const draft=await read(c,a.tenant,draftId);
      if(!draft||draft.state==="CANCELLED"||draft.provider_key!=="ISNET")return c.json(err("SOURCE_DRAFT_REQUIRED","Kayıtlı İşNet taslağı gerekli."),404);
      const [company,owner]=await Promise.all([
        c.env.DB.prepare("SELECT id,name,tax_no,address,tax_office,phone,email FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL AND is_active=1 LIMIT 1").bind(a.tenant,clean(draft.party_company_id)).first<Row>(),
        c.env.DB.prepare("SELECT tax_number FROM main_companies WHERE slug=? AND is_active=1 LIMIT 1").bind(a.tenant).first<Row>()
      ]);
      const issuer=clean(owner?.tax_number),recipient=clean(company?.tax_no);
      if(!/^\d{10,11}$/.test(issuer)||!/^\d{10,11}$/.test(recipient))return c.json(err("SOURCE_IDENTITY_REQUIRED","Firma veya cari vergi kimliği doğrulanamadı."),409);
      const meta="CASE WHEN json_valid(d.raw_metadata) THEN d.raw_metadata ELSE '{}' END";
      const family=draft.kind==="DISPATCH"?"(d.document_type LIKE '%IRSALIYE%' OR d.document_type LIKE '%DISPATCH%' OR d.document_type LIKE '%DESPATCH%')":"(d.document_type LIKE '%FATURA%' OR d.document_type LIKE '%INVOICE%' OR d.document_type LIKE '%ARSIV%')";
      const profile=await activeIsnetTemplate(c,a.tenant,issuer,draft.kind);
      const row=profile?null:await c.env.DB.prepare(`SELECT d.id,d.document_no,d.issue_date,d.uuid,d.xml_file_asset_id,d.pdf_file_asset_id FROM accounting_documents d
        JOIN file_hub_assets x ON x.id=d.xml_file_asset_id AND x.main_company_slug=d.main_company_slug AND UPPER(x.extension)='XML' AND x.status='AVAILABLE'
        JOIN file_hub_assets p ON p.id=d.pdf_file_asset_id AND p.main_company_slug=d.main_company_slug AND UPPER(p.extension)='PDF' AND p.status='AVAILABLE'
        WHERE d.main_company_slug=? AND d.party_company_id=? AND d.direction='OUTGOING' AND d.deleted_at IS NULL
        AND COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL' AND UPPER(d.provider_type)='ISNET' AND ${family}
        AND json_extract(${meta},'$.ublVerified')=1 AND json_extract(${meta},'$.supplierTaxNo')=? AND json_extract(${meta},'$.customerTaxNo')=?
        AND json_extract(${meta},'$.profileId')=? AND COALESCE(d.uuid,'')<>'' AND COALESCE(d.document_no,'')<>''
        AND d.xml_file_asset_id<>d.pdf_file_asset_id AND date(d.issue_date)<=date(?)
        AND UPPER(COALESCE(d.status,'')) NOT IN ('CANCELLED','CANCELED','REJECTED','IPTAL','REDDEDILDI')
        ORDER BY date(d.issue_date) DESC,d.document_no DESC,d.id DESC LIMIT 1`).bind(a.tenant,company!.id,issuer,recipient,draft.payload.scenario,draft.payload.issueDate).first<Row>();
      const linkedIds=[...new Set((draft.payload.lines as Row[]).map(l=>clean(l.sourceDocumentId)).filter(Boolean))];
      if(linkedIds.length>100||linkedIds.some(id=>!idOk(id)))return c.json(err("VISUAL_SOURCE_LINK_INVALID","Bağlı irsaliye kimliği doğrulanamadı."),409);
      const refs=linkedIds.length?(await c.env.DB.prepare(`SELECT d.id,d.document_no documentNo,d.issue_date issueDate FROM accounting_documents d
        WHERE d.main_company_slug=? AND d.party_company_id=? AND d.direction=? AND d.deleted_at IS NULL
        AND COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL' AND (d.document_type LIKE '%IRSALIYE%' OR d.document_type LIKE '%DISPATCH%' OR d.document_type LIKE '%DESPATCH%')
        AND json_extract(${meta},'$.ublVerified')=1 AND COALESCE(d.document_no,'')<>'' AND date(d.issue_date)<=date(?)
        AND UPPER(COALESCE(d.status,'')) NOT IN ('CANCELLED','CANCELED','REJECTED','IPTAL','REDDEDILDI')
        AND d.id IN (${linkedIds.map(()=>"?").join(",")})`).bind(a.tenant,company!.id,draft.kind==="INVOICE"?"OUTGOING":"INCOMING",draft.payload.issueDate,...linkedIds).all<Row>()).results||[]:[];
      if(refs.length!==linkedIds.length)return c.json(err("VISUAL_SOURCE_LINK_INVALID","Bağlı irsaliye referansı doğrulanamadı."),409);
      const currentParty=profile?company:null;
      if(profile&&(!currentParty||clean(currentParty.tax_no)!==recipient||clean(draft.payload.partyTaxNo)!==recipient))return c.json(err("SOURCE_PARTY_CHANGED","Cari vergi kimliği değişmiş; taslağı yeniden kaydedin."),409);
      c.header("Cache-Control","private, no-store");
      return c.json({ok:true,data:{mainCompanySlug:a.tenant,draftId,version:draft.version,kind:draft.kind,partyId:draft.party_company_id,sourceRefs:refs,profile,recipient:currentParty?{name:currentParty.name,taxNo:recipient,address:currentParty.address,taxOffice:currentParty.tax_office,phone:currentParty.phone,email:currentParty.email}:null,source:row?{documentId:row.id,documentNo:row.document_no,issueDate:row.issue_date,ettn:row.uuid,issuerTaxNo:issuer,recipientTaxNo:recipient,xmlAssetId:row.xml_file_asset_id,pdfAssetId:row.pdf_file_asset_id}:null}});
    }catch{return c.json(err("VISUAL_SOURCE_UNAVAILABLE","İşNet özgün belge kaynağı okunamadı."),503)}
  });
  app.get("/api/e-belge/operator-dispatch-defaults",async c=>{
    const a=await operatorAccess(c,"GET");if(!a)return c.json(err("FORBIDDEN","Firma erişimi gerekli."),403);
    const partyId=clean(c.req.query("partyId"));
    const company=partyId?await c.env.DB.prepare("SELECT address FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL AND is_active=1 LIMIT 1").bind(a.tenant,partyId).first<Row>():null;
    if(partyId&&!company)return c.json(err("PARTY_NOT_FOUND","Seçili cari doğrulanamadı."),404);
    const settings=await readSettings(c,a.tenant);
    c.header("Cache-Control","private, no-store");return c.json({ok:true,data:{mainCompanySlug:a.tenant,partyId,defaults:dispatchDefaultsFromRecords(settings.carrier,company?.address,Boolean(partyId))}});
  });
  // Existing workflow-defaults JSON row is the sole profile store for the common editor.
  const workflowRow=(c:Context<Env>,tenant:string)=>{const key="workflow-defaults:"+tenant;return c.env.DB.prepare("SELECT data FROM json_store WHERE id=? AND scope='ISNET_BUSINESS_SETTINGS' AND main_company_slug=? AND file_name=?").bind(key,tenant,key).first<Row>();};
  const profileCompany=(c:Context<Env>,tenant:string,partyId:string)=>c.env.DB.prepare("SELECT address FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL AND is_active=1 LIMIT 1").bind(tenant,partyId).first<Row>();
  app.get("/api/e-belge/operator-party-defaults",async c=>{
    const a=await operatorAccess(c,"GET");if(!a)return c.json(err("FORBIDDEN","Firma erişimi gerekli."),403);
    const partyId=clean(c.req.query("partyId"));const company=partyId?await profileCompany(c,a.tenant,partyId):null;
    if(!company)return c.json(err("PARTY_NOT_FOUND","Seçili cari doğrulanamadı."),404);
    try{
      const [row,settings]=await Promise.all([workflowRow(c,a.tenant),readSettings(c,a.tenant)]);
      const view=partyDefaultsView(row?JSON.parse(row.data):{},partyId,dispatchDefaultsFromRecords(settings.carrier,company.address,true));
      c.header("Cache-Control","private, no-store");return c.json({ok:true,data:{mainCompanySlug:a.tenant,partyId,...view,canManage:canManagePolicy(a.role)}});
    }catch{return c.json(err("DEFAULTS_REVIEW_REQUIRED","Cari varsayılanı okunamadı veya çakışıyor."),409)}
  });
  app.put("/api/e-belge/operator-party-defaults",async c=>{
    const body=await c.req.json<Row>().catch(()=>null);if(!body)return c.json(err("INVALID_BODY","Varsayılan ayarlar gerekli."),400);
    const a=await operatorAccess(c,"PUT",body);if(!a||!canManagePolicy(a.role))return c.json(err("FORBIDDEN","Firma yönetimi yetkisi gerekli."),403);
    const partyId=clean(body.partyId),company=partyId?await profileCompany(c,a.tenant,partyId):null;
    if(!company)return c.json(err("PARTY_NOT_FOUND","Seçili cari doğrulanamadı."),404);
    if(typeof body.version!=="string")return c.json(err("DEFAULTS_INVALID","Profil sürümü gerekli."),400);
    try{
      const row=await workflowRow(c,a.tenant),key="workflow-defaults:"+a.tenant,version=crypto.randomUUID(),now=new Date().toISOString();
      const next=replacePartyDefault(row?JSON.parse(row.data):{},partyId,body.version,body.defaults,version,crypto.randomUUID()),data=JSON.stringify(next);
      const result=row?await c.env.DB.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope='ISNET_BUSINESS_SETTINGS' AND main_company_slug=? AND file_name=? AND data=?").bind(data,now,key,a.tenant,key,row.data).run():await c.env.DB.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,'ISNET_BUSINESS_SETTINGS',?,?,?,?,?) ON CONFLICT(id) DO NOTHING").bind(key,a.tenant,key,data,now,now).run();
      if(!result.meta.changes)return c.json(err("DEFAULTS_CONFLICT","Profil değişti. Yeniden okuyup düzenleyin."),409);
      const saved=await workflowRow(c,a.tenant);if(saved?.data!==data)return c.json(err("DEFAULTS_CONFLICT","Kayıt yeniden doğrulanamadı. Yeniden okuyun."),409);
      const settings=await readSettings(c,a.tenant);
      c.header("Cache-Control","private, no-store");return c.json({ok:true,data:{mainCompanySlug:a.tenant,partyId,...partyDefaultsView(JSON.parse(saved.data),partyId,dispatchDefaultsFromRecords(settings.carrier,company.address,true)),canManage:true}});
    }catch(e){const code=(e as Error).message;if(code==="DEFAULTS_CARRIER_VKN")return c.json(err(code,"Taşıyıcı firma VKN 10 rakam olmalıdır."),400);const conflict=code==="DEFAULTS_CONFLICT";return c.json(err(conflict?"DEFAULTS_CONFLICT":"DEFAULTS_INVALID",conflict?"Profil değişti veya çakışıyor. Yeniden okuyun.":"Varsayılan ayarlar doğrulanamadı."),conflict?409:400)}
  });
  app.get("/api/e-belge/operator-companies",async c=>{
    const a=await operatorAccess(c,"GET");if(!a)return c.json(err("FORBIDDEN","Firma yetkisi doğrulanamadı."),403);
    const q=clean(c.req.query("q")).slice(0,100);const items=c.req.query("recent")==="1"&&!q?(await c.env.DB.prepare(recentPartySql).bind(a.tenant).all<Row>()).results||[]:q.length<1?[]:(await c.env.DB.prepare("SELECT id,name,tax_no FROM companies WHERE main_company_slug=? AND deleted_at IS NULL AND is_active=1 AND (instr(upper(name),upper(?))>0 OR instr(COALESCE(tax_no,''),?)>0) ORDER BY name LIMIT 30").bind(a.tenant,q,q).all<Row>()).results||[];
    c.header("Cache-Control","no-store");return c.json({ok:true,data:{mainCompanySlug:a.tenant,items}});
  });
  app.patch("/api/e-belge/documents/:id/read-state",async c=>{
    const body=await c.req.json<Row>().catch(()=>null);if(!body)return c.json(err("INVALID_BODY","Okunma durumu gerekli."),400);
    const a=await operatorAccess(c,"PATCH",body);if(!a)return c.json(err("FORBIDDEN","Firma yetkisi doğrulanamadı."),403);
    if(!await operatorReadReady(c))return c.json(err("READ_SCHEMA_REQUIRED","Okunma durumu şeması henüz uygulanmadı."),503);
    const id=c.req.param("id"),state=clean(body.state);
    if(!["READ","UNREAD"].includes(state))return c.json(err("INVALID_STATE","Geçersiz okunma durumu."),400);
    const document=await c.env.DB.prepare("SELECT id FROM accounting_documents WHERE main_company_slug=? AND id=? AND deleted_at IS NULL AND direction='INCOMING' AND COALESCE(record_scope,'OFFICIAL')='OFFICIAL'").bind(a.tenant,id).first();
    if(!document)return c.json(err("NOT_FOUND","Gelen belge bulunamadı."),404);
    if(state==="READ")await c.env.DB.prepare("INSERT INTO accounting_document_read_state(main_company_slug,user_id,document_id,read_at) VALUES(?,?,?,?) ON CONFLICT(main_company_slug,user_id,document_id) DO UPDATE SET read_at=excluded.read_at").bind(a.tenant,a.userId,id,new Date().toISOString()).run();
    else await c.env.DB.prepare("DELETE FROM accounting_document_read_state WHERE main_company_slug=? AND user_id=? AND document_id=?").bind(a.tenant,a.userId,id).run();
    return c.json({ok:true,data:{mainCompanySlug:a.tenant,id,state}});
  });
  // Read-only command resolution; only the existing draft API can persist the result.
  app.post("/api/e-belge/operator-command/prepare",async c=>{
    const body=await c.req.json<Row>().catch(()=>null);
    if(!body)return c.json(err("INVALID_BODY","Komut gerekli."),400);
    const a=await operatorAccess(c,"POST",body);if(!a)return c.json(err("FORBIDDEN","Firma veya işlem yetkisi doğrulanamadı."),403);
    let intent;try{intent=parseDirectCommand(body.command)}catch(e){return c.json(err("COMMAND_UNSUPPORTED",(e as Error).message),400)}
    const companyRows=await c.env.DB.prepare("SELECT id,name,tax_no FROM companies WHERE main_company_slug=? AND deleted_at IS NULL AND is_active=1 AND (name=? COLLATE NOCASE OR tax_no=?) LIMIT 3").bind(a.tenant,intent.party,intent.party).all<Row>();
    const companies=companyRows.results||[];
    if(companies.length!==1)return c.json({ok:true,data:{mainCompanySlug:a.tenant,missing:[{field:"party",question:"Cari ünvanını tam olarak veya VKN ile belirtin."}],proposal:null}});
    const company=companies[0]!;
    // Exact, non-deduplicated model/product identities; ambiguous names require selection.
    const modelRows=await c.env.DB.prepare("SELECT id,model_name AS description FROM model_records WHERE main_company_slug=? AND deleted_at IS NULL AND (model_name=? COLLATE NOCASE OR model_code=? COLLATE NOCASE) LIMIT 3").bind(a.tenant,intent.item,intent.item).all<Row>();
    const productRows=await c.env.DB.prepare("SELECT id,name AS description,unit FROM products WHERE main_company_slug=? AND name=? COLLATE NOCASE LIMIT 3").bind(a.tenant,intent.item).all<Row>();
    const items=[...(modelRows.results||[]).map(x=>({id:"MODEL:"+x.id,description:x.description,unit:"C62"})),...(productRows.results||[]).map(x=>({id:"PRODUCT:"+x.id,description:x.description,unit:clean(x.unit)}))];
    if(items.length!==1)return c.json({ok:true,data:{mainCompanySlug:a.tenant,missing:[{field:"item",question:"Model/ürün adı tekil değil veya bulunamadı. Benzersiz model kodu kullanın ya da ortak editörden seçin."}],proposal:null}});
    const item=items[0]!;
    const today=new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Istanbul"});
    const defaultsReady=await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ebelge_command_defaults'").first();
    const defaults=defaultsReady?(await c.env.DB.prepare("SELECT id,version,payload FROM ebelge_command_defaults WHERE main_company_slug=? AND party_company_id=? AND catalog_id=? AND kind=? AND approved_by<>'' AND valid_from<=? AND valid_until>=? ORDER BY version DESC LIMIT 2").bind(a.tenant,company.id,item.id,intent.kind,today,today).all<Row>()).results||[]:[];
    if(defaults.length>1)return c.json({ok:true,data:{mainCompanySlug:a.tenant,missing:[{field:"defaults",question:"Çakışan aktif varsayılan kayıtları var; yönetici kontrolü gerekli."}],proposal:null}});
    const rule=defaults[0];
    const profileKey="workflow-defaults:"+a.tenant;
    const profileRow=await c.env.DB.prepare("SELECT data FROM json_store WHERE id=? AND scope='ISNET_BUSINESS_SETTINGS' AND main_company_slug=? AND file_name=?").bind(profileKey,a.tenant,profileKey).first<Row>();
    const workflow=storedWorkflowFields(profileRow?JSON.parse(profileRow.data):{},clean(company.id));
    if(workflow.conflict)return c.json({ok:true,data:{mainCompanySlug:a.tenant,missing:[{field:"defaults",question:"Birden fazla etkin cari/firma iş akışı profili var. Ayarları kontrol edin."}],proposal:null}});
    const values={...workflow.fields,...(rule?JSON.parse(rule.payload):{})};
    const provided=body.answers&&typeof body.answers==="object"?body.answers:{};
    const resolved=resolveDirectFields(intent,{partyId:clean(company.id),description:clean(item.description),catalogId:item.id,unit:clean(item.unit)},values,provided,today);
    if(resolved.missing.length)return c.json({ok:true,data:{mainCompanySlug:a.tenant,missing:resolved.missing,proposal:null}});
    let data;try{data=await verifiedDraft(c,a.tenant,resolved.payload,intent.kind)}catch(e){return c.json(err("INVALID_DRAFT",(e as Error).message),400)}
    const enabled=await selections(c,a.tenant);
    const providers=Object.keys(enabled.selected).filter(k=>k!=="MANUAL"&&enabled.selected[k]&&enabled.enabled[k]);
    const providerKey=providers.length===1?providers[0]:"";
    c.header("Cache-Control","no-store");
    const proposal={kind:intent.kind,providerKey,payload:{...data,partyName:company.name,partyTaxNo:company.tax_no||""},provenance:resolved.provenance,rule:rule?{id:rule.id,version:rule.version}:null,workflowProfile:workflow.source,sendAllowed:false};
    if(body.saveDraft!==true)return c.json({ok:true,data:{mainCompanySlug:a.tenant,missing:[],proposal}});
    const id=clean(body.id);if(!idOk(id))return c.json(err("INVALID_DRAFT","İşlem kimliği geçersiz."),400);
    if(!await readiness(c))return c.json(err("DRAFT_SCHEMA_REQUIRED","Taslak şeması üretim onayı bekliyor."),503);
    const commandHash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(clean(body.command)))),n=>n.toString(16).padStart(2,"0")).join("");
    const saved=await persistNewDraft(c,a,id,intent.kind,providerKey,data,company,{source:"REV3_COMMAND",commandHash,provenance:resolved.provenance,rule:proposal.rule,workflowProfile:workflow.source,sendAllowed:false});
    if(!saved)return c.json(err("DRAFT_CONFLICT","İşlem kimliği kayıtlı veya varsayılanlar değişti. Taslak listesini kontrol edin."),409);
    return c.json({ok:true,data:{mainCompanySlug:a.tenant,missing:[],proposal,draft:saved}},201);
  });
  app.get("/api/e-belge/operator-incoming-source-review",async c=>{
    const a=await operatorAccess(c,"GET");if(!a)return c.json(err("FORBIDDEN","Firma erişimi gerekli."),403);
    const partyId=clean(c.req.query("partyId")),documentId=clean(c.req.query("documentId"));
    if(!partyId||!documentId||partyId.length>100||documentId.length>100)return c.json(err("INVALID_SOURCE","Cari ve kaynak kimliği gerekli."),400);
    if(!await readiness(c))return c.json(err("DRAFT_SCHEMA_REQUIRED","Taslak şeması hazır değil."),503);
    c.header("Cache-Control","private, no-store");
    try{const result=await readIncomingSourceReview(c.env.DB,a.tenant,partyId,documentId);const authorization=result?await readDocumentRole(c.env.DB,a.tenant,documentId,partyId):null;const approver=await getAuthenticatedUser(c);return result?c.json({ok:true,data:{mainCompanySlug:a.tenant,...result,authorization,canApproveRole:Boolean(approver&&accountingAccess(approver,"POST","/api/e-belge/operator-incoming-source-review/approve"))}}):c.json(err("SOURCE_NOT_FOUND","Gelen kaynak bu firmada bulunamadı."),404);}catch{return c.json(err("SOURCE_REVIEW_UNAVAILABLE","Kaynak veya rezervasyon doğrulanamadı."),503);}
  });
  app.post("/api/e-belge/operator-incoming-source-review/approve",async c=>{
    const b=await c.req.json<Row>().catch(()=>null);
    if(!b||b.confirmed!==true||typeof b.documentId!=="string"||typeof b.partyId!=="string"||!b.documentId.trim()||!b.partyId.trim()||b.documentId.length>100||b.partyId.length>100||!["CUSTOMER_WORK","SUPPLIER_PURCHASE"].includes(b.role)||typeof b.expectedToken!=="string"||!/^[a-f0-9]{64}$/.test(b.expectedToken)||typeof b.sourceNote!=="string"||b.sourceNote.trim().length<10||b.sourceNote.trim().length>1000)return c.json(err("ROLE_REVIEW_INPUT","Belge iş türü, açık onay ve kanıt açıklaması gerekli."),422);
    const a=await operatorAccess(c,"POST",b);if(!a)return c.json(err("FORBIDDEN","Belge rolü onay yetkisi gerekli."),403);
    if(!await roleSchemaReady(c.env.DB))return c.json(err("ROLE_SCHEMA_REQUIRED","Belge rolü şeması hazır değil."),503);
    try{
     const ok=await approveDocumentRole(c.env.DB,a.tenant,b.documentId,b.partyId,a.userId,b.role,b.sourceNote.trim(),b.expectedToken);
     if(!ok)return c.json(err("ROLE_REVIEW_CONFLICT","Kaynak, XML, cari veya mevcut belge rolü değişmiş."),409);
     const authorization=await readDocumentRole(c.env.DB,a.tenant,b.documentId,b.partyId);
     if(authorization.state!==b.role)return c.json(err("ROLE_REVIEW_CONFLICT","Belge rolü yeniden doğrulanamadı."),409);
     return c.json({ok:true,data:{mainCompanySlug:a.tenant,documentId:b.documentId,partyId:b.partyId,authorization,sendAllowed:false}});
    }catch{return c.json(err("ROLE_REVIEW_UNAVAILABLE","Belge rolü kaydı doğrulanamadı; yeniden okuyun."),503);}
  });
  // Open only the existing draft referenced by an exact source diagnostic; no create/update.
  app.get("/api/e-belge/operator-existing-dispatch-draft",async c=>{
    const a=await operatorAccess(c,"GET");if(!a)return c.json(err("FORBIDDEN","Firma erişimi gerekli."),403);
    const id=clean(c.req.query("draftId")),documentId=clean(c.req.query("documentId")),partyId=clean(c.req.query("partyId")),version=Number(c.req.query("version"));
    if(!idOk(id)||!documentId||documentId.length>100||!partyId||partyId.length>100||!Number.isSafeInteger(version)||version<1)return c.json(err("INVALID_SOURCE","Geçerli taslak, kaynak ve sürüm gerekli."),400);
    if(!await readiness(c))return c.json(err("DRAFT_SCHEMA_REQUIRED","Taslak şeması hazır değil."),503);
    c.header("Cache-Control","private, no-store");
    const row=await c.env.DB.prepare("SELECT "+select+" FROM accounting_document_drafts a WHERE a.main_company_slug=? AND a.id=? AND a.kind='DISPATCH' AND a.party_company_id=? AND EXISTS(SELECT 1 FROM accounting_documents d WHERE d.main_company_slug=a.main_company_slug AND d.id=? AND d.party_company_id=a.party_company_id AND d.direction='INCOMING' AND d.document_type='GELEN_IRSALIYE' AND d.deleted_at IS NULL)").bind(a.tenant,id,partyId,documentId).first<Row>();
    if(!row)return c.json(err("NOT_FOUND","Kaynakla ilişkili taslak bulunamadı."),404);
    const draft:Row=safeDraftListRow(row);
    if(draft.unreadable||!Array.isArray(draft.payload?.lines)||!["DRAFT","CHECKED"].includes(draft.state)||draft.version!==version||draft.payload?.partyId!==partyId||draft.payload?.scenario!=="TEMELIRSALIYE"||!draft.payload?.lines.some((l:Row)=>l.sourceDocumentId===documentId&&clean(l.sourceLineId)))return c.json(err("SOURCE_DRAFT_CHANGED","Taslak veya kaynak ilişkisi değişmiş. Kaynak kontrolünü yenileyin."),409);
    return c.json({ok:true,data:{mainCompanySlug:a.tenant,documentId,partyId,draft}});
  });
  app.get("/api/e-belge/operator-dispatch-sources",async c=>{
    const a=await operatorAccess(c,"GET");if(!a)return c.json(err("FORBIDDEN","Firma erişimi gerekli."),403);
    if(!await readiness(c))return c.json(err("DRAFT_SCHEMA_REQUIRED","Taslak şeması üretim onayı bekliyor."),503);
    const partyId=clean(c.req.query("partyId")),documentNo=clean(c.req.query("documentNo")),documentId=clean(c.req.query("documentId"));
    const targetKind=kindOf(c.req.query("targetKind")||"INVOICE");if(!targetKind)return c.json(err("INVALID_KIND","Hedef belge türü geçersiz."),400);
    const customer=partyId?await party(c,a.tenant,partyId):null;
    if(!customer||documentNo.length>100||documentId.length>100)return c.json(err("INVALID_SOURCE","Aktif cari ve geçerli kaynak gerekli."),400);
    const exact=Boolean(documentNo||documentId),page=exact?1:Math.min(10000,Math.max(1,Math.trunc(Number(c.req.query("page"))||1))),limit=exact?200:100;
    const rows=(await c.env.DB.prepare(targetKind==="DISPATCH"?(exact&&documentId&&await reviewedDualParty(c,a.tenant,partyId)?incomingReviewedSourceBrowseSql:incomingSourceBrowseSql):sourceBrowseSql).bind(a.tenant,partyId,documentNo,documentNo,documentId,documentId,limit+1,(page-1)*limit).all<Row>()).results||[];
    if(exact&&targetKind==="INVOICE"){
      const billed=(await c.env.DB.prepare(billedOutgoingSourceSql).bind(a.tenant,partyId,documentNo,documentNo,documentId,documentId).all<Row>()).results||[];
      if(billed.length)return c.json(err("SOURCE_ALREADY_INVOICED","Bu irsaliyeye fatura kesilmiştir. Fatura: "+billed[0].invoiceNo+". İkinci fatura oluşturulamaz."),409);
      if(rows.length&&rows.every(r=>Number(r.invoiceDraftReserved)===1))return c.json(err("SOURCE_INVOICE_RESERVED","Bu irsaliye için aktif fatura taslağı mevcut. Mevcut taslağı açın."),409);
    }
    if(exact&&(rows.length>200||new Set(rows.map(r=>r.documentId)).size>1))return c.json(err("SOURCE_REVIEW_REQUIRED","Kaynak belge tekil değil veya kalem sınırı aşıldı."),409);
    // Quantity SQL filters invalid lines; an exact conversion may never silently omit them.
    if(exact&&rows.length&&rows.some(r=>Number(r.sourceLineCount)!==rows.length||!clean(r.lineId)||!clean(r.description)||!clean(r.unit)))return c.json(err("SOURCE_LINES_INCOMPLETE","Kaynağın tüm kalemleri okunamadı. Belgenin XML ve miktarlarını inceleyin."),409);
    c.header("Cache-Control","no-store");
    return c.json({ok:true,data:{mainCompanySlug:a.tenant,partyId,documentNo,documentId,targetKind,party:{id:customer.id,name:customer.name,taxNo:customer.tax_no||""},page,hasMore:rows.length>limit,items:rows.slice(0,limit).map(r=>({documentId:r.documentId,documentNo:r.documentNo,issueDate:r.issueDate,lineId:r.lineId,description:r.description,unit:r.unit,quantity:r.quantity,reservedQuantity:Number(r.reservedMilli)/1000,sourceState:targetKind==="INVOICE"&&Number(r.invoiceDraftReserved)===1?"INVOICE_DRAFT_RESERVED":Number(r.reservedMilli)>=Math.round(Number(r.quantity)*1000)?"FULLY_ALLOCATED":Number(r.reservedMilli)>0?"PARTIAL":"OPEN",internalRemaining:targetKind==="INVOICE"&&Number(r.invoiceDraftReserved)===1?0:Math.max(0,Math.round(Number(r.quantity)*1000)-Number(r.reservedMilli))/1000})),sourceCoverage:exact&&rows.length>0?"ALL_CANONICAL_LINES":"NOT_VERIFIED",officialRemainingVerified:false}});
  });
  // One source per atomic draft; UI can batch a bounded number of explicit selections.
  app.post("/api/e-belge/operator-source-invoice-draft",async c=>{
    const body=await c.req.json<Row>().catch(()=>null);
    if(!body||body.confirmInternalDraft!==true||!idOk(body.id)||typeof body.partyId!=="string"||typeof body.documentId!=="string"||!body.partyId.trim()||!body.documentId.trim()||body.partyId.length>100||body.documentId.length>100||body.partyId!==body.partyId.trim()||body.documentId!==body.documentId.trim()||!["TICARIFATURA","TEMELFATURA"].includes(body.scenario)||body.currency!=="TRY")return c.json(err("SOURCE_DRAFT_INPUT","Cari, kaynak, normal fatura senaryosu ve açık iç taslak onayı gerekli."),400);
    const a=await operatorAccess(c,"POST",body);if(!a)return c.json(err("FORBIDDEN","Taslak oluşturma yetkisi gerekli."),403);
    if(!await readiness(c))return c.json(err("DRAFT_SCHEMA_REQUIRED","Taslak şeması hazır değil."),503);
    const company=await c.env.DB.prepare("SELECT id,name,tax_no FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL AND is_active=1 AND UPPER(COALESCE(NULLIF(company_type,''),type,''))='CUSTOMER'").bind(a.tenant,body.partyId).first<Row>();
    if(!company)return c.json(err("INVALID_PARTY","Aktif müşteri doğrulanamadı."),409);
    const enabled=await selections(c,a.tenant);if(!enabled.selected.ISNET||!enabled.enabled.ISNET)return c.json(err("INVALID_PROVIDER","İşNet bu firma için etkin ve seçili değil."),409);
    const id=clean(body.id),context={source:"BATCH_SOURCE_INVOICE",documentId:body.documentId,priceState:"REVIEW_REQUIRED",taxState:"REVIEW_REQUIRED",sendAllowed:false};
    try{
      const prior=await read(c,a.tenant,id);
      if(prior){
        if(prior.kind!=="INVOICE"||prior.provider_key!=="ISNET"||prior.party_company_id!==body.partyId||prior.creation_context?.source!==context.source||prior.creation_context?.documentId!==body.documentId||prior.payload?.scenario!==body.scenario||prior.payload?.currency!==body.currency||prior.state==="CANCELLED")return c.json(err("DRAFT_CONFLICT","İşlem kimliği başka kayda ait veya iptal edilmiş."),409);
        return c.json({ok:true,data:{mainCompanySlug:a.tenant,draftId:id,state:prior.state,existing:true,sendAllowed:false}});
      }
      const rows=await c.env.DB.prepare(sourceBrowseSql).bind(a.tenant,body.partyId,"","",body.documentId,body.documentId,201,0).all<Row>();
      if(!rows.success||!Array.isArray(rows.results))throw Error("SOURCE_READ_FAILED");
      const today=new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Istanbul"});
      const data=buildSourceInvoiceDraft(rows.results,body.documentId,body.partyId,body.scenario,today);
      const saved=await persistNewDraft(c,a,id,"INVOICE","ISNET",data,company,context,fullSourceInvoiceGuard(a.tenant,body.partyId,body.documentId,data));
      if(!saved||saved.state!=="DRAFT"||saved.version!==1)return c.json(err("DRAFT_CONFLICT","Kaynak veya rezervasyon değişti. Taslak listesini yenileyin."),409);
      return c.json({ok:true,data:{mainCompanySlug:a.tenant,draftId:saved.id,state:saved.state,existing:false,sendAllowed:false}},201);
    }catch(e){if((e as Error).message==="SOURCE_NOT_COMPLETE")return c.json(err("SOURCE_NOT_COMPLETE","Kaynağın bütün kalemleri veya rezervasyonu doğrulanamadı."),409);console.error("EBELGE_SOURCE_DRAFT_UNVERIFIED");return c.json(err("SOURCE_DRAFT_UNVERIFIED","Sonuç doğrulanamadı; yeniden denemeden önce taslakları kontrol edin."),503)}
  });
  const base="/api/e-belge/operator-drafts";
  app.get(base,async c=>{
    const a=await operatorAccess(c,"GET");if(!a)return c.json(err("FORBIDDEN","Firma veya muhasebe yetkisi doğrulanamadı."),403);
    if(!await readiness(c))return c.json(err("DRAFT_SCHEMA_REQUIRED","Taslak veri şeması henüz onaylanıp uygulanmadı."),503);
    const kind=kindOf(c.req.query("kind"));if(!kind)return c.json(err("INVALID_KIND","Belge türü seçin."),400);
    const page=Math.min(100000,Math.max(1,Math.trunc(Number(c.req.query("page"))||1)));
    const state=clean(c.req.query("state")).toUpperCase()||"ACTIVE";
    if(!["ACTIVE","DRAFT","CHECKED","CANCELLED","REVIEW_REQUIRED"].includes(state))return c.json(err("INVALID_STATE","Taslak durumu geçersiz."),400);
    const family=clean(c.req.query("family")).toUpperCase()||"ALL";
    if(!["ALL","EINVOICE","ARCHIVE"].includes(family)||(kind!=="INVOICE"&&family!=="ALL"))return c.json(err("INVALID_FAMILY","Taslak ailesi geçersiz."),400);
    const clause=(state==="ACTIVE"?"state IN ('DRAFT','CHECKED')":state==="REVIEW_REQUIRED"?draftReviewPredicate:"state=?")+draftFamilyPredicate(family);
    const args=state==="ACTIVE"||state==="REVIEW_REQUIRED"?[a.tenant,kind]:[a.tenant,kind,state];
    const [result,count]=await Promise.all([
      c.env.DB.prepare("SELECT "+select+" FROM accounting_document_drafts WHERE main_company_slug=? AND kind=? AND "+clause+" ORDER BY updated_at DESC,id LIMIT 50 OFFSET ?").bind(...args,(page-1)*50).all<Row>(),
      c.env.DB.prepare("SELECT COUNT(*) n FROM accounting_document_drafts WHERE main_company_slug=? AND kind=? AND "+clause).bind(...args).first<Row>()
    ]);
    c.header("Cache-Control","no-store");
    return c.json({ok:true,data:{mainCompanySlug:a.tenant,items:(result.results||[]).map(safeDraftListRow),total:Number(count?.n||0),page,pageSize:50}});
  });
  app.post(base,async c=>{
    const body=await c.req.json<Row>().catch(()=>null);
    if(!body)return c.json(err("INVALID_BODY","Taslak verisi gerekli."),400);
    const a=await operatorAccess(c,"POST",body);if(!a)return c.json(err("FORBIDDEN","Taslak oluşturma yetkisi gerekli."),403);
    if(!await readiness(c))return c.json(err("DRAFT_SCHEMA_REQUIRED","Taslak şeması üretim onayı bekliyor."),503);
    const kind=kindOf(body.kind),id=clean(body.id);
    if(!kind||!idOk(id))return c.json(err("INVALID_DRAFT","Geçerli taslak kimliği ve türü gerekli."),400);
    let data;try{data=await verifiedDraft(c,a.tenant,body.payload,kind)}catch(e){return c.json(err("INVALID_DRAFT",(e as Error).message),400)}
    const company=await party(c,a.tenant,data.partyId);
    if(!company)return c.json(err("INVALID_PARTY","Cari bu firmaya ait aktif kayıt değil."),400);
    const provider=clean(body.providerKey).toUpperCase();
    if(provider){
      const enabled=await selections(c,a.tenant);
      if(provider==="MANUAL"||!enabled.selected[provider]||!enabled.enabled[provider])return c.json(err("INVALID_PROVIDER","Seçili sağlayıcı firma için etkin değil."),400);
    }
    const saved=await persistNewDraft(c,a,id,kind,provider,data,company);
    if(!saved)return c.json(err("DRAFT_CONFLICT","Taslak kimliği, kaynak irsaliye veya ayrılabilir miktar değişti. Listeyi yenileyin."),409);
    return c.json({ok:true,data:{mainCompanySlug:a.tenant,draft:saved}},201);
  });
  app.patch(base+"/:id",async c=>{
    const body=await c.req.json<Row>().catch(()=>null);
    if(!body)return c.json(err("INVALID_BODY","Taslak verisi gerekli."),400);
    const a=await operatorAccess(c,"PATCH",body);if(!a)return c.json(err("FORBIDDEN","Taslak güncelleme yetkisi gerekli."),403);
    if(!await readiness(c))return c.json(err("DRAFT_SCHEMA_REQUIRED","Taslak şeması üretim onayı bekliyor."),503);
    const id=clean(c.req.param("id")),version=Number(body.version);
    if(!idOk(id)||!Number.isSafeInteger(version)||version<1)return c.json(err("INVALID_VERSION","Geçerli kayıt sürümü gerekli."),400);
    const old=await read(c,a.tenant,id);if(!old)return c.json(err("NOT_FOUND","Taslak bulunamadı."),404);
    if(old.version!==version)return c.json(err("DRAFT_CONFLICT","Taslak değişti. Listeyi yenileyin; eski veri üzerine yazılmadı."),409);
    if(!["SAVE","CHECK","CANCEL"].includes(body.action))return c.json(err("INVALID_ACTION","Kaydet, kontrol et veya iptal seçin."),400);
    if(old.state==="CANCELLED")return c.json(err("DRAFT_CANCELLED","İptal edilmiş taslak değiştirilemez."),409);
    const sendGuard=prodDraftEditGuard(a.tenant,id);
    if(body.action==="CANCEL"){
      const deleteAccess=await operatorAccess(c,"DELETE",body);
      if(!deleteAccess)return c.json(err("FORBIDDEN","Taslak iptal yetkisi gerekli."),403);
      const changed=await c.env.DB.prepare("UPDATE accounting_document_drafts SET state='CANCELLED',version=version+1,updated_by=?,updated_at=? WHERE main_company_slug=? AND id=? AND version=? AND state IN ('DRAFT','CHECKED')"+sendGuard.sql).bind(a.userId,new Date().toISOString(),a.tenant,id,version,...sendGuard.args).run();
      if(changed.meta.changes!==1)return c.json(err("DRAFT_CONFLICT","Taslak başka bir oturumda değişti."),409);
      const saved=await read(c,a.tenant,id);
      if(!saved||saved.version!==version+1||saved.state!=="CANCELLED")return c.json(err("DRAFT_CONFLICT","İptal sonucu doğrulanamadı."),409);
      return c.json({ok:true,data:{mainCompanySlug:a.tenant,draft:saved}});
    }
    let data;try{data=await verifiedDraft(c,a.tenant,body.action==="CHECK"?old.payload:body.payload,old.kind)}catch(e){return c.json(err("INVALID_DRAFT",(e as Error).message),400)}
    const company=await party(c,a.tenant,data.partyId);if(!company)return c.json(err("INVALID_PARTY","Cari kaydı artık geçerli değil."),400);
    if(body.action==="CHECK"&&data.blockingWarnings.length)return c.json(err("CONTROL_REQUIRED",data.blockingWarnings.join(" ")),409);
    let aiControl:Row|null=null;
    if(body.action==="CHECK"){
      // CHECKED is internal only, including the atomic source reservation guard below. It does not certify external quantity, UBL or official send.
      const user=await getAuthenticatedUser(c);
      if(!user||!accountingAccess(user,"POST","/api/e-belge/operator-drafts/approve"))return c.json(err("FORBIDDEN","Taslak kontrolü için onay yetkisi gerekli."),403);
      let policy:Awaited<ReturnType<typeof aiPolicy>>|null=null;
      try{policy=await aiPolicy(c,a.tenant)}catch{/* deterministic validation remains available */}
      if(policy?.aiEnabled){
        let result:Awaited<ReturnType<typeof draftAiReview>>|null=null;
        try{result=await draftAiReview(c,a,data,old.kind)}catch{/* unavailable */}
        if(result?.code==="AI_CONTROL_REVIEW")return c.json(err("AI_CONTROL_REVIEW",result.message||"Kalemleri inceleyin."),409);
        aiControl=result?.ok?{...result,status:"PASS"}:{status:"UNAVAILABLE",code:result?.code||"AI_CONTROL_UNAVAILABLE"};
      }else aiControl={status:policy?"NOT_REQUESTED":"UNAVAILABLE"};
    }
    const payload=JSON.stringify({...data,partyName:company.name,partyTaxNo:company.tax_no||"",...(aiControl?{aiControl}: {})}),state=body.action==="CHECK"?"CHECKED":"DRAFT";
    const oldSources=old.payload.lines.filter((l:Row)=>l.sourceLineId);
    if(oldSources.length&&(old.payload.partyId!==data.partyId||!data.lines.some((l:Row)=>l.sourceLineId)||oldSources.some((l:Row)=>!data.lines.some((n:Row)=>n.sourceDocumentId===l.sourceDocumentId&&n.sourceLineId===l.sourceLineId))))return c.json(err("SOURCE_IDENTITY_LOCKED","Kaydedilmiş kaynak kalemleri ve cari değiştirilemez. Gerekirse taslağı iptal edip yeniden oluşturun."),409);
    const reviewedDual=body.action==="SAVE"&&old.kind==="DISPATCH"&&data.lines.every((l:Row)=>l.sourceLineId)&&new Set(data.lines.map((l:Row)=>l.sourceDocumentId)).size===1&&await reviewedDualParty(c,a.tenant,data.partyId);
    const guard=data.lines.some((l:Row)=>l.sourceLineId)?sourceReservationGuard(a.tenant,id,data.partyId,payload,old.kind,reviewedDual):{sql:"",args:[]};
    const changed=await c.env.DB.prepare("UPDATE accounting_document_drafts SET payload=?,party_company_id=?,state=?,version=version+1,updated_by=?,updated_at=? WHERE main_company_slug=? AND id=? AND version=?"+guard.sql+sendGuard.sql).bind(payload,data.partyId,state,a.userId,new Date().toISOString(),a.tenant,id,version,...guard.args,...sendGuard.args).run();
    if(changed.meta.changes!==1)return c.json(err("DRAFT_CONFLICT","Taslak veya kaynak miktarı değişti; üzerine yazılmadı."),409);
    const saved=await read(c,a.tenant,id);
    if(!saved||saved.version!==version+1)return c.json(err("DRAFT_CONFLICT","Kayıt yeniden okunurken sürüm değişti. Listeyi yenileyin."),409);
    return c.json({ok:true,data:{mainCompanySlug:a.tenant,draft:saved}});
  });
}

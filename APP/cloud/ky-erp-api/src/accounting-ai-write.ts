// @ts-nocheck
import type { Context } from "hono";

type AppEnv={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,any>;

export const ACCOUNTING_AI_ACTION_SCOPE="KYERP_AI_ACTION";
const ACTION_TTL_MS=30*60*1000;
const text=(v:unknown)=>v==null?"":String(v).trim();
const upper=(v:unknown)=>text(v).toLocaleUpperCase("tr-TR").replace(/İ/g,"I");
const num=(v:unknown)=>{const n=Number(v??0);return Number.isFinite(n)?n:0};
const now=()=>new Date().toISOString();
const json=(v:unknown)=>{if(v&&typeof v==="object"&&!Array.isArray(v))return v as Row;try{const p=JSON.parse(text(v)||"{}");return p&&typeof p==="object"&&!Array.isArray(p)?p:{}}catch{return{}}};
const normalize=(v:unknown)=>upper(v).replace(/ı/g,"I").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^A-Z0-9]+/g," ").replace(/\s+/g," ").trim();

export function canWriteAccounting(user:Row){
  if(["ADMIN","SUPER_ADMIN"].includes(upper(user?.role)))return true;
  return Array.isArray(user?.permissions)&&user.permissions.some((p:Row)=>upper(p.moduleKey||p.module_key)==="MUHASEBE"&&Boolean(p.canView??p.can_view)&&Boolean(p.canCreate??p.can_create));
}

const datePattern=/\b(?:20\d\d[./-]\d{1,2}[./-]\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]20\d\d)\b/g;
export function parseAccountingAmount(message:string){
  const raw=text(message).replace(datePattern," ").replace(/\u00a0/g," ");
  const m=raw.match(/(?<![\d.,+\-])(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[,.]\d{1,2})?)\s*(bin\b)?\s*(₺|tl\b|lira(?:lık)?\b)?/iu);
  if(!m||/[-+−]\s*\d/.test(raw)||(!m[2]&&!m[3])||/\d|eksi|dolar|euro|kuruş|milyon|usd|eur|[$€]/iu.test(raw.replace(m[0]," ")))return 0;
  const n=Number(m[1].replace(/\.(?=\d{3}(?:[.,]|$))/g,"").replace(",","."))*(m[2]?1000:1);
  return n>0&&Number.isSafeInteger(Math.round(n*100))?Math.round(n*100)/100:0;
}
export function parseAccountingDate(message:string,referenceDate=new Date()){
  const dates=text(message).match(datePattern)||[], clean=normalize(message);
  const relative=clean.match(/\b(?:DUN|BUGUN)\b/g)||[];
  if(dates.length+relative.length>1||/\b(?:YARIN|ONCEKI|GECEN|HAFTA|OCAK|SUBAT|MART|NISAN|MAYIS|HAZIRAN|TEMMUZ|AGUSTOS|EYLUL|EKIM|KASIM|ARALIK)\b/.test(clean))return "";
  if(!dates.length)return new Date(referenceDate.getTime()+10800000-(relative[0]==="DUN"?86400000:0)).toISOString().slice(0,10);
  const parts=dates[0].split(/[./-]/).map(Number);
  const [y,m,d]=parts[0]>999?parts:parts.reverse();
  const valid=new Date(Date.UTC(y,m-1,d));
  return valid.getUTCMonth()===m-1&&valid.getUTCDate()===d?valid.toISOString().slice(0,10):"";
}

export function detectAccountingActionKind(message:string){
  const m=normalize(message);
  if(message.includes("?")||/\b(MI|MU|NASIL|KAC|NEDEN|NE|YAPMA|GIRME|GIRMEYIN|DEGIL|IPTAL|SIL|ORNEK|TEST|KAYDETME|EKLEME|YAZMA|SAKIN|VAZGEC|DUR)\b/.test(m))return "";
  if(!/\b(GIR|KAYDET|EKLE|YAZ|ISLE|OLUSTUR)\b/.test(m)&&!/\bACILIS\s+BAKIYE/.test(m))return "";
  if(/\bBORC\b/.test(m)&&/\bALACAK\b/.test(m))return "";
  if([/\bTAHSIL(AT)?\b/,/\bODEME\b/,/\b(GIDER|MASRAF)\b/,/\b(BORC|ALACAK)\b/].filter(r=>r.test(m)).length>1)return "";
  if(/\bACILIS\s+BAKIYE/.test(m))return"OPENING_BALANCE";
  if(/\b(TAHSIL|TAHSILAT)\b|ODEME\s+AL/.test(m))return"COLLECTION";
  if(/\b(GIDER|MASRAF)\b/.test(m)&&!/\b(ODEME|ODE)\b/.test(m))return"MANUAL_EXPENSE";
  if(/\b(ODEME|ODE)\b/.test(m))return"PAYMENT";
  if(/\bBORC\b/.test(m))return"DEBIT";
  if(/\bALACAK\b/.test(m))return"CREDIT";
  return"";
}

export function detectAccountingRecordScope(message:string){const m=normalize(message);return/IC KAYIT|GAYRI RESMI|GAYRIRESMI|DAHILI/.test(m)?"INTERNAL":/\bRESMI\b/.test(m)?"OFFICIAL":"INTERNAL";}
export function detectAccountingPaymentMethod(message:string){const m=normalize(message);if(/NAKIT/.test(m))return"NAKIT";if(/HAVALE|EFT|BANKA/.test(m))return"BANKA";if(/KART/.test(m))return"KART";if(/CEK/.test(m))return"CEK";return"";}

async function resolveCompany(c:Context<AppEnv>,slug:string,message:string){
  const companies=(await c.env.DB.prepare(`SELECT id,name,normalized_name,current_balance FROM companies WHERE main_company_slug=? AND COALESCE(is_active,1)=1 AND deleted_at IS NULL ORDER BY LENGTH(name) DESC`).bind(slug).all<Row>().catch(()=>({results:[]}))).results||[];
  const aliases=(await c.env.DB.prepare(`SELECT a.company_id,a.raw_name,a.normalized_name FROM company_aliases a JOIN companies c ON c.id=a.company_id AND c.main_company_slug=a.main_company_slug WHERE a.main_company_slug=? AND COALESCE(a.is_active,1)=1 AND a.deleted_at IS NULL AND c.deleted_at IS NULL`).bind(slug).all<Row>().catch(()=>({results:[]}))).results||[];
  const msg=normalize(message),candidates:Row[]=[];
  for(const company of companies){const names=[company.name,company.normalized_name,...aliases.filter(a=>text(a.company_id)===text(company.id)).flatMap(a=>[a.raw_name,a.normalized_name])].map(normalize).filter(x=>x.length>=3);const best=names.filter(n=>(" "+msg+" ").includes(" "+n+" ")).sort((a,b)=>b.length-a.length)[0];if(best)candidates.push({company,score:best.length,matched:best});}
  candidates.sort((a,b)=>b.score-a.score);if(!candidates.length)return{company:null,ambiguous:false};
  if(candidates[1]&&text(candidates[1].company.id)!==text(candidates[0].company.id))return{company:null,ambiguous:true};
  return{company:candidates[0].company,ambiguous:false};
}

async function putAction(c:Context<AppEnv>,slug:string,action:Row){
  const ts=now(),payload={...action,updatedAt:ts};const existing=await c.env.DB.prepare(`SELECT id FROM json_store WHERE scope=? AND file_name=? AND main_company_slug=? LIMIT 1`).bind(ACCOUNTING_AI_ACTION_SCOPE,action.id,slug).first<Row>();
  if(existing?.id)await c.env.DB.prepare(`UPDATE json_store SET data=?,updated_at=? WHERE id=?`).bind(JSON.stringify(payload),ts,existing.id).run();
  else await c.env.DB.prepare(`INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),ACCOUNTING_AI_ACTION_SCOPE,slug,action.id,JSON.stringify(payload),ts,ts).run();
  return payload;
}

export async function proposeAccountingAction(c:Context<AppEnv>,slug:string,user:Row,message:string){
  if(!canWriteAccounting(user))return null;
  const kind=detectAccountingActionKind(message);if(!kind)return null;
  const amount=parseAccountingAmount(message);if(!(amount>0))return{blocked:true,code:"AMOUNT_REQUIRED",message:"Muhasebe işlemi algılandı ancak tutar net değil."};
  const resolved=await resolveCompany(c,slug,message);if(resolved.ambiguous||(kind!=="MANUAL_EXPENSE"&&!resolved.company))return{blocked:true,code:resolved.ambiguous?"COMPANY_AMBIGUOUS":"COMPANY_REQUIRED",message:resolved.ambiguous?"Firma adı birden fazla cariyle eşleşiyor; işlem oluşturulmadı.":"Muhasebe işlemi algılandı ancak firma kesin eşleşmedi."};
  const normalizedMessage=normalize(message);let transactionType=kind;
  if(kind==="OPENING_BALANCE"&&/\b(TAHSILAT|ODEME|GIDER|MASRAF)\b/.test(normalizedMessage))return {blocked:true,code:"AMBIGUOUS_ACTION",message:"Açılış bakiyesini ayrı bir komut olarak girin."};
  if(kind==="OPENING_BALANCE"){
    if(/\bALACAK\b/.test(normalizedMessage))transactionType="CREDIT";else if(/\bBORC\b/.test(normalizedMessage))transactionType="DEBIT";else return{blocked:true,code:"OPENING_DIRECTION_REQUIRED",message:"Açılış bakiyesinde borç veya alacak yönü belirtilmelidir."};
  }
  const id=crypto.randomUUID(),scope=detectAccountingRecordScope(message),company=resolved.company||null,method=detectAccountingPaymentMethod(message),date=parseAccountingDate(message);
  if(!date)return {blocked:true,code:"DATE_INVALID",message:"Tarihi gün.ay.yıl biçiminde netleştirin."};
  const action={id,type:kind,status:"PENDING",mainCompanySlug:slug,actorUserId:text(user?.id),actorName:text(user?.name||user?.email),companyId:text(company?.id)||null,companyName:text(company?.name)||"Genel gider",amount,date,recordScope:scope,recordType:scope==="OFFICIAL"?"RESMI":"GAYRI_RESMI",paymentMethod:method,transactionType,description:text(message).slice(0,500),source:"KY_ERP_AI",createdAt:now(),expiresAt:new Date(Date.now()+ACTION_TTL_MS).toISOString()};
  await putAction(c,slug,action);
  return{...action,label:`${company?.name||"Genel gider"} · ${amount.toLocaleString("tr-TR")} TL · ${kind==="PAYMENT"?"Ödeme":kind==="COLLECTION"?"Tahsilat":kind==="MANUAL_EXPENSE"?"Gider":kind==="OPENING_BALANCE"?"Açılış Bakiyesi":kind}`};
}

async function tableColumns(c:Context<AppEnv>,table:string){const rows=(await c.env.DB.prepare(`PRAGMA table_info(${table})`).all<Row>()).results||[];return new Set(rows.map(r=>text(r.name)));}
async function insertMovement(c:Context<AppEnv>,data:Row,guard:string,params:unknown[]){
  const table="current_account_movements",cols=await tableColumns(c,table);
  if(!["id","main_company_slug","company_id","amount","balance_after","movement_date"].every(k=>cols.has(k)))throw Error("MOVEMENT_SCHEMA");
  const entries=Object.entries(data).filter(([k,v])=>cols.has(k)&&v!==undefined);
  return c.env.DB.prepare(`INSERT INTO current_account_movements (${entries.map(([k])=>'"'+k+'"').join(",")}) SELECT ${entries.map(()=>"?").join(",")} WHERE ${guard}`)
   .bind(...entries.map(([,v])=>v&&typeof v==="object"?JSON.stringify(v):v??null),...params);
}
const conflict=()=>({ok:false,status:409,code:"ACTION_CHANGED",message:"İşlem veya bakiye değişti. Kayıtları yenileyin."});
export async function confirmAccountingAction(c:Context<AppEnv>,slug:string,user:Row,actionId:string){
  const store=await c.env.DB.prepare(`SELECT id,data FROM json_store WHERE scope=? AND file_name=? AND main_company_slug=? ORDER BY updated_at DESC LIMIT 1`).bind(ACCOUNTING_AI_ACTION_SCOPE,actionId,slug).first<Row>();
  if(!store)return{ok:false,status:404,code:"ACTION_NOT_FOUND",message:"Onaylanacak muhasebe işlemi bulunamadı."};
  const action=json(store.data);if(!user?.id||text(action.actorUserId)!==text(user.id)||action.mainCompanySlug!==slug||action.id!==actionId)return{ok:false,status:403,code:"ACTION_OWNER_MISMATCH",message:"Bu işlem başka bir kullanıcı tarafından oluşturuldu."};
  if(!canWriteAccounting(user))return{ok:false,status:403,code:"ACCOUNTING_WRITE_FORBIDDEN",message:"Muhasebe işlem yetkiniz yok."};
  if(action.status==="COMPLETED")return{ok:true,idempotent:true,action,result:action.result||null};
  if(action.status!=="PENDING")return{ok:false,status:409,code:"ACTION_NOT_PENDING",message:"İşlem artık onay beklemiyor."};
  if(!(Date.parse(action.expiresAt)>Date.now()))return{ok:false,status:409,code:"ACTION_EXPIRED",message:"İşlem onay süresi doldu; yeniden oluşturun."};
  const db=c.env.DB, ts=now();
  if(!(num(action.amount)>0)||!action.date||parseAccountingDate(action.date)!==action.date)return conflict();
  // Unique per attempt. In one D1 transaction only the winner's serialized receipt enables subsequent writes.
  const commit=async(result:Row,condition:string,args:unknown[],writes:(guard:string,params:unknown[])=>Promise<any[]>)=>{
    const completed={...action,status:"COMPLETED",completedAt:ts,updatedAt:ts,receipt:crypto.randomUUID(),result};
    const data=JSON.stringify(completed);
    const predicate="id=? AND scope=? AND main_company_slug=? AND file_name=? AND data=?";
    const identity=[store.id,ACCOUNTING_AI_ACTION_SCOPE,slug,actionId];
    const claim=db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE "+predicate+" AND "+condition).bind(data,ts,...identity,store.data,...args);
    const guard="EXISTS(SELECT 1 FROM json_store WHERE "+predicate+")";
    const [changed]=await db.batch([claim,...await writes(guard,[...identity,data])]);
    return changed.meta.changes===1?{ok:true,action:completed,result}:conflict();
  };
  if(action.type==="MANUAL_EXPENSE"){
    const payload={id:actionId,date:action.date,companyId:action.companyId||null,companyName:action.companyName||"Genel gider",category:"Diğer",amount:num(action.amount),vatAmount:0,recordType:action.recordType||"GAYRI_RESMI",description:action.description,type:"EXPENSE",reportIncluded:true,addToCurrentAccount:false,paymentType:action.paymentMethod||"",note:"KY ERP AI onaylı iç kayıt",createdAt:now()};
    return commit({manualExpenseId:actionId},"NOT EXISTS(SELECT 1 FROM json_store WHERE scope='MUHASEBE_MANUAL_EXPENSE' AND main_company_slug=? AND file_name=?)",[slug,actionId],async(guard,params)=>[
      db.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE "+guard).bind(crypto.randomUUID(),"MUHASEBE_MANUAL_EXPENSE",slug,actionId,JSON.stringify(payload),ts,ts,...params)
    ]);
  }
  const existing=await c.env.DB.prepare(`SELECT * FROM current_account_movements WHERE id=? AND main_company_slug=? LIMIT 1`).bind(actionId,slug).first<Row>().catch(()=>null);
  if(existing)return conflict();
  if(!["DEBIT","CREDIT","COLLECTION","PAYMENT"].includes(action.transactionType)||!action.companyId)return conflict();
  const company=await c.env.DB.prepare(`SELECT * FROM companies WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1`).bind(action.companyId,slug).first<Row>();if(!company)return{ok:false,status:404,code:"COMPANY_NOT_FOUND",message:"Cari firma artık bulunamadı."};
  const amount=num(action.amount),tx=upper(action.transactionType),effect=(tx==="DEBIT"||tx==="PAYMENT")?amount:-amount,before=num(company.current_balance),after=(Math.round(before*100)+Math.round(effect*100))/100,movementType=tx==="DEBIT"?"BORC":tx==="CREDIT"?"ALACAK":tx==="COLLECTION"?"TAHSILAT":"ODEME";
  return commit({movementId:actionId,balanceBefore:before,balanceAfter:after},
    "EXISTS(SELECT 1 FROM companies WHERE id=? AND main_company_slug=? AND current_balance IS ? AND name=? AND deleted_at IS NULL AND COALESCE(is_active,1)=1)",
    [action.companyId,slug,company.current_balance,action.companyName],async(guard,params)=>[
    await insertMovement(c,{id:actionId,main_company_slug:slug,company_id:action.companyId,movement_date:action.date,movement_type:movementType,source_type:"AI_CURRENT_ACCOUNT",document_no:actionId,description:action.description||movementType,debit:(tx==="DEBIT"||tx==="PAYMENT")?amount:0,credit:(tx==="CREDIT"||tx==="COLLECTION")?amount:0,amount,effect,balance_before:before,balance_after:after,record_type:action.recordType||"GAYRI_RESMI",raw:{transactionType:tx,recordType:action.recordType||"GAYRI_RESMI",recordScope:action.recordScope||"INTERNAL",paymentMethod:action.paymentMethod||"",actor:"KY_ERP_AI",actorUserId:text(user?.id),actionId},created_at:ts,updated_at:ts},guard,params),
    db.prepare("UPDATE companies SET current_balance=?,updated_at=? WHERE id=? AND main_company_slug=? AND "+guard).bind(after,ts,action.companyId,slug,...params)
  ]);
}

export async function cancelAccountingAction(c:Context<AppEnv>,slug:string,user:Row,actionId:string){const row=await c.env.DB.prepare(`SELECT data FROM json_store WHERE scope=? AND file_name=? AND main_company_slug=? LIMIT 1`).bind(ACCOUNTING_AI_ACTION_SCOPE,actionId,slug).first<Row>();if(!row)return{ok:true};const action=json(row.data);if(!user?.id||text(action.actorUserId)!==text(user.id)||action.mainCompanySlug!==slug||action.id!==actionId)return{ok:false,status:403,code:"ACTION_OWNER_MISMATCH",message:"Bu işlem başka bir kullanıcı tarafından oluşturuldu."};if(action.status==="COMPLETED")return{ok:false,status:409,code:"ACTION_ALREADY_COMPLETED",message:"Tamamlanmış muhasebe işlemi iptal edilemez; ters kayıt gerekir."};
  if(action.status==="CANCELLED")return {ok:true};
  if(action.status!=="PENDING")return conflict();
  const ts=now();
  const change=await c.env.DB.prepare("UPDATE json_store SET data=?,updated_at=? WHERE scope=? AND main_company_slug=? AND file_name=? AND data=?")
    .bind(JSON.stringify({...action,status:"CANCELLED",cancelledAt:ts,updatedAt:ts}),ts,ACCOUNTING_AI_ACTION_SCOPE,slug,actionId,row.data).run();
  return change.meta.changes===1?{ok:true}:conflict();
}

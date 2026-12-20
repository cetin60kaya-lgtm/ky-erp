// @ts-nocheck
import type { Context } from "hono";
import { activeSupplierRole, lotDecisionForIncoming, readSupplierLotMode, supplierLotId, supplierLotName, SUPPLIER_LOT_SCOPE } from "./supplier-lot-preference.ts";
import { KOZBEY, kozInbound, kozScopedCard, verifiedKozbeySupplier } from "./kozbey-xml-catalog-core.ts";
import { chooseExactEBelgeProduct, exactProductKey, exactPackageKg } from "./e-belge-exact-product.ts";
import {newProductFields,insertProductSql} from "./e-belge-new-product.ts";

type AppEnv={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,any>;
const text=(v:unknown)=>v==null?"":String(v).trim();
const upper=(v:unknown)=>text(v).toLocaleUpperCase("tr-TR");
const normalize=(v:unknown)=>upper(v).replace(/İ/g,"I").replace(/ı/g,"I").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^A-Z0-9]+/g," ").replace(/\s+/g," ").trim();
const numberValue=(v:unknown)=>{const n=Number(v??0);return Number.isFinite(n)?n:0};
const now=()=>new Date().toISOString();
const json=(v:unknown)=>{if(v&&typeof v==="object"&&!Array.isArray(v))return v as Row;try{const p=JSON.parse(text(v)||"{}");return p&&typeof p==="object"&&!Array.isArray(p)?p:{}}catch{return{}}};

async function tableExists(c:Context<AppEnv>,table:string){const row=await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=? LIMIT 1").bind(table).first<Row>();return Boolean(row?.name)}
async function tableColumns(c:Context<AppEnv>,table:string){if(!(await tableExists(c,table)))return new Set<string>();const result=await c.env.DB.prepare(`PRAGMA table_info("${table.replace(/"/g,'""')}")`).all<Row>();return new Set((result.results||[]).map(row=>text(row.name)))}
async function jsonStoreList(c:Context<AppEnv>,scope:string,slug:string){if(!(await tableExists(c,"json_store")))return[];const result=await c.env.DB.prepare(`SELECT id,file_name,data,created_at,updated_at FROM json_store WHERE scope=? AND (main_company_slug=? OR main_company_slug IS NULL) ORDER BY updated_at DESC,id DESC`).bind(scope,slug).all<Row>();return(result.results||[]).map(row=>({...json(row.data),storeId:text(row.id),fileName:text(row.file_name),createdAt:text(json(row.data).createdAt||row.created_at),updatedAt:text(json(row.data).updatedAt||row.updated_at)}))}
async function jsonStorePut(c:Context<AppEnv>,scope:string,fileName:string,data:Row,slug:string){const existing=await c.env.DB.prepare(`SELECT id,data FROM json_store WHERE scope=? AND file_name=? AND (main_company_slug=? OR main_company_slug IS NULL) ORDER BY updated_at DESC LIMIT 1`).bind(scope,fileName,slug).first<Row>();const ts=now(),payload={...data,updatedAt:ts};if(existing?.id){await c.env.DB.prepare(`UPDATE json_store SET data=?,main_company_slug=COALESCE(main_company_slug,?),updated_at=? WHERE id=?`).bind(JSON.stringify(payload),slug,ts,existing.id).run();return{...payload,storeId:existing.id,fileName}}const id=crypto.randomUUID();await c.env.DB.prepare(`INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?)`).bind(id,scope,slug,fileName,JSON.stringify({...payload,createdAt:payload.createdAt||ts}),ts,ts).run();return{...payload,storeId:id,fileName}}

function productView(row:Row,source:string){const raw=json(row.raw);const name=text(row.name||row.productName);return{...row,id:text(row.id||row.fileName||row.storeId),name,productName:name,code:text(row.code||row.legacy_id),unit:text(row.unit||"KG"),raw:{...raw,routingType:source==="BOYAHANE"?"BOYAHANE":raw.routingType||raw.routing_type||"",productGroup:source==="BOYAHANE"?"BOYAHANE":raw.productGroup||raw.product_group||""},_source:source}}
async function boyahaneProducts(c:Context<AppEnv>,slug:string){return(await jsonStoreList(c,"BOYAHANE_APPROVED_PRODUCT",slug)).filter(row=>row.isActive!==false&&text(row.approvalStatus||"APPROVED")==="APPROVED").map(row=>productView(row,"BOYAHANE"))}

export async function listEBelgeProducts(c:Context<AppEnv>,slug:string,q=""){const normalized=normalize(q),rows:Row[]=[];if(await tableExists(c,"products")){const cols=await tableColumns(c,"products"),terms:string[]=["main_company_slug=?"],args:any[]=[slug],or:string[]=[];if(q){if(cols.has("name")){or.push("UPPER(COALESCE(name,'')) LIKE UPPER(?)");args.push(`%${q}%`)}if(cols.has("normalized_name")){or.push("normalized_name=?");args.push(normalized)}if(cols.has("code")){or.push("UPPER(COALESCE(code,'')) LIKE UPPER(?)");args.push(`%${q}%`)}if(cols.has("legacy_id")){or.push("UPPER(COALESCE(legacy_id,'')) LIKE UPPER(?)");args.push(`%${q}%`)}if(or.length)terms.push(`(${or.join(" OR ")})`)}const result=await c.env.DB.prepare(`SELECT * FROM products WHERE ${terms.join(" AND ")} ORDER BY name COLLATE NOCASE LIMIT 50`).bind(...args).all<Row>();rows.push(...(result.results||[]).map(row=>productView(row,"PRODUCTS")))}rows.push(...(await boyahaneProducts(c,slug)).filter(row=>!q||normalize(`${row.name} ${row.code}`).includes(normalized)));const seen=new Set<string>();return rows.filter(row=>{const id=text(row.id);if(!id||seen.has(id))return false;seen.add(id);return true}).slice(0,50)}

export async function getEBelgeProduct(c:Context<AppEnv>,slug:string,id:string){const wanted=text(id);if(!wanted)return null;if(await tableExists(c,"products")){const row=await c.env.DB.prepare(`SELECT * FROM products WHERE main_company_slug=? AND id=? LIMIT 1`).bind(slug,wanted).first<Row>();if(row)return productView(row,"PRODUCTS")}return(await boyahaneProducts(c,slug)).find(row=>text(row.id)===wanted)||null}

export async function matchEBelgeProduct(c:Context<AppEnv>,slug:string,line:Row,companyId=""){
  const codeInputs=[text(line.productCode),text(line.supplierProductCode)].filter(Boolean);
  const description=text(line.description),name=normalize(description);
  const candidates:Row[]=[];
  if(await tableExists(c,"products")){
    const cols=await tableColumns(c,"products"),filters:string[]=[],args:any[]=[slug];
    for(const code of codeInputs){
      if(cols.has("code")){filters.push("UPPER(COALESCE(code,''))=UPPER(?)");args.push(code)}
      if(cols.has("legacy_id")){filters.push("UPPER(COALESCE(legacy_id,''))=UPPER(?)");args.push(code)}
    }
    if(name && cols.has("normalized_name")){filters.push("normalized_name=?");args.push(name)}
    if(description && cols.has("name")){filters.push("UPPER(COALESCE(name,''))=UPPER(?)");args.push(description)}
    if(filters.length){
      const found=await c.env.DB.prepare(`SELECT * FROM products WHERE main_company_slug=? AND (${filters.join(" OR ")}) ORDER BY id LIMIT 251`)
        .bind(...args).all<Row>();
      const rows=found.results||[];
      // Never select an arbitrary first result if one exact identity maps to >250 catalog rows.
      if(rows.length>250)return{productId:"",product:null,status:"AMBIGUOUS",source:"PRODUCT_CANDIDATE_OVERFLOW",packageReviewRequired:false};
      candidates.push(...rows.map(row=>productView(row,"PRODUCTS")).filter(product=>
        (!kozScopedCard(product)||(slug===KOZBEY.tenant&&companyId===KOZBEY.companyId))&&
        (!product.raw?.supplierCatalogCompanyId||product.raw.supplierCatalogCompanyId===companyId)));
    }
  }
  const boya=await boyahaneProducts(c,slug);
  candidates.push(...boya);
  let choice=chooseExactEBelgeProduct(candidates,line);
  if(!choice.product && choice.source==="NONE" && name){
    // Only an explicitly configured exact alias, scoped to the right supplier,
    // may resolve a different commercial description. Never fuzzy-match.
    const aliases=await jsonStoreList(c,"MUHASEBE_PRODUCT_ALIAS",slug);
    const applicable=aliases.filter(row=>{
      if(row.isActive===false||exactProductKey(row.rawName||row.raw_name)!==exactProductKey(description))return false;
      const supplier=text(row.companyId||row.supplierFirmId||row.supplierCompanyId);
      return !supplier||Boolean(companyId&&supplier===companyId);
    });
    const aliasIds=[...new Set(applicable.map(row=>text(row.productId)).filter(Boolean))];
    if(aliasIds.length===1){
      const aliasProduct=await getEBelgeProduct(c,slug,aliasIds[0]);
      if(aliasProduct){
        const verified=chooseExactEBelgeProduct([aliasProduct],{
          ...line,description:text(aliasProduct.name),
          productCode:text(aliasProduct.code||aliasProduct.legacy_id),
          supplierProductCode:""
        });
        choice=verified.product?{...verified,source:verified.source==="PACKAGING_REVIEW"?"PACKAGING_REVIEW":"EXACT_NAME"}:verified;
      }
    }else if(aliasIds.length>1){
      return{productId:"",product:null,status:"AMBIGUOUS",source:"ALIAS_CONFLICT",packageReviewRequired:false};
    }
  }
  if(!choice.product)return{productId:"",product:null,status:choice.source==="AMBIGUOUS"?"AMBIGUOUS":"UNMATCHED",
    source:choice.source,matchNote:choice.reason,packageReviewRequired:false};
  const product=choice.product;
  if(product.raw?.catalogSource==="VERIFIED_XML_NO_LOT_V1"&&
     (product.raw.supplierCatalogCompanyId!==companyId||
      text(product.raw.supplierItemCode)!==text(line.supplierProductCode)||
      text(product.raw.supplierItemUnit)!==upper(line.unitCode)||
      exactProductKey(product.name)!==exactProductKey(line.description)||
      Number(product.raw.packageWeightKg||0)!==exactPackageKg(line.description)))
    return{productId:"",product:null,status:"UNMATCHED",source:"SUPPLIER_XML_CODE_REVIEW",packageReviewRequired:false};
  if(kozScopedCard(product) && (slug!==KOZBEY.tenant||companyId!==KOZBEY.companyId||
     text(product.code)!==text(line.productCode)||text(product.raw?.supplierItemCode)!==text(line.supplierProductCode)||upper(line.unitCode)!=="C62"||
     exactProductKey(product.name)!==exactProductKey(line.description)||(Number(product.raw?.packageWeightKg)||0)!==exactPackageKg(line.description)))
    return{productId:"",product:null,status:"UNMATCHED",source:"KOZBEY_EXACT_SKU_REVIEW",packageReviewRequired:false};
  return{productId:text(product.id),product,
    status:choice.source==="PACKAGING_REVIEW"?"PACKAGING_REVIEW":"AUTO_MATCHED",
    source:choice.source==="EXACT_NAME"?"EXACT_NAME":choice.source==="PACKAGING_REVIEW"?"PACKAGING_REVIEW":choice.source==="EXACT_CODE"?"EXACT_CODE":"PRODUCT_ALIAS",
    matchNote:choice.reason,packageReviewRequired:choice.source==="PACKAGING_REVIEW",
    packageWeightKg:choice.packageWeightKg};
}

export function eBelgeProductRouting(product:Row|null,line:Row,supplierProfile:Row={}){
 if(kozInbound(line,supplierProfile)){
  const code=text(line.productCode||line.product_code),seller=text(line.supplierProductCode||line.supplier_product_code),unit=upper(line.unitCode||line.unit_code);
  const registered=Boolean(product&&kozScopedCard(product)&&/^AMB[.]\d{6}$/.test(code)&&text(product.code)===code&&/^\d{1,12}$/.test(seller)&&
   text(product.raw?.supplierItemCode)===seller&&exactProductKey(product.name)===exactProductKey(line.description)&&unit==="C62"&&
   (Number(product.raw?.packageWeightKg)||0)===exactPackageKg(line.description));
  const pendingChemical=code.startsWith("TKB.")||product?._source==="BOYAHANE"||/\b(WHITE|SIM|PIGMENT|KIMYA)\b/.test(normalize(line.description));
  return {routing:registered?"CONSUMABLE":"EXPENSE",chemical:false,lotRequired:false,kozbeyNoLot:true,chemicalComplianceReview:pendingChemical,
   expenseCategoryId:null,expenseCategoryName:pendingChemical?"Kimya / Boya":registered?"Stok / Malzeme Alımı":"Mal ve Hizmet Alımı",
   warehouse:null,defaultUnit:null,supplierChemical:false};
 }
 const raw=json(product?.raw),routing=upper(raw.routingType||raw.routing_type),group=upper(raw.productGroup||raw.product_group),name=normalize(`${product?.name||product?.productName||""} ${line.description||""}`),supplierChemical=upper(line.documentDirection)!=="OUTGOING"&&supplierProfile.isChemicalSupplier===true,detectedChemical=product?._source==="BOYAHANE"||routing==="BOYAHANE"||group==="BOYAHANE"||(upper(line.documentDirection)!=="OUTGOING"&&/\b(?:BOYA|PIGMENT|KIMYA|WHITE|RETARDER|FIXATOR|FIXAT|SILIKON|SILICONE|EMULSIYON|TINER|GAZ|SPREY|SIM)\b/.test(name)),chemical=detectedChemical||supplierChemical,effectiveRouting=chemical?"BOYAHANE":routing==="STOCK"?"STOCK":routing||"EXPENSE",explicitLot=raw.requiresLot??raw.requireLot??raw.lotRequired??raw.lot_required,lotRequired=explicitLot===true||effectiveRouting==="BOYAHANE"||supplierChemical&&supplierProfile.requireLot!==false;const base={routing:effectiveRouting,chemical,lotRequired,expenseCategoryId:text(raw.expenseCategoryId||raw.expense_category_id)||null,expenseCategoryName:text(raw.expenseCategoryName||raw.expense_category_name||raw.expenseCategory)||(effectiveRouting==="BOYAHANE"?"Kimya / Boya":effectiveRouting==="STOCK"?"Stok / Malzeme Alımı":effectiveRouting==="CONSUMABLE"?"Kumaş / Yardımcı Malzeme":"Mal ve Hizmet Alımı"),warehouse:text(raw.warehouse||supplierProfile.defaultWarehouse)||null,defaultUnit:text(raw.defaultUnit||supplierProfile.defaultUnit)||null,supplierChemical}
 const lot=lotDecisionForIncoming(product,line,supplierProfile,base);
 return lot?{...base,routing:lot.routing,lotRequired:lot.lotPolicy==="REQUIRED",supplierLotMode:lot.mode,supplierLotPolicy:lot.lotPolicy,
   supplierLotNeedsExactProduct:lot.requireExact,chemicalComplianceReview:lot.chemicalComplianceReview,
   warehouse:lot.routing==="EXPENSE"?null:base.warehouse,defaultUnit:null}:base;
}

export function inferEBelgeChemicalSupplierName(value:unknown){return /KIMYA|CHEM|BOYA|PIGMENT/.test(normalize(value))}

export async function getEBelgeSupplierProfile(c:Context<AppEnv>,slug:string,companyId:string){
 const id=text(companyId);
 if(!id)return{companyId:"",isChemicalSupplier:false,requireLot:false,defaultWarehouse:"BOYAHANE",defaultUnit:"KG"};
 const [rows,company]=await Promise.all([
  jsonStoreList(c,SUPPLIER_LOT_SCOPE,slug),
  c.env.DB.prepare(`SELECT id,name,tax_no,company_type,type,is_active FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL LIMIT 1`).bind(slug,id).first<Row>().catch(()=>null)
 ]);
 const stored=rows.find(row=>text(row.companyId||row.fileName)===id),inferred=inferEBelgeChemicalSupplierName(company?.name);
 const hasExplicit=stored&&typeof stored.isChemicalSupplier==="boolean",isChemical=hasExplicit?stored.isChemicalSupplier===true:inferred;
 const kozbeyNoLotVerified=verifiedKozbeySupplier(slug,company),lotEligibleSupplier=activeSupplierRole(company);
 const pref=lotEligibleSupplier&&!kozbeyNoLotVerified
  ?await c.env.DB.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=? AND file_name=?")
   .bind(supplierLotId(slug,id),SUPPLIER_LOT_SCOPE,slug,supplierLotName(id)).first<Row>().catch(()=>null):null;
 const lotTrackingPreference=readSupplierLotMode(json(pref?.data).mode);
 const requireLot=kozbeyNoLotVerified?false:lotTrackingPreference!=="DEFAULT"?lotTrackingPreference==="TRACK":stored?stored.requireLot!==false:isChemical;
 return{companyId:id,supplierTaxNo:text(company?.tax_no),isChemicalSupplier:isChemical,requireLot,kozbeyNoLotVerified,lotEligibleSupplier,lotTrackingPreference,
  legacySupplierLotRule:Boolean(stored),defaultWarehouse:text(stored?.defaultWarehouse)||(isChemical?"BOYAHANE":""),defaultUnit:text(stored?.defaultUnit)||(isChemical?"KG":""),allowNegativeStock:stored?.allowNegativeStock===true,inferredFromCompanyName:!stored&&inferred};
}

export async function getEBelgeCompanyExpenseDefault(c:Context<AppEnv>,slug:string,companyId:string){const id=text(companyId);if(!id||!(await tableExists(c,"companies")))return{categoryId:null,categoryName:""};const row=await c.env.DB.prepare(`SELECT * FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL LIMIT 1`).bind(slug,id).first<Row>();if(!row)return{categoryId:null,categoryName:""};const raw=json(row.raw);return{categoryId:text(row.expense_category_id||raw.expenseCategoryId||raw.defaultReportCategoryId||raw.varsayilanRaporKategoriId)||null,categoryName:text(row.expense_category||raw.expenseCategory||raw.giderKategorisi||raw.defaultExpenseCategory)}}

async function expenseRuleRows(c:Context<AppEnv>,slug:string){if(await tableExists(c,"accounting_expense_rules")){const r=await c.env.DB.prepare(`SELECT * FROM accounting_expense_rules WHERE main_company_slug=? AND is_active=1 ORDER BY priority ASC,updated_at DESC`).bind(slug).all<Row>();return r.results||[]}return jsonStoreList(c,"ACCOUNTING_EXPENSE_RULE",slug)}

export function selectEBelgeExpenseRule(rules:Row[],args:{companyId?:string;productId?:string;description?:string}){const companyId=text(args.companyId),productId=text(args.productId),description=normalize(args.description),matches=rules.map(rule=>{const ruleCompany=text(rule.company_id||rule.companyId),ruleProduct=text(rule.product_id||rule.productId),ruleDescription=normalize(rule.normalized_description||rule.normalizedDescription);if(rule.is_active===0||rule.isActive===false)return null;if(ruleCompany&&ruleCompany!==companyId)return null;if(ruleProduct&&ruleProduct!==productId)return null;if(!ruleProduct&&ruleDescription&&ruleDescription!==description)return null;if(!ruleProduct&&!ruleDescription)return null;const score=(ruleCompany?1000:0)+(ruleProduct?500:0)+(ruleDescription?200:0)-numberValue(rule.priority||100);return{rule,score}}).filter(Boolean).sort((a:any,b:any)=>b.score-a.score);const row=(matches[0] as any)?.rule;return row?{id:text(row.id||row.fileName),companyId:text(row.company_id||row.companyId)||null,productId:text(row.product_id||row.productId)||null,normalizedDescription:normalize(row.normalized_description||row.normalizedDescription),categoryId:text(row.category_id||row.categoryId)||null,categoryName:text(row.category_name||row.categoryName),source:text(row.source)||"USER"}:null}

export async function findEBelgeExpenseRule(c:Context<AppEnv>,slug:string,args:{companyId?:string;productId?:string;description?:string}){return selectEBelgeExpenseRule(await expenseRuleRows(c,slug),args)}

export async function resolveEBelgeExpenseCategory(c:Context<AppEnv>,slug:string,args:{companyId?:string;productId?:string;description?:string;fallbackName?:string;fallbackId?:string}){const rule=await findEBelgeExpenseRule(c,slug,args);if(rule?.categoryName)return{categoryId:rule.categoryId,categoryName:rule.categoryName,source:"EXPENSE_RULE",ruleId:rule.id};const company=await getEBelgeCompanyExpenseDefault(c,slug,text(args.companyId));if(company.categoryName)return{categoryId:company.categoryId,categoryName:company.categoryName,source:"COMPANY_DEFAULT",ruleId:null};return{categoryId:text(args.fallbackId)||null,categoryName:text(args.fallbackName)||"Mal ve Hizmet Alımı",source:"ROUTING_DEFAULT",ruleId:null}}

export async function saveEBelgeExpenseRule(c:Context<AppEnv>,slug:string,args:{companyId?:string;productId?:string;description?:string;categoryId?:string;categoryName:string;source?:string}){const companyId=text(args.companyId),productId=text(args.productId),normalizedDescription=productId?"":normalize(args.description),categoryName=text(args.categoryName);if(!categoryName)throw Object.assign(new Error("Gider kategorisi zorunludur."),{code:"EXPENSE_CATEGORY_REQUIRED"});if(!productId&&!normalizedDescription)throw Object.assign(new Error("Gider kuralı için ürün veya açıklama zorunludur."),{code:"EXPENSE_RULE_KEY_REQUIRED"});const ts=now();if(await tableExists(c,"accounting_expense_rules")){const existing=await c.env.DB.prepare(`SELECT id FROM accounting_expense_rules WHERE main_company_slug=? AND COALESCE(company_id,'')=? AND COALESCE(product_id,'')=? AND COALESCE(normalized_description,'')=? LIMIT 1`).bind(slug,companyId,productId,normalizedDescription).first<Row>();if(existing?.id){await c.env.DB.prepare(`UPDATE accounting_expense_rules SET category_id=?,category_name=?,routing_type='EXPENSE',is_active=1,source=?,updated_at=? WHERE id=? AND main_company_slug=?`).bind(text(args.categoryId)||null,categoryName,text(args.source)||"USER",ts,existing.id,slug).run();return{id:existing.id,companyId:companyId||null,productId:productId||null,normalizedDescription,categoryId:text(args.categoryId)||null,categoryName}}const id=crypto.randomUUID();await c.env.DB.prepare(`INSERT INTO accounting_expense_rules(id,main_company_slug,company_id,product_id,normalized_description,category_id,category_name,routing_type,priority,is_active,source,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'EXPENSE',100,1,?,?,?)`).bind(id,slug,companyId||null,productId||null,normalizedDescription||null,text(args.categoryId)||null,categoryName,text(args.source)||"USER",ts,ts).run();return{id,companyId:companyId||null,productId:productId||null,normalizedDescription,categoryId:text(args.categoryId)||null,categoryName}}const key=`${companyId||"GLOBAL"}:${productId||normalizedDescription.replace(/\s+/g,"-")}`;return jsonStorePut(c,"ACCOUNTING_EXPENSE_RULE",key,{id:crypto.randomUUID(),companyId:companyId||null,productId:productId||null,normalizedDescription,categoryId:text(args.categoryId)||null,categoryName,routingType:"EXPENSE",priority:100,isActive:true,source:text(args.source)||"USER"},slug)}

export async function saveEBelgeProductAlias(c:Context<AppEnv>,slug:string,args:{companyId?:string;productId:string;productName?:string;rawName:string}){const rawName=text(args.rawName),normalized=normalize(rawName),companyId=text(args.companyId);if(!rawName||!normalized)throw Object.assign(new Error("Alias adı zorunludur."),{code:"ALIAS_REQUIRED"});const key=`${companyId||"GLOBAL"}:${normalized.replace(/\s+/g,"-")}`;return jsonStorePut(c,"MUHASEBE_PRODUCT_ALIAS",key,{id:crypto.randomUUID(),companyId:companyId||null,rawName,normalizedName:normalized,aliasName:text(args.productName)||rawName,productId:text(args.productId),productName:text(args.productName)||rawName,source:"E_BELGE",isActive:true},slug)}

export async function validateEBelgeChemicalReceipt(c:Context<AppEnv>,slug:string,args:{product:Row;lotNo:string}){const product=args.product,lotNo=text(args.lotNo),productId=text(product?.id);if(!productId)throw Object.assign(new Error("LOT için ürün kartı zorunludur."),{code:"PRODUCT_REQUIRED"});if(!lotNo)throw Object.assign(new Error("LOT numarası zorunludur."),{code:"LOT_REQUIRED"});const lotRows=await jsonStoreList(c,"BOYAHANE_LOT",slug),existing=lotRows.find(row=>normalize(row.lotNo)===normalize(lotNo));if(existing&&text(existing.productId||existing.inventoryId)&&text(existing.productId||existing.inventoryId)!==productId)throw Object.assign(new Error(`LOT ${lotNo} başka bir ürüne bağlı.`),{code:"LOT_PRODUCT_CONFLICT"});return{ok:true,existingLotId:text(existing?.id||existing?.fileName)||null}}

export async function recordEBelgeChemicalReceipt(c:Context<AppEnv>,slug:string,args:{document:Row;line:Row;product:Row;lotNo:string}){const {document:doc,line,product}=args,lotNo=text(args.lotNo),productId=text(product.id),productName=text(product.name||product.productName),lineRaw=json(line.raw_metadata||line.rawMetadata),qty=numberValue(line.quantity),unitPrice=numberValue(line.unit_price||line.unitPrice),movementId=`ebelge:${text(doc.id)}:${text(line.id)}`,priorMovement=await c.env.DB.prepare(`SELECT id FROM json_store WHERE scope='BOYAHANE_STOCK_MOVEMENT' AND main_company_slug=? AND file_name=? LIMIT 1`).bind(slug,movementId).first<Row>(),lotRows=await jsonStoreList(c,"BOYAHANE_LOT",slug);const existing=lotRows.find(row=>normalize(row.lotNo)===normalize(lotNo));if(existing&&text(existing.productId||existing.inventoryId)&&text(existing.productId||existing.inventoryId)!==productId)throw Object.assign(new Error(`LOT ${lotNo} başka bir ürüne bağlı.`),{code:"LOT_PRODUCT_CONFLICT"});if(priorMovement)return{lotId:text(existing?.id||existing?.fileName)||"",created:false,movementCreated:false,idempotent:true};const lotId=text(existing?.id||existing?.fileName)||crypto.randomUUID();const entryBefore=numberValue(existing?.entryKg||existing?.quantity),remainingBefore=numberValue(existing?.remainingKg??existing?.remainingQuantity??entryBefore);await jsonStorePut(c,"BOYAHANE_LOT",lotId,{...existing,id:lotId,inventoryId:productId,productId,productName,dyeType:text(product.dyeType||json(product.raw).dyeType||"GENEL"),lotNo,supplierName:text(doc.party_name),companyName:text(doc.party_name),supplierCompanyId:text(doc.party_company_id)||null,invoiceNo:text(doc.document_no),documentNo:text(doc.document_no),entryKg:entryBefore+qty,quantity:entryBefore+qty,usedKg:numberValue(existing?.usedKg),remainingKg:remainingBefore+qty,remainingQuantity:remainingBefore+qty,unit:text(line.unit_code||lineRaw.correctedUnitCode||product.unit||"KG"),unitPrice,totalAmount:(entryBefore+qty)*unitPrice,warehouse:text(lineRaw.warehouse)||"BOYAHANE",productionDate:text(lineRaw.productionDate)||null,expiryDate:text(lineRaw.expiryDate)||null,status:"AVAILABLE",source:"E_BELGE",sourceDocumentId:text(doc.id),lastEntryAt:now()},slug);await jsonStorePut(c,"BOYAHANE_STOCK_MOVEMENT",movementId,{id:movementId,inventoryId:productId,productId,productName,lotId,lotNo,type:"IN",movementType:"IN",quantity:qty,amountKg:qty,unit:text(line.unit_code||lineRaw.correctedUnitCode||product.unit||"KG"),unitPrice,totalAmount:numberValue(line.line_total),warehouse:text(lineRaw.warehouse)||"BOYAHANE",productionDate:text(lineRaw.productionDate)||null,expiryDate:text(lineRaw.expiryDate)||null,documentId:text(doc.id),documentLineId:text(line.id),documentNo:text(doc.document_no),supplierCompanyId:text(doc.party_company_id)||null,supplierName:text(doc.party_name),sourceType:"E_BELGE",movementDate:text(doc.issue_date)||now(),createdAt:now()},slug);return{lotId,created:!existing,movementCreated:true,idempotent:false}}
// Explicit creation in the existing shared products table; no inventory or document movement.
export async function createEBelgeCatalogProduct(c:Context<AppEnv>,slug:string,body:Row){
 const fields=newProductFields(body);
 const cols=await tableColumns(c,"products");
 if(!["id","main_company_slug","name","normalized_name","unit","default_vat_rate","is_active","created_at","updated_at"].every(x=>cols.has(x)))throw Object.assign(new Error("Ortak ürün tablosu kayıt için hazır değil."),{code:"PRODUCT_SCHEMA_REQUIRED"});
 const id=crypto.randomUUID(),ts=now();
 const result=await c.env.DB.prepare(insertProductSql).bind(id,slug,fields.name,fields.normalizedName,fields.unit,fields.vatRate,ts,ts,slug,fields.normalizedName,fields.name).run();
 if(!result.meta.changes)throw Object.assign(new Error("Bu isimde ürün kartı mevcut olabilir. Katalogda arayıp mevcut kaydı seçin."),{code:"PRODUCT_ALREADY_EXISTS"});
 const row=await c.env.DB.prepare("SELECT id,name,unit,default_vat_rate,is_active FROM products WHERE main_company_slug=? AND id=?").bind(slug,id).first<Row>();
 if(!row||row.name!==fields.name||row.unit!==fields.unit||Number(row.default_vat_rate)!==fields.vatRate||Number(row.is_active)!==1)throw Object.assign(new Error("Kayıt sonucu doğrulanamadı. Tekrar oluşturmadan katalogda arayın."),{code:"PRODUCT_RESULT_UNCERTAIN"});
 return {id:"PRODUCT:"+row.id,origin:"PRODUCT",description:row.name,unit:row.unit,defaultVatRate:row.default_vat_rate};
}

import {canonicalModelKey} from "./canonical-model-identity.ts";
import {originalPresentSql} from "./e-belge-document-integrity.ts";

type Row=Record<string,any>;
const val=(v:unknown)=>String(v??"").trim();
const json=(v:unknown):Row|null=>{try{const o=JSON.parse(String(v));return o&&typeof o==="object"&&!Array.isArray(o)?o:null}catch{return null}};
const upper=(v:unknown)=>val(v).toLocaleUpperCase("tr-TR").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/İ/g,"I");
const idOk=(v:unknown)=>/^[\w-]{1,160}$/.test(val(v));
const codeKey=(v:unknown)=>upper(v).replace(/\s+/g," ");
const flag=(v:unknown)=>v===true||v===1||v==="true"||v==="1";
const pieces=(o:Row,keys:string[],normalize=codeKey)=>[...new Set(keys.map(k=>normalize(o[k])).filter(Boolean))];
const maxLines=1500,maxModels=3500,maxApply=30;

const firm="COALESCE(NULLIF(m.company_id,''),m.customer_id)";
const modelScope="m.deleted_at IS NULL AND UPPER(TRIM(COALESCE(m.status,''))) IN ('ACTIVE','NEW_ARRIVAL','PLACEMENT_WAITING','MODEL_INFO_MISSING','READY','COMPLETED','APPROVED','IN_PROGRESS') AND (COALESCE(trim(m.company_id),'')='' OR COALESCE(trim(m.customer_id),'')='' OR m.company_id=m.customer_id)";
const activeCompany="co.id=d.party_company_id AND co.main_company_slug=d.main_company_slug AND co.deleted_at IS NULL AND COALESCE(co.is_active,1)=1";
const src="accounting_documents d JOIN accounting_document_lines l ON l.main_company_slug=d.main_company_slug AND l.document_id=d.id JOIN companies co ON "+activeCompany;
const modelFields="m.id,m.model_name,m.model_code,m.order_no";
const lineFields="d.party_company_id,d.party_tax_no,d.direction,d.document_type,d.status,d.raw_metadata,d.xml_file_asset_id,d.updated_at,l.updated_at,l.raw_metadata,l.description,l.product_code,l.supplier_product_code,l.quantity,l.unit_code,l.product_id";
const canonicalXML=originalPresentSql("XML");
const sortCompare=(a:string,b:string)=>a<b?-1:a>b?1:0;
const linkSet="SELECT x.model_id FROM accounting_document_model_links x WHERE x.main_company_slug=d.main_company_slug AND x.document_id=d.id AND (x.document_line_id=l.id OR x.document_line_id IS NULL)";
const reviewIssue="EXISTS(SELECT 1 FROM accounting_document_issues i WHERE i.main_company_slug=d.main_company_slug AND i.document_id=d.id AND i.is_resolved=0 AND (UPPER(COALESCE(i.severity,'')) IN ('ERROR','CRITICAL') OR COALESCE(i.issue_code,'') LIKE '%CONFLICT%') AND NOT(i.issue_code='MODEL_NOT_FOUND' AND i.field_name='model' AND UPPER(COALESCE(i.severity,''))<>'CRITICAL'))";
const strictTax="length(trim(d.party_tax_no)) IN (10,11) AND trim(d.party_tax_no) NOT GLOB '*[^0-9]*' AND trim(d.party_tax_no)=trim(co.tax_no)";
const trackTypes="((d.direction='OUTGOING' AND d.document_type IN ('GIDEN_FATURA','GIDEN_IRSALIYE')) OR (d.direction='INCOMING' AND d.document_type='GELEN_IRSALIYE'))";

export function indexProductionModels(rows:Row[]){
 const byFirm=new Map<string,{names:Map<string,Row[]>;codes:Map<string,Row[]>;rows:Row[]}>();
 for(const row of rows){
  const f=val(row.firm);if(!f||!idOk(row.id))continue;
  let bucket=byFirm.get(f);
  if(!bucket){bucket={names:new Map(),codes:new Map(),rows:[]};byFirm.set(f,bucket);}
  bucket.rows.push(row);
  for(const [idx,key] of [[bucket.names,canonicalModelKey(row.model_name)],[bucket.codes,codeKey(row.model_code)]] as const){
   if(!key)continue;const a=idx.get(key)||[];a.push(row);idx.set(key,a);
  }
 }
 return byFirm;
}
export function productionModelRoutingBlock(row:Row){
 const m=json(row.line_raw)||{},r=upper(m.routingType);
 if(r&&r!=="EXPENSE"&&r!=="SERVICE"&&r!=="PRODUCTION")return "EXPLICIT_NON_PRODUCTION_ROUTE";
 if(flag(m.chemical)||flag(m.lotRequired)||val(m.lotNo)||val(m.purchaseLotNo)||val(m.warehouse)||m.lotAllocations?.length)return "STOCK_OR_LOT";
 if(flag(m.productIdentityNeedsReview))return "PRODUCT_IDENTITY_PENDING";
 if(val(m.expenseRuleId)||["RULE","MANUAL"].includes(upper(m.expenseCategorySource)))return "EXPLICIT_EXPENSE_RULE";
 if(val(row.product_id))return "ASSIGNED_CATALOG_ITEM";
 if(flag(m.stockUnitReviewRequired)||flag(m.packageReviewRequired))return "PACKAGE_UNIT_PENDING";
 return "";
}
function sourceItemCodes(meta:Row){
 // XML item fields, not mutable display description; bare model words are
 // never elevated to authoritative codes merely because an index repeats them.
 const output=new Set<string>();
 for(const field of [meta.itemName,meta.itemDescription]){
  const token=codeKey(field);
  if(/^[A-Z]+[ -][A-Z0-9 -]{3,35}$/.test(token)&&/\d{3,}/.test(token))output.add(token);
  for(const candidate of token.split(/[^A-Z0-9_-]+/)){
   if(/^\d{6,20}$/.test(candidate)||/^(?=[A-Z0-9_-]{6,30}$)(?=.*[A-Z])(?=.*\d{3,})[A-Z0-9_-]+$/.test(candidate))output.add(candidate);
  }
 }
 return [...output];
}
export function classifyProductionModelLine(row:Row,index:ReturnType<typeof indexProductionModels>){
 const meta=json(row.line_raw),doc=json(row.doc_raw);
 const review=(reason:string)=>({reason} as {reason:string;model?:undefined;basis?:undefined});
 if(!meta||!doc)return review("SOURCE_UNVERIFIED");
 if(Number(row.existing)>0||pieces(meta,["modelId","model_id","modelRecordId"]).length||pieces(doc,["modelId","model_id","modelRecordId"]).length)return review("ALREADY_LINKED");
 if(!row.tax_ok||!row.xml_ok||doc.ublVerified!==true&&doc.ublVerified!==1||row.record_scope!=="OFFICIAL"||val(row.duplicate_of_id))return review("SOURCE_UNVERIFIED");
 if(/CANCEL|IPTAL|REJECT|REDDED|VOID|DRAFT|TASLAK|RETURN|IADE|FINALIZ|DUPLICATE|MUKERRER/.test(upper(row.status)+" "+upper(doc.invoiceType||doc.invoiceTypeCode)))return review("SOURCE_UNVERIFIED");
 if(row.open_issue||["CONFLICT","REVIEW","MISMATCH"].some(v=>upper(doc.reconciliation?.status).includes(v)))return review("SOURCE_CONFLICT");
 const routeReason=productionModelRoutingBlock(row);
 if(routeReason&&routeReason!=="PACKAGE_UNIT_PENDING")return review("ROUTING_OR_STOCK");
 if(routeReason==="PACKAGE_UNIT_PENDING"||!["C62","ADET"].includes(upper(row.unit_code))||row.quantity===null||!val(row.quantity)||!Number.isSafeInteger(Number(row.quantity))||Number(row.quantity)<=0)return review("UNIT_OR_QUANTITY");
 const firmIndex=index.get(val(row.party_company_id));
 if(!firmIndex)return review("MODEL_NOT_FOUND");
 const orderKeys=["orderNo","order_no","purchaseOrderNo","customerOrderNo","poNumber","buyerOrderId","orderReference"];
 const po=pieces({...doc,...Object.fromEntries(Object.entries(meta).filter(([,v])=>val(v)))},orderKeys);
 if(new Set([...pieces(meta,orderKeys),...pieces(doc,orderKeys)]).size>1)return review("ORDER_CONFLICT");
 const explicitCodes=pieces({...meta,code:row.product_code,supplierCode:row.supplier_product_code},["code","supplierCode","modelCode","model_code","buyerItemId","sellerItemId"]);
 const codes=[...new Set([...explicitCodes,...sourceItemCodes(meta)])];
 const names=pieces(meta,["itemName","itemDescription","modelName","model_name","modelAdi"],canonicalModelKey);
 const codeRows=[...new Map(codes.flatMap(k=>firmIndex.codes.get(k)||[]).map(m=>[m.id,m])).values()];
 const nameRows=[...new Map(names.flatMap(k=>firmIndex.names.get(k)||[]).map(m=>[m.id,m])).values()];
 if(codeRows.length>1||nameRows.length>1)return review("MULTIPLE_MODELS");
 if(codeRows.length&&nameRows.length&&codeRows[0].id!==nameRows[0].id)return review("MODEL_CONFLICT");
 const candidate=codeRows[0]||nameRows[0];
 if(!candidate)return review("MODEL_NOT_FOUND");
 if(!codeRows.length&&explicitCodes.length)return review("MODEL_CONFLICT");
 const order=codeKey(candidate.order_no);
 if(order&&po.length&&po[0]!==order)return review("ORDER_CONFLICT");
 if(codeRows.length)return {reason:null,model:candidate,basis:"EXACT_MODEL_CODE"};
 if(po.length===1&&order&&po[0]===order)return {reason:null,model:candidate,basis:"EXACT_MODEL_NAME_AND_PO"};
 return review("SOURCE_MODEL_EVIDENCE_REQUIRED");
}

export function suggestProductionModels(row:Row,index:ReturnType<typeof indexProductionModels>){
 const firmIndex=index.get(val(row.party_company_id));if(!firmIndex)return [];
 const meta=json(row.line_raw)||{},inputs=[...new Set([meta.itemName,meta.itemDescription,row.description].map(v=>canonicalModelKey(v).slice(0,300)).filter(Boolean))];
 const compare=(v:unknown,input:string)=>{
  const inputWords=new Set(input.split(" ").filter(v=>v.length>1));
  const name=canonicalModelKey(v);if(name.length<4)return 0;
  if(name===input)return 90;
  if((" "+input+" ").includes(" "+name+" "))return 85;
  const words=[...new Set(name.split(" ").filter(v=>v.length>1))];if(words.length<2)return 0;
  const found=words.filter(v=>inputWords.has(v)).length;
  return found>=2&&found/words.length>=0.8?80:0;
 };
 return firmIndex.rows.map(m=>({modelId:m.id,modelName:m.model_name,confidence:Math.max(0,...inputs.flatMap(input=>[compare(m.model_name,input),compare(m.model_code,input)])),basis:"SAME_CUSTOMER_NAME_SUGGESTION"})).filter(x=>x.confidence>=80).sort((a,b)=>b.confidence-a.confidence||sortCompare(a.modelName,b.modelName)||sortCompare(a.modelId,b.modelId)).slice(0,3);
}
export function validProductionModelDateRange(from:string,to:string){
 const valid=(d:string)=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
 return valid(from)&&valid(to)&&from<=to&&Date.parse(to)-Date.parse(from)<=92*86400000;
}
async function digest(value:string){
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
 return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,"0")).join("");
}
export async function productionModelLinkPreview(db:D1Database,tenant:string,from:string,to:string){
 const [docRows,modelRows]=await Promise.all([
  db.prepare("SELECT d.id documentId,d.document_no documentNo,d.party_name companyName,d.party_company_id,d.raw_metadata doc_raw,d.status,d.record_scope,d.duplicate_of_id,l.id lineId,l.description,l.raw_metadata line_raw,l.product_code,l.supplier_product_code,l.product_id,l.quantity,l.unit_code,("+strictTax+") tax_ok,"+canonicalXML+" xml_ok,"+reviewIssue+" open_issue,(SELECT count(*) FROM ("+linkSet+")) existing,(SELECT json_group_array(DISTINCT model_id) FROM ("+linkSet+")) link_ids,json_array("+lineFields+") snapshot FROM "+src+" WHERE d.main_company_slug=? AND d.issue_date BETWEEN ? AND ? AND d.deleted_at IS NULL AND UPPER(TRIM(COALESCE(NULLIF(co.company_type,''),co.type,''))) IN ('CUSTOMER','MUSTERI','MÜŞTERİ') AND "+trackTypes+" ORDER BY d.issue_date,d.id,l.id LIMIT "+(maxLines+1)).bind(tenant,from,to).all<Row>(),
  db.prepare("SELECT "+modelFields+","+firm+" firm FROM model_records m WHERE m.main_company_slug=? AND "+modelScope+" ORDER BY m.id COLLATE BINARY LIMIT "+(maxModels+1)).bind(tenant).all<Row>()
 ]);
 const lines=docRows.results||[],models=modelRows.results||[];
 if(lines.length>maxLines||models.length>maxModels)throw Error("SCOPE_LIMIT");
 const index=indexProductionModels(models);
 const ready:Row[]=[],review:Row[]=[],linked:Row[]=[],planned:Row[]=[];
 let alreadyLinked=0,exactCount=0;
 for(const line of lines){
  const verdict=classifyProductionModelLine(line,index);
  const publicLine={documentId:line.documentId,lineId:line.lineId,documentNo:line.documentNo,companyName:line.companyName,description:line.description};
  if(verdict.reason==="ALREADY_LINKED"){alreadyLinked++;if(linked.length<100){const modelIds=[...new Set([...JSON.parse(line.link_ids||"[]"),...pieces(json(line.line_raw)||{},["modelId","model_id","modelRecordId"],val)])];linked.push({...publicLine,modelIds});}continue;}
  if(!verdict.model){review.push({...publicLine,reason:verdict.reason,reasonDetail:verdict.reason==="ROUTING_OR_STOCK"?productionModelRoutingBlock(line):undefined,suggestions:(["MODEL_NOT_FOUND","SOURCE_MODEL_EVIDENCE_REQUIRED","MULTIPLE_MODELS"].includes(verdict.reason||"")||verdict.reason==="UNIT_OR_QUANTITY"&&["C62","ADET","NIU"].includes(upper(line.unit_code))&&Number.isSafeInteger(Number(line.quantity))&&Number(line.quantity)>0)?suggestProductionModels(line,index):[]});continue;}
  exactCount++;
  if(ready.length>=maxApply)continue;
  const model=verdict.model;
  ready.push({...publicLine,modelId:model.id,modelName:model.model_name,basis:verdict.basis});
  planned.push({documentId:line.documentId,lineId:line.lineId,modelId:model.id,basis:verdict.basis,snapshot:line.snapshot,firm:line.party_company_id,modelSnapshot:JSON.stringify((index.get(val(line.party_company_id))?.rows||[]).map(m=>[m.id,m.model_name,m.model_code,m.order_no]))});
 }
 const token=await digest(JSON.stringify([tenant,from,to,planned]));
 return {data:{ready,review,linked,alreadyLinked,total:lines.length,exactCount,remainingExact:exactCount-ready.length,token},planned};
}
export async function applyProductionModelLinks(db:D1Database,tenant:string,actor:string,planned:Row[],token=""){
 if(!planned.length)return 0;
 if(planned.length>maxApply||!val(actor))throw Error("INVALID_PLAN");
 const ts=new Date().toISOString(),batch:D1PreparedStatement[]=[];
 const snapshot="(SELECT json_group_array(json(j)) FROM (SELECT json_array("+modelFields+") j FROM model_records m WHERE m.main_company_slug=? AND "+firm+"=? AND "+modelScope+" ORDER BY m.id COLLATE BINARY))";
 const firms=new Map(planned.map(a=>[a.firm,a.modelSnapshot]));
 for(const [company,expected] of firms){
  batch.push(db.prepare("SELECT CASE WHEN "+snapshot+"=? THEN 1 ELSE abs(-9223372036854775808) END").bind(tenant,company,expected));
 }
 for(const item of planned){
  const lid=crypto.randomUUID(),aid=crypto.randomUUID();
  const select="SELECT ?,d.main_company_slug,d.id,l.id,?,? FROM "+src+" WHERE d.main_company_slug=? AND d.id=? AND l.id=? AND d.deleted_at IS NULL AND UPPER(TRIM(COALESCE(NULLIF(co.company_type,''),co.type,''))) IN ('CUSTOMER','MUSTERI','MÜŞTERİ') AND "+trackTypes+" AND "+strictTax+" AND "+canonicalXML+" AND NOT "+reviewIssue+" AND NOT EXISTS("+linkSet+") AND json_array("+lineFields+")=?";
  batch.push(db.prepare("INSERT INTO accounting_document_model_links(id,main_company_slug,document_id,document_line_id,model_id,created_at) "+select).bind(lid,item.modelId,ts,tenant,item.documentId,item.lineId,item.snapshot));
  batch.push(db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM accounting_document_model_links WHERE id=? AND main_company_slug=?) THEN 1 ELSE abs(-9223372036854775808) END").bind(lid,tenant));
  const payload=JSON.stringify({documentId:item.documentId,lineId:item.lineId,modelId:item.modelId,basis:item.basis,linkId:lid});
  batch.push(db.prepare("INSERT INTO activity_logs(id,main_company_slug,module,entity_type,entity_id,action,action_type,description,old_value,new_value,after_data,actor,created_at) VALUES(?,?,'IMALAT','DOCUMENT_LINE',?,'DOCUMENT_LINE_MODEL_BATCH_LINK','DOCUMENT_LINE_MODEL_BATCH_LINK','İndeks ile doğrulanan belge-model bağı','{}',?,?,?,?)").bind(aid,tenant,item.lineId,payload,payload,actor,ts));
 }
 if(token){
  const receipt=JSON.stringify({linked:planned.length,token});
  batch.push(db.prepare("INSERT INTO activity_logs(id,main_company_slug,module,entity_type,entity_id,action,action_type,description,old_value,new_value,after_data,actor,created_at) VALUES(?,?,'IMALAT','DOCUMENT_MODEL_BATCH',?,'DOCUMENT_MODEL_BATCH_RECEIPT','DOCUMENT_MODEL_BATCH_RECEIPT','Toplu model bağı makbuzu','{}',?,?,?,?)").bind(crypto.randomUUID(),tenant,token,receipt,receipt,actor,ts));
 }
 const results=await db.batch(batch);
 if(results.some(r=>!r.success))throw Error("BATCH_NOT_VERIFIED");
 return planned.length;
}


export async function readProductionModelLinkReceipt(db:D1Database,tenant:string,actor:string,token:string){
 const row=await db.prepare("SELECT after_data FROM activity_logs WHERE main_company_slug=? AND actor=? AND entity_type='DOCUMENT_MODEL_BATCH' AND entity_id=? AND action_type='DOCUMENT_MODEL_BATCH_RECEIPT' ORDER BY created_at DESC LIMIT 1").bind(tenant,actor,token).first<Row>();
 const receipt=json(row?.after_data),n=Number(receipt?.linked);
 return receipt?.token===token&&Number.isSafeInteger(n)&&n>0&&n<=maxApply?n:null;
}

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
const lineFields="d.party_company_id,d.party_tax_no,d.direction,d.document_type,d.status,d.raw_metadata,d.xml_file_asset_id,d.updated_at,l.updated_at,l.raw_metadata,l.description,l.product_code,l.supplier_product_code,l.quantity,l.unit_code,l.product_id,d.record_scope,d.duplicate_of_id";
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
function exactXmlItemCodeWithPo(row:Row,meta:Row,doc:Row,index:ReturnType<typeof indexProductionModels>){
 // Provider Item/Name recognizes "model code PO: 1234567 ...". Do not
 // derive it from edited descriptions, PDF OCR, a bare name or a suggestion.
 if(row.direction!=="OUTGOING"||row.document_type!=="GIDEN_IRSALIYE"||!["NIU","C62","ADET"].includes(upper(row.unit_code))||
  row.quantity===null||!val(row.quantity)||!Number.isSafeInteger(Number(row.quantity))||Number(row.quantity)<=0)return null;
 const raw=codeKey(meta.itemName),rawDetail=codeKey(meta.itemDescription);
 if(!raw||raw!==codeKey(row.description)||rawDetail&&rawDetail!==raw)return null;
 const match=/^([A-Z0-9][A-Z0-9_-]*(?: [A-Z0-9][A-Z0-9_-]*){0,3}) PO\s*:\s*([0-9]{6,20})(?=\s|$)(.*)$/.exec(raw);
 if(!match||match[1].length<3||!/[A-Z]/.test(match[1])||/\bPO\b/.test(match[1])||/\bPO\b/.test(match[3]))return null;
 const [,itemCode,sourcePo]=match;
 const fm=index.get(val(row.party_company_id));if(!fm)return null;
 const matches=fm.codes.get(itemCode)||[];
 if(matches.length!==1)return null;
 const candidate=matches[0], displayed=fm.names.get(canonicalModelKey(itemCode))||[];
 if(displayed.some(m=>m.id!==candidate.id))return null;
 const orderKeys=["orderNo","order_no","purchaseOrderNo","customerOrderNo","poNumber","buyerOrderId","orderReference"];
 const explicitOrders=[...pieces(meta,orderKeys),...pieces(doc,orderKeys),codeKey(candidate.order_no)].filter(Boolean);
 if(explicitOrders.some(value=>value!==sourcePo))return null;
 const codes=[...pieces(meta,["modelCode","model_code","buyerItemId","sellerItemId"]),codeKey(row.product_code),codeKey(row.supplier_product_code)].filter(Boolean);
 if(codes.some(value=>value!==itemCode))return null;
 return {reason:null,model:candidate,basis:"EXACT_XML_ITEM_MODEL_CODE_PO"};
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
 if(!routeReason){const coded=exactXmlItemCodeWithPo(row,meta,doc,index);if(coded)return coded;}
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
const modelIds=(meta:Row)=>pieces(meta,["modelId","model_id","modelRecordId"],val);
const sourceRowsOnly="SELECT x.model_id FROM accounting_document_model_links x WHERE x.main_company_slug=d.main_company_slug AND x.document_id=d.id AND x.document_line_id=l.id";
const sourceHeaderLinks="SELECT 1 FROM accounting_document_model_links x WHERE x.main_company_slug=d.main_company_slug AND x.document_id=d.id AND x.document_line_id IS NULL";
const dispatchProofSql="SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM json_each(?) proof WHERE NOT EXISTS(SELECT 1 FROM "+src+" WHERE d.main_company_slug=? AND d.party_company_id=? AND d.id=json_extract(proof.value,'$.documentId') AND l.id=json_extract(proof.value,'$.lineId') AND d.deleted_at IS NULL AND d.direction='OUTGOING' AND d.document_type='GIDEN_IRSALIYE' AND "+strictTax+" AND "+canonicalXML+" AND NOT "+reviewIssue+" AND json_array("+lineFields+")=json_extract(proof.value,'$.snapshot') AND NOT EXISTS("+sourceHeaderLinks+") AND (SELECT count(*) FROM ("+sourceRowsOnly+"))=1 AND EXISTS("+sourceRowsOnly+" AND x.model_id=?))) THEN 1 ELSE abs(-9223372036854775808) END";
const verifiedProductionSource=(l:Row,d:Row)=>l.tax_ok&&l.xml_ok&&!l.open_issue&&l.record_scope==="OFFICIAL"&&!val(l.duplicate_of_id)&&(d.ublVerified===true||d.ublVerified===1)&&!(/CANCEL|IPTAL|REJECT|REDDED|VOID|DRAFT|TASLAK|RETURN|IADE|FINALIZ|DUPLICATE|MUKERRER/.test(upper(l.status)+" "+upper(d.invoiceType||d.invoiceTypeCode)))&&!(/CONFLICT|REVIEW|MISMATCH/.test(upper(d.reconciliation?.status)));
const exactItemSignature=(line:Row,raw:Row)=>{
 const description=canonicalModelKey(line.description),structured=[...new Set([raw.itemName,raw.itemDescription].map(canonicalModelKey).filter(Boolean))].sort();
 // A linked counterpart only proves the same positively identified source line.
 // Missing parsed fields can be the provider's normal XML import shape; when
 // present they must agree, not merely contain the same guessed model word.
 return description.length>=4?{description,structured}:null;
};
function linkedDispatchEvidence(target:Row,index:ReturnType<typeof indexProductionModels>,lineById:Map<string,Row>){
 const tm=json(target.line_raw),td=json(target.doc_raw);
 if(!tm||!td||target.direction!=="OUTGOING"||target.document_type!=="GIDEN_FATURA"||!verifiedProductionSource(target,td)||Number(target.existing)>0||modelIds(tm).length||modelIds(td).length)return null;
 const allocations=tm.lotAllocations;
 if(!Array.isArray(allocations)||!allocations.length||allocations.length>8||productionModelRoutingBlock({...target,line_raw:JSON.stringify({...tm,lotAllocations:[]})}))return null;
 const unit=upper(target.unit_code),targetQty=Number(target.quantity),targetItem=exactItemSignature(target,tm);
 if(!["NIU","C62"].includes(unit)||!targetItem||!Number.isSafeInteger(targetQty)||targetQty<=0)return null;
 const sources:Row[]=[],seen=new Set<string>();
 let modelId="",sum=0;
 for(const a of allocations){
  if(!a||typeof a!=="object"||Array.isArray(a)||a.lotSource!=="NONE"||val(a.lotNo)||!idOk(a.dispatchId)||!idOk(a.dispatchLineId))return null;
  const key=val(a.dispatchId)+":"+val(a.dispatchLineId),source=lineById.get(key);
  if(!source||seen.has(key)||source.direction!=="OUTGOING"||source.document_type!=="GIDEN_IRSALIYE"||source.party_company_id!==target.party_company_id||val(source.party_tax_no)!==val(target.party_tax_no)||val(source.documentNo)!==val(a.dispatchNo)||upper(source.unit_code)!==unit)return null;
  const sm=json(source.line_raw),sd=json(source.doc_raw),sourceItem=sm&&exactItemSignature(source,sm);
  if(!sm||!sd||!sourceItem||!verifiedProductionSource(source,sd)||productionModelRoutingBlock(source)||sourceItem.description!==targetItem.description)return null;
  if(sourceItem.structured.length&&targetItem.structured.length&&JSON.stringify(sourceItem.structured)!==JSON.stringify(targetItem.structured))return null;
  const poKeys=["orderNo","order_no","purchaseOrderNo","customerOrderNo","poNumber","buyerOrderId","orderReference"];
  if(new Set([...pieces(tm,poKeys),...pieces(td,poKeys),...pieces(sm,poKeys),...pieces(sd,poKeys)]).size>1)return null;
  const aq=Number(a.quantity),sq=Number(source.quantity);
  if(!Number.isSafeInteger(aq)||aq<=0||!Number.isSafeInteger(sq)||sq!==aq)return null;
  const ids=JSON.parse(source.link_ids||"[]") as string[];
  if(Number(source.direct_links)!==1||Number(source.existing)!==1||ids.length!==1||!idOk(ids[0])||[...modelIds(sm),...modelIds(sd)].some(v=>v!==ids[0])||modelId&&modelId!==ids[0])return null;
  modelId=ids[0];seen.add(key);sum+=aq;
  if(!Number.isSafeInteger(sum)||sum>targetQty)return null;
  sources.push({documentId:source.documentId,lineId:source.lineId,documentNo:source.documentNo,snapshot:source.snapshot});
 }
 if(sum!==targetQty)return null;
 const model=index.get(val(target.party_company_id))?.rows.find(r=>r.id===modelId);
 return model?{reason:null,model,basis:"EXACT_LINKED_DISPATCH",sources}:null;
}
export async function productionModelLinkPreview(db:D1Database,tenant:string,from:string,to:string){
 const [docRows,modelRows]=await Promise.all([
  db.prepare("SELECT d.id documentId,d.document_no documentNo,d.party_name companyName,d.party_company_id,d.party_tax_no,d.direction,d.document_type,d.raw_metadata doc_raw,d.status,d.record_scope,d.duplicate_of_id,l.id lineId,l.description,l.raw_metadata line_raw,l.product_code,l.supplier_product_code,l.product_id,l.quantity,l.unit_code,("+strictTax+") tax_ok,"+canonicalXML+" xml_ok,"+reviewIssue+" open_issue,(SELECT json_group_array(json_array(x.model_id,x.document_line_id)) FROM accounting_document_model_links x WHERE x.main_company_slug=d.main_company_slug AND x.document_id=d.id AND (x.document_line_id=l.id OR x.document_line_id IS NULL)) all_links,json_array("+lineFields+") snapshot FROM "+src+" WHERE d.main_company_slug=? AND d.issue_date BETWEEN ? AND ? AND d.deleted_at IS NULL AND UPPER(TRIM(COALESCE(NULLIF(co.company_type,''),co.type,''))) IN ('CUSTOMER','MUSTERI','MÜŞTERİ') AND "+trackTypes+" ORDER BY d.issue_date,d.id,l.id LIMIT "+(maxLines+1)).bind(tenant,from,to).all<Row>(),
  db.prepare("SELECT "+modelFields+","+firm+" firm FROM model_records m WHERE m.main_company_slug=? AND "+modelScope+" ORDER BY m.id COLLATE BINARY LIMIT "+(maxModels+1)).bind(tenant).all<Row>()
 ]);
 const lines=(docRows.results||[]).map(line=>{
  const links=JSON.parse(line.all_links||"[]") as [string,string|null][];
  return {...line,existing:links.length,direct_links:links.filter(x=>x[1]===line.lineId).length,link_ids:JSON.stringify([...new Set(links.map(x=>x[0]))])} as Row;
 }),models=modelRows.results||[];
 if(lines.length>maxLines||models.length>maxModels)throw Error("SCOPE_LIMIT");
 const index=indexProductionModels(models), indexedLines=new Map(lines.map(x=>[val(x.documentId)+":"+val(x.lineId),x]));
 const ready:Row[]=[],review:Row[]=[],linked:Row[]=[],planned:Row[]=[];
 let alreadyLinked=0,exactCount=0;
 for(const line of lines){
  const standard=classifyProductionModelLine(line,index);
  const pointer=standard.reason==="ROUTING_OR_STOCK"?linkedDispatchEvidence(line,index,indexedLines):null;
  const verdict=pointer||standard;
  const publicLine={documentId:line.documentId,lineId:line.lineId,documentNo:line.documentNo,companyName:line.companyName,description:line.description};
  if(verdict.reason==="ALREADY_LINKED"){alreadyLinked++;if(linked.length<100){const modelIds=[...new Set([...JSON.parse(line.link_ids||"[]"),...pieces(json(line.line_raw)||{},["modelId","model_id","modelRecordId"],val)])];linked.push({...publicLine,modelIds});}continue;}
  if(!verdict.model){review.push({...publicLine,reason:verdict.reason,reasonDetail:verdict.reason==="ROUTING_OR_STOCK"?productionModelRoutingBlock(line):undefined,suggestions:(["MODEL_NOT_FOUND","SOURCE_MODEL_EVIDENCE_REQUIRED","MULTIPLE_MODELS"].includes(verdict.reason||"")||verdict.reason==="UNIT_OR_QUANTITY"&&["C62","ADET","NIU"].includes(upper(line.unit_code))&&Number.isSafeInteger(Number(line.quantity))&&Number(line.quantity)>0)?suggestProductionModels(line,index):[]});continue;}
  exactCount++;
  if(ready.length>=maxApply)continue;
  const model=verdict.model;
  ready.push({...publicLine,modelId:model.id,modelName:model.model_name,basis:verdict.basis,...(pointer?{dispatchDocuments:pointer.sources.map(a=>a.documentNo)}:{})});
  planned.push({documentId:line.documentId,lineId:line.lineId,modelId:model.id,basis:verdict.basis,snapshot:line.snapshot,firm:line.party_company_id,sources:pointer?.sources,modelSnapshot:JSON.stringify((index.get(val(line.party_company_id))?.rows||[]).map(m=>[m.id,m.model_name,m.model_code,m.order_no]))});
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
  if(item.basis==="EXACT_LINKED_DISPATCH"){
   if(!Array.isArray(item.sources)||!item.sources.length||item.sources.length>8)throw Error("INVALID_PROOF");
   batch.push(db.prepare(dispatchProofSql).bind(JSON.stringify(item.sources),tenant,item.firm,item.modelId));
  }
  const select="SELECT ?,d.main_company_slug,d.id,l.id,?,? FROM "+src+" WHERE d.main_company_slug=? AND d.id=? AND l.id=? AND d.deleted_at IS NULL AND UPPER(TRIM(COALESCE(NULLIF(co.company_type,''),co.type,''))) IN ('CUSTOMER','MUSTERI','MÜŞTERİ') AND "+trackTypes+" AND "+strictTax+" AND "+canonicalXML+" AND NOT "+reviewIssue+" AND NOT EXISTS("+linkSet+") AND json_array("+lineFields+")=?";
  batch.push(db.prepare("INSERT INTO accounting_document_model_links(id,main_company_slug,document_id,document_line_id,model_id,created_at) "+select).bind(lid,item.modelId,ts,tenant,item.documentId,item.lineId,item.snapshot));
  batch.push(db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM accounting_document_model_links WHERE id=? AND main_company_slug=?) THEN 1 ELSE abs(-9223372036854775808) END").bind(lid,tenant));
  const payload=JSON.stringify({documentId:item.documentId,lineId:item.lineId,modelId:item.modelId,basis:item.basis,linkId:lid,...(item.basis==="EXACT_LINKED_DISPATCH"?{dispatchSources:item.sources.map((a:Row)=>({documentId:a.documentId,lineId:a.lineId,documentNo:a.documentNo}))}:{})});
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

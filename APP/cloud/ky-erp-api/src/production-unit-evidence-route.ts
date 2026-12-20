import type {Context,Hono} from "hono";
import {getAuthenticatedUser} from "./auth-cloud";
import {operatorAccess} from "./e-belge-draft-routes";
import {modelLinkDocumentScope,invoiceModelDesenPermission} from "./e-belge-invoice-line-model";
import {originalPresentSql} from "./e-belge-document-integrity";
import {buildLegacyDrivePin,legacyProviderSql,legacySourceCandidateSql,legacySourceFingerprintSql,requireLegacyRevision} from "./production-unit-evidence-legacy-drive.ts";
import {readFileHubAssetForMail,readPinnedDriveOriginal} from "./file-hub-cloud-oauth";
import {officePairSha} from "./isnet-office-strict-pair.ts";
import {validateOfficeArchiveXml} from "./isnet-office-archive-identity.ts";
import {parseSoapXml} from "./isnet-soap-read.ts";
import {isProductionUnitId,isProofSha,positivePieceCount,productionUnitModelBindingSql,productionUnitId,PRODUCTION_UNIT_SCOPE,verifiedProductionUnitSql} from "./production-unit-evidence-core.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,any>;
const U="urn:oasis:names:specification:ubl:schema:xsd:",A=U+"CommonAggregateComponents-2",B=U+"CommonBasicComponents-2";
const path="/api/e-belge/documents/:id/lines/:lineId/production-unit-evidence";
const str=(v:unknown)=>String(v??"").trim();
const err=(code:string,message:string)=>({ok:false,error:{code,message}});
const scope=(tenant:string,doc:string,line:string,model="m.id")=>`FROM accounting_document_lines l JOIN accounting_documents d ON d.id=l.document_id AND d.main_company_slug=l.main_company_slug
 JOIN companies co ON co.id=d.party_company_id AND co.main_company_slug=d.main_company_slug AND co.deleted_at IS NULL AND COALESCE(co.is_active,1)=1
 JOIN file_hub_assets px ON px.id=d.xml_file_asset_id AND px.main_company_slug=d.main_company_slug
 JOIN file_hub_assets pp ON pp.id=d.pdf_file_asset_id AND pp.main_company_slug=d.main_company_slug
 WHERE d.main_company_slug=${tenant} AND ${doc} AND ${line} AND ${modelLinkDocumentScope}
 AND ${legacyProviderSql("d")} AND d.duplicate_of_id IS NULL AND d.party_tax_no=co.tax_no AND length(co.tax_no) IN (10,11)
 AND l.unit_code='NIU' AND l.quantity>0 AND CAST(l.quantity AS INTEGER)=l.quantity
 AND ${productionUnitModelBindingSql('d','l',model)}
 AND ${originalPresentSql("XML")} AND ${originalPresentSql("PDF")}`;
const cols=` d.id documentId,d.document_no documentNo,lower(trim(d.uuid)) ettn,
 COALESCE((SELECT x.model_id FROM accounting_document_model_links x WHERE x.main_company_slug=l.main_company_slug AND x.document_id=l.document_id AND x.document_line_id=l.id LIMIT 1),
 (SELECT j.value FROM json_each(CASE WHEN json_valid(l.raw_metadata) THEN l.raw_metadata ELSE '{}' END) j WHERE j.key IN ('modelId','model_id','modelRecordId') AND length(trim(COALESCE(j.value,'')))>0 LIMIT 1)) modelId,
 d.issue_date issueDate,d.direction,d.document_type kind,d.provider_type providerType,d.party_company_id companyId,d.party_tax_no partyTax,
 l.id lineId,l.line_no lineNo,l.description,l.quantity qty,l.updated_at lineVersion,
 px.id xmlId,lower(px.sha256) xmlSha,px.updated_at xmlUpdatedAt,
 pp.id pdfId,lower(pp.sha256) pdfSha,pp.updated_at pdfUpdatedAt,
 COALESCE(${verifiedProductionUnitSql()},${verifiedProductionUnitSql("d","l",2)}) unit`;
async function source(c:Context<Env>,tenant:string,id:string,lineId:string){
 return c.env.DB.prepare(`SELECT ${cols} ${scope("?","d.id=?","l.id=?")} LIMIT 1`).bind(tenant,id,lineId).first<Row>();
}
function sourceIdentity(row:Row|null):row is Row{ return !!row&&positivePieceCount(row.qty)&&positivePieceCount(row.lineNo)&&Boolean(row.xmlUpdatedAt&&row.pdfUpdatedAt&&row.lineVersion&&row.ettn&&isProductionUnitId(row.modelId)); }
function usable(row:Row|null):row is Row{ return sourceIdentity(row)&&row.providerType==="ISNET"&&isProofSha(row.xmlSha)&&isProofSha(row.pdfSha); }
export function exactOfficialPieceLine(xml:string,kind:string,lineNo:number,qty:number,partyTax:string,direction:string,requireXmlId=false){
 if(/<!DOCTYPE\b|<!ENTITY\b/i.test(xml))return false;
 try{
  const root:Row=parseSoapXml(xml),dispatch=kind.endsWith("IRSALIYE"),lineType=dispatch?"DespatchLine":"InvoiceLine",qtyType=dispatch?"DeliveredQuantity":"InvoicedQuantity";
  const lines=root.children.filter((n:Row)=>n.uri===A&&n.local===lineType),line=lines[lineNo-1];
  const partyName=dispatch?(direction==="INCOMING"?"DespatchSupplierParty":"DeliveryCustomerParty"):(direction==="INCOMING"?"AccountingSupplierParty":"AccountingCustomerParty");
  const parties=root.children.filter((n:Row)=>n.uri===A&&n.local===partyName).flatMap((n:Row)=>n.children.filter((v:Row)=>v.uri===A&&v.local==="Party"));
  if(!line||parties.length!==1)return false;
  const ids=line.children.filter((n:Row)=>n.uri===B&&n.local==="ID");
  if(requireXmlId&&(ids.length!==1||ids[0].children.length||str(ids[0].text)!==String(lineNo)))return false;
  const taxes=parties[0].children.filter((n:Row)=>n.uri===A&&n.local==="PartyIdentification").flatMap((n:Row)=>n.children.filter((v:Row)=>v.uri===B&&v.local==="ID"&&["VKN","TCKN"].includes(v.attrs.schemeID)));
  const qs=line.children.filter((n:Row)=>n.uri===B&&n.local===qtyType);
  if(taxes.length!==1||str(taxes[0].text)!==partyTax||qs.length!==1||qs[0].children.length||qs[0].attrs.unitCode!=="NIU")return false;
  const value=str(qs[0].text);
  return /^\d+(?:\.0+)?$/.test(value)&&Number(value)===qty;
 }catch{return false;}
}
type ProofStage="DOCUMENT_LOOKUP"|"LINE_SCOPE"|"MANIFEST_MATCH"|"TENANT_IDENTITY"|"FILE_READ"|"FILE_DIGEST"|"XML_IDENTITY"|"XML_LINE"|"PREVIEW_STORE";
const proofStageLabel:Record<ProofStage,string>={DOCUMENT_LOOKUP:"belge kimliği",LINE_SCOPE:"satır veya Desen bağlantısı",MANIFEST_MATCH:"liste ile belge bilgileri",TENANT_IDENTITY:"firma kimliği",FILE_READ:"özgün dosyaya erişim",FILE_DIGEST:"özgün dosyanın sürümü",XML_IDENTITY:"XML belge kimliği",XML_LINE:"XML kalemi ve miktarı",PREVIEW_STORE:"önizleme kaydı"};
async function officialPair(c:Context<Env>,tenant:string,v:Row,stage?:(stage:ProofStage)=>void){
 stage?.("TENANT_IDENTITY");
 const company=await c.env.DB.prepare("SELECT tax_number FROM main_companies WHERE slug=? AND is_active=1").bind(tenant).first<Row>();
 const read=async(kind:"XML"|"PDF")=>{
  const field=kind==="XML"?"xml":"pdf";
  if(v.version!==2)return Uint8Array.from((await readFileHubAssetForMail(c,tenant,v[field+"Id"],8*1024*1024)).bytes).buffer;
  const pin=v[field+"Pin"],claimed=v[field+"Sha"];
  const rows=(await c.env.DB.prepare(legacySourceCandidateSql(kind)).bind(tenant,v.documentId).all<Row>()).results;
  if(rows.length!==1||rows[0].assetId!==v[field+"Id"]||rows[0].assetVersion!==v[field+"UpdatedAt"])throw Error("LEGACY_ORIGINAL_IDENTITY");
  const current=buildLegacyDrivePin(rows[0],kind,claimed);
  if(pin&&JSON.stringify(current)!==JSON.stringify(Object.fromEntries(Object.entries(pin).filter(([k])=>k!=="revision"))))throw Error("LEGACY_ORIGINAL_FINGERPRINT");
  const file=await readPinnedDriveOriginal(c,tenant,current.connectionId,current);
  v[field+"Pin"]={...current,revision:requireLegacyRevision(pin?.revision,file.revision)};
  return file.bytes;
 };
 stage?.("FILE_READ");
 const [bytes,pdf]=await Promise.all([read("XML"),read("PDF")]),pdfBytes=new Uint8Array(pdf);
 stage?.("FILE_DIGEST");
 if(await officePairSha(bytes)!==v.xmlSha||await officePairSha(pdfBytes)!==v.pdfSha||new TextDecoder().decode(pdfBytes.slice(0,5))!=="%PDF-")throw Error("PROOF_FILE_BYTES");
 stage?.("XML_IDENTITY");
 const origin=v.kind.endsWith("IRSALIYE")?(v.direction==="INCOMING"?"DISPATCH_IN":"DISPATCH_OUT"):"INVOICE_OUT";
 const identity=validateOfficeArchiveXml(bytes,{source:origin,ettn:v.ettn},str(company?.tax_number),v.issueDate,v.issueDate);
 if(identity.no!==v.documentNo||identity.direction!==v.direction)throw Error("PROOF_XML_IDENTITY");
 stage?.("XML_LINE");
 const xmlText=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
 return (line:Row)=>["documentId","documentNo","ettn","direction","kind","issueDate","companyId","partyTax","xmlId","xmlSha","xmlUpdatedAt","pdfId","pdfSha","pdfUpdatedAt"].every(k=>line[k]===v[k])&&
  exactOfficialPieceLine(xmlText,line.kind,line.lineNo,line.qty,line.partyTax,line.direction,v.version===2);
}
async function saveProofs(c:Context<Env>,tenant:string,actor:string,rows:Row[],fingerprint?:string){
 const ts=new Date().toISOString(),input=rows.map(v=>({...v,version:v.version===2?2:1,sourceUnit:"NIU",unit:"ADET",approvedBy:actor,approvedAt:ts,approvalMode:fingerprint?"BATCH_PDF_ATTESTATION":"SINGLE_PDF_ATTESTATION",manifestFingerprint:fingerprint??null}));
 const m=(key:string)=>`json_extract(x.value,'$.${key}')`;
 // A single SQLite statement writes either all eligible proofs or none; no partial batch.
 const q=`WITH candidate(data,docId,lineId) AS (
  SELECT x.value,d.id,l.id FROM json_each(?) x,${scope("?",`d.id=${m("documentId")}`,`l.id=${m("lineId")}`,m("modelId")).slice(5)}
  AND lower(trim(d.uuid))=${m("ettn")} AND d.document_no=${m("documentNo")} AND d.issue_date=${m("issueDate")}
  AND d.direction=${m("direction")} AND d.document_type=${m("kind")} AND d.party_tax_no=${m("partyTax")}
  AND NOT EXISTS(SELECT 1 FROM accounting_documents dd WHERE dd.main_company_slug=d.main_company_slug AND dd.id<>d.id AND dd.record_scope='OFFICIAL' AND dd.deleted_at IS NULL AND (dd.document_no=d.document_no OR lower(trim(dd.uuid))=lower(trim(d.uuid))))
  AND NOT EXISTS(SELECT 1 FROM accounting_document_lines ll WHERE ll.main_company_slug=d.main_company_slug AND ll.document_id=d.id AND ll.line_no=l.line_no AND ll.id<>l.id)
  AND l.updated_at=${m("lineVersion")} AND l.line_no=${m("lineNo")} AND l.quantity=${m("qty")} AND d.party_company_id=${m("companyId")}
  AND px.id=${m("xmlId")} AND px.updated_at=${m("xmlUpdatedAt")}
  AND pp.id=${m("pdfId")} AND pp.updated_at=${m("pdfUpdatedAt")}
  AND ((${m("version")}=1 AND d.provider_type='ISNET' AND lower(px.sha256)=${m("xmlSha")} AND lower(pp.sha256)=${m("pdfSha")})
    OR (${m("version")}=2 AND ${legacySourceFingerprintSql("d","XML",m)} AND ${legacySourceFingerprintSql("d","PDF",m)}))
 ), keyed AS (SELECT data,'${PRODUCTION_UNIT_SCOPE}:'||?||':'||docId||':'||lineId AS proofId FROM candidate)
 INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at)
 SELECT proofId,'${PRODUCTION_UNIT_SCOPE}',?,proofId,data,?,? FROM keyed
 WHERE (SELECT count(*) FROM keyed)=? AND NOT EXISTS(SELECT 1 FROM keyed k JOIN json_store p ON p.id=k.proofId WHERE p.scope<>'${PRODUCTION_UNIT_SCOPE}' OR p.main_company_slug<>?)
 ON CONFLICT(id) DO UPDATE SET data=CASE WHEN json_remove(data,'$.approvedAt','$.approvedBy','$.approvalMode','$.manifestFingerprint')=json_remove(excluded.data,'$.approvedAt','$.approvedBy','$.approvalMode','$.manifestFingerprint') THEN data ELSE excluded.data END,
 updated_at=CASE WHEN json_remove(data,'$.approvedAt','$.approvedBy','$.approvalMode','$.manifestFingerprint')=json_remove(excluded.data,'$.approvedAt','$.approvedBy','$.approvalMode','$.manifestFingerprint') THEN updated_at ELSE excluded.updated_at END`;
 const result=await c.env.DB.prepare(q).bind(JSON.stringify(input),tenant,tenant,tenant,ts,ts,rows.length,tenant).run();
 return result.meta.changes===rows.length;
}
const batch="/api/production-center/production-unit-evidence", staging="PRODUCTION_UNIT_PREVIEW_V1";
const maxDocRows=10,maxDocs=30,maxRows=50,maxLegacyDocs=5,ttl=30*60*1000;
const digest=async(value:unknown)=>officePairSha(Uint8Array.from(new TextEncoder().encode(JSON.stringify(value))).buffer);
const unique=(values:unknown[])=>new Set(values).size===values.length;
const stagingId=(tenant:string,token:string)=>`${staging}:${tenant}:${token}`;
function publicRow(v:Row){return {documentNo:v.documentNo,ettn:v.ettn,lineNo:v.lineNo,qty:v.qty,modelId:v.modelId,description:v.description,xmlSha:v.xmlSha,pdfSha:v.pdfSha,pdfPrintedUnit:"ADET",alreadyVerified:v.unit==="ADET"};}
function batchInput(v:Row){return v&&positivePieceCount(v.lineNo)&&positivePieceCount(v.qty)&&isProofSha(v.pdfSha)&&isProofSha(v.xmlSha)&&v.pdfPrintedUnit==="ADET"&&v.xmlUnit==="NIU";}
function registerBatch(app:Hono<Env>){
 app.put(batch+"/prepare",async c=>{
  const body=await c.req.json<Row>().catch(()=>null);
  if(!body||!isProductionUnitId(body.documentNo)||!Array.isArray(body.lines)||!body.lines.length||body.lines.length>maxDocRows||
   !body.lines.every(batchInput)||!unique(body.lines.map(v=>v.lineNo)))
   return c.json(err("PRODUCTION_UNIT_INVALID_MANIFEST","Belge için geçerli ve tekil kanıt satırları gerekli."),400);
  const [gate,actor]=await Promise.all([operatorAccess(c,"PUT",body),getAuthenticatedUser(c)]);
  if(!gate||!actor?.id||!invoiceModelDesenPermission(actor,"view"))return c.json(err("PRODUCTION_UNIT_FORBIDDEN","Muhasebe düzenleme ve Desen yetkisi gerekli."),403);
  const tenant=gate.tenant,docNo=str(body.documentNo);
  let stage:ProofStage="DOCUMENT_LOOKUP";
  try{
   const docs=(await c.env.DB.prepare("SELECT id FROM accounting_documents WHERE main_company_slug=? AND document_no=? AND record_scope='OFFICIAL' AND deleted_at IS NULL LIMIT 2").bind(tenant,docNo).all<Row>()).results;
   if(docs.length!==1)throw Error("DOC_NOT_UNIQUE");
   stage="LINE_SCOPE";
   const all=(await c.env.DB.prepare(`SELECT ${cols} ${scope("?","d.id=?","l.line_no IN (SELECT value FROM json_each(?))")} ORDER BY l.line_no LIMIT ?`).bind(tenant,docs[0].id,JSON.stringify(body.lines.map(v=>v.lineNo)),maxDocRows+1).all<Row>()).results;
   if(all.length!==body.lines.length||all.some(v=>!sourceIdentity(v))||!unique(all.map(v=>v.lineNo)))throw Error("LINES_NOT_UNIQUE");
   stage="MANIFEST_MATCH";
   const legacy=all.some(v=>!usable(v));
   for(const v of all){
    const request=body.lines.find(i=>i.lineNo===v.lineNo);
    if(!request||request.qty!==v.qty||v.xmlSha&&request.xmlSha!==v.xmlSha||v.pdfSha&&request.pdfSha!==v.pdfSha)throw Error("MANIFEST_STALE");
    if(legacy){v.version=2;v.xmlSha=request.xmlSha;v.pdfSha=request.pdfSha;}
   }
   const pair=await officialPair(c,tenant,all[0],step=>{stage=step;});
   if(legacy)for(const v of all){v.xmlPin=all[0].xmlPin;v.pdfPin=all[0].pdfPin;}
   if(!all.every(pair))throw Error("SOURCE_MISMATCH");
   stage="PREVIEW_STORE";
   const data={actor:str(actor.id),expires:Date.now()+ttl,rows:all,nonce:crypto.randomUUID()};
   const token=await digest(data),now=new Date().toISOString(),key=stagingId(tenant,token);
   await c.env.DB.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
    .bind(key,staging,tenant,key,JSON.stringify(data),now,now).run();
   await c.env.DB.prepare("DELETE FROM json_store WHERE id IN (SELECT id FROM json_store WHERE scope=? AND main_company_slug=? AND created_at<? LIMIT 20)")
    .bind(staging,tenant,new Date(Date.now()-ttl).toISOString()).run().catch(()=>{});
   return c.json({ok:true,data:{token,rows:all.map(publicRow)}});
  }catch{
   // Stable stage only; no provider/D1 exception, internal path or private source content.
   const failure=err("PRODUCTION_UNIT_SOURCE_MISMATCH",`${docNo}: ${proofStageLabel[stage]} doğrulanamadı; birim kaydı oluşturulmadı.`);
   return c.json({...failure,error:{...failure.error,stage}},409);
  }
 });
 app.put(batch+"/confirm",async c=>{
  const body=await c.req.json<Row>().catch(()=>null);
  if(!body||body.confirm!==true||!Array.isArray(body.tokens)||!body.tokens.length||body.tokens.length>maxDocs||
   !body.tokens.every(isProofSha)||!unique(body.tokens)||!isProofSha(body.fingerprint))
   return c.json(err("PRODUCTION_UNIT_ATTESTATION_REQUIRED","Toplu önizlemeyi ve PDF'deki Adet/miktar kanıtını onaylayın."),400);
  const [gate,actor]=await Promise.all([operatorAccess(c,"PUT",body),getAuthenticatedUser(c)]);
  if(!gate||!actor?.id||!invoiceModelDesenPermission(actor,"view"))return c.json(err("PRODUCTION_UNIT_FORBIDDEN","Muhasebe düzenleme ve Desen yetkisi gerekli."),403);
  try{
   if(await digest(body.tokens)!==body.fingerprint)throw Error("FINGERPRINT_MISMATCH");
   const keys=body.tokens.map(v=>stagingId(gate.tenant,v));
   const staged=(await c.env.DB.prepare("SELECT id,data FROM json_store WHERE scope=? AND main_company_slug=? AND id IN (SELECT value FROM json_each(?))")
    .bind(staging,gate.tenant,JSON.stringify(keys)).all<Row>()).results;
   if(staged.length!==keys.length)throw Error("MANIFEST_MISSING");
   const rows:Row[]=[];
   for(const token of body.tokens){
    const stored=staged.find(v=>v.id===stagingId(gate.tenant,token)),v=JSON.parse(stored?.data??"null");
    if(!v||v.actor!==str(actor.id)||v.expires<=Date.now()||await digest(v)!==token||!Array.isArray(v.rows))throw Error("MANIFEST_CHANGED");
    rows.push(...v.rows);
   }
   if(!rows.length||rows.length>maxRows||!unique(rows.map(v=>v.lineId))||new Set(rows.map(v=>v.documentId)).size!==keys.length)throw Error("DUPLICATE_ROWS");
   const legacyGroups=new Map<string,Row[]>();
   for(const row of rows.filter(x=>x.version===2)){ const group=legacyGroups.get(row.documentId)||[];group.push(row);legacyGroups.set(row.documentId,group); }
   if(legacyGroups.size>maxLegacyDocs)throw Error("TOO_MANY_LEGACY_PROOFS");
   await Promise.all([...legacyGroups.values()].map(async group=>{
    if(group.some(v=>!v.xmlPin?.revision||!v.pdfPin?.revision||JSON.stringify(v.xmlPin)!==JSON.stringify(group[0].xmlPin)||JSON.stringify(v.pdfPin)!==JSON.stringify(group[0].pdfPin)))throw Error("LEGACY_STAGING_CHANGED");
    const pair=await officialPair(c,gate.tenant,group[0]);
    if(!group.every(pair))throw Error("SOURCE_MISMATCH");
   }));
   if(!await saveProofs(c,gate.tenant,str(actor.id),rows,body.fingerprint))throw Error("SOURCE_CHANGED");
   return c.json({ok:true,data:{documents:keys.length,lines:rows.length,unchangedOriginals:true}});
  }catch{return c.json(err("PRODUCTION_UNIT_BATCH_STALE","Onay veya kaynak doğrulanamadı. Yeniden önizleyip sonucu kontrol edin."),409);}
 });
}
export function registerProductionUnitEvidenceRoutes(app:Hono<Env>){
 registerBatch(app);
 app.get(path,async c=>{
  const [gate,actor]=await Promise.all([operatorAccess(c,"GET"),getAuthenticatedUser(c)]);
  if(!gate||!invoiceModelDesenPermission(actor,"view"))return c.json(err("PRODUCTION_UNIT_FORBIDDEN","Muhasebe ve Desen yetkisi gerekli."),403);
  const id=c.req.param("id"),line=c.req.param("lineId");
  if(!isProductionUnitId(id)||!isProductionUnitId(line))return c.json(err("INVALID_LINE","Kalem kimliği geçersiz."),400);
  const v=await source(c,gate.tenant,id,line);
  if(!usable(v))return c.json(err("PRODUCTION_UNIT_SOURCE_REQUIRED","Bu satırda doğrulanabilir özgün XML/PDF çifti yok."),409);
  return c.json({ok:true,data:{documentNo:v.documentNo,lineNo:v.lineNo,qty:v.qty,lineVersion:v.lineVersion,pdfSha:v.pdfSha,xmlSha:v.xmlSha,verified:v.unit==="ADET"}});
 });
 app.put(path,async c=>{
  const body=await c.req.json<Row>().catch(()=>null);
  if(!body||body.confirm!==true||body.pdfPrintedUnit!=="ADET"||!positivePieceCount(body.pdfPrintedQuantity)||!isProofSha(body.pdfSha)||!isProofSha(body.xmlSha))
    return c.json(err("PRODUCTION_UNIT_ATTESTATION_REQUIRED","Özgün PDF’de bu satırın Adet ve miktar bilgisini açıkça doğrulayın."),400);
  const [gate,actor]=await Promise.all([operatorAccess(c,"PUT",body),getAuthenticatedUser(c)]);
  if(!gate||!actor?.id||!invoiceModelDesenPermission(actor,"view"))return c.json(err("PRODUCTION_UNIT_FORBIDDEN","Muhasebe düzenleme ve Desen yetkisi gerekli."),403);
  const id=c.req.param("id"),line=c.req.param("lineId"),tenant=gate.tenant;
  if(!isProductionUnitId(id)||!isProductionUnitId(line))return c.json(err("INVALID_LINE","Kalem kimliği geçersiz."),400);
  const v=await source(c,tenant,id,line);
  if(!usable(v)||body.lineVersion!==v.lineVersion||body.pdfSha!==v.pdfSha||body.xmlSha!==v.xmlSha||body.pdfPrintedQuantity!==v.qty)
   return c.json(err("PRODUCTION_UNIT_SOURCE_CHANGED","Belge, kaynak dosya veya miktar değişti; yeniden kontrol edin."),409);
  if(v.unit==="ADET")return c.json({ok:true,data:{unit:"ADET",alreadyVerified:true}});
  try{
   if(!(await officialPair(c,tenant,v))(v))throw Error("PROOF_XML_LINE");
  }catch{return c.json(err("PRODUCTION_UNIT_SOURCE_MISMATCH","Özgün PDF/XML veya özgün XML satırı doğrulanamadı; birim kanıtı kaydedilmedi."),409)}
  try{
   if(!await saveProofs(c,tenant,str(actor.id),[v]))throw Error("STALE");
  }catch{return c.json(err("PRODUCTION_UNIT_SAVE_CONFLICT","Kanıt kaydı doğrulanamadı; yeniden kontrol edin."),409);}
  const result=await source(c,tenant,id,line);
  if(result?.unit!=="ADET")return c.json(err("PRODUCTION_UNIT_SAVE_UNVERIFIED","Kanıt yeniden okunamadı; kaynak değişmiş olabilir."),409);
  return c.json({ok:true,data:{unit:"ADET",alreadyVerified:false}});
 });
}

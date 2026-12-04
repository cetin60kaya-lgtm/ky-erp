import { archiveDirectionFolder } from "./e-belge-archive-folders.ts";
import { assertScopeSnapshotCurrent, classifyScopeIndex, loadScopeRecord, readScopeIndexRows, SCOPE_PROOF, type ScopeProof, type ScopeNode } from "./isnet-archive-scope.ts";
import { OFFICE_ARCHIVE_MAX_BYTES, validateOfficeArchiveXml } from "./isnet-office-archive-identity.ts";
import { parseSoapXml } from "./isnet-soap-read.ts";
import { assertSameIndexedBytes, validateScopeRepairMetadata, type RepairSource } from "./isnet-scope-index-repair.ts";

type Row = Record<string, any>;
type DB = Cloudflare.Env["DB"];
type Files = Cloudflare.Env["FILES"];
type UblNode = { uri: string; local: string; text: string; attrs: Record<string,string>; children: UblNode[] };
type Input = { proofId: string; confirmDigest?: string };
const exactRoot = "MUHASEBE/e-Belgeler";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const hex = /^[a-f0-9]{64}$/;
const B = "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2";
const A = "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2";
const typeOk = (mime: string) => ["application/xml","text/xml"].includes(mime);
const txt = (x: unknown) => String(x ?? "").trim();
const sha = async (b: ArrayBuffer) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", b)), n => n.toString(16).padStart(2,"0")).join("");
const digest = (x: unknown) => sha(new TextEncoder().encode(JSON.stringify(x)).buffer);
const halt = (code: string): never => { throw Error("ISNET_XML_" + code); };
function only<T>(xs: T[], error: string): T { if(xs.length !== 1) halt(error); return xs[0]!; }
const child = (node: UblNode, uri: string, name: string) => only(node.children.filter(n => n.uri===uri && n.local===name),"UBL_IDENTITY");
const scalar = (node: UblNode) => node.children.length ? halt("UBL_IDENTITY") : node.text.trim();
const taxId = (root: UblNode, name: string) => scalar(only(child(child(root,A,name),A,"Party").children
  .filter(n=>n.uri===A&&n.local==="PartyIdentification")
  .flatMap(n=>n.children.filter(y=>y.uri===B&&y.local==="ID"&&["VKN","TCKN"].includes(y.attrs.schemeID))),"UBL_IDENTITY"));

type ExpectedInvoice = {
  source: "INVOICE_IN" | "INVOICE_OUT" | "ARCHIVE_OUT"; ettn: string; documentNo: string; date: string; tenantTax: string; partyTax: string;
  currency: string; amount: number;
}
export async function proveExistingInvoiceBytes(drive: ArrayBuffer, erp: ArrayBuffer, providerSha: string, expected: ExpectedInvoice) {
  const [driveSha,erpSha]=await Promise.all([sha(drive),sha(erp)]);
  if(driveSha!==providerSha||driveSha!==erpSha) halt("BYTES_MISMATCH");
  verifyInvoiceIdentity(drive,expected);
  return {sha256:driveSha, sizeBytes:drive.byteLength};
}
function verifyInvoiceIdentity(drive:ArrayBuffer, expected:ExpectedInvoice){
  const ident = validateOfficeArchiveXml(drive, expected, expected.tenantTax, expected.date, expected.date);
  const root:UblNode = parseSoapXml(new TextDecoder("utf-8",{fatal:true}).decode(drive));
  const supplier=taxId(root,"AccountingSupplierParty"), customer=taxId(root,"AccountingCustomerParty");
  const incoming=expected.source==="INVOICE_IN";
  const currency=scalar(child(root,B,"DocumentCurrencyCode"));
  const amountNode=child(child(root,A,"LegalMonetaryTotal"),B,"PayableAmount"), amount=scalar(amountNode);
  if(ident.no!==expected.documentNo||!/^[A-Z]{3}$/.test(currency)||currency!==expected.currency||amountNode.attrs.currencyID!==currency
    ||!/^-?\d{1,15}(?:\.\d{1,6})?$/.test(amount)||!Number.isFinite(expected.amount)||Number(amount)!==expected.amount
    ||!/^\d{10,11}$/.test(expected.partyTax)||(incoming?supplier:customer)!==expected.partyTax
    ||supplier===customer) halt("UBL_IDENTITY");
}

const fromDate = (s: unknown) => txt(s).slice(0,10);
const locateCandidate = `SELECT l.id loc_id,l.updated_at loc_at,l.relative_path,l.storage_connection_id,l.provider_file_id,l.is_available,
 a.id asset_id,a.updated_at asset_at,a.status,a.mime_type,a.size_bytes,a.metadata asset_metadata,
 r.id rel_id,r.updated_at rel_at,r.entity_id,
 d.id,d.updated_at,d.status doc_status,d.record_scope,d.direction,d.document_type,d.document_no,d.uuid,d.issue_date,d.currency,d.party_tax_no,
 d.payable_total,d.xml_file_asset_id,d.raw_metadata,s.updated_at staging_at,s.size_bytes staging_size,s.preview_storage_key staging_key
 FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug
 LEFT JOIN file_hub_relations r ON r.main_company_slug=l.main_company_slug AND r.file_asset_id=a.id AND r.entity_type='DOCUMENT' AND r.relation_type='XML'
 JOIN accounting_documents d ON d.main_company_slug=l.main_company_slug AND lower(d.uuid)=? AND (r.id IS NULL OR d.id=r.entity_id) AND d.deleted_at IS NULL
 JOIN file_hub_assets s ON s.id=d.xml_file_asset_id AND s.main_company_slug=d.main_company_slug AND s.source_type='ACCOUNTING_STAGING' AND s.status='AVAILABLE' AND s.extension='XML'
 WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.provider_file_id=? AND l.relative_path=? AND l.is_available=1
 AND a.status='AVAILABLE' AND a.extension='XML' AND d.xml_file_asset_id<>a.id
 AND (SELECT COUNT(*) FROM file_hub_relations x WHERE x.main_company_slug=l.main_company_slug AND x.file_asset_id=a.id AND x.entity_type='DOCUMENT' AND x.relation_type='XML')=(CASE WHEN r.id IS NULL THEN 0 ELSE 1 END) AND d.duplicate_of_id IS NULL AND d.record_scope='OFFICIAL'
 AND d.status NOT IN ('FINALIZING','FINALIZE_RETRY') LIMIT 2`;

// Updates just the existing document pointer and its same-row receipt. Every
// authority and uniquely identified DB relationship is rechecked inside the write.
export const LINK_EXISTING_SCOPE_XML_SQL = `UPDATE accounting_documents AS d SET xml_file_asset_id=?,updated_at=?,
 raw_metadata=json_set(COALESCE(NULLIF(raw_metadata,''),'{}'),'$.isnetScopeXmlRepair',json(?))
 WHERE d.main_company_slug=? AND d.id=? AND d.updated_at=? AND d.deleted_at IS NULL
 AND d.record_scope='OFFICIAL' AND d.duplicate_of_id IS NULL AND d.status=? AND d.status NOT IN ('FINALIZING','FINALIZE_RETRY')
 AND d.xml_file_asset_id=? AND lower(d.uuid)=? AND d.document_no=? AND d.issue_date=? AND d.direction=? AND d.currency=? AND d.party_tax_no=? AND d.payable_total=? AND d.raw_metadata IS ?
 AND json_type(COALESCE(NULLIF(d.raw_metadata,''),'{}'))='object' AND json_type(COALESCE(NULLIF(d.raw_metadata,''),'{}'),'$.isnetScopeXmlRepair') IS NULL
 AND (SELECT COUNT(*) FROM accounting_documents q WHERE q.main_company_slug=d.main_company_slug AND q.deleted_at IS NULL AND lower(q.uuid)=lower(d.uuid))=1
 AND (SELECT COUNT(*) FROM accounting_documents q WHERE q.main_company_slug=d.main_company_slug AND q.deleted_at IS NULL AND q.document_no=d.document_no AND q.party_tax_no=d.party_tax_no AND q.issue_date=d.issue_date)=1
 AND NOT EXISTS(SELECT 1 FROM accounting_documents q WHERE q.main_company_slug=d.main_company_slug AND q.deleted_at IS NULL AND q.xml_file_asset_id=?)
 AND EXISTS(SELECT 1 FROM main_companies m WHERE m.slug=d.main_company_slug AND m.is_active=1 AND m.tax_number=?)
 AND EXISTS(SELECT 1 FROM file_hub_assets s WHERE s.main_company_slug=d.main_company_slug AND s.id=d.xml_file_asset_id AND s.source_type='ACCOUNTING_STAGING' AND s.status='AVAILABLE' AND s.extension='XML' AND s.updated_at=? AND s.preview_storage_key=? AND s.size_bytes=?)
 AND (SELECT COUNT(*) FROM file_hub_relations r WHERE r.main_company_slug=d.main_company_slug AND r.file_asset_id=? AND r.entity_type='DOCUMENT' AND r.relation_type='XML')=?
 AND (?=0 OR EXISTS(SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=d.main_company_slug AND r.id=? AND r.file_asset_id=? AND r.entity_id=d.id AND r.entity_type='DOCUMENT' AND r.relation_type='XML' AND r.updated_at=?))
 AND (SELECT COUNT(*) FROM file_hub_locations w WHERE w.main_company_slug=d.main_company_slug AND w.storage_connection_id=? AND (w.provider_file_id=? OR lower(w.relative_path)=lower(?)))=1
 AND EXISTS(SELECT 1 FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug
   WHERE l.main_company_slug=d.main_company_slug AND l.id=? AND l.updated_at=? AND l.storage_connection_id=? AND l.provider_file_id=? AND l.relative_path=? AND l.is_available=1
   AND a.id=? AND a.updated_at=? AND a.status='AVAILABLE' AND a.extension='XML' AND a.mime_type=? AND a.size_bytes=? AND a.metadata IS ?)
 AND (SELECT COUNT(*) FROM file_hub_bindings b JOIN file_hub_connections c ON c.id=b.storage_connection_id AND c.main_company_slug=b.main_company_slug
 JOIN file_hub_cloud_connection_accounts x ON x.connection_id=c.id AND x.main_company_slug=c.main_company_slug
 WHERE b.main_company_slug=d.main_company_slug AND b.module_code IN ('E_BELGE','EBELGE') AND b.purpose_code='E_DOCUMENT'
 AND b.read_enabled=1 AND b.write_enabled=1 AND b.sync_enabled=1 AND c.is_active=1 AND c.provider_type='GOOGLE_DRIVE' AND c.sync_mode='CLOUD_API')=1
 AND EXISTS(SELECT 1 FROM file_hub_bindings b JOIN file_hub_connections c ON c.id=b.storage_connection_id AND c.main_company_slug=b.main_company_slug
 JOIN file_hub_cloud_connection_accounts x ON x.connection_id=c.id AND x.main_company_slug=c.main_company_slug
 WHERE b.main_company_slug=d.main_company_slug AND b.module_code IN ('E_BELGE','EBELGE') AND b.purpose_code='E_DOCUMENT'
 AND b.read_enabled=1 AND b.write_enabled=1 AND b.sync_enabled=1 AND c.is_active=1 AND c.provider_type='GOOGLE_DRIVE' AND c.sync_mode='CLOUD_API'
 AND b.storage_connection_id=? AND replace(trim(b.root_path,'/'),char(92),'/')=? AND COALESCE(NULLIF(c.remote_root_id,''),'root')=? AND x.oauth_account_id=?)
 AND EXISTS(SELECT 1 FROM json_store q WHERE q.id=? AND q.scope=? AND q.main_company_slug=d.main_company_slug AND q.updated_at=?
 AND json_extract(q.data,'$.id')=? AND json_extract(q.data,'$.state')='REVIEW_REQUIRED' AND json_extract(q.data,'$.error')='DRIVE_SCOPE_UNLINKED_XML'
 AND json_array_length(q.data,'$.queue')=0 AND json_extract(q.data,'$.diff.unlinkedXml')=1 AND COALESCE(json_extract(q.data,'$.repair.state'),'')<>'ACTIVE')
 AND NOT EXISTS(SELECT 1 FROM json_store q WHERE q.main_company_slug=d.main_company_slug
 AND q.id IN ('ISNET_OFFICE_READ_V1:'||d.main_company_slug,'ISNET_OFFICE_ARCHIVE_V1:'||d.main_company_slug)
 AND (json_extract(q.data,'$.state') IN ('QUEUED','RUNNING') OR json_extract(q.data,'$.recovery.state') IN ('QUEUED','RUNNING') OR json_extract(q.data,'$.claim.id') IS NOT NULL OR json_extract(q.data,'$.error')='ARCHIVE_RESULT_UNCERTAIN'))
 RETURNING id`;

export type XmlSelection={at:string;node:ScopeNode};
export type XmlDriveEvidence={ ettn:string; first:ReturnType<typeof validateScopeRepairMetadata> };
async function xmlScope(db:DB,tenant:string,proofId:string){
  const rec=await loadScopeRecord(db,tenant);
  if(!rec) return halt("SCOPE_NOT_READY");
  const p=JSON.parse(rec.data) as ScopeProof;
  if(p.id!==proofId||p.config.root!==exactRoot||p.state!=="REVIEW_REQUIRED"||p.error!=="DRIVE_SCOPE_UNLINKED_XML"||p.repair?.state==="ACTIVE"
    ||p.diff?.unlinkedXml!==1||p.diff.missingPdf||p.diff.pathDiff||p.diff.missingOther||p.diff.conflicts) halt("SCOPE_NOT_READY");
  return {rec,p};
}
export async function selectScopeXmlCandidate(db:DB,tenant:string,proofId:string):Promise<XmlSelection>{
  const {rec,p}=await xmlScope(db,tenant,proofId);
  const {diff,unlinkedXmlNodes}=classifyScopeIndex(p,await readScopeIndexRows(db,tenant,p));
  if(diff.unlinkedXml!==1||diff.missingPdf||diff.pathDiff||diff.missingOther||diff.conflicts) halt("SCOPE_NOT_READY");
  const node=only(unlinkedXmlNodes,"CONFLICT");
  if(!typeOk(node[2])||!/\.xml$/i.test(node[1])) halt("UNSUPPORTED_SOURCE");
  return {at:rec.updated_at,node};
}
export async function readScopeXmlDriveEvidence(db:DB,tenant:string,source:RepairSource,proofId:string,sel:XmlSelection):Promise<XmlDriveEvidence>{
  const {rec,p}=await xmlScope(db,tenant,proofId);
  if(rec.updated_at!==sel.at) halt("PROOF_CHANGED");
  await assertScopeSnapshotCurrent(p,source);
  const [id,path]=sel.node;
  const item={kind:"PATH_ONLY" as const,node:sel.node,oldPath:path};
  const first=validateScopeRepairMetadata(p,item,await source.file(id));
  if(first.size>OFFICE_ARCHIVE_MAX_BYTES) halt("BYTES_MISMATCH");
  const drive=await source.bytes(id,first.size);
  if(drive.byteLength!==first.size||await sha(drive)!==first.sha) halt("BYTES_MISMATCH");
  const ettn=scalar(child(parseSoapXml(new TextDecoder("utf-8",{fatal:true}).decode(drive)),B,"UUID")).toLowerCase();
  if(!uuid.test(ettn)) halt("UBL_IDENTITY");
  return {ettn,first};
}
export async function finishScopeXmlEvidence(db:DB,files:Files,tenant:string,actor:string,source:RepairSource,proofId:string,sel:XmlSelection,found:XmlDriveEvidence){
  const {rec,p}=await xmlScope(db,tenant,proofId);
  if(rec.updated_at!==sel.at) halt("PROOF_CHANGED");
  const [id,path]=sel.node,{ettn,first}=found;
  if(first.id!==id||first.path!==path) halt("PROOF_CHANGED");
  const folder=path.slice(exactRoot.length+1).split("/")[0];
  const kind=(["INVOICE_IN","INVOICE_OUT","ARCHIVE_OUT"] as const).find(k=>archiveDirectionFolder(exactRoot,k)===folder);
  if(!kind) return halt("UNSUPPORTED_DOCUMENT");
  const item={kind:"PATH_ONLY" as const,node:sel.node,oldPath:path};
  const d=only((await db.prepare(locateCandidate).bind(ettn,tenant,p.config.connectionId,id,path).all<Row>()).results,"CONFLICT");
  assertSameIndexedBytes({...d,provider_file_id:id},first);
  const tenantRow=only((await db.prepare("SELECT tax_number FROM main_companies WHERE slug=? AND is_active=1 LIMIT 2").bind(tenant).all<Row>()).results,"CONFLICT");
  const stageKey=txt(d.staging_key);
  if(!stageKey.startsWith("accounting-intake/"+tenant+"/")||!d.staging_size) halt("STAGING_UNAVAILABLE");
  const date=fromDate(d.issue_date),sourceDirection=kind==="INVOICE_IN"?"INCOMING":"OUTGOING";
  if(d.direction!==sourceDirection||!/FATURA|INVOICE/.test(txt(d.document_type))) halt("CONFLICT");
  if(Number(d.staging_size)!==first.size) halt("BYTES_MISMATCH");
  const object=await files.get(stageKey);
  if(!object||object.size!==first.size||!object.version||!object.etag) return halt("STAGING_UNAVAILABLE");
  const staged=await object.arrayBuffer();
  if(staged.byteLength!==first.size||await sha(staged)!==first.sha) halt("BYTES_MISMATCH");
  verifyInvoiceIdentity(staged,{
    source:kind,ettn,documentNo:txt(d.document_no),date,tenantTax:txt(tenantRow.tax_number),partyTax:txt(d.party_tax_no),currency:txt(d.currency),amount:Number(d.payable_total),
  });
  const evidence={sha256:first.sha,sizeBytes:first.size};
  const [last,head]=await Promise.all([source.file(id).then(x=>validateScopeRepairMetadata(p,item,x)),files.head(stageKey)]);
  if(JSON.stringify(last)!==JSON.stringify(first)||head?.version!==object.version||head?.etag!==object.etag) halt("SOURCE_CHANGED");
  await assertScopeSnapshotCurrent(p,source);
  const proofDigest=await digest([tenant,actor,proofId,rec.updated_at,d,first,object.version,object.etag,evidence]);
  return {p,rec,d,id,path,ettn,tenantRow,stageKey,first,evidence,proofDigest};
}

export async function reconcileExistingScopeXml(db: DB, files: Files, tenant: string, actor: string, source: RepairSource, input: Input) {
  if(!uuid.test(input.proofId)||input.confirmDigest!==undefined&&!hex.test(input.confirmDigest)) halt("INPUT_INVALID");
  if(input.confirmDigest!==undefined){
    const replay=await db.prepare(`SELECT document_no FROM accounting_documents d WHERE main_company_slug=? AND deleted_at IS NULL AND json_valid(raw_metadata)=1
      AND (SELECT COUNT(*) FROM file_hub_relations r WHERE r.main_company_slug=d.main_company_slug AND r.file_asset_id=d.xml_file_asset_id
      AND r.entity_id=d.id AND r.entity_type='DOCUMENT' AND r.relation_type='XML')=1
      AND json_extract(raw_metadata,'$.isnetScopeXmlRepair.digest')=? AND json_extract(raw_metadata,'$.isnetScopeXmlRepair.actor')=?
      AND json_extract(raw_metadata,'$.isnetScopeXmlRepair.proofId')=? AND json_extract(raw_metadata,'$.isnetScopeXmlRepair.newAssetId')=xml_file_asset_id LIMIT 2`).bind(tenant,input.confirmDigest,actor,input.proofId).all<Row>();
    if(replay.results.length===1) return {state:"LINKED",documentNo:replay.results[0]!.document_no,requiredScopeRefresh:true,idempotent:true};
    if(replay.results.length>1) halt("CONFLICT");
  }
  const sel=await selectScopeXmlCandidate(db,tenant,input.proofId);
  const found=await readScopeXmlDriveEvidence(db,tenant,source,input.proofId,sel);
  const {p,rec,d,id,path,ettn,tenantRow,stageKey,first,evidence,proofDigest}=await finishScopeXmlEvidence(db,files,tenant,actor,source,input.proofId,sel,found);
  if(input.confirmDigest===undefined) return {state:"VERIFIED",documentNo:d.document_no,...evidence,proofDigest};
  if(proofDigest!==input.confirmDigest) halt("PROOF_CHANGED");
  const stamp=new Date().toISOString(), operation=crypto.randomUUID(), receipt=JSON.stringify({operation,proofId:p.id,digest:proofDigest,actor,at:stamp,sha256:evidence.sha256,providerModifiedAt:first.modified,oldAssetId:d.xml_file_asset_id,newAssetId:d.asset_id});
  const relationPresent=d.rel_id?1:0;
  const update=db.prepare(LINK_EXISTING_SCOPE_XML_SQL).bind(
    d.asset_id,stamp,receipt,tenant,d.id,d.updated_at,d.doc_status,d.xml_file_asset_id,ettn,d.document_no,d.issue_date,d.direction,d.currency,d.party_tax_no,d.payable_total,d.raw_metadata,
    d.asset_id,tenantRow.tax_number,d.staging_at,stageKey,d.staging_size,d.asset_id,relationPresent,relationPresent,d.rel_id||"",d.asset_id,d.rel_at||"",
    p.config.connectionId,id,path,d.loc_id,d.loc_at,p.config.connectionId,id,path,d.asset_id,d.asset_at,d.mime_type,d.size_bytes,d.asset_metadata,
    p.config.connectionId,p.config.root,p.config.remoteRootId,p.config.accountId,SCOPE_PROOF+":"+tenant,SCOPE_PROOF,rec.updated_at,p.id
  );
  if(relationPresent){
    if(!await update.first<Row>()) halt("CONFLICT");
  }else{
    // D1 batch is one SQLite transaction. The optional relation is inserted
    // only if the guarded update produced this unique receipt in the same batch.
    const attach=db.prepare(`INSERT INTO file_hub_relations
      (id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,is_primary,confidence,source,metadata,created_at,updated_at)
      SELECT ?,d.main_company_slug,d.xml_file_asset_id,'DOCUMENT',d.id,'XML',0,1,'ISNET_SCOPE_XML_REPAIR','{}',?,?
      FROM accounting_documents d WHERE d.main_company_slug=? AND d.id=? AND d.deleted_at IS NULL AND d.xml_file_asset_id=?
      AND json_extract(d.raw_metadata,'$.isnetScopeXmlRepair.operation')=?`)
      .bind(crypto.randomUUID(),stamp,stamp,tenant,d.id,d.asset_id,operation);
    const [written,linked]=await db.batch([update,attach]);
    if(Number(written?.meta.changes)!==1) halt("CONFLICT");
    if(Number(linked?.meta.changes)!==1) halt("RESULT_UNCERTAIN");
  }
  const after=await db.prepare(`SELECT d.id FROM accounting_documents d JOIN file_hub_relations r ON r.main_company_slug=d.main_company_slug
   AND r.entity_type='DOCUMENT' AND r.entity_id=d.id AND r.relation_type='XML' AND r.file_asset_id=d.xml_file_asset_id
   WHERE d.main_company_slug=? AND d.id=? AND d.deleted_at IS NULL AND d.xml_file_asset_id=? AND json_extract(d.raw_metadata,'$.isnetScopeXmlRepair.digest')=? LIMIT 2`)
    .bind(tenant,d.id,d.asset_id,proofDigest).all<Row>();
  only(after.results,"RESULT_UNCERTAIN");
  return {state:"LINKED",documentNo:d.document_no,requiredScopeRefresh:true,idempotent:false};
}

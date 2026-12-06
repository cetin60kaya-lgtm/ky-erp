// @ts-nocheck
// D1 transactional accounting posting for NON-PHYSICAL documents.
// Physical/LOT routing must be handled by a separate durable transaction/outbox before enabling it.
type Row=Record<string,any>;
const str=(v:unknown)=>v==null?"":String(v).trim();
const number=(v:unknown)=>Number(v);
const upper=(v:unknown)=>str(v).toLocaleUpperCase("tr-TR");
const bad=(code:string,msg:string)=>Object.assign(new Error(msg),{code});
const tables=new Set(["current_account_movements","accounting_ledger_entries","vat_records","companies"]);
async function fields(db:any,table:string) {
  if(!tables.has(table))throw bad("TABLE_NOT_ALLOWED","Geçersiz muhasebe tablosu.");
  const result=await db.prepare('PRAGMA table_info("'+table+'")').all();
  return new Set((result.results||[]).map((x:Row)=>str(x.name)));
}
async function insert(db:any,table:string,values:Row,required:string[],balanceSource?:{id:string,slug:string}) {
  const cols=await fields(db,table);
  for(const key of required)if(!cols.has(key))throw bad("FINANCIAL_SCHEMA_NOT_READY",table+" için "+key+" alanı eksik; güvenli muhasebe kaydı bekletildi.");
  const chosen=Object.entries(values).filter(([k,v])=>cols.has(k)&&v!==undefined);
  const columns=chosen.map(([k])=>'"'+k+'"').join(",");
  const placeholders:string[]=[];
  const bindings:any[]=[];
  for(const [k,v] of chosen) {
    if(k==="balance_after"&&balanceSource) {
      placeholders.push("(SELECT COALESCE(current_balance,0) FROM companies WHERE id=? AND main_company_slug=?)");
      bindings.push(balanceSource.id,balanceSource.slug);
    }else{
      placeholders.push("?");
      bindings.push(v!==null&&typeof v==="object"?JSON.stringify(v):v);
    }
  }
  return db.prepare('INSERT INTO "'+table+'" ('+columns+') VALUES ('+placeholders.join(",")+')').bind(...bindings);
}
const required={
  ledger:["id","main_company_slug","source_document_id","debit","credit","created_at"],
  movement:["id","main_company_slug","company_id","document_id","effect","created_at"],
  vat:["id","main_company_slug","document_id","created_at"],
};

export async function postAccountingDocumentAtomic(db:any,tenant:string,documentId:string,actorId:string) {
  if(!tenant||!documentId||!actorId)throw bad("FINALIZE_CONTEXT_REQUIRED","Firma, belge ve oturum zorunludur.");
  const doc=await db.prepare("SELECT * FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1").bind(documentId,tenant).first() as Row|null;
  if(!doc)throw bad("NOT_FOUND","Belge bulunamadı.");
  if(str(doc.posted_at))return {documentId,status:"POSTED",postedAt:doc.posted_at,idempotent:true};
  if(upper(doc.status)!=="APPROVED")throw bad("DOCUMENT_NOT_APPROVED","Belge kesin onay aşamasında değil.");
  const ts=new Date().toISOString(),type=upper(doc.document_type);
  const financial=/FATURA|INVOICE|E_ARSIV|IADE/.test(type);
  if(!financial) {
    const r=await db.prepare("UPDATE accounting_documents SET status='POSTED',posted_at=?,updated_at=? WHERE id=? AND main_company_slug=? AND status='APPROVED' AND posted_at IS NULL").bind(ts,ts,documentId,tenant).run();
    if(Number(r.meta?.changes)!==1)throw bad("DOCUMENT_CONCURRENT_UPDATE","Belge kesin kayıt durumu değişmiş.");
    return {documentId,status:"POSTED",postedAt:ts,financial:false};
  }
  const companyId=str(doc.party_company_id);
  if(!companyId)throw bad("COMPANY_REQUIRED","Belge cari kaydı olmadan deftere yazılamaz.");
  const company=await db.prepare("SELECT * FROM companies WHERE id=? AND main_company_slug=? AND deleted_at IS NULL LIMIT 1").bind(companyId,tenant).first() as Row|null;
  if(!company)throw bad("COMPANY_NOT_FOUND","Cari bulunamadı.");
  if(!["INCOMING","OUTGOING"].includes(upper(doc.direction)))throw bad("DOCUMENT_DIRECTION_UNRESOLVED","Belge yönü doğrulanmadan mali kayıt yapılamaz.");
  if(!/^[A-Z]{3}$/.test(str(doc.currency)))throw bad("DOCUMENT_CURRENCY_UNRESOLVED","Belge dövizi doğrulanmadan mali kayıt yapılamaz.");
  const incoming=upper(doc.direction)==="INCOMING",total=number(doc.payable_total),vat=number(doc.tax_total),subtotal=number(doc.subtotal);
  if(!Number.isFinite(total)||!Number.isFinite(vat)||!Number.isFinite(subtotal)||total<0||vat<0||subtotal<0)
    throw bad("DOCUMENT_TOTALS_INVALID","Belge tutar/KDV alanları hatalı.");
  const currency=str(doc.currency),scope=upper(doc.record_scope)==="INTERNAL"?"INTERNAL":"OFFICIAL";
  const track=incoming?Number(company.supplier_debt_tracking??1)!==0:Number(company.customer_receivable_tracking??1)!==0;
  const needsVat=scope==="OFFICIAL";
  if(needsVat&&(Number(company.vat_tracking_enabled??1)===0||/GAYRI|GAYRİ|UNOFFICIAL/i.test(str(company.default_record_type))))
    throw bad("FINANCIAL_VAT_PROFILE_REVIEW","Resmî faturanın KDV kaydı firma profili tarafından engelleniyor. Firma ayarını doğrulayın.");
  let movementDocumentId:string|null=documentId;
  if(track){
    const fk=(await db.prepare("PRAGMA foreign_key_list(current_account_movements)").all()).results||[];
    if(fk.some((f:Row)=>f.from==="document_id"&&f.table==="documents")){
      // Do not invent a legacy invoice or bypass SQLite foreign keys.
      // A canonical source is identified by its deterministic movement ID
      // and explicit raw canonicalDocumentId; the unrelated legacy FK is NULL.
      const columns=(await db.prepare("PRAGMA table_info(current_account_movements)").all()).results||[];
      const legacyColumn=columns.find((f:Row)=>f.name==="document_id");
      if(!legacyColumn||Number(legacyColumn.notnull)!==0||!["source_type","raw","document_no"].every(name=>columns.some((f:Row)=>f.name===name)))
        throw bad("FINANCIAL_SCHEMA_NOT_READY","Cari hareket tablosunda güvenli belge bağlantısı desteklenmiyor.");
      movementDocumentId=null;
    }
  }
  const companyCols=await fields(db,"companies");
  const opening=companyCols.has("opening_balance")?"COALESCE(opening_balance,0)+":"";
  const computedBalance=opening+"(SELECT COALESCE(SUM(effect),0) FROM current_account_movements WHERE company_id=? AND main_company_slug=?)";
  const tableChecks=[["accounting_ledger_entries",required.ledger],...(track?[["current_account_movements",required.movement]]:[]),...(needsVat?[["vat_records",required.vat]]:[])] as any[];
  for(const [table,keys] of tableChecks){const cols=await fields(db,table);for(const key of keys)if(!cols.has(key))throw bad("FINANCIAL_SCHEMA_NOT_READY",table+" alanları tamamlanmadan yazma kapalı: "+key);}
  // Legacy partial records must not silently be used as a successful financial posting.
  for(const table of ["accounting_ledger_entries",...(track?["current_account_movements"]:[]),...(needsVat?["vat_records"]:[])]) {
    const existing=await db.prepare('SELECT id FROM "'+table+'" WHERE main_company_slug=? AND '+(table==="accounting_ledger_entries"?"source_document_id":"document_id")+'=? LIMIT 1').bind(tenant,documentId).first();
    if(existing)throw bad("DOCUMENT_LEGACY_PARTIAL_REVIEW","Belge için geçmişte yazılmış cari/defter/KDV kaydı var; elle mutabakat gerekli.");
  }
  const idLedger="EDOC-LEDGER:"+documentId,idMove="EDOC-MOVEMENT:"+documentId,idVat="EDOC-VAT:"+documentId;
  if(track){
    const prior=await db.prepare("SELECT id FROM current_account_movements WHERE main_company_slug=? AND (id=? OR document_id=? OR (company_id=? AND document_no=? AND COALESCE(document_no,'')<>'' AND UPPER(COALESCE(movement_type,''))='FATURA')) LIMIT 1").bind(tenant,idMove,documentId,companyId,doc.document_no).first();
    if(prior)throw bad("DOCUMENT_LEGACY_PARTIAL_REVIEW","Aynı belge için mevcut cari hareketi bulundu; ikinci kayıt yapılmadı.");
  }
  const issue=str(doc.issue_date)||ts.slice(0,10),effect=incoming?-total:total;
  let meta:Row={};try{meta=JSON.parse(str(doc.raw_metadata)||"{}")}catch{}
  meta.posting={ledgerEntryId:idLedger,currentMovementId:track?idMove:null,vatRecordId:needsVat?idVat:null,postedBy:actorId};
  // A failed predicate must abort inside the D1 transaction, not after COMMIT.
  const gate=db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM accounting_documents WHERE id=? AND main_company_slug=? AND deleted_at IS NULL AND posted_at IS NULL AND status='APPROVED' AND updated_at IS ? AND party_company_id IS ? AND direction IS ? AND payable_total IS ? AND tax_total IS ? AND subtotal IS ? AND currency IS ? AND raw_metadata IS ?) AND EXISTS(SELECT 1 FROM companies WHERE id=? AND main_company_slug=? AND deleted_at IS NULL AND supplier_debt_tracking IS ? AND customer_receivable_tracking IS ?) THEN 1 ELSE abs(-9223372036854775808) END AS ok").bind(documentId,tenant,doc.updated_at,companyId,doc.direction,doc.payable_total,doc.tax_total,doc.subtotal,doc.currency,doc.raw_metadata,companyId,tenant,company.supplier_debt_tracking??null,company.customer_receivable_tracking??null);
  const statements:any[]=[];
  if(track) {
    // First record the real movement, then derive the balance from the journal.
    // A legacy balance trigger otherwise sees the pre-insert sum and undoes the delta.
    statements.push(await insert(db,"current_account_movements",{
      id:idMove,main_company_slug:tenant,company_id:companyId,movement_date:issue,
      movement_type:"FATURA",source_type:"CANONICAL_DOCUMENT",document_no:doc.document_no,
      document_id:movementDocumentId,description:(str(doc.document_no)||"Belge")+" cari kaydı",
      debit:incoming?0:total,credit:incoming?total:0,amount:total,effect,
      balance_after:0,raw:{canonicalDocumentId:documentId,recordScope:scope,providerType:doc.provider_type,processedBy:actorId},
      created_at:ts,updated_at:ts,
    },required.movement));
    statements.push(db.prepare("UPDATE companies SET current_balance=ROUND("+computedBalance+",2),updated_at=? WHERE id=? AND main_company_slug=? AND deleted_at IS NULL").bind(companyId,tenant,ts,companyId,tenant));
    statements.push(db.prepare("UPDATE current_account_movements SET balance_after=(SELECT current_balance FROM companies WHERE id=? AND main_company_slug=?) WHERE id=? AND main_company_slug=?").bind(companyId,tenant,idMove,tenant));
  }
  statements.push(await insert(db,"accounting_ledger_entries",{
    id:idLedger,main_company_slug:tenant,entry_date:issue,entry_type:incoming?"BORC":"ALACAK",
    record_scope:scope,company_id:companyId,company_name:str(doc.party_name)||str(company.name),
    description:(str(doc.document_no)||"Belge")+(incoming?" alış kaydı":" satış kaydı"),
    debit:incoming?total:0,credit:incoming?0:total,currency,payment_method:null,
    source_document_id:documentId,note:str(doc.note)||null,created_by:actorId,created_at:ts,updated_at:ts,
  },required.ledger));
  if(needsVat) {
    statements.push(await insert(db,"vat_records",{
      id:idVat,main_company_slug:tenant,company_id:companyId,firm_id:companyId,
      document_id:documentId,document_no:doc.document_no,document_date:issue,direction:incoming?"INCOMING":"OUTGOING",subtotal,total,base_amount:subtotal,vat_amount:vat,date:issue,period_year:Number(issue.slice(0,4)),period_month:Number(issue.slice(5,7)),
      incoming_vat:incoming?vat:0,outgoing_vat:incoming?0:vat,carry_vat:0,
      raw:{documentNo:doc.document_no,incomingBase:incoming?subtotal:0,outgoingBase:incoming?0:subtotal,source:"CANONICAL_DOCUMENT"},
      created_at:ts,updated_at:ts,
    },required.vat));
  }
  statements.push(db.prepare("UPDATE accounting_documents SET status='POSTED',posted_at=?,updated_at=?,raw_metadata=? WHERE id=? AND main_company_slug=? AND status='APPROVED' AND posted_at IS NULL").bind(ts,ts,JSON.stringify(meta),documentId,tenant));
  const proof=(query:string,args:any[])=>db.prepare("SELECT CASE WHEN EXISTS("+query+") THEN 1 ELSE abs(-9223372036854775808) END AS ok").bind(...args);
  const proofs=[
    proof("SELECT 1 FROM accounting_ledger_entries WHERE id=? AND main_company_slug=? AND source_document_id=? AND debit=? AND credit=?",[idLedger,tenant,documentId,incoming?total:0,incoming?0:total]),
    ...(track?[
      proof("SELECT 1 FROM current_account_movements m JOIN companies c ON c.id=m.company_id AND c.main_company_slug=m.main_company_slug WHERE m.id=? AND m.main_company_slug=? AND m.document_id IS ? AND m.company_id=? AND m.source_type='CANONICAL_DOCUMENT' AND json_extract(m.raw,'$.canonicalDocumentId')=? AND m.effect=? AND m.amount=? AND m.balance_after=c.current_balance",[idMove,tenant,movementDocumentId,companyId,documentId,effect,total]),
      proof("SELECT 1 FROM companies WHERE id=? AND main_company_slug=? AND ABS(current_balance-ROUND("+computedBalance+",2))<0.005",[companyId,tenant,companyId,tenant])
    ]:[]),
    ...(needsVat?[proof("SELECT 1 FROM vat_records WHERE id=? AND main_company_slug=? AND document_id=? AND incoming_vat=? AND outgoing_vat=?",[idVat,tenant,documentId,incoming?vat:0,incoming?0:vat])]:[]),
    proof("SELECT 1 FROM accounting_documents WHERE id=? AND main_company_slug=? AND status='POSTED' AND posted_at=?",[documentId,tenant,ts])
  ];
  try{
    // SQLite changes() is scoped to this connection and the immediately
    // preceding DML statement. An unexpected zero-row update rolls back all
    // prior effects before any receipt can be returned.
    await db.batch([gate,...statements.flatMap(q=>[q,db.prepare("SELECT CASE WHEN changes()=1 THEN 1 ELSE abs(-9223372036854775808) END AS ok").bind()]),...proofs]);
  }catch(e:any){
    const msg=String(e?.message||"");
    // No raw database messages or business values leave the server.
    const diagnostic=/FOREIGN KEY/i.test(msg)?"FOREIGN_KEY":/NOT NULL/i.test(msg)?"REQUIRED_COLUMN":/UNIQUE/i.test(msg)?"DUPLICATE":/CHECK constraint/i.test(msg)?"CHECK_CONSTRAINT":/integer overflow/i.test(msg)?"ATOMIC_PROOF":/no such column|no such table/i.test(msg)?"SCHEMA":"UNVERIFIED";
    throw Object.assign(bad("DOCUMENT_ATOMIC_POST_FAILED","Mali kayıt tamamlanamadı. Kayıt bütünlüğü yeniden kontrol edilmeli."),{diagnostic});
  }
  return {documentId,status:"POSTED",postedAt:ts,financial:true,ledgerEntryId:idLedger,
    currentMovementId:track?idMove:null,vatRecordId:needsVat?idVat:null,trackCurrent:track,recordScope:scope};
}

/** Read-only evidence; no repair, retry or deletion. */
export async function readAccountingPostingEvidence(db:any,tenant:string,doc:Row){
  const id=str(doc.id);
  const [ledger,movement,vat]=await Promise.all([
    db.prepare("SELECT COUNT(*) n FROM accounting_ledger_entries WHERE main_company_slug=? AND source_document_id=?").bind(tenant,id).first(),
    db.prepare("SELECT COUNT(*) n FROM current_account_movements WHERE main_company_slug=? AND (document_id=? OR id=?)").bind(tenant,id,"EDOC-MOVEMENT:"+id).first(),
    db.prepare("SELECT COUNT(*) n FROM vat_records WHERE main_company_slug=? AND document_id=?").bind(tenant,id).first()
  ]);
  const counts={ledger:Number(ledger?.n||0),movement:Number(movement?.n||0),vat:Number(vat?.n||0)};
  let raw:Row={};try{raw=JSON.parse(str(doc.raw_metadata)||"{}")}catch{}
  const expected=raw.posting;
  const posted=Boolean(doc.posted_at)&&doc.status==="POSTED";
  const complete=posted&&Boolean(expected?.ledgerEntryId)&&counts.ledger===1&&counts.movement===(expected.currentMovementId?1:0)&&counts.vat===(expected.vatRecordId?1:0);
  return {counts,state:posted?(complete?"RECORDED":"REVIEW"):Object.values(counts).some(n=>n>0)?"PARTIAL_REVIEW":doc.status==="FINALIZE_RETRY"?"NO_CANONICAL_EFFECTS":"NOT_POSTED"};
}

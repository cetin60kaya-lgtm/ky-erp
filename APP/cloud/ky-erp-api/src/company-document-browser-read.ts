/** Opt-in projection of the existing e-Belge pool scope. No new table or write. */
type Row=Record<string,any>;
const clean=(v:unknown)=>String(v??'').trim();
const tax=(v:unknown)=>{const n=clean(v).replace(/[ -]/g,'');return /^\d{10,11}$/.test(n)?n:''};
const role=(v:unknown)=>['CUSTOMER','SUPPLIER','BOTH'].includes(clean(v).toUpperCase())?clean(v).toUpperCase():'UNCLASSIFIED';
const indexed=(id:unknown,status:unknown)=>!clean(id)?'Eksik':status==='AVAILABLE'?'İndeksli':'Doğrulanmadı';
export const BROWSER_MAX=2000;
// `where` consists exclusively of the existing pool route's fixed SQL and bound params.
export function companyBrowserSql(where:string){return `SELECT d.id,d.main_company_slug,d.direction,d.document_type,d.document_no,d.issue_date,d.party_company_id,d.party_name,d.party_tax_no,d.currency,d.payable_total,d.status,d.posted_at,d.xml_file_asset_id,d.pdf_file_asset_id,d.raw_metadata,d.provider_type,d.provider_document_id,c.id verified_company_id,c.name company_name,c.tax_no company_tax,c.company_type,c.type legacy_type,c.expense_category,x.status xml_status,p.status pdf_status,COUNT(*) OVER() browser_total FROM accounting_documents d LEFT JOIN companies c ON c.id=d.party_company_id AND c.main_company_slug=d.main_company_slug AND c.deleted_at IS NULL LEFT JOIN file_hub_assets x ON x.id=d.xml_file_asset_id AND x.main_company_slug=d.main_company_slug LEFT JOIN file_hub_assets p ON p.id=d.pdf_file_asset_id AND p.main_company_slug=d.main_company_slug WHERE ${where} ORDER BY d.issue_date DESC,d.id LIMIT ${BROWSER_MAX+1}`;}
export function companyBrowserProjection(rows:Row[],tenant:string,direction:string,family:string){
 if(!tenant||!['INCOMING','OUTGOING'].includes(direction)||!['INVOICE','DISPATCH'].includes(family))throw Error('INVALID_BROWSER_SCOPE');
 const total=rows.length?Number(rows[0].browser_total):0;
 if(total!==rows.length||total>BROWSER_MAX)throw Error('BROWSER_SCOPE_TOO_LARGE');
 const ids=new Set<string>();
 const result=rows.map(d=>{
  const type=clean(d.document_type).toUpperCase(),dispatch=/IRSALIYE|İRSALİYE|DISPATCH|DESPATCH/.test(type),invoice=/FATURA|INVOICE|ARSIV|ARŞIV/.test(type);
  if(d.main_company_slug!==tenant||d.direction!==direction||!(family==='DISPATCH'?dispatch:invoice&&!dispatch)||!clean(d.id)||ids.has(d.id))throw Error('BROWSER_IDENTITY_CONFLICT');ids.add(d.id);
  const identity=Boolean(d.verified_company_id&&d.verified_company_id===d.party_company_id&&tax(d.party_tax_no)&&tax(d.party_tax_no)===tax(d.company_tax));
  const card=identity?role(d.company_type||d.legacy_type):'UNCLASSIFIED';
  // Single role is a *firm filter* only; never a document role approval.
  // BOTH remains review; incoming dispatch evidence is further read from the existing billing endpoint.
  let meta:Row={};try{const m=JSON.parse(clean(d.raw_metadata));if(m&&typeof m==='object'&&!Array.isArray(m))meta=m}catch{/* unknown */}
  const providerStatus=clean(d.provider_type)==='ISNET'&&meta.providerType==='ISNET'&&clean(d.provider_document_id)&&clean(meta.providerDocumentId)===clean(d.provider_document_id)?clean(meta.providerStatus):'';
  return {tenant,direction,family,id:d.id,companyId:identity?d.verified_company_id:'',companyIdentityVerified:identity,companyName:clean(identity?d.company_name:d.party_name),companyCardRole:card,documentRole:'UNCLASSIFIED',documentRoleVerified:false,displayRole:card,activity:identity?clean(d.expense_category):'',issueDate:clean(d.issue_date),documentNo:clean(d.document_no),amount:typeof d.payable_total==='number'?d.payable_total:null,currency:clean(d.currency),officialStatus:providerStatus,internalStatus:clean(d.status),accountingStatus:d.posted_at&&d.status==='POSTED'?'POSTED':d.posted_at||d.status==='POSTED'?'Mutabakat gerekli':'İşlenmedi',xmlState:indexed(d.xml_file_asset_id,d.xml_status),pdfState:indexed(d.pdf_file_asset_id,d.pdf_status)};
 });
 return {tenant,direction,family,total,complete:true,rows:result};
}

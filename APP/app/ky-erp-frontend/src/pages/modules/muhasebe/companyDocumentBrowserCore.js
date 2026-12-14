import {selectOriginalEBelgeFiles} from './eBelgeOriginalFiles.js';
/** Read-only UI projection; never grants document, company or posting authority. */
const clean = v => typeof v === 'string' ? v.trim() : '';
const roles = new Set(['CUSTOMER', 'SUPPLIER', 'BOTH']);
const role = v => roles.has(v) ? v : 'UNCLASSIFIED';
const day = v => clean(v).slice(0, 10);
const fold = v => clean(v).normalize('NFC').toLocaleLowerCase('tr-TR');
const scoped = (s, t) => s?.tenant === t.tenant && s?.direction === t.direction && s?.family === t.family;
export function assertBrowserScope(scope) {
  if (!clean(scope?.tenant) || !['INCOMING','OUTGOING'].includes(scope.direction) || !['INVOICE','DISPATCH'].includes(scope.family)) throw Error('Belge kapsamı doğrulanamadı.');
}
/** Adapter must attest the complete result set for this exact scope and period;
 * this helper must not be used to label one 50-row page as all documents. */
export function projectCompanyDocuments(snapshot, scope, filters = {}) {
  assertBrowserScope(scope);
  if (!scoped(snapshot, scope) || !Array.isArray(snapshot.rows) || snapshot.complete !== true || snapshot.total !== snapshot.rows.length) throw Error('Belge kapsamı veya toplamı doğrulanamadı.');
  if (filters.from && filters.to && filters.from > filters.to) throw Error('Tarih aralığı geçersiz.');
  const ids = new Set();
  const groups = new Map();
  for (const raw of snapshot.rows) {
    if (!scoped(raw, scope) || !clean(raw.id) || ids.has(raw.id)) throw Error('Belge kimliği veya kapsamı çakışıyor.');
    ids.add(raw.id);
    const date = day(raw.issueDate);
    if ((filters.from || filters.to) && !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (filters.from && date < filters.from || filters.to && date > filters.to) continue;
    // Unresolved or conflicting identity must never group by a name or tax number.
    const companyId = raw.companyIdentityVerified === true ? clean(raw.companyId) : '';
    const cardRole = companyId ? role(raw.companyCardRole) : 'UNCLASSIFIED';
    const documentRole = companyId && raw.documentRoleVerified === true ? role(raw.documentRole) : 'UNCLASSIFIED';
    const groupRole = raw.roleConflict===true||cardRole === 'BOTH' || documentRole === 'BOTH' || (cardRole !== 'UNCLASSIFIED' && documentRole !== 'UNCLASSIFIED' && cardRole !== documentRole) ? 'BOTH' : cardRole === 'UNCLASSIFIED' ? 'UNCLASSIFIED' : documentRole==='UNCLASSIFIED'&&raw.displayRole===cardRole ? cardRole : documentRole;
    if (filters.role === 'REVIEW' && !['BOTH','UNCLASSIFIED'].includes(groupRole)) continue;
    if (['CUSTOMER','SUPPLIER'].includes(filters.role) && filters.role !== groupRole) continue;
    if (fold(filters.search) && !fold(raw.companyName).includes(fold(filters.search))) continue;
    const key = JSON.stringify([scope.tenant,scope.direction,scope.family,companyId ? 'company' : 'document',companyId || raw.id]);
    const row = {...raw, companyId, companyCardRole:cardRole, documentRole, groupRole};
    // Avoid forwarding tax identifiers or arbitrary server fields to the view.
    const view = {id:row.id,documentNo:clean(row.documentNo),issueDate:date,companyCardRole:cardRole,documentRole,groupRole,roleEvidence:clean(raw.roleEvidence),
      officialStatus:clean(row.officialStatus),internalStatus:clean(row.internalStatus),accountingStatus:clean(row.accountingStatus),
      xmlState:clean(row.xmlState),pdfState:clean(row.pdfState),amount:typeof row.amount === 'number' && Number.isFinite(row.amount) ? row.amount : null,currency:clean(row.currency)};
    if (!groups.has(key)) groups.set(key,{key,companyId,companyName:clean(raw.companyName)||'Cari eşleşmesi bekliyor',cardRole,activity:companyId?clean(raw.activity):'',rows:[],lastDate:''});
    const g=groups.get(key);
    if (g.cardRole !== cardRole) throw Error('Firma kartı sürümü çakışıyor.');
    g.rows.push(view); if (date>g.lastDate) g.lastDate=date;
  }
  return [...groups.values()].map(g=>({...g,count:g.rows.length,rows:g.rows.sort((a,b)=>b.issueDate.localeCompare(a.issueDate)||a.id.localeCompare(b.id))})).sort((a,b)=>b.lastDate.localeCompare(a.lastDate)||a.companyName.localeCompare(b.companyName,'tr'));
}
/** Canonical original id only: no name-based fallback, no generated PDF. */
export function originalAsset(detail, scope, documentId, kind) {
  assertBrowserScope(scope);
  if (!scoped(detail,scope)||detail.id!==documentId) throw Error('Belge önizleme kapsamı değişti.');
  if (!['PDF','XML'].includes(kind)) throw Error('Dosya türü geçersiz.');
  const id=clean(detail[kind==='PDF'?'pdf_file_asset_id':'xml_file_asset_id']);
  if (!id || !Array.isArray(detail.files)) return null;
  if (detail.files.filter(f=>f?.id===id).length!==1) return null;
  const selected=selectOriginalEBelgeFiles(detail.files,detail);
  const file=kind==='PDF'?selected.pdf:selected.xml;
  return file?.id===id ? {id,fileName:clean(file.file_name||file.fileName)||`Orijinal.${kind.toLowerCase()}`} : null;
}
export async function originalPdfBlob(blob) {
  if (!(blob instanceof Blob)||blob.size<5||await blob.slice(0,5).text()!=='%PDF-') throw Error('Orijinal PDF imzası doğrulanamadı.');
  return new Blob([blob],{type:'application/pdf'});
}

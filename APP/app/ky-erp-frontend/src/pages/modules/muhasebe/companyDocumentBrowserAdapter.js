import {assertBrowserScope,originalAsset} from './companyDocumentBrowserCore.js';
const text=v=>String(v??'').trim();
const same=(s,t)=>s?.tenant===t?.tenant&&s?.direction===t?.direction&&s?.family===t?.family;
export function verifiedBillingRoles(snapshot,billing){
 if(!billing||billing.mainCompanySlug!==snapshot.tenant||!Array.isArray(billing.rows))throw Error('İrsaliye rol kapsamı doğrulanamadı.');
 const map=new Map();for(const r of billing.rows){if(!r?.id||map.has(r.id))throw Error('İrsaliye rol kimliği çakışıyor.');map.set(r.id,r);}
 return {...snapshot,rows:snapshot.rows.map(r=>{const b=map.get(r.id);const match=!billing.truncated&&r.companyIdentityVerified&&b&&b.companyId===r.companyId&&b.companyCardRole===r.companyCardRole;
   if(!match)return {...r,displayRole:'UNCLASSIFIED',documentRole:'UNCLASSIFIED',documentRoleVerified:false,roleEvidence:'Kontrol gerekli'};
   const conflict=b.companyType==='BOTH'||b.companyType==='UNCLASSIFIED'||b.companyType!==r.companyCardRole;
   return {...r,displayRole:conflict?'UNCLASSIFIED':r.companyCardRole,roleConflict:conflict,documentRole:'UNCLASSIFIED',documentRoleVerified:false,roleEvidence:text(b.documentRoleReview?.state)||text(b.roleSource)};
 })};
}
export function verifiedBrowserDetail(raw,scope,documentId){
 assertBrowserScope(scope);const type=text(raw?.document_type).toUpperCase();const dispatch=/IRSALIYE|İRSALİYE|DISPATCH|DESPATCH/.test(type),invoice=/FATURA|INVOICE|ARSIV|ARŞIV/.test(type);
 if(raw?.id!==documentId||raw.main_company_slug!==scope.tenant||raw.direction!==scope.direction||!(scope.family==='DISPATCH'?dispatch:invoice&&!dispatch)||!Array.isArray(raw.files))throw Error('Belge kapsamı doğrulanamadı.');
 return {...scope,id:raw.id,xml_file_asset_id:raw.xml_file_asset_id,pdf_file_asset_id:raw.pdf_file_asset_id,files:raw.files};
}
export async function verifiedOriginalBytes(detail,scope,documentId,assetId,fetchBlob){
 if(!same(detail,scope)||detail.id!==documentId)throw Error('Dosya kapsamı değişti.');
 const selected=['PDF','XML'].map(kind=>originalAsset(detail,scope,documentId,kind)).filter(Boolean).find(a=>a.id===assetId);
 const source=detail.files.find(f=>f.id===assetId);
 if(!selected||!source||source.status!=='AVAILABLE'||!Number.isSafeInteger(Number(source.size_bytes))||Number(source.size_bytes)<=0||!/^[a-f0-9]{64}$/i.test(text(source.sha256)))throw Error('Orijinal dosyanın boyut/hash kanıtı eksik.');
 const blob=await fetchBlob(assetId);if(!(blob instanceof Blob)||blob.size!==Number(source.size_bytes))throw Error('Orijinal dosya boyutu doğrulanamadı.');
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),sha=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');if(sha!==text(source.sha256).toLowerCase())throw Error('Orijinal dosya hash uyuşmuyor.');return blob;
}
export function verifiedCompanyProfile(raw,scope,companyId){
 if(raw?.id!==companyId||raw.tenant!==scope.tenant)throw Error('Firma kartı kapsamı doğrulanamadı.');
 const {id,tenant,companyName,companyType,expenseCategory,phone,email,address,paymentMode,defaultRecordType,supplierDebtTracking,customerReceivableTracking,updatedAt,aliasCount,canEdit}=raw;
 return {id,tenant,companyName,companyType,expenseCategory,phone,email,address,paymentMode,defaultRecordType,supplierDebtTracking,customerReceivableTracking,updatedAt,aliasCount,canEdit:canEdit===true,context:verifiedProfileContext(raw.context,scope,companyId)};
}

/** Only allowlisted summary fields. Scope mismatch is a hard failure. */
export function verifiedProfileContext(raw,scope,companyId){
 if(raw==null)return null;
 if(raw.tenant!==scope.tenant||raw.companyId!==companyId)throw Error('Firma bağlantı kapsamı doğrulanamadı.');
 const list=(v,project)=>v===null?null:Array.isArray(v)?v.map(project):null;
 const count=v=>Number.isSafeInteger(v)&&v>=0?v:0;
 return {documents:list(raw.documents,r=>({provider:text(r.provider),count:count(r.count),xmlIndexed:count(r.xmlIndexed),pdfIndexed:count(r.pdfIndexed)})),storage:list(raw.storage,r=>({module:text(r.module),purpose:text(r.purpose),provider:text(r.provider),recordedStatus:text(r.recordedStatus),active:r.active===true,readEnabled:r.readEnabled===true,writeEnabled:r.writeEnabled===true,lastSyncAt:text(r.lastSyncAt)})),audit:list(raw.audit,r=>({at:text(r.at),action:'Firma profili güncellendi'}))};
}
export function verifiedPartyDefaults(raw,scope,companyId){
 if(raw?.mainCompanySlug!==scope.tenant||raw?.partyId!==companyId)throw Error('Belge varsayılanı kapsamı doğrulanamadı.');
 const d=raw.defaults;
 if(!d||!['PARTY','GENERAL','STANDARD'].includes(raw.source)||!['TEMELFATURA','TICARIFATURA'].includes(d.scenario)||!['TRY','USD','EUR','GBP'].includes(d.currency))throw Error('Belge varsayılanı doğrulanamadı.');
 return {source:raw.source,scenario:d.scenario,currency:d.currency,vatRate:text(d.vatRate),transportMode:['OWN','CARRIER'].includes(d.transportMode)?d.transportMode:''};
}

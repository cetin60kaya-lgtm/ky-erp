// Company-card management over the existing invoice-mail contact row, not a new directory.
import {projectCompanyContacts} from './company-contact-directory.ts';
type Row=Record<string,unknown>;
const text=(v:unknown)=>typeof v==='string'?v.trim():'';
export function managedCompanyContacts(tenant:string,companyId:string,companies:Row[],aliases:Row[],records:Row[]){
  // Project all rows with activity temporarily enabled for identity resolution only.
  // Real activity is restored before any management response; never use this for send.
  const parsed=new Map<string,{row:Row;data:Row}>();
  const duplicates=new Set<string>();
  const normalized=records.map(row=>{
    if(row.main_company_slug!==tenant||row.scope!=='MUHASEBE_INVOICE_MAIL_CONTACT')return row;
    try{
      const data=JSON.parse(text(row.data));
      if(!data||typeof data!=='object'||Array.isArray(data)||!text(row.file_name))return row;
      const id=text(row.file_name);
      if(parsed.has(id))duplicates.add(id);
      parsed.set(id,{row,data});
      return {...row,data:JSON.stringify({...data,active:true})};
    }catch{return row;}
  });
  const projected=projectCompanyContacts(tenant,companies.map(c=>({...c,is_active:1})),aliases,normalized);
  const company=companies.find(c=>c.main_company_slug===tenant&&c.id===companyId&&c.deleted_at==null);
  if(!company)return null;
  const contacts=projected.contacts.filter(c=>c.companyId===companyId&&!duplicates.has(c.id)).flatMap(c=>{
    const original=parsed.get(c.id);
    if(!original||!text(original.row.updated_at)||typeof original.data.active!=='boolean')return [];
    return [{...c,active:original.data.active,phone:text(original.data.phone),updatedAt:text(original.row.updated_at)}];
  });
  return {companyId,companyName:text(company.name),companyActive:Number(company.is_active)===1,contacts};
}
export function contactPresentationEdit(original:Row,patch:unknown){
  if(!patch||typeof patch!=='object'||Array.isArray(patch))throw Error('DIRECTORY_EDIT_INVALID');
  const p=patch as Row;
  const keys=['firstName','lastName','phone','recipientKind','active'];
  if(Object.keys(p).length!==keys.length||keys.some(k=>!Object.prototype.hasOwnProperty.call(p,k)))throw Error('DIRECTORY_EDIT_FIELDS');
  const firstName=text(p.firstName),lastName=text(p.lastName),phone=text(p.phone),recipientKind=text(p.recipientKind);
  if(!firstName||firstName.length>100||!lastName||lastName.length>100||typeof p.phone!=='string'||phone.length>60||!['TO','CC'].includes(recipientKind)||typeof p.active!=='boolean')throw Error('DIRECTORY_EDIT_INVALID');
  return {...original,firstName,lastName,phone,recipientKind,active:p.active};
}

export function prepareCompanyContact(tenant:string,companyId:string,input:unknown,companies:Row[],aliases:Row[],records:Row[]){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('DIRECTORY_CREATE_INVALID');
  const p=input as Row;
  const keys=['firstName','lastName','phone','recipientKind','active','email','departmentCode'];
  if(Object.keys(p).length!==keys.length||keys.some(k=>!Object.prototype.hasOwnProperty.call(p,k)))throw Error('DIRECTORY_CREATE_INVALID');
  const company=companies.find(c=>c.main_company_slug===tenant&&c.id===companyId&&c.deleted_at==null&&Number(c.is_active)===1);
  if(!company)throw Error('DIRECTORY_COMPANY_INVALID');
  const customerName=text(company.name),email=text(p.email).toLowerCase(),groupCode=text(p.departmentCode).toUpperCase();
  if(!customerName||customerName.length>160||email.length>254||!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email)||!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(groupCode))throw Error('DIRECTORY_CREATE_INVALID');
  const presentation=contactPresentationEdit({},Object.fromEntries(keys.slice(0,5).map(k=>[k,p[k]])));
  // New linked entries reserve the address in this tenant. A shared address must be
  // reviewed rather than silently linked to a different legal company.
  for(const row of records){
    if(row.main_company_slug!==tenant||row.scope!=='MUHASEBE_INVOICE_MAIL_CONTACT')continue;
    try{if(text(JSON.parse(text(row.data))?.email).toLowerCase()===email)throw Error('DIRECTORY_EMAIL_REVIEW');}
    catch(e){if(e instanceof Error&&e.message==='DIRECTORY_EMAIL_REVIEW')throw e;throw Error('DIRECTORY_SOURCE_REVIEW');}
  }
  const data={...presentation,companyId,customerName,customerKey:customerName.toLocaleUpperCase('tr-TR').replace(/\s+/g,' '),groupCode,email};
  const probe={main_company_slug:tenant,scope:'MUHASEBE_INVOICE_MAIL_CONTACT',file_name:'probe',data:JSON.stringify({...data,active:true})};
  if(projectCompanyContacts(tenant,companies,aliases,[probe]).contacts[0]?.companyId!==companyId)throw Error('DIRECTORY_COMPANY_INVALID');
  return data;
}
export function preserveLinkedContact(original:Row,next:Row){
  if(!Object.prototype.hasOwnProperty.call(original,'companyId'))return next;
  if(!text(original.companyId)||['customerName','customerKey','groupCode','email'].some(k=>text(original[k])!==text(next[k])))throw Error('DIRECTORY_LINKED_IDENTITY_LOCKED');
  return {...next,companyId:original.companyId};
}

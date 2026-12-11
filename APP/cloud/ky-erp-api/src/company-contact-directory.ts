// Shared, read-only projection of existing invoice-mail contacts. No copied directory.
type Row = Record<string, unknown>;
const text = (v: unknown) => typeof v === "string" ? v.trim() : "";
const nameKey = (v: unknown) => text(v).normalize("NFC").toLocaleUpperCase("tr-TR").replace(/\s+/g, " ");
const emailKey = (v: unknown) => text(v).toLowerCase();
const emailValid = (v: string) => v.length <= 254 && /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(v);
export type DirectoryContact = {id:string;companyId:string;companyName:string;departmentCode:string;firstName:string;lastName:string;email:string;recipientKind:"TO"|"CC"};
export function projectCompanyContacts(tenant:string,companies:readonly Row[],aliases:readonly Row[],records:readonly Row[]){
  if(!text(tenant))throw new Error("DIRECTORY_TENANT_REQUIRED");
  const byId=new Map<string,Row>();
  const names=new Map<string,Set<string>>();
  function addName(name:unknown,id:string){const key=nameKey(name);if(!key)return;const ids=names.get(key)??new Set<string>();ids.add(id);names.set(key,ids);}
  for(const c of companies){if(c.main_company_slug!==tenant||c.deleted_at!=null||!text(c.id)||!text(c.name))continue;const id=text(c.id);byId.set(id,c);addName(c.name,id);}
  for(const a of aliases){const id=text(a.company_id);if(a.main_company_slug===tenant&&a.deleted_at==null&&Number(a.is_active)===1&&byId.has(id))addName(a.raw_name,id);}
  const staged:{contact:DirectoryContact;active:boolean;valid:boolean}[]=[];
  let unresolved=0,invalid=0,inactive=0,conflicts=0;
  for(const row of records){
    if(row.main_company_slug!==tenant||row.scope!=="MUHASEBE_INVOICE_MAIL_CONTACT")continue;
    let d:Row;try{const value=JSON.parse(text(row.data));if(!value||typeof value!=="object"||Array.isArray(value))throw Error();d=value;}catch{invalid++;continue;}
    const ids=names.get(nameKey(d.customerName));if(!ids||ids.size!==1){unresolved++;continue;}
    const companyId=[...ids][0],company=byId.get(companyId)!;
    // Explicitly linked rows must never follow a reassigned company name/alias.
    const linked=text(d.companyId);if(Object.prototype.hasOwnProperty.call(d,"companyId")&&(!linked||linked!==companyId)){unresolved++;continue;}
    const email=emailKey(d.email),departmentCode=text(d.groupCode).replace(/\s+/g,"");
    const firstName=text(d.firstName),lastName=text(d.lastName),id=text(row.file_name),kind=text(d.recipientKind).toUpperCase();
    if(!id||!emailValid(email)){invalid++;continue;}
    const valid=Boolean(firstName&&lastName&&(linked?/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(departmentCode):/^\d{2,4}(?:-\d{1,3})?$/.test(departmentCode))&&["TO","CC"].includes(kind));
    const active=Number(company.is_active)===1&&d.active===true;
    staged.push({contact:{id,companyId,companyName:text(company.name),departmentCode,firstName,lastName,email,recipientKind:kind==="CC"?"CC":"TO"},active,valid});
  }
  const counts=new Map<string,number>();const key=(c:DirectoryContact)=>JSON.stringify([c.companyId,c.email]);
  for(const r of staged)counts.set(key(r.contact),(counts.get(key(r.contact))??0)+1);
  const contacts:DirectoryContact[]=[];
  for(const r of staged){if(counts.get(key(r.contact))!==1){conflicts++;continue;}if(!r.valid){invalid++;continue;}if(!r.active){inactive++;continue;}contacts.push(r.contact);}
  contacts.sort((a,b)=>a.companyName.localeCompare(b.companyName,"tr")||a.departmentCode.localeCompare(b.departmentCode,"tr")||a.firstName.localeCompare(b.firstName,"tr")||a.lastName.localeCompare(b.lastName,"tr")||a.id.localeCompare(b.id));
  return {contacts,review:{unresolved,invalid,inactive,conflicts}};
}


export const SHARED_DESEN_ROLE="DESEN_VIEWER";
export const sharedDesenEmployeeId=(slug:string)=>"KY-DESEN-SHARED:"+slug;
export function isSharedDesenAccount(row:Record<string,unknown>){
 return row.occupation===SHARED_DESEN_ROLE&&row.username_local==="desen"&&typeof row.main_company_slug==="string"&&row.employee_id===sharedDesenEmployeeId(row.main_company_slug);
}
export function sharedDesenManagerScope(user:{role?:unknown,mainCompanySlug?:unknown},requested:unknown){
 const role=String(user.role||"").trim().toUpperCase().replace(/İ/g,"I"),own=String(user.mainCompanySlug||"").trim(),target=String(requested||own).trim();
 if(!role||["PERSONNEL","DENETIM","AUDIT","AUDITOR"].includes(role)||!target)return "";
 if(["ADMIN","SUPER_ADMIN"].includes(role))return target;
 return own&&own===target?own:"";
}
export function canSetSharedDesenPassword(role:unknown){
 return ["ADMIN","SUPER_ADMIN","COMPANY_ADMIN","MUHASEBE","ACCOUNTING","ACCOUNTANT"].includes(String(role||"").trim().toUpperCase().replace(/İ/g,"I"));
}

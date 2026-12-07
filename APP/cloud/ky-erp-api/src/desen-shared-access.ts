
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

export const SHARED_DESEN_PASSWORD_MIN=8;
// Only for the shared, device-approved DESEN viewer, never normal ERP accounts.
export function validSharedDesenPassword(password:unknown){
 if(typeof password!=="string"||Array.from(password).length<SHARED_DESEN_PASSWORD_MIN||new TextEncoder().encode(password).length>72||password!==password.trim())return false;
 const lower=password.toLocaleLowerCase("tr-TR");
 if(/^([a-z0-9])\1+$/i.test(password)||["12345678","87654321","password","qwertyui","desen123","desen1234","123456789","1234567890"].includes(lower))return false;
 return true;
}

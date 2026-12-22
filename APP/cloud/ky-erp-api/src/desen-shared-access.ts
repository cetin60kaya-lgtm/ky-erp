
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

/** A DESEN device-registration session is not an ERP login/MFA exemption.
 *  Only the reserved, active viewer identity can receive one; all content
 *  requests still require a separately approved P-256 device and signed nonce.
 */
export const SHARED_DESEN_DEVICE_POLICY="DESEN_DEVICE_APPROVAL";
export function sharedDesenSessionPathAllowed(method:string,path:string){
 if(method==="GET"&&(path==="/api/employee-portal/account"||/^\/api\/employee-portal\/design-viewer\/[^/]+(?:\/(?:files|thumbnail)\/[^/]+)?$/.test(path)))return true;
 if(method==="POST"&&["/api/employee-portal/devices/register","/api/employee-portal/design-viewer/catalog","/api/employee-portal/design-viewer/photo-query","/api/auth/logout"].includes(path))return true;
 return false;
}
export function sharedDesenPrincipal(user:Record<string,any>,row:Record<string,any>|null){
 return Boolean(row&&isSharedDesenAccount(row)&&row.auth_user_id===user.id&&
  user.username===row.main_company_slug+"--desen"&&user.main_company_slug===row.main_company_slug&&
  user.role==="PERSONNEL"&&!user.role_override&&Number(user.is_active)===1&&Number(row.is_active)===1&&
  Boolean(row.activated_at)&&(Number(row.mobile_enabled)===1||Number(row.workplace_enabled)===1)&&
  user.login_policy==="ANY_MFA"&&Number(user.session_seconds)===36000&&
  !Number(user.approval_required)&&!Number(user.mfa_enabled)&&!Number(user.google_mfa_enabled)&&!Number(user.microsoft_mfa_enabled));
}
export async function verifiedSharedDesenPrincipal(c:any,user:Record<string,any>){
 if(user.role!=="PERSONNEL"||typeof user.username!=="string"||!user.username.endsWith("--desen"))return false;
 const row=await c.env.DB.prepare("SELECT a.* FROM ky_employee_portal_accounts a JOIN main_companies m ON m.slug=a.main_company_slug AND COALESCE(m.is_active,1)<>0 WHERE a.auth_user_id=? AND a.main_company_slug=? LIMIT 1").bind(user.id,user.main_company_slug).first();
 return sharedDesenPrincipal(user,row);
}

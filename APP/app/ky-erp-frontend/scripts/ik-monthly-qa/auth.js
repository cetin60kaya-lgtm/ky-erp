// Local-only browser fixture. Not an ERP authentication route or proof of live permissions.
const candidate=new URLSearchParams(location.search).get("role");
export const qaRole=["SUPER_ADMIN","COMPANY_ADMIN","ACCOUNTANT"].includes(candidate)?candidate:"SUPER_ADMIN";
export function useAuth(){return {user:{id:"qa-only",role:qaRole,mainCompanySlug:"qa-tenant"}}}

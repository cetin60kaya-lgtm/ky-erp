import {accountingAccess} from "./accounting-access-policy.ts";
import {canManageOwnCompanyStorage} from "./file-hub-company-owner-access.ts";

export function canReadScopeConflictDetails(user:Record<string,any>|null|undefined,tenant:string){
 return Boolean(user&&canManageOwnCompanyStorage(user,tenant)&&accountingAccess(user,"GET","/api/isnet/office/archive-scope"));
}

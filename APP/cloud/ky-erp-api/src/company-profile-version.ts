/** Existing companies row version; no new storage. */
export function nextCompanyProfileVersion(previous:string,now=Date.now()){
 const old=Date.parse(previous);return new Date(Math.max(now,Number.isFinite(old)?old+1:now)).toISOString();
}
export const COMPANY_PROFILE_CAS_WHERE='WHERE id = ? AND main_company_slug = ? AND deleted_at IS NULL AND updated_at IS ?';
export function companyProfileExpectedVersion(provided:unknown,current:unknown){
 // Existing callers that omit version still get a read-to-write CAS. New UI always sends it.
 if(provided===undefined)return current??null;
 if(typeof provided!=='string'||!provided||provided!==current)throw Error('COMPANY_PROFILE_CONFLICT');return provided;
}

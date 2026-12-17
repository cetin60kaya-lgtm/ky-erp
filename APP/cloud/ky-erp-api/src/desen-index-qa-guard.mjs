// Local QA only, exact configured tenant and origin. Never enable from request data.
export const QA_PATH='/api/desen/index-qa';
export function qaOrigin(origin){
 try{const u=new URL(origin);return u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.port==='5173'&&u.origin===origin;}catch{return false;}
}
export function qaScope(env,url,origin,slug,user){
 let u;try{u=new URL(url);}catch{return false;}
 return env.DESEN_INDEX_QA_ENABLED==='1'&&u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&qaOrigin(origin)&&
  /^qa-[a-z0-9-]+$/.test(env.DESEN_INDEX_QA_TENANT||'')&&slug===env.DESEN_INDEX_QA_TENANT&&typeof env.DESEN_INDEX_QA_FIRM_ID==='string'&&!!env.DESEN_INDEX_QA_FIRM_ID&&
  ['SUPER_ADMIN','ADMIN','OWNER','COMPANY_OWNER','COMPANY_ADMIN'].includes(String(user?.role||'').toUpperCase());
}

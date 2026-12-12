// Only these exact read-oriented HTTP paths share auth within the same request.
export function archiveRequestAuthMemo<T>(){
 const requests=new WeakMap<Request,{db:unknown;value:Promise<T>}>();
 return (request:Request|undefined,db:unknown,load:()=>Promise<T>,explicit=false):Promise<T>=>{
  if(explicit||!request)return load();
  const pathname=new URL(request.url).pathname,method=request.method;
  const exact=(pathname==="/api/isnet/office/archive-job"&&["GET","POST"].includes(method))
    ||(pathname==="/api/isnet/office/archive-xml-proof"&&method==="GET")
    ||(["/api/employee-portal/account","/api/employee-portal/admin/desen-shared"].includes(pathname)&&method==="GET")
    ||(pathname==="/api/employee-portal/design-viewer/catalog"&&method==="POST")
    ||(method==="GET"&&/^\/api\/employee-portal\/design-viewer\/[^/]+(?:\/(?:files|thumbnail)\/[^/]+)?$/.test(pathname));
  if(!exact)return load();
  const existing=requests.get(request);if(existing&&existing.db===db)return existing.value;
  const value=load();requests.set(request,{db,value});return value;
 };
}

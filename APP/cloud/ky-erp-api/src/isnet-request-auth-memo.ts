// Only this exact archive HTTP request shares its authentication promise.
export function archiveRequestAuthMemo<T>(){
 const requests=new WeakMap<Request,{db:unknown;value:Promise<T>}>();
 return (request:Request|undefined,db:unknown,load:()=>Promise<T>,explicit=false):Promise<T>=>{
  if(explicit||!request||!["GET","POST"].includes(request.method)||new URL(request.url).pathname!=="/api/isnet/office/archive-job")return load();
  const existing=requests.get(request);if(existing&&existing.db===db)return existing.value;
  const value=load();requests.set(request,{db,value});return value;
 };
}

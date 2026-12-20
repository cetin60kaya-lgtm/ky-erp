// Each modal scope owns its map. Retry only on a later request for this tab.
export function modelRequest(cache,key,load){
  if(cache.has(key))return cache.get(key);
  const pending=Promise.resolve().then(load).then(value=>({key,value})).catch(error=>{
    if(cache.get(key)===pending)cache.delete(key);
    return {key,error:error?.message||"Kayıt okunamadı.",status:Number(error?.status||0)};
  });
  cache.set(key,pending);
  return pending;
}

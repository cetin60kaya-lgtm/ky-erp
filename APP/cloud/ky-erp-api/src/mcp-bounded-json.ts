/** Fixed-size UTF-8 JSON body reader for untrusted requests and provider responses. */
export async function readMcpJson(input:Request|Response,maxBytes:number):Promise<unknown>{
  if(!Number.isSafeInteger(maxBytes)||maxBytes<1)throw Error('INVALID_JSON_LIMIT');
  const declared=input.headers.get('Content-Length');
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>maxBytes))throw Error('BODY_TOO_LARGE');
  if(!input.body)throw Error('BODY_REQUIRED');
  const reader=input.body.getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0,text='';
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>maxBytes)throw Error('BODY_TOO_LARGE');
      text+=decoder.decode(value,{stream:true});
    }
    text+=decoder.decode();
    return JSON.parse(text);
  }catch(error){void reader.cancel().catch(()=>{});throw error;}
  finally{reader.releaseLock();}
}

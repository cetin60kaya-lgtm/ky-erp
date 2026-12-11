// Bound actual bytes even when a provider omits or misstates Content-Length.
export async function readBoundedFileBody(body:ReadableStream<Uint8Array>|null,maxBytes:number,declared=0):Promise<Uint8Array>{
 const tooLarge=()=>Object.assign(new Error("Dosya izin verilen boyutu aşıyor."),{code:"FILE_BODY_TOO_LARGE",status:413});
 if(!Number.isSafeInteger(maxBytes)||maxBytes<=0)throw Error("INVALID_FILE_LIMIT");
 if(!body)throw Object.assign(new Error("Dosya akışı bulunamadı."),{code:"FILE_BODY_MISSING",status:502});
 if(declared>maxBytes){await body.cancel().catch(()=>{});throw tooLarge()}
 const reader=body.getReader(),chunks:Uint8Array[]=[];let total=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;if(!value?.byteLength)continue;total+=value.byteLength;
   if(total>maxBytes){await reader.cancel().catch(()=>{});throw tooLarge()}chunks.push(value);}
 }finally{reader.releaseLock()}
 const result=new Uint8Array(total);let offset=0;
 for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.byteLength}
 return result;
}
export function supportedThumbnailSignature(bytes:Uint8Array,mime:string){
 if(mime==="image/jpeg")return bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
 if(mime==="image/png")return bytes.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v);
 if(mime==="image/webp")return bytes.length>=12&&String.fromCharCode(...bytes.slice(0,4))==="RIFF"&&String.fromCharCode(...bytes.slice(8,12))==="WEBP";
 return false;
}

// Pure image and technical evidence helpers. Do not infer production from archived filenames.
export function verifiedDesignImageSignature(b:Uint8Array,mime:string){
 if(mime==="image/jpeg")return b.length>=4&&b[0]===255&&b[1]===216&&b[2]===255;
 if(mime==="image/png")return b.length>=8&&[137,80,78,71,13,10,26,10].every((n,i)=>b[i]===n);
 if(mime==="image/webp")return b.length>=12&&String.fromCharCode(...b.slice(0,4))==="RIFF"&&String.fromCharCode(...b.slice(8,12))==="WEBP";
 return false;
}
export function sourceModelFolder(path:string,root:string){
 const p=path.replace(/\\/g,"/").split("/"),r=root.replace(/\\/g,"/").replace(/^\/+|\/+$/g,"").split("/");
 if(!r.length||r.some((x,i)=>!x||x!==p[i])||p.length<r.length+2||p.some(x=>!x||x==="."||x===".."))return "";
 const name=p[r.length].trim();
 if(!name||name.length>160||/(?:\bDTF|MODELLER[İI]?|YAPILACAK|ARŞ[İI]V|KARIŞIK|ESK[İI])$/iu.test(name)||/^(?:MODEL|GENEL|DTF|EMP|\d{4})$/i.test(name))return "";
 return name;
}

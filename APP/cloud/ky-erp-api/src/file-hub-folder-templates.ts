// Folder plans are user-maintained hints only, not executable routing or ACLs.
export const TEMPLATE_SCOPE="FILE_HUB_FOLDER_TEMPLATES_V1";
export const TEMPLATE_FIELDS=["MUSTERI","MODEL","YIL","AY","RENK","BELGE_TURU"] as const;
const clean=(v:unknown)=>typeof v==="string"?v.normalize("NFC").trim():"";
const segment=(v:string)=>!!v&&v.length<=120&&v!=="."&&v!==".."&&!/[\\/\x00-\x1f\x7f<>:"|?*]/.test(v)&&!/[. ]$/.test(v);
export function normalizeFolderTemplate(input:any){
 const name=clean(input?.name),pattern=clean(input?.pattern),parts=pattern.split("/");
 if(!name||name.length>80||/[\x00-\x1f\x7f]/.test(name)||parts.length>10||pattern.length>600)throw Error("TEMPLATE_INVALID");
 for(const part of parts){
  if(part!==part.trim()||!segment(part))throw Error("TEMPLATE_PATH_INVALID");
  const tokens=part.match(/\{[^{}]*\}/g)||[];
  if(tokens.some(token=>!TEMPLATE_FIELDS.includes(token.slice(1,-1) as any))||/[{}]/.test(part.replace(/\{[^{}]*\}/g,"")))throw Error("TEMPLATE_FIELD_INVALID");
 }
 return {name,pattern};
}
export function renderFolderTemplate(pattern:string,values:Record<string,unknown>){
 const p=normalizeFolderTemplate({name:"Preview",pattern}).pattern;
 const parts=p.split("/").map(part=>part.replace(/\{([^{}]+)\}/g,(_,key)=>{
  const value=clean(values?.[key]);
  if(!segment(value)||/[{}]/.test(value))throw Error("TEMPLATE_VALUE_INVALID");
  if(key==="YIL"&&!/^\d{4}$/.test(value)||key==="AY"&&!/^(0[1-9]|1[0-2])$/.test(value))throw Error("TEMPLATE_DATE_INVALID");
  return value;
 }));
 if(parts.some(part=>!segment(part))||parts.join("/").length>600)throw Error("TEMPLATE_PATH_INVALID");
 return parts.join("/");
}

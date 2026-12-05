/** Orijinal belge alanı dosya sırasına göre değil, ana kayıt kimliğine göre seçilir. */
export function selectOriginalEBelgeFiles(value,primary){
 const files=Array.isArray(value)?value.filter(file=>file&&file.id):[];
 const ext=file=>String(file.extension||file.ext||String(file.file_name||file.fileName||"").match(/\.([^.]+)$/)?.[1]||"").toUpperCase();
 const select=(kind,key)=>{
  const candidates=files.filter(file=>ext(file)===kind&&(!file.relation_type||file.relation_type===kind));
  if(primary)return candidates.find(file=>file.id===primary[key])||null;
  const unique=[...new Map(candidates.map(file=>[file.id,file])).values()];
  return unique.length===1?unique[0]:null;
 };
 const pdf=select("PDF","pdf_file_asset_id"),xml=select("XML","xml_file_asset_id");
 const other=files.filter(file=>file.id!==pdf?.id&&file.id!==xml?.id);
 return {pdf,xml,other};
}

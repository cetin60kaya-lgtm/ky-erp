import {canonicalModelQr} from "../../components/shared/model360Qr.js";
export function verifiedImageArrivals(rows){
 const seen=new Set();
 return (Array.isArray(rows)?rows:[]).filter(row=>{
   const id=row?.identity?.id;
   if(!row?.id||seen.has(row.id)||!canonicalModelQr(row.identity,id)||
      row.identity.model360Url!=="https://kyerp.net/?modelId="+encodeURIComponent(id)||
      !["MODEL_IMAGE","REVISION_IMAGE","DTF_IMAGE"].includes(row.role))return false;
   seen.add(row.id);return true;
 });
}
export function autoOpenArrival(rows,busy,visible){
 if(busy||!visible||rows.length!==1)return null;
 return verifiedImageArrivals(rows)[0]||null;
}

type Row=Record<string,any>;
export function exactOperationTenant(values:unknown[]):string{
 const candidates=[...new Set(values.map(v=>String(v??"").trim().toLowerCase()).filter(Boolean))];
 return candidates.length===1&&/^[a-z0-9_-]{1,100}$/.test(candidates[0]!)?candidates[0]!:"";
}
export function boyahaneAccess(user:Row,method:string,path:string){
 if(["SUPER_ADMIN","ADMIN"].includes(String(user.role||"").toUpperCase()))return true;
 const p=(Array.isArray(user.permissions)?user.permissions:[]).find((r:Row)=>String(r.moduleKey||r.module_key).toUpperCase()==="BOYAHANE");
 const yes=(k:string)=>[true,1,"1"].includes(p?.["can"+k]??p?.["can_"+k.toLowerCase()]);
 if(!yes("View"))return false;
 if(["GET","HEAD","OPTIONS"].includes(method))return true;
 if(method==="DELETE")return yes("Delete");
 if(["PATCH","PUT"].includes(method))return yes("Update");
 if(/\/(complete|approve|close)$/.test(path))return yes("Approve")||yes("Update");
 if(/\/(start|action|reverse)$/.test(path))return yes("Update");
 return yes("Create");
}

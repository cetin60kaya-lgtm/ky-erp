import { normalizeIkPrivateRoot } from "./ik-private-archive-core.ts";
export async function readIkPersonnelBinding(db:D1Database,companyId:string){
 const rows=await db.prepare(`SELECT b.storage_connection_id,b.read_enabled,b.write_enabled,b.root_path,c.provider_type,c.sync_mode,c.is_active
   FROM file_hub_bindings b LEFT JOIN file_hub_connections c ON c.id=b.storage_connection_id AND c.main_company_slug=b.main_company_slug
   WHERE b.main_company_slug=? AND b.module_code='IK' AND b.purpose_code='PERSONNEL_DOCUMENT'
   ORDER BY b.is_default DESC LIMIT 2`).bind(companyId).all<Record<string,unknown>>();
 if(!rows.results.length)return {state:"BINDING_MISSING" as const};
 const row=rows.results[0];
 if(rows.results.length!==1||Number(row.is_active)!==1||Number(row.read_enabled)!==1||Number(row.write_enabled)!==1)return {state:"BINDING_INCOMPLETE" as const};
 if(String(row.provider_type)!=="GOOGLE_DRIVE"||String(row.sync_mode)!=="CLOUD_API")return {state:"PROVIDER_UNSUPPORTED" as const};
 let root:string[];try{root=normalizeIkPrivateRoot(row.root_path)}catch{return {state:"BINDING_INCOMPLETE" as const}}
 return {state:"CONFIGURED_UNVERIFIED" as const,connectionId:String(row.storage_connection_id),root,providerType:"GOOGLE_DRIVE"};
}
export async function readIkPersonnelStorageReadiness(db:D1Database,companyId:string){
 const binding=await readIkPersonnelBinding(db,companyId);
 return {state:binding.state,providerType:"providerType" in binding?binding.providerType:undefined,providerVerified:false};
}

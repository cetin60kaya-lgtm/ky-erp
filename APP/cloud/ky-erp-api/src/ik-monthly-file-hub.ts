// Readiness only: do not copy private payroll or personnel files into a shared index.
export async function readIkPersonnelStorageReadiness(db:D1Database,companyId:string) {
 const row = await db.prepare(`SELECT b.read_enabled,b.write_enabled,b.root_path,c.provider_type,c.sync_mode,c.is_active
   FROM file_hub_bindings b JOIN file_hub_connections c ON c.id=b.storage_connection_id AND c.main_company_slug=b.main_company_slug
   WHERE b.main_company_slug=? AND b.module_code='IK' AND b.purpose_code='PERSONNEL_DOCUMENT'
   ORDER BY b.is_default DESC LIMIT 1`).bind(companyId).first<Record<string,unknown>>();
 if (!row) return {state:"BINDING_MISSING",providerVerified:false};
 const configured=Number(row.is_active)===1&&Number(row.read_enabled)===1&&Number(row.write_enabled)===1&&String(row.root_path||"").trim()!=="";
 return {state:configured?"CONFIGURED_UNVERIFIED":"BINDING_INCOMPLETE",providerType:String(row.provider_type||""),providerVerified:false};
}

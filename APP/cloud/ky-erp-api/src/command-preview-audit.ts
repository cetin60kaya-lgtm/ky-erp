// Persist only fixed policy metadata; do not persist command text or arbitrary caller fields.
const modules=new Set(['IK','PDKS','MUHASEBE','BOYAHANE','DESEN','IMALAT','MAIL','COMPLIANCE','STORAGE_ADMIN','ADMIN','ASISTAN']);
const platforms=new Set(['GPT','GEMINI','COPILOT','KY_ERP']);
const reasons=new Set(['CHAT_ACCESS_DISABLED','CHAT_READ_DISABLED','CHAT_WRITE_DISABLED','MODULE_READ_FORBIDDEN','MODULE_WRITE_FORBIDDEN','MODULE_DELETE_FORBIDDEN','MODULE_APPROVE_FORBIDDEN','']);
export function commandPreviewAuditMetadata(platform:unknown,resolved:Record<string,unknown>) {
  const known=(value:unknown,allowed:Set<string>,fallback:string)=>typeof value==='string'&&allowed.has(value)?value:fallback;
  return {platform:known(platform,platforms,'KY_ERP'),moduleKey:known(resolved.moduleKey,modules,'UNKNOWN'),mode:known(resolved.mode,new Set(['READ','WRITE']),'UNKNOWN'),allowed:resolved.allowed===true,reason:known(resolved.reason,reasons,'UNKNOWN'),requiresConfirmation:resolved.requiresConfirmation===true,requiresStrongConfirmation:resolved.requiresStrongConfirmation===true};
}

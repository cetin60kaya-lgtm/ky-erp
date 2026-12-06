export const designOccupations=new Set(["MAKINACI","NUMUNECI","BOYACI"]);
export function designRoleAllowed(occupation){return designOccupations.has(String(occupation||"").trim().toUpperCase().replace(/İ/g,"I"));}
export function designQrPath(value){
  try{
    const url=new URL(String(value||"").trim());
    if(url.origin!=="https://kyerp.net"||url.username||url.password||url.search||url.hash)return "";
    if(!/^\/mobile\/desen\/[A-Za-z0-9_-]{8,80}\/?$/.test(url.pathname))return "";
    return url.pathname.replace(/\/$/,"");
  }catch{return "";}
}
export function designDeviceApproved(account,device){
  if(!account?.accountApproved||!designRoleAllowed(account.occupation)||!device)return false;
  const registered=account.devices?.find(d=>d.id===device.deviceId);
  if(!registered||registered.status!=="APPROVED")return false;
  return registered.kind==="MOBILE"?account.mobileEnabled===true:registered.kind==="WORKPLACE"?account.workplaceEnabled===true:false;
}

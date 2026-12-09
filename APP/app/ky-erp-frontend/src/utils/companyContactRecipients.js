export function addDirectoryRecipient(form,email,target){
  const address=String(email||"").trim().toLowerCase();
  if(!["to","cc","bcc"].includes(target)||!/^\S+@[^\s@,;]+\.[^\s@,;]+$/.test(address)||/[\s,;]/.test(address))return form;
  const fields=["to","cc","bcc"];
  if(fields.some(key=>String(form[key]||"").split(/[;,]/).some(item=>item.trim().toLowerCase()===address)))return form;
  return {...form,[target]:[String(form[target]||"").trim(),address].filter(Boolean).join("; ")};
}

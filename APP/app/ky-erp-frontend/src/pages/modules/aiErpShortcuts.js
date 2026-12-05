// Routes are the existing KY ERP tabs, not values interpreted from the chat.
const shortcuts={
  INVOICE_DRAFT:{label:"Fatura taslağı",area:"MUHASEBE",module:"e-belge",tabKey:"fatura-taslaklari"},
  DISPATCH_DRAFT:{label:"İrsaliye taslağı",area:"MUHASEBE",module:"e-belge",tabKey:"irsaliye-taslaklari"},
  INVOICE_FROM_DISPATCH:{label:"İrsaliyeden fatura taslağı",area:"MUHASEBE",module:"e-belge",tabKey:"giden-irsaliyeler"},
  DESIGN_LOOKUP:{label:"Desen / Model 360 bul",area:"DESEN",module:"desen",tabKey:"desen-modeller"},
};
const granted=(value)=>value===true||value===1||value==="1";
export function assistantShortcut(code,user) {
  if(!user||typeof code!=="string"||!Object.hasOwn(shortcuts,code))return null;
  const value=shortcuts[code];
  const owner=["ADMIN","SUPER_ADMIN"].includes(String(user.role||"").toUpperCase());
  const view=Array.isArray(user.permissions)&&user.permissions.some(row=>String(row.moduleKey||row.module_key).toUpperCase()===value.area&&granted(row.canView??row.can_view));
  return owner||view?{...value,code}:null;
}
export function allowedAssistantShortcuts(user) {
  return Object.keys(shortcuts).map(code=>assistantShortcut(code,user)).filter(Boolean);
}

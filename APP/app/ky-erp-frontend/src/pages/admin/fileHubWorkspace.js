// Pure view filters; no provider calls or writes.
export function matchesStorageText(query,...values){
 const normalize=v=>String(v??"").toLocaleLowerCase("tr-TR").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/ı/g,"i");
 const terms=normalize(query).trim().split(/\s+/).filter(Boolean),haystack=normalize(values.join(" "));
 return terms.every(term=>haystack.includes(term));
}
export function archivePlanRows(sections,bindings,connections,filters,layoutFor,statusFor,purposeLabel,moduleLabel){
 return sections.flatMap(section=>{
  if(filters.section&&filters.section!==section.key)return [];
  const all=layoutFor(section),count=all.filter(row=>statusFor(row,bindings,connections).state==="CONNECTED").length;
  const sectionMatch=matchesStorageText(filters.search,section.label,section.path,section.hint,...section.areas);
  const templates=all.filter(row=>{
   const status=statusFor(row,bindings,connections);
   return (!filters.state||status.state===filters.state)&&(sectionMatch||matchesStorageText(filters.search,row.rootPath,status.rootPath,purposeLabel(row.purposeCode),moduleLabel(row.moduleCode)));
  });
  return templates.length||(!filters.state&&sectionMatch)?[{section,templates,count,total:all.length}]:[];
 });
}

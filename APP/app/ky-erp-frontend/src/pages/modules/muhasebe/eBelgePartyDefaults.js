// UI only: a saved profile supplies editable defaults, never legal approval.
export function applyPartyDocumentDefaults(form,defaults,invoice,archive=false,baseline=null){
 if(!form||!defaults)return form;
 const patch={};
 const put=(key,value)=>{if(!baseline||form[key]===baseline[key])patch[key]=value};
 put("note",invoice?defaults.invoiceNote:defaults.dispatchNote);
 if(invoice){
  if(!archive&&form.scenario!=="EARSIVFATURA")put("scenario",defaults.scenario);
  put("currency",defaults.currency);
  patch.lines=form.lines.map((line,i)=>{
   if(line.freeKind||line.withholdingTenths||line.taxReviewCode||line.taxReviewNote)return line;
   const original=baseline?.lines[i];
   if(baseline&&(String(line.catalogId||"").startsWith("HISTORY:")||original&&(line.vatRate!==original.vatRate||line.catalogId!==original.catalogId)||!original&&line.vatRate!=="20"))return line;
   return {...line,vatRate:defaults.vatRate};
  });
 }else for(const key of ["transportMode","carrier","driver","plate","deliveryAddress","carrierTaxNo"])put(key,defaults[key]);
 return {...form,...patch};
}
export function partyDefaultsMatch(actual,expected){
 return Boolean(actual&&expected&&Object.keys(expected).every(key=>key==="vatRate"?String(actual[key])===String(Number(expected[key])):actual[key]===String(expected[key]??"").trim()));
}

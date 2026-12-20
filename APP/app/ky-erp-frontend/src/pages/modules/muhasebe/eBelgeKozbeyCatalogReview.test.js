import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const component=fs.readFileSync(new URL("./EBelgeKozbeyCatalogReview.jsx",import.meta.url),"utf8");
const page=fs.readFileSync(new URL("./EBelgeCenterPage.jsx",import.meta.url),"utf8");
test("Kozbey catalog action is scoped to the exact incoming supplier invoice in its ordinary detail screen",()=>{
 assert.match(page,/detail\.party_company_id==="3200790a-7f0f-491c-a50b-975f00830821"/);
 assert.match(page,/detail\.party_tax_no==="5821145730"/);
 assert.match(page,/detail\.document_type==="GELEN_FATURA"/);
 assert.match(page,/detail\.direction==="INCOMING"/);
 assert.match(page,/<EBelgeKozbeyCatalogReview/);
});
test("Kozbey source preview performs no confirm and apply requires fresh fingerprint, exact invoice/dispatch and explicit approval",()=>{
 assert.match(component,/const dispatchNumber=apply\?preview\.dispatchNo:clean/);
 assert.match(component,/mainCompanySlug:tenant,invoiceId,\.\.\.\(dispatchNumber\?\{dispatchNumber\}:\{\}\)/);
 assert.match(component,/apply\?\{confirm:true,fingerprint:preview\.fingerprint\}:\{\}/);
 assert.match(component,/result\.invoiceNo!==invoiceNo/);
 assert.match(component,/apply&&result\.dispatchNo!==preview\.dispatchNo/);
 assert.match(component,/tenant!==getApiActiveMainCompanySlug\(\)/);
 assert.match(component,/!confirmed\|\|busy/);
 assert.doesNotMatch(component,/finalizeEBelge|stockMovement/);
});

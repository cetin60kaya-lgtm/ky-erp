import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
test("draft visual reference is a tenant, issuer, recipient, scenario and original file scoped read",()=>{
 const routes=readFileSync(new URL("./e-belge-draft-routes.ts",import.meta.url),"utf8");
 const section=routes.split('app.get("/api/e-belge/operator-draft-visual-source"')[1]?.split('app.get("/api/e-belge/operator-dispatch-defaults"')[0]||"";
 assert.match(section,/operatorAccess\(c,"GET"\)/);
 assert.match(section,/read\(c,a\.tenant,draftId\)/);
 assert.match(section,/d\.main_company_slug=\? AND d\.party_company_id=\?/);
 assert.match(section,/x\.main_company_slug=d\.main_company_slug/);
 assert.match(section,/p\.main_company_slug=d\.main_company_slug/);
 assert.match(section,/d\.direction='OUTGOING'/);
 assert.match(section,/UPPER\(d\.provider_type\)='ISNET'/);
 for(const field of ["ublVerified","supplierTaxNo","customerTaxNo","profileId"])assert.ok(section.includes(field));
 assert.match(section,/draft\.payload\.scenario,draft\.payload\.issueDate/);
 assert.doesNotMatch(section,/INSERT INTO|UPDATE accounting|DELETE FROM|\.run\(\)/);
});

test("draft list and visual source independent reads do not serialize unnecessarily",()=>{
 const s=readFileSync(new URL("./e-belge-draft-routes.ts",import.meta.url),"utf8");
 const visual=s.split('app.get("/api/e-belge/operator-draft-visual-source"')[1].split('app.get("/api/e-belge/operator-dispatch-defaults"')[0];
 assert.ok(visual.includes("const [company,owner]=await Promise.all"));
 assert.ok(visual.includes("const currentParty=profile?company:null;"));
 assert.ok(s.includes("const [result,count]=await Promise.all"));
});

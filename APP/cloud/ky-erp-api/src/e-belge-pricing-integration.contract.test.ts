import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=(name:string)=>readFileSync(new URL(name,import.meta.url),"utf8");
test("document role projection remains read-only, customer guard preserved",()=>{const s=read("./accounting-dispatch-control-canonical.ts");assert.match(s,/dualRoleDocumentReview\(roleSourceDoc/);assert.match(s,/row.companyCardRole==="CUSTOMER"/);assert.match(read("./e-belge-source-reservation.ts"),/='CUSTOMER'/)});
test("price reference route requires canonical source and exposes no write",()=>{const s=read("./company-contact-authority-routes.ts").split('app.get("/api/muhasebe/pricing/source-line-reference"')[1].split('app.get("/api/muhasebe/pricing/cases/')[0];assert.match(s,/await access\(c\)/);assert.match(s,/d.main_company_slug=\?/);assert.match(s,/accounting_document_model_links/);assert.match(s,/reviewDraftPriceCandidates/);assert.match(s,/transferAllowed:false/);assert.doesNotMatch(s,/\.(run|batch)\(/)});

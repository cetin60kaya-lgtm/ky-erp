import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
test("document upload and recovery batches keep initiating tenant",()=>{
 const api=read("../services/eBelgeApi.js"),page=read("../pages/modules/muhasebe/EBelgeCenterPage.jsx");
 assert.match(api,/requireCurrentTenant\(mainCompanySlug\);\s*form\.set\("mainCompanySlug",mainCompanySlug\)/);
 assert.match(page,/uploadEBelge\(batch,\{mainCompanySlug\}\)/);
 assert.match(page,/recoverVerifiedEBelgeCompaniesBatch\(cursor,mainCompanySlug\)/);
 assert.match(page,/<UploadPanel key=\{mainCompanySlug\}/);
});

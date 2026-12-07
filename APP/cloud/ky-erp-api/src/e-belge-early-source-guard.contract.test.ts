import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const intake=readFileSync(new URL("./e-belge-center-cloud.ts",import.meta.url),"utf8");
const draft=readFileSync(new URL("./e-belge-draft-routes.ts",import.meta.url),"utf8");
test("incoming XML reconciliation cannot overwrite mismatched lines, identity or locked posting",()=>{
 assert.match(intake,/identity==="SAME_ETTN"&&knownRecipient&&sameLines/);
 assert.match(intake,/xml_file_asset_id IS NULL/);
 assert.match(intake,/EARLY_DISPATCH_SOURCE_CONFLICT/);
 assert.match(intake,/SOURCE_RECONCILIATION_REQUIRED/);
 assert.match(intake,/record\.sourceConflict/);
});
test("draft CHECK keeps deterministic gates; AI is optional but explicit REVIEW blocks",()=>{
 assert.match(draft,/body\.action==="CHECK"&&data\.blockingWarnings\.length/);
 assert.match(draft,/CONTROL_REQUIRED/);
 const core=readFileSync(new URL("./e-belge-draft-core.ts",import.meta.url),"utf8");
 assert.match(core,/const blockingWarnings=\[\.\.\.warnings\],sourceReconciliationRequired=sources\.size>0/);
 assert.match(core,/if\(sourceReconciliationRequired\)warnings\.push/);
 assert.match(draft,/if\(policy\?\.aiEnabled\)/);
 assert.match(draft,/result\?\.code==="AI_CONTROL_REVIEW"/);
 assert.match(draft,/status:policy\?"NOT_REQUESTED"/);
 assert.match(draft,/ledger\.recorded/);
 assert.match(draft,/skipCache:true,collectLog:false/);
 assert.match(draft,/parsed\.status!=="PASS"/);
 assert.match(draft,/sendAllowed:false/);
});

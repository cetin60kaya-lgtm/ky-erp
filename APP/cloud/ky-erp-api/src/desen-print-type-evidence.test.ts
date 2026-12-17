import test from "node:test";
import assert from "node:assert/strict";
import {allowedEvidence,revisionStatus} from "./desen-print-jobs-core.ts";
const placement={relationId:"rel",assetId:"asset",role:"PLACEMENT",extension:"PDF",sha256:"a".repeat(64),locationId:"loc",providerFileId:"provider",modifiedAt:"stamp",connectionId:"conn",isDtf:false};
test("confirmed EMP/DTF placement never crosses a job type even without isDtf",()=>{
 const emp={...placement,confirmedPrintType:"EMP"},dtf={...placement,confirmedPrintType:"DTF"};
 assert.equal(allowedEvidence("EMP","MOLD",dtf),false);
 assert.equal(allowedEvidence("DTF","LAYOUT",emp),false);
 assert.equal(allowedEvidence("EMP","MOLD",emp),true);
 assert.equal(allowedEvidence("DTF","LAYOUT",dtf),true);
 assert.equal(allowedEvidence("EMP","MOLD",placement),true);
});
test("same source bytes reclassified to opposite print type invalidate saved revision",()=>{
 const emp={...placement,confirmedPrintType:"EMP"},dtf={...placement,confirmedPrintType:"DTF"};
 const revision={fields:{type:"EMP"},evidence:[{...emp,kind:"MOLD"}]};
 assert.equal(revisionStatus(revision,[emp]),"OPEN");
 assert.equal(revisionStatus(revision,[dtf]),"SOURCE_CHANGED_REVIEW");
});

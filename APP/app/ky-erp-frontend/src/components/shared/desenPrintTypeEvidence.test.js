import test from "node:test";
import assert from "node:assert/strict";
import {jobOptionAllowed} from "./desenPrintJobs.js";
test("confirmed EMP/DTF placement is offered only in the matching job",()=>{
 const placement={role:"PLACEMENT",extension:"PDF",isDtf:false};
 assert.equal(jobOptionAllowed("EMP","MOLD",{...placement,confirmedPrintType:"DTF"}),false);
 assert.equal(jobOptionAllowed("DTF","LAYOUT",{...placement,confirmedPrintType:"EMP"}),false);
 assert.equal(jobOptionAllowed("EMP","MOLD",{...placement,confirmedPrintType:"EMP"}),true);
 assert.equal(jobOptionAllowed("DTF","LAYOUT",{...placement,confirmedPrintType:"DTF"}),true);
});

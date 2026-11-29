import test from "node:test";
import assert from "node:assert/strict";
import {officeTransferRangeError} from "./isnetOfficeTransferRange.js";
test("Office date range uses inclusive calendar days",()=>{
  assert.equal(officeTransferRangeError("2026-11-28","2026-11-28"),"");
  assert.equal(officeTransferRangeError("2026-12-01","2026-12-31"),"");
  assert.notEqual(officeTransferRangeError("2026-12-01","2027-01-01"),"");
  assert.notEqual(officeTransferRangeError("2026-02-30","2026-03-01"),"");
  assert.notEqual(officeTransferRangeError("2026-11-28","2026-11-27"),"");
  assert.notEqual(officeTransferRangeError("","2026-11-27"),"");
});

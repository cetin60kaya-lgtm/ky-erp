import test from "node:test";
import assert from "node:assert/strict";
import {selectDesignFileModelCandidates} from "./file-hub-cloud-model-binding.ts";

test("MEOPAR placement resolves the exact known model token",()=>{
  assert.deepEqual(selectDesignFileModelCandidates(["MEOPAR","EVCO"],"MEOPAR-DÜZ-2080318-BASKI YERLEŞİM KALIPLARI.PDF","PLACEMENT"),["MEOPAR"]);
});
test("ambiguous placement never chooses first model",()=>{
  assert.deepEqual(selectDesignFileModelCandidates(["MEOPAR","EVCO"],"MEOPAR - EVCO YERLESIM.pdf","PLACEMENT"),[]);
});
test("source folder name is authoritative, not inner PDF name",()=>{
  assert.deepEqual(selectDesignFileModelCandidates(["MEOPAR","EVCO"],"EVCO.pdf","MODEL_SOURCE","MEOPAR"),["MEOPAR"]);
  assert.deepEqual(selectDesignFileModelCandidates(["MEOPAR","EVCO"],"MEOPAR.pdf","MODEL_SOURCE","UNKNOWN"),[]);
});
test("outgoing shared PSD retains all distinct model candidates",()=>{
  assert.deepEqual(new Set(selectDesignFileModelCandidates(["MEOPAR","EVCO"],"MEOPAR K-B_BOY - EVCO ON.psd","OUTGOING_DESIGN")),new Set(["MEOPAR","EVCO"]));
});
test("RGB only exact name, no partial or generic model card inference",()=>{
  assert.deepEqual(selectDesignFileModelCandidates(["MEOPAR"],"MEOPAR ILAVE.jpg","MODEL_IMAGE"),[]);
  assert.deepEqual(selectDesignFileModelCandidates(["MEOPAR"],"MODEL.jpg","MODEL_IMAGE"),[]);
});

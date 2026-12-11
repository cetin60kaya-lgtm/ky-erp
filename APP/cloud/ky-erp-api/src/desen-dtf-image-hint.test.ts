import test from "node:test";
import assert from "node:assert/strict";
import {hasDtfImageSuffix,dtfImageNameCandidate,assertLegacyDesignImageAllowed} from "./desen-dtf-image-hint.ts";
test("canonical suffix is removed exactly once without guessing model parts",()=>{
  assert.equal(dtfImageNameCandidate("MODEL A DTF.jpg"),"MODEL A");
  assert.equal(dtfImageNameCandidate("MODEL A ÖN 43 DTF.JPG"),"MODEL A ÖN 43");
  assert.equal(dtfImageNameCandidate("DTF STYLE DTF.jpeg"),"DTF STYLE");
});
test("legacy or repeated suffix remains review only",()=>{
  for(const name of ["MODEL A_DTF.jpg","MODEL A-DTF.jpg","MODEL A  DTF.jpg","MODEL A DTF DTF.jpg","DTF.jpg","MODEL A DTF.png"]){
    assert.equal(hasDtfImageSuffix(name),true,name);
    assert.equal(dtfImageNameCandidate(name),null,name);
    assert.throws(()=>assertLegacyDesignImageAllowed(name),/DTF_IMAGE_REVIEW_REQUIRED/);
  }
});
test("ordinary image and nonimage are not classified as EMP or blocked",()=>{
  for(const name of ["MODEL A.jpg","DTF STYLE.jpg","MODEL A DTFO.jpg","MODEL A DTF.pdf","MODEL A DTF.prt"]){
    assert.equal(hasDtfImageSuffix(name),false,name);
    assert.equal(dtfImageNameCandidate(name),null,name);
    assert.doesNotThrow(()=>assertLegacyDesignImageAllowed(name));
  }
});
test("path-like names cannot provide model identity",()=>{
  assert.equal(dtfImageNameCandidate("../MODEL A DTF.jpg"),null);
  assert.equal(dtfImageNameCandidate("folder\\MODEL A DTF.jpg"),null);
});

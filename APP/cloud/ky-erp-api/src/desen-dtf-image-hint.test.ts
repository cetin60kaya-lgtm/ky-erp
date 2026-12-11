import test from "node:test";
import assert from "node:assert/strict";
import {hasDtfImageSuffix,dtfImageNameCandidate,assertLegacyDesignImageAllowed,resolveDtfImageModel} from "./desen-dtf-image-hint.ts";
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

test("DTF JPEG resolves one existing customer model; ambiguity never creates a card",()=>{
 const row={id:"model-0001",model_name:"MODEL A",model_code:"CODE A",company_id:"customer-1",status:"NEW_ARRIVAL"};
 assert.equal(resolveDtfImageModel([row],"MODEL A DTF.jpg")?.id,row.id);
 assert.equal(resolveDtfImageModel([row],"CODE A DTF.jpg")?.id,row.id);
 assert.equal(resolveDtfImageModel([row],"MODEL A ÖN DTF.jpg"),null);
 assert.equal(resolveDtfImageModel([row],"MODEL A DTF.jpg","other-0001"),null);
 assert.equal(resolveDtfImageModel([row,{...row,id:"model-0002",company_id:"customer-2"}],"MODEL A DTF.jpg"),null);
 assert.equal(resolveDtfImageModel([{...row,company_id:""}],"MODEL A DTF.jpg"),null);
 assert.equal(resolveDtfImageModel([{...row,status:"ARCHIVE"}],"MODEL A DTF.jpg"),null);
 assert.equal(resolveDtfImageModel([],"MODEL A DTF.jpg"),null);
});

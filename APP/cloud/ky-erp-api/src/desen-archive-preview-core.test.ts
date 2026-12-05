import test from "node:test";
import assert from "node:assert/strict";
import { archiveWindow, archiveRoleForPath, archiveCandidate, archiveNameCandidate, archiveModelActive } from "./desen-archive-preview-core.ts";
const model={id:"model-one",company_id:"company-one",model_name:"SAMPLE ONE"};
const bindings=["MODEL_SOURCE","MODEL_IMAGE","PLACEMENT","OUTGOING_DESIGN"].map((purpose_code,i)=>({module_code:"DESEN",purpose_code,root_path:["Modeller","Görseller","Yerleşim Dosyaları","Giden Desenler"][i]}));
const hash="a".repeat(64);
const row=(relative_path:string)=>({relative_path,file_name:relative_path.split("/").at(-1),provider_file_id:"file-one",storage_connection_id:"connection-one",provider_sha256:hash,provider_modified_at:"2026-12-01T09:00:00Z"});
test("four distinct archive roles, multiple originals, no DTF or nested root ambiguity",()=>{
  for(const [path,role] of [["Modeller/SAMPLE ONE/a.ai","MODEL_SOURCE"],["Modeller/SAMPLE ONE/b.pdf","MODEL_SOURCE"],["Görseller/SAMPLE ONE.jpg","MODEL_IMAGE"],["Yerleşim Dosyaları/SAMPLE ONE.pdf","PLACEMENT"],["Giden Desenler/SAMPLE ONE.psd","OUTGOING_DESIGN"]]){
    assert.equal(archiveRoleForPath(bindings,path,row(path).file_name!),role);
  }
  assert.equal(archiveRoleForPath(bindings,"Modeller/SAMPLE ONE DTF/a.pdf","a.pdf"),null);
  assert.equal(archiveRoleForPath([...bindings,bindings[0]],"Modeller/SAMPLE ONE/a.ai","a.ai"),null);
  assert.equal(archiveRoleForPath(bindings,"Giden Desenler/a.jpg","a.jpg"),null);
});
test("filename alone never becomes linkable; existing relation is index-only",()=>{
  const file=row("Modeller/SAMPLE ONE/a.pdf");
  assert.equal(archiveNameCandidate(file,model,"MODEL_SOURCE",bindings),true);
  assert.equal(archiveCandidate(file,"MODEL_SOURCE",model,bindings,[],[],[]).reason,"MODEL_PART_REVISION_PROOF_REQUIRED");
  assert.equal(archiveCandidate(file,"MODEL_SOURCE",model,bindings,[{entity_id:model.id,relation_type:"MODEL_SOURCE"}],[],[]).status,"ALREADY_LINKED");
  assert.equal(archiveCandidate(file,"MODEL_SOURCE",model,bindings,[{entity_id:"different",relation_type:"MODEL_SOURCE"}],[],[]).reason,"EXISTING_RELATION_CONFLICT");
});
test("same-name different hash and shared artwork are blocked",()=>{
  const image=row("Görseller/SAMPLE ONE.jpg");
  assert.equal(archiveCandidate(image,"MODEL_IMAGE",model,bindings,[],[{provider_sha256:"b".repeat(64)}],[]).reason,"SAME_NAME_DIFFERENT_HASH");
  assert.equal(archiveCandidate(row("Giden Desenler/SAMPLE ONE SAMPLE TWO.psd"),"OUTGOING_DESIGN",model,bindings,[],[],["SAMPLE ONE","SAMPLE TWO"]).reason,"MULTI_MODEL_OUTGOING");
});
test("date filter is Drive modification day in Istanbul, not production date",()=>{
  assert.deepEqual(archiveWindow("2026-09-05","2026-12-05"),{from:"2026-09-05T00:00:00+03:00",to:"2026-12-05T21:00:00.000Z"});
  assert.equal(archiveWindow("2026-02-30","2026-12-05"),null);
  assert.equal(archiveModelActive({...model,status:"ARCHIVE"},"company-one"),false);
  assert.equal(archiveModelActive(model,"company-two"),false);
});

import {archiveSearchOptions,archiveSelectionNameAllowed} from "./desen-archive-preview-core.ts";
test("manual source search is literal, role scoped and explicitly chosen",()=>{
 assert.equal(archiveSearchOptions({mode:"MANUAL",query:"A"}),null);
 assert.equal(archiveSearchOptions({mode:"MANUAL",query:"KUPA",role:"DOCUMENT"}),null);
 assert.equal(archiveSearchOptions({mode:"MANUAL",query:"KUPA",role:"MODEL_SOURCE",allDates:true})?.allDates,true);
 assert.equal(archiveSearchOptions({mode:"SUGGESTED",allDates:true})?.allDates,false);
 assert.equal(archiveSelectionNameAllowed(false,false,"REVIEW_REQUIRED",false),false);
 assert.equal(archiveSelectionNameAllowed(false,true,"REVIEW_REQUIRED",false),true);
 assert.equal(archiveSelectionNameAllowed(false,true,"REVIEW_REQUIRED",true),false);
});

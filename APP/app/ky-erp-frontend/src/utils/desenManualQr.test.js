import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {canonicalModelQr,renderLocalModelQr} from "../components/shared/model360Qr.js";
import {finishManualDesignImage} from "../pages/desen/desenManualSave.js";

const id = "fixture-model-001";
const url = "https://kyerp.net/mobile/desen/" + id;
const identity = {id,source:"CANONICAL_MODEL_RECORDS",qrUrl:url};

test("only the requested server canonical identity can produce an official staff QR", () => {
  assert.equal(canonicalModelQr(identity,id),url);
  for (const value of [
    null,{...identity,id:"fixture-model-002"},{...identity,source:"DRAFT"},
    {...identity,qrUrl:url+"?token=example"},{...identity,qrUrl:url+"#different"},
    {...identity,qrUrl:"https://example.invalid/mobile/desen/"+id},{...identity,qrUrl:"https://drive.google.com/file/d/test"},
  ]) assert.equal(canonicalModelQr(value,id),"");
  assert.equal(canonicalModelQr(identity,"../../private"),"");
  assert.equal(canonicalModelQr(identity,"fixture-model-002"),"");
});

test("QR renderer receives only the chosen URL and does not require a network service",()=>{
  const element={firstChild:null};
  class LocalRenderer {
    constructor(target, options) {
      assert.equal(target,element);assert.equal(options.text,url);
      target.firstChild={nodeName:"CANVAS"};
    }
  }
  assert.equal(renderLocalModelQr(element,url,undefined),false);
  assert.equal(renderLocalModelQr(element,url,LocalRenderer),true);
});

test("manual image receipt must confirm the exact model and new primary image before handoff",async()=>{
  const selected={name:"fixture.jpg"};
  const file={id:"fixture-image-001",role:"MODEL_IMAGE"};
  const model={id,mainImage:file};
  const callLog=[];
  const upload=async(modelId,image)=>{
    callLog.push([modelId,image]);if(callLog.length===1) throw Error("Upload declined");
    return {file,model};
  };
  await assert.rejects(finishManualDesignImage({id},selected,upload),/declined/);
  assert.equal(await finishManualDesignImage({id},selected,upload),model);
  assert.deepEqual(callLog,[[id,selected],[id,selected]]);
  for(const result of [{file},{file,model:{...model,id:"fixture-model-002"}},{file,model:{...model,mainImage:{id:"old"}}},{file:{...file,role:"MODEL_SOURCE"},model}])
    await assert.rejects(finishManualDesignImage({id},selected,async()=>result),/doğrulanamadı/);
  await assert.rejects(finishManualDesignImage({id:"bad"},selected,()=>assert.fail("Invalid IDs must not upload")),/kimliği alınamadı/);
});

test("actual Desen Havuzu save and quick upload lead to Model 360, which reads the existing identity route",()=>{
  const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");
  const editor=read("../pages/desen/DesenWorkflowShared.jsx");
  const library=read("../pages/desen/DesenModeller.jsx");
  const modal=read("../components/shared/Model360Modal.jsx");
  const qr=read("../components/shared/Model360Qr.jsx");
  assert.match(editor,/let saved = imageRetry\?\.saved;[\s\S]*?if \(imageRetry\) \{[\s\S]*?else if \(!isExisting\) \{\s*saved = await createDesignModel/);
  assert.match(editor,/setImageRetry\(\{ saved, image, readyForDyehouse \}\);[\s\S]*?saved = await finishManualDesignImage[\s\S]*?onSaved\?\.\(saved, readyForDyehouse\)/);
  assert.match(library,/const saved = await finishManualDesignImage[\s\S]*?activeScope\.current !== scope[\s\S]*?openUnified\(saved\)/);
  assert.match(library,/onSaved=\{\(saved\) => \{[^\n]*if \(saved\?\.id\) openUnified\(saved\)/);
  assert.match(modal,/apiGet\("\/model-360\/".+?"\/identity"/);
  assert.match(modal,/canDesign && !loading \? <Model360Qr identity=\{identity\} modelId=\{modelId\}/);
  assert.match(qr,/renderLocalModelQr\(element,url,window\.QRCode\)/);
  assert.match(read("../../index.html"),/<script src="\/vendor\/qrcode\.min\.js"><\/script>/);
});

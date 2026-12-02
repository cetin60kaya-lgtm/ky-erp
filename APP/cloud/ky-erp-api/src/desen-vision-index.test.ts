import test from "node:test";
import assert from "node:assert/strict";
import {parseDesignVisionAnswer,designVisionSearchText,designPantoneCodes} from "./desen-vision-index.ts";
const sample={rawText:"Hello Kitty",description:"Pembe fiyonklu kedi",visiblePantones:["13–2807 TCX","186 C","belirsiz"],characters:["Hello Kitty"],motifs:["fiyonk"],colors:["pembe"],layout:["ön baskı"],techniques:["tram"],uncertain:["1234 okunamadı"]};
test("literal OCR, visual tags and readable Pantone remain separate",()=>{
 const v=parseDesignVisionAnswer(JSON.stringify(sample));
 assert.equal(v.rawText,"Hello Kitty");
 assert.deepEqual(v.visiblePantones,["13-2807 TCX","186 C"]);
 assert.match(designVisionSearchText(v),/Hello Kitty/);
 assert.match(designVisionSearchText(v),/fiyonk/);
 assert.match(designVisionSearchText(v),/tram/);
 assert.doesNotMatch(designVisionSearchText(v),/1234 okunamadı/);
 assert.deepEqual(designPantoneCodes("RGB 255 120 30"),[]);
});
test("invalid and empty structured output is rejected",()=>{
 assert.throws(()=>parseDesignVisionAnswer("{}"));
 assert.throws(()=>parseDesignVisionAnswer(JSON.stringify({...sample,rawText:"",description:""})));
});

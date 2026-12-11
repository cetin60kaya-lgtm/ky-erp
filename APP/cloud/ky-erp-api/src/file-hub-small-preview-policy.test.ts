import test from "node:test";
import assert from "node:assert/strict";
import {smallPreviewExtensionAllowed,smallPreviewSizeAllowed} from "./file-hub-small-preview-policy.ts";
test("only supported RGB file types may use compact cards",()=>{
 for(const e of ["jpg","JPEG","png","WEBP"])assert.equal(smallPreviewExtensionAllowed(e),true);
 for(const e of ["PDF","XML","PSD","SVG","PRT",""])assert.equal(smallPreviewExtensionAllowed(e),false);
});
test("compact image payload has a strict positive integer byte limit",()=>{
 for(const n of [1,159999,160000])assert.equal(smallPreviewSizeAllowed(n),true);
 for(const n of [0,-1,160001,Infinity,NaN,1.2,"100",null])assert.equal(smallPreviewSizeAllowed(n),false);
});

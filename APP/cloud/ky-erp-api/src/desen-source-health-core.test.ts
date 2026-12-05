import test from "node:test";import assert from "node:assert/strict";
import {verifiedDesignImageSignature,sourceModelFolder} from "./desen-source-health-core.ts";
test("valid image bytes only, not PDF or HTML masquerading as JPG",()=>{
 assert.equal(verifiedDesignImageSignature(Uint8Array.from([255,216,255,224]),"image/jpeg"),true);
 assert.equal(verifiedDesignImageSignature(new TextEncoder().encode("%PDF-1.4"),"image/jpeg"),false);
 assert.equal(verifiedDesignImageSignature(Uint8Array.from([137,80,78,71,13,10,26,10]),"image/png"),true);
});
test("model name from exact configured source folder, never general or DTF",()=>{
 assert.equal(sourceModelFolder("DESEN/Modeller/YEVITY/ref.pdf","DESEN/Modeller"),"YEVITY");
 assert.equal(sourceModelFolder("DESEN/Modeller/MEOPAR DTF/ref.pdf","DESEN/Modeller"),"");
 assert.equal(sourceModelFolder("DESEN/Modeller/YAPILACAK MODELLER/ref.pdf","DESEN/Modeller"),"");
 assert.equal(sourceModelFolder("DESEN/Modeller/ref.pdf","DESEN/Modeller"),"");
 assert.equal(sourceModelFolder("OTHER/Modeller/YEVITY/ref.pdf","DESEN/Modeller"),"");
});

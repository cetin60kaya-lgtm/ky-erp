import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
test("Adaptive PRO preserves the existing installed app and supports tablet orientation",()=>{
 const manifest=JSON.parse(read("../../public/guvenlik/manifest.webmanifest"));
 assert.equal(manifest.id,"/guvenlik/");
 assert.equal(manifest.scope,"/guvenlik/");
 assert.equal(manifest.start_url,"/guvenlik/");
 assert.equal(manifest.orientation,"any");
 assert.match(read("./revision.js"),/PRO_REVISION = "R\d{2,}"/);
});
test("adaptive layout keeps dock in flow, centered dialogs and wide device grids",()=>{
 const css=read("./pro-adaptive.css");
 assert.match(read("./main.jsx"),/import "\.\/pro-adaptive\.css"/);
 assert.ok(css.includes(".ky-pro-app>.ky-pro-dock{position:relative"));
 assert.ok(css.includes(".ky-pro-dialog{inset:0"));
 assert.ok(css.includes("@media(min-width:761px)"));
 assert.ok(css.includes("@media(min-width:1200px)"));
 assert.ok(css.includes("orientation:landscape"));
 assert.ok(css.includes(":focus-visible"));
});
test("navigation uses canonical visible modules and safe route decoding",()=>{
 const main=read("./main.jsx");
 assert.match(main,/function decodeRoutePart\(value\)/);
 assert.ok(main.includes('preferredKeys=["muhasebe","e-belge","gunluk-operasyon","ik","uretim"'));
 assert.ok(main.includes("getVisibleModuleTabs(module).find"));
 assert.ok(main.includes('import("../AppV3.jsx")'));
 assert.doesNotMatch(main,/<iframe/);
});

import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
test("DESEN tek canlı giriş ve merkezi sürüm bildirimi",()=>{
 const manifest=JSON.parse(read("../../public/ky-desen.webmanifest"));
 assert.equal(manifest.id,"/mobile/desen");assert.equal(manifest.start_url,"/mobile/desen");
 assert.ok(manifest.icons.some(i=>i.sizes==="192x192"));assert.ok(manifest.icons.some(i=>i.sizes==="512x512"));
 assert.match(read("../../desen.html"),/apple-touch-icon/);
 assert.match(read("design-main.jsx"),/<DesignReleaseNotice\/>/);
 assert.match(read("DesignReleaseNotice.jsx"),/ky-desen-release\.json/);
 assert.match(read("../../public/_headers"),/\/ky-desen-release\.json\r?\n {2}Cache-Control: no-store/);
 assert.match(read("../../vite.config.js"),/fileName:"ky-desen-release.json"/);
});

import test from "node:test";import assert from "node:assert/strict";import {readFileSync} from "node:fs";
const jsx=readFileSync(new URL("./IsnetOfficeReadWorkspace.jsx",import.meta.url),"utf8"),css=readFileSync(new URL("./isnetOfficeReadWorkspace.css",import.meta.url),"utf8");
test("document selection uses contained label and fixed checkbox, responsive layouts scoped to transfer",()=>{assert.match(jsx,/<span>\{label\}<\/span>/);assert.match(css,/\.io-workspace \.io-sources input\[type="checkbox"\]\{[^}]*width:16px/);assert.match(css,/repeat\(auto-fit,minmax/);assert.match(css,/@media\(max-width:600px\)/);});
test("previous archive is separate and changed filters cannot archive stale results",()=>{assert.match(jsx,/!filtersMatch\|\|usedQuery/);assert.match(jsx,/archive&&!currentArchive&&<details/);assert.match(jsx,/job\.from===from&&job\.to===to/);assert.match(jsx,/key=\{props.slug\}/);});

test("normal transfer is one explicit click and displays persisted server queue",()=>{assert.match(jsx,/sources:selected,autoArchive:!readOnly/);assert.match(jsx,/Sorgula ve Aktar/);assert.match(jsx,/autoArchiveState==="WAITING"/);assert.match(jsx,/!job.autoArchive&&<button/);});

test("Canlı salt-okunur sorgu otomatik arşiv niyetini kapatır, normal aktarım korunur",()=>{assert.match(jsx,/const readOnly=mode==="query",read=readOnly\|\|mode==="read"/);assert.match(jsx,/sources:selected,autoArchive:!readOnly/);assert.match(jsx,/onClick=\{\(\)=>start\("query"\)\}/);assert.match(jsx,/onClick=\{\(\)=>start\("read"\)\}/);assert.match(jsx,/mode==="archive"&&!window.confirm/);assert.match(jsx,/Bu sorgu otomatik arşiv başlatmaz/);});

test("automatic office sync is a persisted tenant setting, not a browser timer",()=>{assert.match(jsx,/apiPut\("\/isnet\/office\/automation"/);assert.match(jsx,/apiGet\("\/isnet\/office\/automation"/);assert.match(jsx,/Otomatik sorgu ve arşiv/);assert.match(jsx,/Muhasebe onayı ve resmî gönderim ayrı/);});

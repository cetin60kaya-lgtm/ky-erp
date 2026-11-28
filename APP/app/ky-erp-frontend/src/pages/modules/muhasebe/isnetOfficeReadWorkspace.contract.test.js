import test from "node:test";import assert from "node:assert/strict";import {readFileSync} from "node:fs";
const jsx=readFileSync(new URL("./IsnetOfficeReadWorkspace.jsx",import.meta.url),"utf8"),css=readFileSync(new URL("./isnetOfficeReadWorkspace.css",import.meta.url),"utf8");
test("document selection uses contained label and fixed checkbox, responsive layouts scoped to transfer",()=>{assert.match(jsx,/<span>\{label\}<\/span>/);assert.match(css,/\.io-workspace \.io-sources input\[type="checkbox"\]\{[^}]*width:16px/);assert.match(css,/repeat\(auto-fit,minmax/);assert.match(css,/@media\(max-width:600px\)/);});
test("previous archive is separate and changed filters cannot archive stale results",()=>{assert.match(jsx,/!filtersMatch\|\|usedQuery/);assert.match(jsx,/archive&&!currentArchive&&<details/);assert.match(jsx,/job\.from===from&&job\.to===to/);assert.match(jsx,/key=\{props.slug\}/);});

test("normal transfer is one explicit click and displays persisted server queue",()=>{assert.match(jsx,/sources:selected,autoArchive:true/);assert.match(jsx,/Sorgula ve Aktar/);assert.match(jsx,/autoArchiveState==="WAITING"/);assert.match(jsx,/!job.autoArchive&&<button/);});

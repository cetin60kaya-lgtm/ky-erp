import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=name=>readFileSync(new URL(name,import.meta.url),"utf8");
test("document selection never starts write until explicit Save",()=>{
 const source=read("./IkAdvancedMonthly.jsx");
 const modal=source.slice(source.indexOf('if (modal === "evrak") return'),source.indexOf('if (modal === "izinFis")'));
 assert.match(modal,/onChange=\{event=>setDocumentFile/);
 assert.doesNotMatch(modal,/onChange=\{[^}]*uploadDocument/);
 assert.match(modal,/onClick=\{\(\)=>uploadDocument\(documentFile\)\}>Kaydet/);
});
test("physical storage test and recovery are distinct actions",()=>{
 const view=read("./views/IkMonthlyDocumentsView.jsx");
 assert.match(view,/onClick=\{verifyDocumentStorage\}/);
 assert.match(view,/FOLDER_VERIFIED/);
 assert.match(view,/downloadIkAdvancedDocument\(doc.id,doc.fileName\|\|"ik-evrak","recovery"\)/);
 assert.match(read("./IkAdvancedMonthly.jsx"),/import "\.\/ik.monthly.shared.css"/);
});

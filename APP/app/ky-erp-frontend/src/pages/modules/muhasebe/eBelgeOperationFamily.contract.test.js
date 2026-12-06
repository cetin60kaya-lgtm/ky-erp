import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const page=readFileSync(new URL("./EBelgeCenterPage.jsx",import.meta.url),"utf8");
test("dört belge türü bağımsız durum filtresi, aynı havuz ve doğrulanmış sunucu kapsamı",()=>{
 for(const k of ["INCOMING_INVOICE","OUTGOING_INVOICE","INCOMING_DISPATCH","OUTGOING_DISPATCH"])assert.ok(page.includes(k));
 assert.match(page,/operations\?\{documentFamily\}/);
 assert.match(page,/data\.documentFamily!==documentFamily/);
 assert.match(page,/pool\.loadedKey===poolQueryKey/);
 assert.match(page,/chooseDocumentFamily/);
 assert.match(page,/OPERATION_STATES\.map/);
 assert.doesNotMatch(page,/Belge türü \/ durum<select/);
 assert.match(page,/scope:"ALL_COMPANY"/);
});

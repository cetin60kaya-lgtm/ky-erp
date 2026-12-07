import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const page=readFileSync(new URL("./IkAdvancedMonthly.jsx",import.meta.url),"utf8");
test("İK kayıt onayı yenilemeden önce görünür, yenileme hatası kayıt hatası değildir",()=>{
 const f=page.slice(page.indexOf("const refreshAfterWrite ="),page.indexOf("  useEffect(() => {\n    load();",page.indexOf("const refreshAfterWrite =")));
 assert.ok(f.indexOf('phase: "refreshing"')<f.indexOf("await load("));
 assert.match(f,/phase: refreshed \? "saved" : "refresh-error"/);
 assert.match(f,/setRefreshBlocked\(!refreshed\)/);
 assert.match(page,/savedCard\?\.saved !== true \|\| savedCard\.employeeId !== employeeId/);
 assert.match(page,/await refreshAfterWrite\(successMessage\)/);
 assert.match(page,/Kayıt başarılı; güncel liste doğrulanamadı/);
});
test("yazma kilidi anlık, liste yükleme bağımsız; eski yanıt yeni kaydı ezmez",()=>{
 assert.match(page,/if \(busy \|\| operationRef.current\) return false/);
 assert.match(page,/operationRef.current = true/);
 assert.match(page,/operationRef.current = false/);
 assert.match(page,/const busy = operationBusy \|\| readBusy \|\| refreshBlocked/);
 assert.match(page,/if \(!afterWrite && activeRequest.key === requestKey\)/);
 assert.match(page,/loadRequestRef.current.seq !== requestId \|\| currentDataScopeRef.current !== requestKey/);
 assert.match(page,/const payrollRequest = periodRequest.then/);
});

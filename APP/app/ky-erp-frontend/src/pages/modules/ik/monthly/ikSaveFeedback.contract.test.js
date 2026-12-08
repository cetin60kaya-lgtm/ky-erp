import test from "node:test";
import assert from "node:assert/strict";
import { readIkContractFile as readFileSync } from "./ikContractSource.mjs";
import { requireIkWriteReceipt, normalizeIkWriteError, readIkPayrollAfterPeriod } from "./ikSaveReceipt.js";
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
 assert.match(page,/const busy = operationBusy \|\| readBusy \|\| refreshBlocked \|\| !scopeReady/);
 assert.match(page,/if \(!afterWrite && activeRequest.key === requestKey\)/);
 assert.match(page,/loadRequestRef.current.seq !== requestId \|\| currentDataScopeRef.current !== requestKey/);
 assert.match(page,/const payrollRequest = readIkPayrollAfterPeriod/);
});

test("sunucu makbuzu doğrulanmadan başarı yok, ağ hatası otomatik tekrar edilmez",()=>{
 const data={employeeId:"synthetic",saved:true,version:"1"};
 assert.deepEqual(requireIkWriteReceipt({ok:true,data}),data);
 for(const response of [{ok:false},{ok:true},null,{data}]) assert.throws(()=>requireIkWriteReceipt(response),{code:"IK_WRITE_UNCERTAIN"});
 assert.equal(normalizeIkWriteError({code:"REQUEST_TIMEOUT"}).code,"IK_WRITE_UNCERTAIN");
 assert.equal(normalizeIkWriteError({status:503}).code,"IK_WRITE_UNCERTAIN");
 for(const code of ["IK_DOCUMENT_COMMIT_UNCERTAIN","IK_ARCHIVE_WRITE_UNVERIFIED","IK_MUTATION_ALREADY_RECORDED","FINANCE_READBACK_MISSING"]){const uncertain=normalizeIkWriteError({status:409,code,message:"Evrak sonucu belirsiz"});assert.equal(uncertain.code,"IK_WRITE_UNCERTAIN");assert.equal(uncertain.sourceCode,code);assert.equal(uncertain.message,"Evrak sonucu belirsiz");}
 const conflict={status:409,code:"VERSION_CONFLICT"};
 assert.equal(normalizeIkWriteError(conflict),conflict);
});
test("bordro yalnız hazırlanmış firma/dönemden ve diğer sorgular bitmeden başlar",async()=>{
 let unlock;const gate=new Promise(resolve=>{unlock=resolve});let calls=0;
 const payroll=readIkPayrollAfterPeriod(gate,s=>s.prepared&&s.company==="firm",()=>{calls++;return "payroll"});
 assert.equal(calls,0);unlock({prepared:true,company:"firm"});assert.equal(await payroll,"payroll");assert.equal(calls,1);
 assert.equal(await readIkPayrollAfterPeriod(Promise.resolve({prepared:true,company:"other"}),s=>s.company==="firm",()=>{calls++}),null);
 assert.equal(await readIkPayrollAfterPeriod(Promise.resolve({prepared:false}),s=>s.prepared,()=>{calls++}),null);
 assert.equal(calls,1);
});

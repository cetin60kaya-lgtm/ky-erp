import test from "node:test";
import assert from "node:assert/strict";
import {istanbulReportDay,istanbulReportMonth,monthRange,vatReportPeriod,reportRowsForFirm,reportCsvCell,completeDocumentReport} from "./accountingReportSafety.js";
test("Istanbul business month at UTC boundary and leap year",()=>{
  assert.equal(istanbulReportDay(new Date("2026-11-30T21:00:00Z")),"2026-12-01");
  assert.equal(istanbulReportDay(new Date("2026-11-30T20:59:59Z")),"2026-11-30");
  assert.deepEqual(istanbulReportMonth(new Date("2026-11-30T21:00:00Z")),{dateFrom:"2026-12-01",dateTo:"2026-12-31"});
  assert.deepEqual(istanbulReportMonth(new Date("2026-12-31T21:00:00Z")),{dateFrom:"2027-01-01",dateTo:"2027-01-31"});
  assert.deepEqual(monthRange("2024-02-29"),{dateFrom:"2024-02-01",dateTo:"2024-02-29"});
  assert.throws(()=>monthRange("2026-02-30"));
});
test("VAT only full month; firm rows isolated",()=>{
  assert.deepEqual(vatReportPeriod("2026-11-01","2026-11-30"),{year:2026,month:11});
  assert.throws(()=>vatReportPeriod("2026-11-02","2026-11-30"));
  assert.throws(()=>vatReportPeriod("2026-11-01","2026-12-31"));
  assert.deepEqual(reportRowsForFirm([{firmId:"a"},{firmId:"b"}],"b"),[{firmId:"b"}]);
});
test("CSV formula injection neutralized without changing numeric cells",()=>{
  for(const value of ["=1+1"," +1","-1","@SUM(A1)","\t=1","\ntext","\uFEFF=1"])assert.ok(reportCsvCell(value).startsWith("\"'"));
  assert.equal(reportCsvCell(-123),'"-123"');
  assert.equal(reportCsvCell('A"B'),'"A""B"');
});
test("complete document report reads all pages and refuses inconsistent results",async()=>{
  const all=Array.from({length:501},(_,i)=>({id:String(i)}));
  const page=offset=>({data:all.slice(offset,offset+500),pagination:{total:all.length,offset,limit:500}});
  assert.equal((await completeDocumentReport(page)).length,501);
  assert.deepEqual(await completeDocumentReport(()=>({data:[],pagination:{total:0,offset:0,limit:500}})),[]);
  await assert.rejects(()=>completeDocumentReport(()=>({data:[],pagination:{total:10001,offset:0,limit:500}})));
  await assert.rejects(()=>completeDocumentReport(offset=>offset?{data:[all[0]],pagination:{total:501,offset,limit:500}}:page(offset)));
  await assert.rejects(()=>completeDocumentReport(offset=>offset?{data:[all[500]],pagination:{total:502,offset,limit:500}}:page(offset)));
  await assert.rejects(()=>completeDocumentReport(()=>({data:[]})));
});

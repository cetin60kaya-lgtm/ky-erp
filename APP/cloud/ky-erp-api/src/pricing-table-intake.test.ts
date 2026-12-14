import test from "node:test";
import assert from "node:assert/strict";
import {stagePricingTable} from "./pricing-table-intake.ts";

test("customer round columns are references, not our sent offers",()=>{
  const t=stagePricingTable(["MODEL","ADET","TÜR","FİYAT 1.TUR","FİYAT 2.TUR"],[["SAMPLE-A","2.000","PIGMENT","12,30",""]],"INCOMING");
  assert.equal(t.rows[0].quantity,2000);
  assert.equal(t.rows[0].cells[0].round,1);
  assert.equal(t.rows[0].cells[0].role,"CUSTOMER_REPORTED");
  assert.equal(t.rows[0].cells[0].amount,"123000");
  assert.equal(t.rows[0].cells[1].round,2);
  assert.equal(t.rows[0].cells[1].amount,null);
  assert.equal(t.rows[0].cells[1].role,"REQUEST_SLOT");
});
test("multi operation round columns and blank cells retain their positions",()=>{
  const h=["MODEL ADI","PLM KOD","TOPLAM ADET","BASKI 2.tur","NAKIŞ 2.tur","TAŞ 2.tur","BASKI 3.tur"];
  const t=stagePricingTable(h,[["SAMPLE-B","1234","800","15","","",""],["SAMPLE-C","","900","","Special 22","",""]],"INCOMING");
  assert.equal(t.rows.length,2);
  assert.deepEqual(t.rows[0].cells.map(c=>[c.operation,c.round]),[["PRINT",2],["EMBROIDERY",2],["STONE",2],["PRINT",3]]);
  assert.equal(t.rows[1].cells[1].amount,null);
  assert.ok(t.rows[1].issues.includes("PRICE_UNCONFIRMED:4"));
});
test("row width mismatch is isolated rather than shifting numbers",()=>{
  const t=stagePricingTable(["MODEL","ADET","HEDEF FİYAT"],[["A","400"],["B","500","10"]],"INCOMING");
  assert.deepEqual(t.issues,["ROW_WIDTH_MISMATCH:1"]);
  assert.equal(t.rows[0].sourceRow,2);
  assert.equal(t.rows[0].cells[0].role,"TARGET");
});
test("ambiguous quantity header and decimal remain unconfirmed",()=>{
  const t=stagePricingTable(["MODEL ADI","DETAY","BASKI","1.BASKI TURU"],[["A","front","2.000","6.00 TL"]],"INCOMING");
  assert.equal(t.rows[0].quantity,null);
  assert.equal(t.rows[0].cells[0].round,1);
  assert.equal(t.rows[0].cells[0].amount,null);
});
test("outgoing table is not proof of a sent price",()=>{
  const t=stagePricingTable(["MODEL","RENK","ADET","FİYAT"],[["A","BLUE","1000","13"]],"OUTGOING");
  assert.equal(t.rows[0].variant,"BLUE");
  assert.equal(t.rows[0].cells[0].role,"UNVERIFIED_OUTGOING");
});
test("nonpricing signature table is not imported",()=>{
  assert.deepEqual(stagePricingTable(["TEL","E-POSTA"],[["1","x"]],"UNKNOWN"),{rows:[],issues:["TABLE_HEADER_UNRECOGNIZED"]});
});

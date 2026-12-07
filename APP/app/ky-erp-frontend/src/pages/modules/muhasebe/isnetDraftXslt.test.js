import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {invoiceAmounts} from "./isnetDraftXslt.js";
const fixture={lines:[{quantity:"100.000",price:"14.0000",net:"1400.00",vat:"280.00",vatRate:"20.00",discountRate:"0.00"}],net:"1400.00",vat:"280.00",total:"1680.00"};
test("render uses saved cents, never recalculates incorrect server totals silently",()=>{
 const d=invoiceAmounts(fixture);assert.equal(d.gross,140000n);assert.equal(d.vat,28000n);assert.equal(d.net+d.vat,168000n);
 assert.throws(()=>invoiceAmounts({...fixture,total:"1680.01"}),/toplam/);
 assert.throws(()=>invoiceAmounts({...fixture,lines:[{...fixture.lines[0],net:"1400.01"}]}),/toplam|uyuşmuyor/);
});
test("discount and VAT grouping are represented from exact cents",()=>{
 const r=invoiceAmounts({lines:[{quantity:"10.000",price:"10.0000",discountRate:"10.00",vatRate:"20.00",net:"90.00",vat:"18.00"},{quantity:"5.000",price:"10.0000",discountRate:"0.00",vatRate:"10.00",net:"50.00",vat:"5.00"}],net:"140.00",vat:"23.00",total:"163.00"});
 assert.equal(r.gross-r.net,1000n);assert.equal(r.groups.length,2);assert.equal(r.net+r.vat,16300n);
});
test("original template preview stays isolated and cannot send",()=>{
 const s=readFileSync(new URL("./isnetDraftXslt.js",import.meta.url),"utf8"),ui=readFileSync(new URL("./EBelgeDraftVisualSource.jsx",import.meta.url),"utf8");
 assert.match(s,/engine\.setStylesheetLoader\(deny\)/);assert.match(s,/engine\.setDocumentLoader\(deny\)/);
 assert.match(s,/TASLAK \/ QR YOK/);assert.match(s,/\["ID","TASLAK"\]/);assert.match(s,/\["UUID",""\]/);
 assert.match(s,/default-src 'none'/);assert.match(s,/source\.documentNo/);
 assert.match(ui,/sandbox="allow-same-origin allow-modals"/);assert.doesNotMatch(ui,/allow-scripts|apiPost|apiPut|apiPatch/);
});

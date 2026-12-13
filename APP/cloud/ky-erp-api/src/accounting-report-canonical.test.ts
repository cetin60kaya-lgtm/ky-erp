import test from "node:test";
import assert from "node:assert/strict";
import {
  applyCanonicalReportOverride,
  deriveCanonicalExpenseCategory,
  readPendingInvoicePreview,
  summarizePendingInvoicePreview,
} from "./accounting-report-canonical.ts";

test("e-Belge gider kalemi routing türünden kategori üretir", () => {
  assert.deepEqual(
    deriveCanonicalExpenseCategory({ raw_metadata: JSON.stringify({ routingType: "BOYAHANE" }) }),
    { name: "Kimya / Boya", routing: "BOYAHANE" },
  );
  assert.deepEqual(
    deriveCanonicalExpenseCategory({ raw_metadata: JSON.stringify({ routingType: "STOCK" }) }),
    { name: "Stok / Malzeme Alımı", routing: "STOCK" },
  );
  assert.deepEqual(
    deriveCanonicalExpenseCategory({ raw_metadata: JSON.stringify({ routingType: "EXPENSE", expenseCategoryName: "Nakliye" }) }),
    { name: "Nakliye", routing: "EXPENSE" },
  );
});

test("yalnız kategori override edilince rapora dahil kararı bozulmaz", () => {
  const categories = new Map([
    ["cat-nakliye", { id: "cat-nakliye", name: "Nakliye" }],
  ]);
  const base = {
    reportIncluded: true,
    reportStatus: "DAHIL",
    categoryId: "cat-eski",
    category: "Diğer",
    reportAmount: 1200,
    reportVatAmount: 200,
    officialType: "RESMI",
    expenseStatus: "GENEL_GIDER",
  };
  const result = applyCanonicalReportOverride(base, {
    report_category_id: "cat-nakliye",
    override_mask: JSON.stringify(["reportCategoryId"]),
  }, categories);
  assert.equal(result.reportIncluded, true);
  assert.equal(result.reportStatus, "DAHIL");
  assert.equal(result.categoryId, "cat-nakliye");
  assert.equal(result.category, "Nakliye");
});

test("dahil-hariç override rapor durumunu ve tutar aliaslarını günceller", () => {
  const result = applyCanonicalReportOverride({
    reportIncluded: true,
    reportStatus: "DAHIL",
    reportAmount: 500,
    reportVatAmount: 90,
    amount: 500,
    vatAmount: 90,
    officialType: "RESMI",
    expenseStatus: "GENEL_GIDER",
  }, {
    report_included: 0,
    report_amount: 450,
    override_mask: JSON.stringify(["reportIncluded", "reportAmount"]),
  }, new Map());
  assert.equal(result.reportIncluded, false);
  assert.equal(result.reportStatus, "HARIC");
  assert.equal(result.reportAmount, 450);
  assert.equal(result.amount, 450);
});

test("bekleyen fatura ön kontrolü muhasebe sonucu değildir; iki yön ve hariç kayıt ayrı", () => {
  const p = summarizePendingInvoicePreview([
    {direction:"INCOMING", count:2, included_count:1, base:100, vat:20},
    {direction:"OUTGOING", count:3, included_count:3, base:250, vat:50},
  ]);
  assert.equal(p.status,"PREVIEW_ONLY");
  assert.equal(p.count,5);
  assert.equal(p.excludedCount,1);
  assert.equal(p.baseDifference,150);
  assert.equal(p.vatDifference,30);
  assert.equal(summarizePendingInvoicePreview([]).count,0);
});

test("bekleyen fatura sorgusu yalnız seçili firma, dönem ve fatura tipleri; geçersiz tarih DB okumaz", async () => {
  let calls=0;
  const c:any={env:{DB:{prepare(sql:string){
    calls++;
    assert.match(sql,/main_company_slug=\?/);
    if(sql.includes("ISNET_OFFICE_AUTOMATION_V1")){assert.doesNotMatch(sql,/\b(?:INSERT|UPDATE|DELETE)\b/i);return {bind(...args:any[]){assert.deepEqual(args,["ISNET_OFFICE_AUTOMATION_V1:tenant-a","tenant-a"]);return {first:async()=>null}}};}
    assert.match(sql,/status='REVIEW_REQUIRED'/);
    assert.match(sql,/document_type='GELEN_FATURA'/);
    assert.match(sql,/document_type='GIDEN_FATURA'/);
    assert.match(sql,/duplicate_of_id IS NULL/);
    assert.match(sql,/xml_file_asset_id IS NOT NULL/);
    assert.match(sql,/invoiceAmountsPresent/);
    assert.match(sql,/subtotal>0 AND tax_total>0/);
    assert.doesNotMatch(sql,/\b(?:INSERT|UPDATE|DELETE)\b/i);
    return {bind(...args:any[]){assert.deepEqual(args,["tenant-a","2026-11-01","2026-11-30","firm-a","firm-a"]);return {all:async()=>({results:[]})}}};
  }}}};
  assert.equal(await readPendingInvoicePreview(c,"","2026-11-01","2026-11-30"),null);
  assert.equal(await readPendingInvoicePreview(c,"tenant-a","2026-02-30","2026-11-30"),null);
  assert.equal(calls,0);
  const p=await readPendingInvoicePreview(c,"tenant-a","2026-11-01","2026-11-30","firm-a");
  assert.equal(p?.count,0);
  assert.equal(calls,2);
});

test("bekleyen fatura önizlemesi firma başlangıç tarihiyle sınırlanır",async()=>{
 const seen:string[]=[];const c:any={env:{DB:{prepare(sql:string){seen.push(sql);assert.doesNotMatch(sql,/\b(?:INSERT|UPDATE|DELETE)\b/i);
 if(sql.includes("ISNET_OFFICE_AUTOMATION_V1"))return {bind(...a:any[]){assert.deepEqual(a,["ISNET_OFFICE_AUTOMATION_V1:tenant-a","tenant-a"]);return {first:async()=>({data:JSON.stringify({startDate:"2026-12-01"})})}}};
 assert.match(sql,/issue_date>='2026-12-01'/);assert.match(sql,/status='REVIEW_REQUIRED'/);return {bind(...a:any[]){assert.deepEqual(a,["tenant-a","2026-11-01","2026-12-13","",""]);return {all:async()=>({results:[]})}}};}}}};
 assert.equal((await readPendingInvoicePreview(c,"tenant-a","2026-11-01","2026-12-13"))?.count,0);assert.equal(seen.length,2);
});
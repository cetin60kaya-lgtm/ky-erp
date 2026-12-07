import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (url) => readFileSync(new URL(url, import.meta.url), "utf8");

test("e-Belge merkezi dört işletme listesi ve yönetim alanlarını korur", () => {
  const registry = read("../../../app/moduleRegistryBase.js");
  for (const key of [
    "genel-bakis", "gelen-faturalar", "gelen-irsaliyeler", "giden-irsaliyeler", "giden-faturalar", "belge-havuzu",
    "eslestirmeler", "onay-sorunlar", "is-akislari", "arsiv-cikti", "entegrasyonlar",
  ]) assert.match(registry, new RegExp(key));
  assert.doesNotMatch(registry, /key: "isnet"/);
});

test("Belge Havuzu yüklemeyi canonical e-Belge API üzerinden yapar", () => {
  const page = read("./EBelgeCenterPage.jsx");
  const send = page.slice(page.indexOf("const send=async"), page.indexOf("return <section className=\"eb-upload-card\""));
  assert.match(send, /splitEBelgeUploadQueue\(files\)/);
  assert.match(send, /uploadEBelge\(batch,\{mainCompanySlug\}\)/);
  assert.doesNotMatch(send, /reconcileAllEBelge/);
  assert.match(page, /getEBelgeDashboard/);
  assert.match(page, /initialView = "overview"/);
});

test("Belge Havuzu scroll, düzenleme ve güvenli son onay sunar; rutin hard-delete sunmaz", () => {
  const page = read("./EBelgeCenterPage.jsx");
  const css = read("./eBelgeCenter.css");
  const api = read("../../../services/eBelgeApi.js");
  assert.match(page, /const \[from, setFrom\] = useState\(""\)/);
  assert.match(page, /eb-pool-table-scroll/);
  assert.match(css, /\.eb-pool-table-scroll\{/);
  assert.match(page, /Belge Bilgilerini Düzenle/);
  assert.match(page, /Son Onay \/ Muhasebeleştir/);
  assert.doesNotMatch(page, /Tam Sil/);
  assert.doesNotMatch(api, /deleteEBelge/);
});

test("belge detay penceresi erişilebilir kalır, LOT ikinci belgeyi bekler", () => {
  const page = read("./EBelgeCenterPage.jsx");
  const line = read("./EBelgeLineReview.jsx");
  const css = read("./eBelgeCenter.css");
  assert.match(page, /role="dialog" aria-modal="true"/);
  assert.match(page, /className="eb-drawer eb-document-modal"/);
  assert.match(css, /\.eb-drawer/);
  assert.match(line, /İrsaliye \/ LOT bekleniyor/);
  assert.match(line, /hasCounterDocument/);
});


test("Gelen ve giden belgeler backend yon parametresi ve server pagination kullanir", () => {
  const page = read("./EBelgeCenterPage.jsx");
  const css = read("./eBelgeCenter.css");
  assert.match(page, /direction = view === "incoming" \? "INCOMING"/);
  assert.match(page, /view === "outgoing" \? "OUTGOING"/);
  assert.match(page, /pageSize:\s*50/);
  for(const f of ["INCOMING_INVOICE","INCOMING_DISPATCH","OUTGOING_DISPATCH","OUTGOING_INVOICE"]) assert.ok(page.includes(f));
  assert.match(page, /pageCount = Math\.max/);
  assert.match(page, /pool\.total/);
  assert.match(page, /aria-label="e-Belge sayfaları"/);
  assert.match(page, /aria-label="Sonraki sayfa"/);
  assert.doesNotMatch(page, /page: 1, pageSize: 100/);
  assert.match(css, /\.eb-pool-pagination/);
});


test("Son Onay Muhasebelestir tek tikla finans kaydi yazmaz; ozet ve checkbox gerektirir", () => {
  const page = read("./EBelgeCenterPage.jsx");
  const css = read("./eBelgeCenter.css");
  assert.match(page, /onClick=\{\(\) => \{ setFinalAcknowledged\(false\); setFinalConfirmOpen\(true\); \}\}/);
  assert.match(page, /aria-labelledby="eb-final-confirm-title"/);
  assert.match(page, /Belgenin cari, kalem, LOT ve tutar bilgilerini inceledim/);
  assert.match(page, /!finalAcknowledged/);
  assert.match(page, /finalInFlight\.current/);
  assert.match(page, /await finalizeEBelge\(id,\s*\{/);
  assert.match(page, /Onayla ve Muhasebeleştir/);
  assert.match(page, /<DetailDrawer key=\{mainCompanySlug\+":"\+\(selectedId \|\| "empty-document"\)\}/);
  assert.doesNotMatch(page, /onClick=\{\(\) => action\("final"/);
  assert.match(css, /\.eb-final-confirm-modal/);
});


test("Toplu e-Belge eşleştirme otomatik POST yapmaz; kapsam ve açık onay ister", () => {
  const page = read("./EBelgeCenterPage.jsx");
  const css = read("./eBelgeCenter.css");
  assert.match(page, /matchingConfirmOpen/);
  assert.match(page, /matchingApproved/);
  assert.match(page, /matchingLock\.current = true/);
  assert.match(page, /!matchingConfirmOpen && matchingReceipt\?\.state!=="RUNNING"/);
  assert.match(page, /!matchingApproved && matchingReceipt\?\.state!=="RUNNING"/);
  assert.match(page, /matchingReceipt===undefined \|\| matchingReceiptError \|\| \["REVIEW_REQUIRED","IN_PROGRESS"\]\.includes/);
  assert.match(page, /reconcileAllEBelge\(mainCompanySlug,\{observedJob:matchingReceipt/);
  assert.match(page, /Onayla ve Kontrol Et/);
  assert.match(page, /en fazla <strong>500 uygun belgeyi<\/strong>/);
  assert.match(page, /row\?\.status === "ERROR"/);
  assert.match(page, /onClick=\{\(\) => \{ setMatchingApproved\(false\); setMatchingConfirmOpen\(true\); \}\}/);
  assert.doesNotMatch(page, /onClick=\{runMatching\} disabled=\{matching \|\| busy\}/);
  assert.match(css, /\.eb-bulk-confirm-body/);
});
test("e-Belge bugunun tarihini UTC kaydirma yerine yerel takvimden alir", () => {
  const page = read("./EBelgeCenterPage.jsx");
  assert.match(page, /date\.getFullYear\(\)/);
  assert.match(page, /date\.getMonth\(\) \+ 1/);
  assert.match(page, /date\.getDate\(\)/);
});

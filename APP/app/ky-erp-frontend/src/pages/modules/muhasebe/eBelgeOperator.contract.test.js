import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
test("Ortak taslak ve belge alma yolları canonical modülde",()=>{
 const app=read("../../../AppV3.jsx"),registry=read("../../../app/moduleRegistry.js"),center=read("./EBelgeCenterPage.jsx");
 for(const key of ["belgeleri-al","fatura-taslaklari","irsaliye-taslaklari"]){assert.ok(app.includes(key));assert.ok(registry.includes(key));assert.ok(center.includes(key))}
 assert.match(center,/mainCompanySlug,filter:effectiveFilter/);
 assert.match(center,/dashboardRequestSeq/);
});
test("Gerçek taslak ekranında TEST veya resmî gönderim çağrısı yok",()=>{
 const draft=read("./EBelgeDraftWorkspace.jsx");
 assert.match(draft,/operator-drafts/);
 assert.match(draft,/version:saved\?\.version/);
 assert.match(draft,/r\.draft\?\.id!==draftId/);
 assert.match(draft,/disabled title="UBL/);
 assert.doesNotMatch(draft,/isnet-test|SendInvoice|SendDespatch/);
});

// Corporate labels: preserve existing route keys and align base, active registry, and page title.
test("e-Belge kurumsal menü adları iki kayıt katmanında ve çalışma ekranında tutarlıdır",()=>{
 const nav=read("../../../app/moduleRegistry.js"),base=read("../../../app/moduleRegistryBase.js"),center=read("./EBelgeCenterPage.jsx");
 for(const [key,label] of [["genel-bakis","Genel Bakış"],["gelen-faturalar","Gelen Faturalar"],["okunmamis-faturalar","Okunmamış Faturalar"],["giden-faturalar","Giden Faturalar"],["fatura-taslaklari","Fatura Taslakları"],["gelen-irsaliyeler","Gelen İrsaliyeler"],["okunmamis-irsaliyeler","Okunmamış İrsaliyeler"],["giden-irsaliyeler","Giden İrsaliyeler"],["irsaliye-taslaklari","İrsaliye Taslakları"],["belgeleri-al","Belge Aktarımı"],["belge-havuzu","Belge Havuzu"],["eslestirmeler","Belge Eşleştirme"],["onay-sorunlar","Belge Kontrol ve Onay"],["is-akislari","Sevk ve Faturalandırma"],["arsiv-cikti","Belge Arşivi ve Çıktılar"],["gorsel-sablonlar","Belge Şablonları"],["entegrasyonlar","Entegrasyon Yönetimi"]]){
  for(const source of [nav,base])assert.ok(source.includes(JSON.stringify(key)+", "+JSON.stringify(label)),key);
  assert.ok(center.includes(JSON.stringify(label)),label);
 }
 assert.doesNotMatch(center,/> Belgeleri Al<\/button>/);
});

test("REV3 quick command and create hub use canonical routes, never provider send",()=>{const app=read("../../../AppV3.jsx"),nav=read("../../../app/moduleRegistry.js"),center=read("./EBelgeCenterPage.jsx"),smart=read("./EBelgeSmartWorkspace.jsx");for(const k of ["olustur","ai-center"]){assert.ok(app.includes(k));assert.ok(nav.includes(k));assert.ok(center.includes(k))}assert.match(smart,/operator-command\/prepare/);assert.match(smart,/saveDraft:save,id:key/);assert.doesNotMatch(smart,/SendInvoice|SendDespatch|\/send\b/);});

test("REV3 mobile shares existing routes, draft actions and protected output",()=>{
 const manifest=JSON.parse(read("../../../../public/manifest.webmanifest")),pro=read("../../../pro/main.jsx"),css=read("./eBelgeOperator.css"),centerCss=read("./eBelgeCenter.css"),draft=read("./EBelgeDraftWorkspace.jsx");
 assert.equal(manifest.id,"/");assert.ok(manifest.shortcuts.some(x=>x.url==="/e-belge/genel-bakis"));assert.match(pro,/preferredKeys=\["muhasebe","e-belge"/);
 assert.match(css,/min-height:44px/);assert.match(css,/font-size:16px/);assert.match(css,/ebo-draft-table/);
 assert.match(centerCss,/span\[data-label\]::before/);assert.match(draft,/Taslak PDF İndir/);assert.match(draft,/action:"CANCEL"/);assert.match(draft,/Çoğalt/);
});

test("REV3 AI is explicit proposal only, not an automatic provider send",()=>{const smart=read("./EBelgeSmartWorkspace.jsx");assert.match(smart,/operator-policy/);assert.match(smart,/operator-command\/interpret/);assert.match(smart,/allowAi:true/);assert.match(smart,/requiresReview!==true/);assert.match(smart,/change\(aiSuggestion.command\)/);});

test("Dashboard never displays zero or empty records for failed requests; canonical tenant is verified",()=>{const s=read("./EBelgeCenterPage.jsx");assert.match(s,/canonicalCompanySlug\(activeMainCompany\)/);assert.match(s,/!dashboard\.verified/);assert.match(s,/İstek:/);assert.match(s,/Tekrar Dene/);});

test("REV3 overview uses four reference groups, unknown counters and exact drilldown",()=>{const s=read("./EBelgeRev3Overview.jsx"),c=read("./EBelgeCenterPage.jsx"),a=read("../../../AppV3.jsx");for(const label of ["e-Fatura","e-İrsaliye","e-Arşiv","KYERP Otomasyon Merkezi"])assert.ok(s.includes(label));assert.match(s,/v==null\?"—"/);assert.match(s,/items\.filter\(x=>verified\(x\.value\)\|\|x\.always\)/);assert.match(s,/dashboardMetric:true/);assert.match(c,/officialOnly:true/);assert.match(a,/"earchive-out": "outgoing-archive"/);assert.match(c,/EBelgeRev3Overview/);});

test("REV3 File Hub inbox and document families route to existing canonical data",()=>{const nav=read("../../../app/moduleRegistry.js"),base=read("../../../app/moduleRegistryBase.js"),app=read("../../../AppV3.jsx"),center=read("./EBelgeCenterPage.jsx");for(const k of ["dosya-kutusu","earchive-drafts","earchive-cancel","other-docs","responses","send-queue","reports","directory","eksik-orijinaller"]){assert.ok(nav.includes(k));assert.ok(base.includes(k));assert.ok(app.includes(k))}assert.match(center,/EBelgeFileInbox/);assert.match(read("./EBelgeFileInbox.jsx"),/\/e-belge\/file-inbox/);assert.match(read("./EBelgeDraftWorkspace.jsx"),/state:stateFilter,family/);});

test("Compact overview hides unsupported and redundant cards, preserves verified zero and touch targets",()=>{const s=read("./EBelgeRev3Overview.jsx"),css=read("./eBelgeCenter.css"),center=read("./EBelgeCenterPage.jsx");assert.match(s,/Number\.isFinite\(v\)&&v>=0/);assert.match(s,/items\.filter\(x=>verified\(x\.value\)\|\|x\.always\)/);assert.doesNotMatch(s,/missing\(|Belge iş akışı|İptal edilen taslaklar|Kontrol edilmiş taslak/);assert.match(css,/\.eb-rev3-metric,\.eb-rev3-filter select\{min-height:44px/);assert.match(center,/dashboard\.recent\.slice\(0,3\)/);});

test("Daily draft/unread shortcuts remain visible and customer source work opens exact existing filters",()=>{const s=read("./EBelgeRev3Overview.jsx"),b=read("./IncomingDispatchBillingWorkspace.jsx");assert.match(s,/billingFilter:"CUSTOMER_DISPATCH_MISSING"/);assert.match(s,/billingFilter:"CUSTOMER_MISSING"/);assert.match(s,/dateOpts,"blue",true/);assert.match(s,/"teal",true/);assert.match(s,/!billing.truncated/);assert.match(b,/actionContext\.billingFilter/);assert.match(b,/dispatchLinkStatus==="DISPATCH_LINK_MISSING"/);});

test("Multiple source lines stay selectable and official readiness is explicit",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),o=read("./IsnetOfficeStatus.jsx");assert.match(d,/update\("lines",lines\);setNotice/);assert.match(d,/key=\{s\.documentId\+":"\+s\.lineId\}/);assert.match(d,/added\?"Eklendi"/);assert.match(d,/Resmî gönderim kapalı/);assert.match(o,/Canlı firma sorgusu/);assert.match(o,/v\.sendEnabled!==false/);assert.match(o,/NETWORK_UNAVAILABLE:"Ağ erişimi yok"/);});

test("Draft editor has compact filter, optional source search and non-authoritative amount preview",()=>{const d=read("./EBelgeDraftWorkspace.jsx");assert.match(d,/ebo-draft-toolbar/);assert.match(d,/details className="ebo-source-panel"/);assert.match(d,/draftAmountPreview\(form\.lines\)/);assert.match(d,/Ön hesap · kaydedilmedi/);assert.match(d,/Sunucu tarafından hesaplanan tutar/);assert.match(d,/disabled title="UBL/);});

 test("Create hub has explicit primary actions, independent contrast and responsive layout",()=>{const s=read("./EBelgeSmartWorkspace.jsx"),hub=s.slice(s.indexOf("export function EBelgeCreateHub")),css=read("./eBelgeOperator.css");assert.match(hub,/\["\+ Yeni Fatura",[^\n]*"fatura-taslaklari",true,\{createDraft:true\}\]/);assert.match(hub,/\["\+ Yeni İrsaliye",[^\n]*"irsaliye-taslaklari",true,\{createDraft:true\}\]/);assert.match(hub,/\{createDraft:true\}/);assert.match(hub,/className="ebo-create-actions"/);assert.doesNotMatch(hub,/ebo-rev3-tiles/);assert.match(css,/\.ebo-create-tile\.ebo-create-primary\{[^}]*background:#1762a5[^}]*color:#fff/);assert.match(css,/\.ebo-create-tile>\.ebo-create-title\{[^}]*color:inherit/);assert.match(css,/\.ebo-create-tile>\.ebo-create-description\{[^}]*color:inherit/);assert.match(css,/\.ebo-create-actions\{grid-template-columns:1fr\}/);for(const route of ["is-akislari","gelen-irsaliyeler","belgeleri-al","ai-center","earchive-drafts"])assert.ok(hub.includes(route));});

test("Source invoice opens the existing draft editor with source search; tracking and lists remain separate",()=>{const s=read("./EBelgeSmartWorkspace.jsx"),d=read("./EBelgeDraftWorkspace.jsx"),app=read("../../../AppV3.jsx");assert.match(s,/\["İrsaliyeden Fatura Kes",[^\n]*"fatura-taslaklari",false,\{createDraft:true,fromDispatch:true\}\]/);assert.match(s,/\["Sevk ve Faturalandırma Takibi",[^\n]*"is-akislari",false\]/);assert.match(s,/\["Fatura Taslakları",[^\n]*"fatura-taslaklari",false\]/);assert.match(s,/\["İrsaliye Taslakları",[^\n]*"irsaliye-taslaklari",false\]/);assert.match(d,/start\(actionContext.fromDispatch===true\)/);assert.match(d,/setSourceOpen\(invoice&&fromDispatch===true\)/);assert.match(d,/open=\{sourceOpen\} onToggle/);assert.match(app,/\.\.\.options.actionContext/);});

test("Centered catalog modal keeps registered identities, has type filters and separate manual draft entry",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),p=read("./EBelgeCatalogDrawer.jsx"),css=read("./eBelgeCatalogDrawer.css");assert.match(d,/EBelgeCatalogDrawer key=\{catalogIndex\}/);assert.match(d,/catalogId:item.id/);assert.match(d,/catalogId:"",description,unit/);assert.match(d,/Kalıcı ürün kartı oluşturulmadı/);assert.match(p,/createPortal/);assert.match(p,/showModal\(\)/);assert.match(p,/items.filter\(x=>x.origin===filter\)/);assert.match(p,/Kalıcı ürün kartı veya stok kaydı oluşturmaz/);assert.match(css,/overflow:auto/);assert.match(css,/width:min\(1120px,calc\(100% - 32px\)\)/);assert.match(css,/position:fixed;inset:0;margin:auto/);assert.doesNotMatch(css,/inset:0 0 0 auto|border-left:/);assert.match(css,/height:min\(680px,calc\(100dvh - 16px\)\)/);assert.doesNotMatch(p,/apiPost|apiPatch|apiPut/);});

test("Selected customer opens recent items before typing; one character search and historical figures are read-only",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),p=read("./EBelgeCatalogDrawer.jsx"),css=read("./eBelgeCatalogDrawer.css");assert.match(d,/!catalogQuery.trim\(\)&&!form\?\.partyId/);assert.match(d,/queryCatalog\(""\)/);assert.match(d,/partyQuery.trim\(\).length<1/);assert.match(p,/Son satış kalemleri/);for(const col of ["Tarih / Belge","Miktar","Birim fiyat","KDV %","Kalem tutarı"])assert.ok(p.includes(col));assert.match(p,/currencyValue\(item.unitPrice,item.currency\)/);assert.match(p,/currencyValue\(item.lineTotal,item.currency\)/);assert.match(css,/position:sticky;top:0/);});

test("Cari seçim listesi form gridini büyütmez, odak ve klavye ile kapanır",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),css=read("./eBelgeOperator.css");assert.match(d,/className="ebo-party-select" onBlur/);assert.match(d,/className="ebo-party-options"/);assert.match(d,/e.key==="Escape"/);assert.match(d,/e.key==="ArrowDown"/);assert.match(d,/Cari bulunamadı/);assert.match(d,/partyId:c.id,partyName:c.name/);assert.doesNotMatch(d,/companies.length>0&&<div className="ebo-picker"/);assert.match(css,/\.ebo-party-select\{position:relative/);assert.match(css,/\.ebo-party-options\{position:absolute;top:calc\(100% \+ 4px\);left:0;right:0/);assert.match(css,/max-height:min\(280px,40dvh\);overflow-y:auto/);});

test("Quick parties share explicit selection and full tax identity, catalog name is selectable",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),p=read("./EBelgeCatalogDrawer.jsx");assert.match(d,/recent:"1"/);assert.match(d,/r.items.slice\(0,3\)/);assert.match(d,/onClick=\{\(\)=>chooseParty\(c\)\}/);assert.match(d,/if\(openFirst\)\{setCatalogIndex\(0\);setCatalogLoading\(true\)\}/);assert.match(d,/partyTaxNo=\{form.partyTaxNo\}/);assert.match(p,/VKN \/ TCKN/);assert.match(p,/className="eb-catalog-name-select" type="button" onClick=\{\(\)=>onSelect\(item\)\}/);assert.match(p,/Kaleme Aktar/);});

test("Historical terms require explicit separate transfer and never change quantity or discount",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),p=read("./EBelgeCatalogDrawer.jsx"),h=read("./EBelgeCommercialHistory.jsx");assert.match(d,/useHistory=false/);assert.match(d,/useHistory&&item.origin==="HISTORY"/);assert.match(d,/\.\.\.\(patch\|\|\{\}\)/);assert.match(p,/onClick=\{\(\)=>onSelect\(item,true\)\}/);assert.match(h,/onClick=\{\(\)=>onUseTerms\(x\)\}/);assert.match(p,/Fiyat \+ KDV Al/);});

test("Permanent product creation is separate from manual entry and uses tenant-scoped shared API",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),p=read("./EBelgeCatalogDrawer.jsx");assert.match(d,/apiPost\("\/e-belge\/operator-catalog\/products"/);assert.match(d,/scopeRef.current!==tenant/);assert.match(d,/selectCatalog\(r.item\)/);assert.match(p,/Ürün Kartı Kaydet ve Seç/);assert.match(p,/Yalnız Bu Belgeye Ekle/);assert.match(p,/createLock.current/);assert.match(p,/default|varsayılan KDV/);});

test("Document items stay in one table row; history only opens explicitly in a centered modal",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),css=read("./eBelgeOperator.css");assert.match(d,/form.lines.map\(\(l,i\)=><tr key=\{i\}>/);assert.match(d,/className="ebo-line-table-scroll"/);assert.match(d,/setHistoryIndex\(-1\);resetCatalog\(\);if\(patch\)/);assert.match(d,/return <LineHistoryModal key=\{i\}/);assert.match(d,/className="ebo-history-modal"/);assert.match(d,/el.showModal\(\)/);assert.match(css,/\.ebo-line-table-scroll\{[^}]*overflow-x:auto/);assert.match(css,/\.ebo-line-table\{table-layout:fixed/);assert.match(css,/\.ebo-history-modal\{position:fixed;inset:0;margin:auto/);});

test("Fast document entry puts compact quantity and unit before product name",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),css=read("./eBelgeOperator.css");assert.match(d,/<th scope="col">Miktar<\/th><th scope="col">Birim<\/th><th scope="col">Ürün \/ Model Adı<\/th>/);assert.match(d,/lineField\("Miktar",l,i,"quantity"\)[^\n]*lineField\("Ürün \/ Model Adı",l,i,"description"\)/);assert.match(css,/\.ebo-col-quantity\{width:68px\}/);assert.match(css,/\.ebo-col-description\{width:auto\}/);});

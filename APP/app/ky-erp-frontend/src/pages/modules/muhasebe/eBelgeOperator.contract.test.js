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
test("Gerçek taslak ekranında TEST veya doğrudan resmî gönderim çağrısı yok; ayrı son onay zorunlu",()=>{
 const draft=read("./EBelgeDraftWorkspace.jsx");
 assert.match(draft,/operator-drafts/);
 assert.match(draft,/version:saved\?\.version/);
 assert.match(draft,/r\.draft\?\.id!==draftId/);
 const send=read("./EBelgeOfficialSend.jsx");assert.match(draft,/disabled=\{!canOpenSend\}/);assert.match(draft,/saved\.state==="CHECKED"&&saved\.provider_key==="ISNET"/);assert.match(send,/disabled=\{!confirm\|\|busy\}/);assert.match(send,/confirmLegalSend:true/);assert.doesNotMatch(draft,/confirmLegalSend:true|action\("send"/);
 assert.doesNotMatch(draft,/isnet-test|SendInvoice|SendDespatch/);
});

// Corporate labels: preserve existing route keys and align base, active registry, and page title.
test("e-Belge kurumsal menü adları iki kayıt katmanında ve çalışma ekranında tutarlıdır",()=>{
 const nav=read("../../../app/moduleRegistry.js"),base=read("../../../app/moduleRegistryBase.js"),center=read("./EBelgeCenterPage.jsx");
 for(const [key,label] of [["genel-bakis","Genel Bakış (Özet)"],["gelen-faturalar","Gelen Faturalar"],["okunmamis-faturalar","Okunmamış Faturalar"],["giden-faturalar","Giden Faturalar"],["fatura-taslaklari","Fatura Taslakları"],["gelen-irsaliyeler","Gelen İrsaliyeler"],["okunmamis-irsaliyeler","Okunmamış İrsaliyeler"],["giden-irsaliyeler","Giden İrsaliyeler"],["irsaliye-taslaklari","İrsaliye Taslakları"],["belgeleri-al","İşNet ve Dosya Aktarımı"],["ai-center","Akıllı Taslaklar ve Öneriler"],["belge-havuzu","Belge Havuzu"],["eslestirmeler","Belge Eşleştirme"],["onay-sorunlar","Belge Kontrol ve Onay"],["is-akislari","Sevk ve Faturalandırma"],["arsiv-cikti","Belge Arşivi ve Çıktılar"],["gorsel-sablonlar","Belge Şablonları"],["entegrasyonlar","Entegrasyon Yönetimi"]]){
  assert.ok(base.includes(JSON.stringify(key)+", "+JSON.stringify(label)),key);
  const currentLabel=key==="belge-havuzu"?"İşlem Merkezi":label;
  assert.ok(nav.replace(/,\s*/g,",").includes(JSON.stringify(key)+","+JSON.stringify(currentLabel)),key);
  assert.ok(center.includes(JSON.stringify(label)),label);
 }
 assert.doesNotMatch(center,/> Belgeleri Al<\/button>/);
});

test("REV3 quick command and create hub use canonical routes, never provider send",()=>{const app=read("../../../AppV3.jsx"),nav=read("../../../app/moduleRegistry.js"),center=read("./EBelgeCenterPage.jsx"),smart=read("./EBelgeSmartWorkspace.jsx");for(const k of ["olustur","ai-center"]){assert.ok(app.includes(k));assert.ok(nav.includes(k));assert.ok(center.includes(k))}assert.match(smart,/operator-command\/prepare/);assert.match(smart,/saveDraft:save,id:key/);assert.doesNotMatch(smart,/SendInvoice|SendDespatch|\/send\b/);});

test("REV3 mobile shares existing routes, draft actions and protected output",()=>{
 const manifest=JSON.parse(read("../../../../public/manifest.webmanifest")),pro=read("../../../pro/main.jsx"),css=read("./eBelgeOperator.css"),centerCss=read("./eBelgeCenter.css"),draft=read("./EBelgeDraftWorkspace.jsx");
 assert.equal(manifest.id,"/");assert.ok(manifest.shortcuts.some(x=>x.url==="/e-belge/genel-bakis"));assert.match(pro,/preferredKeys=\["muhasebe","e-belge"/);
 assert.match(css,/min-height:44px/);assert.match(css,/font-size:16px/);assert.match(css,/ebo-draft-table/);
 assert.match(centerCss,/span\[data-label\]::before/);assert.match(draft,/PDF İndir \/ Yazdır/);assert.match(draft,/action:"CANCEL"/);assert.match(draft,/Çoğalt/);
});

test("REV3 AI is explicit proposal only, not an automatic provider send",()=>{const smart=read("./EBelgeSmartWorkspace.jsx");assert.match(smart,/operator-policy/);assert.match(smart,/operator-command\/interpret/);assert.match(smart,/allowAi:true/);assert.match(smart,/requiresReview!==true/);assert.match(smart,/change\(aiSuggestion.command\)/);});

test("Dashboard never displays zero or empty records for failed requests; canonical tenant is verified",()=>{const s=read("./EBelgeCenterPage.jsx");assert.match(s,/canonicalCompanySlug\(activeMainCompany\)/);assert.match(s,/!dashboard\.verified/);assert.match(s,/İstek:/);assert.match(s,/Tekrar Dene/);});

test("REV3 overview uses four reference groups, unknown counters and exact drilldown",()=>{const s=read("./EBelgeRev3Overview.jsx"),c=read("./EBelgeCenterPage.jsx"),a=read("../../../AppV3.jsx");for(const label of ["e-Fatura","e-İrsaliye","e-Arşiv","KYERP Otomasyon Merkezi"])assert.ok(s.includes(label));assert.match(s,/v==null\?"—"/);assert.match(s,/items\.filter\(x=>verified\(x\.value\)\|\|x\.always\)/);assert.match(s,/dashboardMetric:true/);assert.match(c,/officialOnly:true/);assert.match(a,/"earchive-out": "outgoing-archive"/);assert.match(c,/EBelgeRev3Overview/);});

test("REV3 File Hub inbox and document families route to existing canonical data",()=>{const nav=read("../../../app/moduleRegistry.js"),base=read("../../../app/moduleRegistryBase.js"),app=read("../../../AppV3.jsx"),center=read("./EBelgeCenterPage.jsx");for(const k of ["dosya-kutusu","earchive-drafts","earchive-cancel","other-docs","responses","send-queue","reports","directory","eksik-orijinaller"]){assert.ok(nav.includes(k));assert.ok(base.includes(k));assert.ok(app.includes(k))}assert.match(center,/EBelgeFileInbox/);assert.match(read("./EBelgeFileInbox.jsx"),/\/e-belge\/file-inbox/);assert.match(read("./EBelgeDraftWorkspace.jsx"),/state:stateFilter,family/);});

test("Compact overview hides unsupported and redundant cards, preserves verified zero and touch targets",()=>{const s=read("./EBelgeRev3Overview.jsx"),css=read("./eBelgeCenter.css"),center=read("./EBelgeCenterPage.jsx");assert.match(s,/Number\.isFinite\(v\)&&v>=0/);assert.match(s,/items\.filter\(x=>verified\(x\.value\)\|\|x\.always\)/);assert.doesNotMatch(s,/missing\(|Belge iş akışı|İptal edilen taslaklar|Kontrol edilmiş taslak/);assert.match(css,/\.eb-rev3-metric,\.eb-rev3-filter select\{min-height:44px/);assert.match(center,/dashboard\.recent\.slice\(0,3\)/);});

test("Daily draft/unread shortcuts remain visible and customer source work opens exact existing filters",()=>{const s=read("./EBelgeRev3Overview.jsx"),b=read("./IncomingDispatchBillingWorkspace.jsx");assert.match(s,/billingFilter:"CUSTOMER_DISPATCH_MISSING"/);assert.match(s,/billingFilter:"CUSTOMER_MISSING"/);assert.match(s,/dateOpts,"blue",true/);assert.match(s,/"teal",true/);assert.match(s,/!billing.truncated/);assert.match(b,/actionContext\.billingFilter/);assert.match(b,/dispatchLinkStatus\s*===\s*"DISPATCH_LINK_MISSING"/);});

test("Multiple source lines stay selectable and official readiness is explicit",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),o=read("./IsnetOfficeStatus.jsx");assert.match(d,/update\("lines",\[\.\.\.existing,\.\.\.fresh\.map\(sourceLine\)\]\);setNotice/);assert.match(d,/key=\{sourceKey\(s\)\}/);assert.match(d,/const sourceKey=s=>s\.documentId\+":"\+s\.lineId/);assert.match(d,/sourceUsable\(s\)&&!keys\.has\(sourceKey\(s\)\)/);assert.match(d,/added\?"Eklendi"/);assert.match(d,/Resmî gönderim yapılmadı/);assert.match(d,/Onayla ve Gönder: ayrı resmî doğrulama/);assert.match(o,/Canlı firma sorgusu/);assert.match(o,/v\.sendEnabled!==false/);assert.match(o,/NETWORK_UNAVAILABLE:"Ağ erişimi yok"/);});

test("Draft editor has compact filter, optional source search and non-authoritative amount preview",()=>{const d=read("./EBelgeDraftWorkspace.jsx");assert.match(d,/ebo-draft-toolbar/);assert.match(d,/details className="ebo-source-panel"/);assert.match(d,/draftAmountPreview\(form\.lines\)/);assert.match(d,/Ön hesap · kaydedilmedi/);assert.match(d,/Sunucu tarafından hesaplanan tutar/);assert.match(d,/disabled=\{!canOpenSend\}/);});

 test("Create hub has explicit primary actions, independent contrast and responsive layout",()=>{const s=read("./EBelgeSmartWorkspace.jsx"),hub=s.slice(s.indexOf("export function EBelgeCreateHub")),css=read("./eBelgeOperator.css");assert.match(hub,/\["\+ Yeni Fatura",[^\n]*"fatura-taslaklari",true,\{createDraft:true\}\]/);assert.match(hub,/\["\+ Yeni İrsaliye",[^\n]*"irsaliye-taslaklari",true,\{createDraft:true\}\]/);assert.match(hub,/\{createDraft:true\}/);assert.match(hub,/className="ebo-create-actions"/);assert.doesNotMatch(hub,/ebo-rev3-tiles/);assert.match(css,/\.ebo-create-tile\.ebo-create-primary\{[^}]*background:#1762a5[^}]*color:#fff/);assert.match(css,/\.ebo-create-tile>\.ebo-create-title\{[^}]*color:inherit/);assert.match(css,/\.ebo-create-tile>\.ebo-create-description\{[^}]*color:inherit/);assert.match(css,/\.ebo-create-actions\{grid-template-columns:1fr\}/);for(const route of ["is-akislari","gelen-irsaliyeler","belgeleri-al","ai-center","earchive-drafts"])assert.ok(hub.includes(route));});

test("Source invoice opens the existing draft editor with source search; tracking and lists remain separate",()=>{const s=read("./EBelgeSmartWorkspace.jsx"),d=read("./EBelgeDraftWorkspace.jsx"),app=read("../../../AppV3.jsx");assert.match(s,/\["İrsaliyeden Fatura Kes",[^\n]*"fatura-taslaklari",false,\{createDraft:true,fromDispatch:true\}\]/);assert.match(s,/\["Sevk ve Faturalandırma Takibi",[^\n]*"is-akislari",false\]/);assert.match(s,/\["Fatura Taslakları",[^\n]*"fatura-taslaklari",false\]/);assert.match(s,/\["İrsaliye Taslakları",[^\n]*"irsaliye-taslaklari",false\]/);assert.match(d,/start\(actionContext.fromDispatch===true,actionContext.dispatchSource\)/);assert.match(d,/setSourceOpen\(invoice&&fromDispatch===true\)/);assert.match(d,/open=\{sourceOpen\} onToggle/);assert.match(app,/\.\.\.options.actionContext/);});

test("Centered catalog modal keeps registered identities, has type filters and separate manual draft entry",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),p=read("./EBelgeCatalogDrawer.jsx"),css=read("./eBelgeCatalogDrawer.css");assert.match(d,/EBelgeCatalogDrawer key=\{catalogIndex\}/);assert.match(d,/catalogId:item.id/);assert.match(d,/catalogId:"",description,unit/);assert.match(d,/Kalıcı ürün kartı oluşturulmadı/);assert.match(p,/createPortal/);assert.match(p,/showModal\(\)/);assert.match(p,/items.filter\(x=>x.origin===filter\)/);assert.match(p,/Kalıcı ürün kartı veya stok kaydı oluşturmaz/);assert.match(css,/overflow:auto/);assert.match(css,/width:min\(1120px,calc\(100% - 32px\)\)/);assert.match(css,/position:fixed;inset:0;margin:auto/);assert.doesNotMatch(css,/inset:0 0 0 auto|border-left:/);assert.match(css,/height:min\(680px,calc\(100dvh - 16px\)\)/);assert.doesNotMatch(p,/apiPost|apiPatch|apiPut/);});

test("Selected customer opens recent items before typing; one character search and historical figures are read-only",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),p=read("./EBelgeCatalogDrawer.jsx"),css=read("./eBelgeCatalogDrawer.css");assert.match(d,/!catalogQuery.trim\(\)&&!form\?\.partyId/);assert.match(d,/queryCatalog\(""\)/);assert.match(d,/\(partyQuery\?\?""\)\.trim\(\)\.length<1/);assert.match(p,/Son satış kalemleri/);for(const col of ["Tarih / Belge","Miktar","Birim fiyat","KDV %","Kalem tutarı"])assert.ok(p.includes(col));assert.match(p,/currencyValue\(item.unitPrice,item.currency\)/);assert.match(p,/currencyValue\(item.lineTotal,item.currency\)/);assert.match(css,/position:sticky;top:0/);});

test("Cari seçim listesi form gridini büyütmez, odak ve klavye ile kapanır",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),css=read("./eBelgeOperator.css");assert.match(d,/className="ebo-party-select" onBlur/);assert.match(d,/className="ebo-party-options"/);assert.match(d,/e.key==="Escape"/);assert.match(d,/e.key==="ArrowDown"/);assert.match(d,/Cari bulunamadı/);assert.match(d,/partyId:c\?\.id\|\|"",partyName:c\?\.name/);assert.doesNotMatch(d,/companies.length>0&&<div className="ebo-picker"/);assert.match(css,/\.ebo-party-select\{position:relative/);assert.match(css,/\.ebo-party-options\{position:absolute;top:calc\(100% \+ 4px\);left:0;right:0/);assert.match(css,/max-height:min\(280px,40dvh\);overflow-y:auto/);});

test("Quick parties share explicit selection and full tax identity, catalog name is selectable",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),p=read("./EBelgeCatalogDrawer.jsx");assert.match(d,/recent:"1"/);assert.match(d,/r.items.slice\(0,3\)/);assert.match(d,/onClick=\{\(\)=>chooseParty\(c\)\}/);const choose=d.split("\n").find(l=>l.includes("const chooseParty="));assert.ok(choose);assert.doesNotMatch(choose,/setCatalogIndex\(|setCatalogLoading\(true\)|openFirst/);assert.match(choose,/partyId:c\?\.id\|\|"",partyName:c\?\.name\|\|"",partyTaxNo:c\?\.tax_no/);assert.match(choose,/resetCatalog\(\);setHistoryIndex\(-1\)/);assert.match(d,/onClick=\{\(\)=>\{setHistoryIndex\(-1\);resetCatalog\(\);setCatalogIndex\(i\);queryCatalog\(""\);\}\}>Seç/);assert.match(d,/partyTaxNo=\{form.partyTaxNo\}/);assert.match(p,/VKN \/ TCKN/);assert.match(p,/className="eb-catalog-name-select" type="button" disabled=\{priceOnly\} onClick=\{\(\)=>onSelect\(item\)\}/);assert.match(p,/sourceReferencePrice\(item,priceContext\)/);assert.match(p,/Kaleme Aktar/);});

test("Historical terms require explicit separate transfer and never change quantity or discount",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),p=read("./EBelgeCatalogDrawer.jsx"),h=read("./EBelgeCommercialHistory.jsx");assert.match(d,/useHistory=false/);assert.match(d,/useHistory&&item.origin==="HISTORY"/);assert.match(d,/\.\.\.\(patch\|\|\{\}\)/);assert.match(p,/onClick=\{\(\)=>onSelect\(item,true\)\}/);assert.match(h,/onClick=\{\(\)=>onUseTerms\(x\)\}/);assert.match(p,/Fiyat \+ KDV Al/);});

test("Permanent product creation is separate from manual entry and uses tenant-scoped shared API",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),p=read("./EBelgeCatalogDrawer.jsx");assert.match(d,/apiPost\("\/e-belge\/operator-catalog\/products"/);assert.match(d,/scopeRef.current!==tenant/);assert.match(d,/selectCatalog\(r.item\)/);assert.match(p,/Ürün Kartı Kaydet ve Seç/);assert.match(p,/Yalnız Bu Belgeye Ekle/);assert.match(p,/createLock.current/);assert.match(p,/default|varsayılan KDV/);});

test("Document items stay in one table row; history only opens explicitly in a centered modal",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),css=read("./eBelgeOperator.css");assert.match(d,/form.lines.map\(\(l,i\)=><tr key=\{i\}>/);assert.match(d,/className="ebo-line-table-scroll"/);assert.match(d,/setHistoryIndex\(-1\);resetCatalog\(\);if\(patch\)/);assert.match(d,/return <LineHistoryModal key=\{i\}/);assert.match(d,/className="ebo-history-modal"/);assert.match(d,/el.showModal\(\)/);assert.match(css,/\.ebo-line-table-scroll\{[^}]*overflow-x:auto/);assert.match(css,/\.ebo-line-table\{table-layout:fixed/);assert.match(css,/\.ebo-history-modal\{position:fixed;inset:0;margin:auto/);});

test("Fast document entry puts compact quantity and unit before product name",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),css=read("./eBelgeOperator.css");assert.match(d,/<th scope="col">Miktar<\/th><th scope="col">Birim<\/th><th scope="col">Ürün \/ Model Adı<\/th>/);assert.match(d,/lineField\("Miktar",l,i,"quantity"\)[^\n]*lineField\("Ürün \/ Model Adı",l,i,"description"\)/);assert.match(css,/\.ebo-col-quantity\{width:68px\}/);assert.match(css,/\.ebo-col-description\{width:auto\}/);});

test("A4 preview opens in the shared centered modal with PDF action, not inline",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),css=read("./eBelgeOperator.css");assert.match(d,/preview&&saved&&!dirty&&<LineHistoryModal previewMode/);assert.match(d,/onClose=\{closeApproval\}/);assert.match(d,/actions=\{officialOpen\?/);assert.match(d,/disabled=\{!canInternalApprove\} onClick=\{\(\)=>void act\("CHECK"\)\}/);assert.match(d,/disabled=\{!canOpenSend\} onClick=\{\(\)=>setOfficialOpen\(true\)\}/);assert.match(d,/isIsnetDraft\?<EBelgeDraftVisualSource/);assert.match(d,/formatDraftQuantity\(l.quantity\)/);assert.match(d,/draftUnitLabel\(l.unit\)/);assert.match(css,/\.ebo-history-modal\[data-preview="true"\]/);assert.doesNotMatch(d,/preview&&saved&&!dirty&&<article/);});

test("Dispatch defaults use canonical tenant and party lookup; only new drafts autofill",()=>{const d=read("./EBelgeDraftWorkspace.jsx");assert.match(d,/apiGet\("\/e-belge\/operator-dispatch-defaults",\{mainCompanySlug:slug,partyId\}/);assert.match(d,/r.partyId!==partyId/);assert.match(d,/if\(!saved&&!partyId\)setForm/);assert.match(d,/applyDispatchDefaults\(f,dispatchDefaults,true\)/);assert.match(d,/istanbulDispatchClock\(\).time/);assert.match(d,/Varsayılanları Getir/);});

test("Selected party name and search share one input, tax number stays verified and source remains locked",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),css=read("./eBelgeOperator.css");assert.match(d,/\[partyQuery,setPartyQuery\]=useState\(null\)/);assert.match(d,/Cari adı \/ VKN<input disabled=\{partyLocked\} value=\{partyQuery\?\?form\.partyName\?\?""\}/);assert.doesNotMatch(d,/Kayıtlı cari<input/);assert.match(d,/setPartyQuery\(null\)/);assert.match(d,/value=\{form.partyId\?form.partyTaxNo\|\|"Kayıtlı değil":""\}/);assert.match(d,/const partyLocked=Boolean\(form\?\.lines.some\(l=>l.sourceLineId\)\)/);assert.match(css,/\.ebo-party-confirm\{display:grid;grid-template-columns:minmax\(0,1fr\) 32px/);assert.match(css,/\.ebo-party-confirm \.ebo-party-tax\{font-size:12px;font-variant-numeric:tabular-nums/);});

test("Clear selected party without deleting record; dispatch defaults are edited in the existing tenant settings",()=>{const d=read("./EBelgeDraftWorkspace.jsx");assert.match(d,/const clearParty=\(\)=>chooseParty\(null\)/);assert.match(d,/aria-label="Cari seçimini kaldır"/);assert.match(d,/resetLines=changed&&\(hasEnteredLines/);assert.match(d,/onClick=\{clearParty\}/);assert.match(d,/apiPut\("\/isnet\/business-settings",\{mainCompanySlug:tenant,carrier\}\)/);assert.match(d,/carrierSettingsEqual\(readback\?\.settings\?\.carrier,carrier\)/);assert.match(d,/LineHistoryModal title="Varsayılan Sevk Bilgileri"/);assert.match(d,/Varsayılan Kaydet ve Getir/);});

test("Compact item section keeps add action in the right toolbar and prominent explicit select",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),css=read("./eBelgeOperator.css");assert.match(d,/className="ebo-items-toolbar"><h4>Mal \/ hizmet kalemleri<\/h4><button className="ebo-primary-action ebo-add-line"/);assert.match(d,/onClick=\{\(\)=>update\("lines",\[\.\.\.form.lines,blankLine\(kind,defaultVat\)\]\)\}>\+ Kalem Ekle/);assert.doesNotMatch(d,/>\+ Kalem ekle<\/button>/);assert.match(d,/className="ebo-line-select" type="button" title="Model \/ Ürün Seç"/);assert.match(css,/\.ebo-items-dispatch\{max-width:1050px\}/);assert.match(css,/\.ebo-items-toolbar\{[^}]*justify-content:space-between/);assert.match(css,/\.ebo-line-dispatch \.ebo-col-note\{width:220px\}/);assert.match(css,/\.ebo-line-select\{min-width:62px;background:#1762a5;color:#fff/);});

test("Dispatch conversion browses by party and opens a verified direct source",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),v=read("./EBelgeCenterPage.jsx");assert.match(d,/partyId,documentNo,page/);assert.match(d,/documentId:s.documentId/);assert.match(d,/r.items.some\(x=>x.documentId!==s.documentId\)/);assert.match(d,/lines:usable\.map\(sourceLine\)/);assert.match(d,/const usable=r\.items\.filter\(sourceUsable\);if\(invoice&&!fullInvoiceSource\(r\.items,s\.documentId\)\)throw Error/);assert.match(d,/if\(!usable\.length\)throw Error/);assert.match(d,/r\.hasMore\|\|!Array\.isArray\(r\.items\)/);assert.match(d,/r\.targetKind!==kind/);assert.match(v,/Faturaya Çevir/);assert.match(v,/dispatchSource:\{partyId:doc.party_company_id,documentId:doc.id\}/);});

test("TAHA is first only among server-returned authorized quick parties",()=>{const d=read("./EBelgeDraftWorkspace.jsx");const code=d.split("\n").find(l=>l.startsWith("const quickPriority="));assert.ok(code);const priority=Function(code+"return quickPriority")();const items=[{id:"a",name:"MUST GİYİM"},{id:"b",name:"TAHA GİYİM SANAYİ VE TİCARET A.Ş."},{id:"c",name:"REN FASHION"}];assert.deepEqual(items.slice().sort((a,b)=>priority(a)-priority(b)).map(x=>x.id),["b","a","c"]);assert.equal(priority({name:"TAHAK GİYİM"}),1);assert.equal(priority({name:"Taha Giyim"}),0);assert.match(d,/r\.items\.slice\(0,3\)\.sort\(\(a,b\)=>quickPriority\(a\)-quickPriority\(b\)\)/);});


test("New invoice and dispatch do not depend on an old draft list response",()=>{
 const d=read("./EBelgeDraftWorkspace.jsx");
 assert.match(d,/disabled=\{busy\|\|!slug\} onClick=\{\(\)=>start\(\)\}/);
 assert.doesNotMatch(d,/disabled=\{busy\|\|rows===null\}/);
 const action=d.split("\n").find(l=>l.includes("const nonce=actionContext?.nonce"));
 assert.ok(action);assert.doesNotMatch(action,/rows===null/);
 assert.match(d,/if\(!slug\|\|form\)return;setRows\(null\);setTotal\(null\);setListError\(""\);apiGet\(base/);
 assert.match(d,/forceFresh:true,timeoutMs:OPERATOR_READ_TIMEOUT_MS/);
 assert.match(d,/Yeni belgeyi beklemeden açabilirsiniz/);
 assert.match(d,/listError&&<p role="alert"/);
});
test("Late sole verified adapter fills unsaved draft without overwriting explicit choice or saved identity",()=>{
 const d=read("./EBelgeDraftWorkspace.jsx");
 const resolve=Function("saved","providerChoice","adapters",d.split("\n").find(l=>l.trim().startsWith("const provider=saved?"))+"return provider");
 assert.equal(resolve(null,null,[]),"");
 assert.equal(resolve(null,null,[{key:"ISNET"}]),"ISNET");
 assert.equal(resolve(null,"",[{key:"ISNET"}]),"");
 assert.equal(resolve(null,"OTHER",[{key:"ISNET"}]),"OTHER");
 assert.equal(resolve({provider_key:""},null,[{key:"ISNET"}]),"");
 assert.equal(resolve(null,null,[{key:"ISNET"},{key:"OTHER"}]),"");
 assert.match(d,/const currentAdapterResult=adapterResult\?\.slug===slug\?adapterResult:null/);
 assert.match(d,/const providerReady=Boolean\(saved\)\|\|\(!adapterLoading&&!adapterError\)/);
 assert.match(d,/if\(action==="SAVE"&&!providerReady\)/);
 assert.match(d,/disabled=\{busy\|\|!dirty\|\|!providerReady\|\|!partyDefaultsReady\}/);
 assert.match(d,/setProvider\(null\);setPartyQuery\(null\)/);
});

test("New invoice defaults to commercial profile and VAT 20; archive and dispatch remain separate",()=>{const d=read("./EBelgeDraftWorkspace.jsx");assert.match(d,/scenario:kind==="INVOICE"\?"TICARIFATURA":"TEMELIRSALIYE"/);assert.match(d,/vatRate:kind==="INVOICE"\?vatRate:""/);assert.match(d,/family==="ARCHIVE"\?\{scenario:"EARSIVFATURA"\}/);assert.match(d,/const sourceLine=s=>\(\{\.\.\.blankLine\(kind,defaultVat\)/);assert.match(d,/hasEnteredLines\(form.lines,defaultVat\)/);assert.match(d,/hasEnteredLines\(\[l\],defaultVat\)/);assert.match(d,/setForm\(d.payload\)/);assert.match(d,/hasEnteredLines\(\[l\],defaultVat\)&&/);assert.match(d,/vatRate:"0"/);});

test("Cari defaults are read from scoped profile, with shared invoice and dispatch modal",()=>{const d=read("./EBelgeDraftWorkspace.jsx");assert.match(d,/apiGet\("\/e-belge\/operator-party-defaults",\{mainCompanySlug:tenant,partyId\}/);assert.match(d,/apiPut\("\/e-belge\/operator-party-defaults",\{mainCompanySlug:tenant,partyId,version,defaults:expected\}/);assert.match(d,/r.partyId!==partyId/);assert.match(d,/LineHistoryModal title="Cari Belge Varsayılanları"/);assert.match(d,/partyDefaultsMatch\(\{\.\.\.r.defaults,\.\.\.r.profileLogistics\},expected\)/);assert.match(d,/if\(action==="SAVE"&&!partyDefaultsReady\)/);assert.match(d,/currentPartyProfile\?\.canManage/);});

test("Duplicate draft loads profile without applying it automatically",()=>{const d=read("./EBelgeDraftWorkspace.jsx");assert.match(d,/copiedDraftId=useRef\(""\)/);assert.match(d,/const copyId=crypto.randomUUID\(\);copiedDraftId.current=copyId;setDraftId\(copyId\)/);assert.match(d,/if\(!saved&&copiedDraftId.current!==draftId&&!attempt.applied\)/);assert.match(d,/const start=\(fromDispatch=false,directSource=null\)=>\{copiedDraftId.current=""/);});
test("Party profile retries keep the original draft baseline and apply automatically only once",()=>{const d=read("./EBelgeDraftWorkspace.jsx");assert.match(d,/key=JSON.stringify\(\[tenant,draftId,partyId\]\)/);assert.match(d,/if\(profileAttempt.current\?\.key!==key\)profileAttempt.current=\{key,baseline:form,applied:false\}/);assert.match(d,/const attempt=profileAttempt.current/);assert.match(d,/!attempt.applied\)\{attempt.applied=true;setForm/);assert.match(d,/applyPartyDocumentDefaults\(f,r.defaults,invoice,family==="ARCHIVE",attempt.baseline\)/);});

test("Final approval stays inside the preview and never directly performs legal send",()=>{const d=read("./EBelgeDraftWorkspace.jsx"),send=read("./EBelgeOfficialSend.jsx");assert.match(d,/const canOpenSend=Boolean\(saved&&!dirty&&saved.state==="CHECKED"&&saved.provider_key==="ISNET"&&!specialTaxReview&&!busy\)/);assert.match(d,/officialOpen\?<EBelgeOfficialSend/);assert.doesNotMatch(d,/officialOpen&&saved&&!dirty&&<LineHistoryModal/);assert.match(send,/confirmLegalSend:true/);assert.match(send,/disabled=\{!confirm\|\|busy\}/);assert.match(d,/Onayla ve Gönder: ayrı resmî doğrulama/);});
test("Final entry controls constrain carrier VKN, use dropdowns and expose unsupported cases without enabling them",()=>{const d=read("./EBelgeDraftWorkspace.jsx");assert.match(d,/maxLength=\{key==="carrierTaxNo"\?10:undefined\}/);assert.match(d,/carrierVknError\(profileEditor.carrierTaxNo\)/);assert.match(d,/<VatSelect label="Varsayılan KDV %"/);assert.match(d,/<VatSelect label=\{"Kalem "\+\(i\+1\)\+" KDV %"\}/);assert.match(d,/SPECIAL_INVOICE_SCENARIOS.map\(\(\[code,label\]\)=><option key=\{code\} value=\{code\} disabled/);assert.match(d,/SPECIAL_INVOICE_TYPES.map\(\(\[code,label\]\)=><option key=\{code\} value=\{code\} disabled/);});

test("portaled batch draft has its own mobile touch and form sizing, bounded internal creation",()=>{
 const ui=read("./EBelgeBatchDraft.jsx"),css=read("./eBelgeOperator.css");
 assert.match(ui,/className="ebo-history-modal ebo-batch-modal"/);
 assert.match(ui,/document\.body/);
 assert.match(ui,/className="ebo-batch-choice"/);
 assert.match(ui,/className="ebo-batch-footer"/);
 assert.match(css,/\.ebo-batch-modal \.ebo-workspace :is\(button,select\)\{min-height:44px\}/);
 assert.match(css,/\.ebo-batch-modal \.ebo-workspace :is\(label,select\)\{font-size:16px\}/);
 assert.match(css,/\.ebo-batch-modal \.ebo-batch-choice\{min-height:44px\}/);
 assert.match(css,/\.ebo-batch-modal\{width:calc\(100% - 16px\);max-width:calc\(100% - 16px\);max-height:calc\(100dvh - 16px\)\}/);
 assert.match(ui,/confirmInternalDraft:true/);assert.match(ui,/const MAX=10/);
 assert.doesNotMatch(ui,/confirmLegalSend|operator-live|\/send["']/);
});

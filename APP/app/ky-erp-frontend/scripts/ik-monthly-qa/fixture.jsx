import React from "react";
import {createRoot} from "react-dom/client";
import IkAdvancedMonthly from "../../src/pages/modules/ik/monthly/IkAdvancedMonthly.jsx";
import {qa} from "./api.js";
import {qaRole} from "./auth.js";
const result={role:qaRole,viewport:window.innerWidth,sections:[],modals:[],actions:[],inventory:[],errors:[]};
window.addEventListener("error",e=>result.errors.push(String(e.message||"runtime error")));
window.addEventListener("unhandledrejection",e=>result.errors.push(String(e.reason?.message||e.reason)));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const assert=(value,message)=>{if(!value)throw Error(message)};
async function until(fn,message){for(let i=0;i<120;i++){const value=fn();if(value)return value;await sleep(50)}throw Error(message)}
const visible=element=>Boolean(element&&element.getClientRects().length&&getComputedStyle(element).visibility!=="hidden");
const txt=element=>element?.textContent?.replace(/\s+/g," ").trim()||"";
const findButton=(label,root=document)=>[...root.querySelectorAll("button")].find(x=>visible(x)&&txt(x)===label);
async function clickButton(label,root=document){const button=await until(()=>findButton(label,root),"Missing button: "+label);assert(!button.disabled,"Disabled button: "+label);button.click();await sleep(60);return button}
const dialog=()=>document.querySelector('[role="dialog"]');
function changeInput(el,value){
 assert(el,"Input missing");
 const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
 Object.getOwnPropertyDescriptor(proto,"value").set.call(el,String(value));
 el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}));
}
async function openModal(button){
 await clickButton(button);
 const el=await until(dialog,"Modal not opened: "+button);
 const bounds=el.getBoundingClientRect();
 assert(bounds.width>0&&bounds.height>0,"Empty modal: "+button);
 assert(bounds.left>=-3&&bounds.right<=window.innerWidth+3,"Modal outside viewport: "+button+" "+bounds.width);
 assert(bounds.top>=-3&&bounds.bottom<=window.innerHeight+3,"Modal vertical overflow: "+button+" "+bounds.height);
 result.modals.push(button);
 return el;
}
async function closeModal(){const el=dialog();assert(el,"No dialog to close");el.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));await until(()=>!dialog(),"Escape failed to close modal")}
async function navigate(label){
 const launcher=[...document.querySelectorAll(".ik-workspace-launcher button")].find(x=>txt(x.querySelector(".ik-launcher-title"))===label);
 if(launcher)launcher.click();else{
  const picker=await until(()=>document.querySelector(".ik-section-picker>summary"),"Section picker missing");picker.click();
  const button=await until(()=>[...document.querySelectorAll(".ik-section-options button")].find(x=>visible(x)&&txt(x).replace(/✓$/,"").trim()===label),"Menu missing: "+label);button.click();
 }
 await until(()=>txt(document.querySelector(".ik-pro-identity h1"))===label,"Route did not open: "+label);
 await sleep(80);
 const main=document.querySelector(".ik-pro-content");assert(main&&main.innerText.trim().length>20,"Empty screen: "+label);
 result.sections.push(label);result.inventory.push({section:label,buttons:[...main.querySelectorAll("button")].filter(visible).map(x=>({label:txt(x),enabled:!x.disabled}))});
}
async function run(){
 localStorage.setItem("kyerp.ik.selected-period.v2.qa-tenant",JSON.stringify({year:2026,month:11}));
 createRoot(document.getElementById("root")).render(<IkAdvancedMonthly activeMainCompany={{slug:"qa-tenant",name:"QA ONLY"}}/>);
 await until(()=>document.querySelector(".ik-pro-identity")&&document.body.innerText.includes("Dönem Açık"),"Controller did not load");
 assert(txt(document.querySelector(".ik-pro-identity")).includes("R11"),"Wrong revision");
 result.sections.push("İK Yönetim Merkezi");
 result.inventory.push({section:"İK Yönetim Merkezi",buttons:[...document.querySelectorAll(".ik-pro-content button")].filter(visible).map(x=>({label:txt(x),enabled:!x.disabled}))});
 await navigate("Personel Kartları");
 await until(()=>document.body.innerText.includes("QA TEST PERSONEL"),"Personnel fixture not rendered");
 assert(!document.querySelector(".ik-pro-content").innerText.includes("QA PASIF PERSONEL"),"Departed worker shown in active roster");
 const statusSelect=document.querySelector('select[aria-label="Personel Durumu"]');assert(statusSelect,"Archive selector missing");
 statusSelect.value="PASSIVE";statusSelect.dispatchEvent(new Event("change",{bubbles:true}));await until(()=>document.querySelector(".ik-pro-content").innerText.includes("QA PASIF PERSONEL"),"Departed archive missing");
 statusSelect.value="ACTIVE";statusSelect.dispatchEvent(new Event("change",{bubbles:true}));await until(()=>!document.querySelector(".ik-pro-content").innerText.includes("QA PASIF PERSONEL"),"Active roster contains archive");
 const card=await openModal("Kartı Düzenle");
 const tabs=[...card.querySelectorAll('[role="tab"]')];
 const adminExpected=["SUPER_ADMIN","ADMIN","COMPANY_ADMIN"].includes(qaRole);
 assert(tabs.length===(adminExpected?4:3),"Wrong person tab count for "+qaRole);
 assert(Boolean(tabs.find(tab=>txt(tab)==="Yönetici İşlemleri"))===adminExpected,"Admin-only tab mismatch");
 if(qaRole!=="SUPER_ADMIN"){
  for(const tab of tabs){tab.click();await sleep(35);assert(tab.getAttribute("aria-selected")==="true","Role tab navigation failed")}
  await closeModal();await navigate("Bordro ve Ödeme Merkezi");await openModal("Seçili Son Kontrol");await closeModal();
  assert(qa.unexpected.length===0&&qa.cardWrites===0,"Role read test unexpectedly wrote data");
  assert(result.errors.length===0,"Role browser error");
  result.actions.push("Sentetik rol: kart sekmeleri ve bordro kontrolü");return;
 }
 const focusable=[...card.querySelectorAll("button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex='0']")].filter(x=>x.tabIndex>=0&&!x.matches(":disabled")&&visible(x)&&!x.closest("[inert]"));
 assert(focusable.length>1,"Person card focus targets missing");
 card.focus();card.dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",bubbles:true,cancelable:true}));assert(document.activeElement===focusable[0],"Initial Tab did not focus first control");
 focusable[0].dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",shiftKey:true,bubbles:true,cancelable:true}));assert(document.activeElement===focusable.at(-1),"Shift+Tab escaped dialog");
 focusable.at(-1).dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",bubbles:true,cancelable:true}));assert(document.activeElement===focusable[0],"Tab escaped dialog");
 result.actions.push("Modal klavye odak döngüsü");
 for(const tab of tabs){tab.click();await sleep(35);assert(tab.getAttribute("aria-selected")==="true","Card tab selection failed");const panel=card.querySelector("#"+tab.getAttribute("aria-controls"));assert(panel&&!panel.hidden,"Card panel not visible");result.actions.push(txt(tab))}
 await clickButton("Ücret ve Ödeme",card);
 const note=card.querySelector('#ik-card-pay textarea');changeInput(note,"QA KART KALICILIK");
 await clickButton("Tüm Değişiklikleri Kaydet",card);
 await until(()=>qa.cardWrites===1&&!card.querySelector('[aria-busy="true"]')&&findButton("Tüm Değişiklikleri Kaydet",card)&&!findButton("Tüm Değişiklikleri Kaydet",card).disabled,"Person card save not completed");
 assert(dialog()===card,"Person card save closed the editor");
 await closeModal();
 const reopened=await openModal("Kartı Düzenle");
 assert(reopened.querySelector('#ik-card-pay textarea')?.value==="QA KART KALICILIK","Card note not read back");
 await closeModal();result.actions.push("Personel kartı kaydet → yeniden aç → doğrula");
 await navigate("Ücret ve Yan Haklar");assert(!document.querySelector(".ik-pro-content").innerText.includes("QA PASIF PERSONEL"),"Departed worker shown in compensation");const bulk=await openModal("Toplu Ücret / Yol Düzenle");assert(!bulk.textContent.includes("QA PASIF PERSONEL"),"Departed worker in bulk selection");await closeModal();result.actions.push("Aktif kadro ve ücret planı pasif arşivden ayrı");
 await navigate("Mesai ve Mali Hareketler");await openModal("Mesai Ekle");await closeModal();const advance=await openModal("Avans Ekle");changeInput([...advance.querySelectorAll('input[type="number"]')].find(x=>!x.readOnly),125);
 await clickButton("Kaydet",advance);await until(()=>qa.movementWrites===1&&!dialog(),"Finance save not completed");
 await until(()=>document.querySelector(".ik-pro-content")?.innerText.includes("125,00"),"Finance movement not read back");
 const auditPanel=await until(()=>[...document.querySelectorAll(".ik-pro-log-panel")].find(x=>x.textContent.includes("Hareket Loglari")&&x.textContent.includes("FINANCE_CREATE")),"Finance audit log missing");
 auditPanel.querySelector("summary").click();
 await clickButton("Kaydı Düzelt",auditPanel);
 const correction=await until(dialog,"Exact audit correction modal missing");
 changeInput([...correction.querySelectorAll('input[type="number"]')].find(x=>!x.readOnly),150);
 await clickButton("Kaydet",correction);await until(()=>qa.movementUpdates===1&&!dialog(),"Exact audit correction not saved");
 await until(()=>document.querySelector(".ik-pro-content")?.innerText.includes("150,00"),"Corrected movement not read back");
 window.confirm=()=>true;const row=[...document.querySelectorAll(".ik-pro-content tr")].find(x=>txt(x).includes("150,00")&&findButton("Sil",x));assert(row,"Saved finance row missing");
 await clickButton("Sil",row);await until(()=>qa.movementDeletes===1&&qa.movements.length===0,"Finance delete not completed");
 result.actions.push("Avans kaydet → logdan gerçek kaydı düzelt → listeye dön → sil");
 await navigate("İzin Yönetimi");await openModal("Gelişmiş İzin Ekranı");await closeModal();
 const leaveDates=[...document.querySelectorAll('.ik-pro-content input[type="date"]')].filter(visible);
 assert(leaveDates.length>=2,"Quick leave date fields missing");
 changeInput(leaveDates[0],"2026-11-17");changeInput(leaveDates[1],"2026-11-18");
 const leaveNote=document.querySelector('.ik-pro-content input[placeholder="Opsiyonel açıklama"]');
 changeInput(leaveNote,"QA İZİN NOTU");
 await clickButton("Günleri Hesapla");await until(()=>document.querySelector(".ik-leave-quick-preview"),"Leave preview missing");
 const previewCount=qa.leavePreviews;qa.previewConflict=true;
 await clickButton("İzni Kaydet");await until(()=>qa.leavePreviews>previewCount&&!findButton("İzni Kaydet")?.disabled,"Fresh leave conflict not checked");
 assert(qa.leaveWrites===0,"Stale leave preview allowed write");qa.previewConflict=false;
 await clickButton("Yenile",document.querySelector(".ik-pro-command"));
 await until(()=>!findButton("İzni Kaydet")?.disabled,"Leave refresh not completed");
 assert(leaveNote.value==="QA İZİN NOTU","Refresh lost leave draft");
 await clickButton("İzni Kaydet");await until(()=>qa.leaveWrites===1&&!findButton("İzni Kaydet")?.disabled,"Leave save failed");
 await clickButton("Sicil ve Gün Dökümü");await until(()=>document.querySelector(".ik-pro-content")?.innerText.includes("QA İZİN NOTU"),"Leave plan readback missing");
 window.prompt=()=>"QA iptal gerekçesi";await clickButton("İptal");await until(()=>qa.leaveCancels===1,"Leave cancel failed");
 result.actions.push("İzin önizle → yeni çakışmayı engelle → taslağı koru → kaydet → sicilde doğrula → iptal");
 await navigate("Bordro ve Ödeme Merkezi");
 await until(()=>document.body.innerText.includes("QA TEST PERSONEL"),"Payroll row missing");
 assert(/49[.\s]?780/.test(document.body.innerText),"Full net including EK missing");
 await openModal("Seçili Son Kontrol");await closeModal();
 await clickButton("Bordro PDF");await until(()=>qa.prints.length===1,"Payroll print not produced");
 await clickButton("10’lu Fiş");await until(()=>qa.prints.length===2,"Ten-up slip not produced");
 await openModal("Tek Kişi Fiş");await clickButton("Sadece Bu Fişi Yazdır / PDF",dialog());await until(()=>qa.prints.length===3,"Single slip not produced");await closeModal();
 for(const output of qa.prints)assert(output.html.includes("QA TEST PERSONEL")&&/49[.\s]?780/.test(output.html),"Print payload lacks net or employee");
 await clickButton("Excel");await until(()=>qa.excels.length===1,"Payroll Excel not produced");
 assert(qa.excels[0].rows.at(-1).toplamOdeme===49780,"Payroll Excel total mismatch");
 await openModal("Banka / Toplu");await clickButton("Excel Hazırla",dialog());await until(()=>qa.excels.length===2&&!dialog(),"Bank Excel not produced");
 assert(qa.excels[1].rows.length===1&&qa.excels[1].rows[0].bankaOdemesi===28075,"Bank Excel amount mismatch");
 result.actions.push("PDF ve fiş HTML çıktıları; bordro ve banka Excel veri kontrolü");
 qa.paid=true;qa.version++;await clickButton("Yenile",document.querySelector(".ik-pro-command"));
 await until(()=>findButton("Son Kontrol / Düzenle")?.disabled,"Paid payroll editor not locked");
 await openModal("Banka / Toplu");assert(findButton("Excel Hazırla",dialog())?.disabled,"Paid row available for bank preparation");await closeModal();
 await navigate("Ücret ve Yan Haklar");assert(findButton("Giriş Kontrol")?.disabled,"Paid row editable from compensation");
 result.actions.push("Ödenmiş bordro giriş ve banka hazırlık koruması");
 await navigate("SGK, Evrak ve Dönem Kapanışı");
 const storage=await until(()=>document.querySelector(".ik-pro-log-panel summary"),"Storage accordion missing");storage.click();
 qa.storageState="BINDING_MISSING";await clickButton("Klasör Erişimini Doğrula");await until(()=>qa.folderChecks===1&&document.body.innerText.includes("klasör erişimi doğrulanmadı"),"Missing binding must not report success");
 qa.storageState="FOLDER_VERIFIED";await clickButton("Klasör Erişimini Doğrula");await until(()=>qa.folderChecks===2&&document.body.innerText.includes("Özel File Hub klasörü doğrulandı"),"Storage check was not dispatched");
 const doc=await openModal("Evrak Yükle");
 const fileInput=doc.querySelector('input[type="file"]');assert(fileInput,"Document input missing");
 const transfer=new DataTransfer();transfer.items.add(new File(["synthetic"],"qa-only.txt",{type:"text/plain"}));fileInput.files=transfer.files;fileInput.dispatchEvent(new Event("change",{bubbles:true}));
 await sleep(100);assert(qa.uploads===0,"Document selection started an upload");
 await clickButton("Kaydet",doc);await until(()=>qa.uploads===1&&!dialog(),"Document Save not completed");
 await until(()=>document.body.innerText.includes("qa-only.txt"),"Saved synthetic document missing after refresh");
 await clickButton("İndir");await until(()=>qa.downloads===1,"Document download not dispatched");
 result.actions.push("Evrak seç → Kaydet → yeniden oku → İndir");
 await clickButton("Ay Sonu Kontrol");await until(()=>qa.closeChecks===1,"Close check missing");
 await clickButton("Ayı Kilitle");await until(()=>qa.closeChecks===2&&qa.locked&&document.querySelector(".ik-pro-status-row")?.innerText.includes("Dönem Kapalı")&&!findButton("Kilidi Aç")?.disabled,"Period lock not confirmed");
 await clickButton("Kilidi Aç");await until(()=>qa.closeChecks===3&&!qa.locked&&document.querySelector(".ik-pro-status-row")?.innerText.includes("Dönem Açık")&&!findButton("Ayı Kilitle")?.disabled,"Period unlock not confirmed");
 await clickButton("Ayı Kilitle");await until(()=>qa.closeChecks===4&&qa.locked&&document.querySelector(".ik-pro-status-row")?.innerText.includes("Dönem Kapalı"),"Locked period did not refresh");
 result.actions.push("Ay sonu kontrol → kilitle → aç → yeniden kilitle");
 await navigate("Mesai ve Mali Hareketler");
 for(const label of ["Mesai Ekle","Avans Ekle","Toplu Avans","Kesinti Ekle"])assert(findButton(label)?.disabled,"Locked period action enabled: "+label);
 await navigate("İK Yönetim Merkezi");
 for(const label of ["Mesai Ekle","Avans Ekle","Kesinti Ekle"])assert(findButton(label)?.disabled,"Locked overview action enabled: "+label);
 result.actions.push("Kapalı dönem mali hareket düğmeleri");
 assert(qa.unexpected.length===0,"Unexpected writes: "+qa.unexpected.join(","));
 assert(result.errors.length===0,"Browser runtime errors: "+result.errors.join(" | "));
 assert(new Set(result.sections).size===7,"Seven screens not visited");
}
run().then(()=>{document.body.dataset.status="PASS"}).catch(error=>{result.errors.push(String(error?.message||error));document.body.dataset.status="FAIL"}).finally(()=>{document.querySelector("#qa-proof").textContent=btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(result))))});

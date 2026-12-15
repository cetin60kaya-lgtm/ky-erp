import test from "node:test";import assert from "node:assert/strict";import {readFileSync} from "node:fs";
const jsx=readFileSync(new URL("./IsnetOfficeReadWorkspace.jsx",import.meta.url),"utf8"),css=readFileSync(new URL("./isnetOfficeReadWorkspace.css",import.meta.url),"utf8");
test("document selection uses contained label and fixed checkbox, responsive layouts scoped to transfer",()=>{assert.match(jsx,/<span>\{label\}<\/span>/);assert.match(css,/\.io-workspace \.io-sources input\[type="checkbox"\]\{[^}]*width:16px/);assert.match(css,/repeat\(auto-fit,minmax/);assert.match(css,/@media\(max-width:600px\)/);});
test("previous archive is separate and changed filters cannot archive stale results",()=>{assert.match(jsx,/!filtersMatch\|\|usedQuery/);assert.match(jsx,/archive&&!currentArchive&&<details/);assert.match(jsx,/job\.from===from&&job\.to===to/);assert.match(jsx,/key=\{props.slug\}/);});

test("normal transfer is one explicit click and displays persisted server queue",()=>{assert.match(jsx,/sources:selected,autoArchive:!readOnly/);assert.match(jsx,/Belgeleri eşitle · önce sorgula/);assert.match(jsx,/autoArchiveState==="WAITING"/);assert.match(jsx,/!job\?\.autoArchive&&<button/);});

test("Canlı salt-okunur sorgu otomatik arşiv niyetini kapatır, normal aktarım korunur",()=>{assert.match(jsx,/const readOnly=mode==="query",read=readOnly\|\|mode==="read"/);assert.match(jsx,/sources:selected,autoArchive:!readOnly/);assert.match(jsx,/onClick=\{\(\)=>start\("query"\)\}/);assert.match(jsx,/run:\(\)=>start\("query"\)/);assert.match(jsx,/APPROVE_SINGLE_DIFFERENCE.*APPROVE_DIFFERENCE/);assert.match(jsx,/mode==="archive"&&!window.confirm/);assert.match(jsx,/Bu sorgu otomatik arşiv başlatmaz/);});

test("automatic office sync is a persisted tenant setting, not a browser timer",()=>{assert.match(jsx,/apiPut\("\/isnet\/office\/automation"/);assert.match(jsx,/apiGet\("\/isnet\/office\/automation"/);assert.match(jsx,/Otomatik sorgu ve aktarım/);assert.match(jsx,/Muhasebe onayı ve resmî gönderim ayrı/);});

 test("daily transfer has one contextual primary, weekly default and readable live progress",()=>{assert.match(jsx,/useState\(weekStart\)/);assert.match(jsx,/const nextAction=busy\|\|active/);assert.match(jsx,/role="status" aria-live="polite"/);assert.match(jsx,/scopeProof\.pendingFolders/);assert.match(jsx,/showTime\(intake\.updatedAt\)/);assert.match(jsx,/technicalOpen&&<>/);assert.match(jsx,/onClick=\{nextAction.run\}/);assert.match(jsx,/const ready=scopeKnown&&scopeProof\?\.state==="READY"/);assert.match(jsx,/label:"Belgeleri eşitle · önce sorgula",run:\(\)=>start\("query"\)/);});

test("daily ERP transfer is independent of Drive scope and technical repair",()=>{assert.match(jsx,/\/isnet\/office\/intake-job/);assert.match(jsx,/active=running\(job\)\|\|running\(intake\)/);assert.match(jsx,/if\(mode==="archive"&&\(!scopeKnown/);const primary=jsx.slice(jsx.indexOf("const nextAction="),jsx.indexOf("const differenceControl="));assert.ok(primary.length>0);assert.doesNotMatch(primary,/scopeKnown|ready|uncertain|resumeRequired/);assert.match(jsx,/ERP belge alımı arşiv taramasını beklemez/);});

test("failed intake exposes persisted safe error counts without re-running the job",()=>{assert.match(jsx,/Object\.entries\(intake\?\.failureCodes\|\|\{\}\)/);assert.match(jsx,/intake\.failed===intake\.total&&intake\.registered===0&&intake\.existing===0/);assert.match(jsx,/ERP aktarımı başarısız — hiçbir belge doğrulanmadı/);assert.match(jsx,/ERP aktarım hata nedenleri/);assert.match(jsx,/intakeFailureLabels\[code\]/);assert.match(jsx,/intake\.from.*intake\.to.*intake\.processed.*intake\.total/);});

test("common intake failures surface pause and remaining work without automatic replay",()=>{assert.match(jsx,/intake\?\.autoPaused/);assert.match(jsx,/intake\.remaining/);assert.match(jsx,/!intake\.preflightVerified/);assert.match(jsx,/Otomatik aktarım güvenli biçimde duraklatıldı/);});

test("operation center has direct weekly update using same queue and terminal receipt",()=>{const center=readFileSync(new URL("./EBelgeCenterPage.jsx",import.meta.url),"utf8"),receive=readFileSync(new URL("./EBelgeReceiveWorkspace.jsx",import.meta.url),"utf8");assert.match(center,/quick disabled=\{operationDisabled\} onVerifiedReceipt=\{refreshCurrent\}/);assert.match(center,/Listeyi Yenile/);assert.match(receive,/if\(quick\)\{if\(isnet\)return <IsnetOfficeReadWorkspace/);assert.match(jsx,/quick\?\{from:weekStart\(\),to:day\(\),sources:sources.map/);assert.match(jsx,/quick\?Promise.resolve\(null\):apiGet\("\/isnet\/office\/archive-scope"/);assert.match(jsx,/previous!==undefined&&receiptKey&&previous!==receiptKey\)onVerifiedReceipt\?\.\(\)/);assert.match(jsx,/disabled\|\|nextAction.disabled===true/);assert.match(jsx,/nextAction.label/);assert.match(jsx,/Eşitleme farkını göster/);});

test("daily filters and both actions appear before status; raw error counts only in technical details",()=>{const daily=jsx.slice(jsx.indexOf('return <section className="ebo-workspace ebo-office-read'));assert.ok(daily.indexOf('io-filter-panel')<daily.indexOf('io-daily-actions'));assert.ok(daily.indexOf('Yalnız Sorgula (Aktarım Yok)')<daily.indexOf('io-daily-status'));assert.ok(daily.indexOf('ERP aktarım hata nedenleri')>daily.indexOf('technicalOpen&&<>'));assert.ok(daily.indexOf('Otomatik belge senkronizasyonu')>daily.indexOf('io-daily-actions'));assert.doesNotMatch(daily,/filtersOpen/);});

test("paused intake requires a fresh bounded incoming canary instead of repeating the bulk job",()=>{assert.match(jsx,/intake\?\.autoPaused\?\{label:"Tek Fatura ile Test"/);assert.match(jsx,/if\(canary&&!window\.confirm/);assert.match(jsx,/officeCanaryScope\(\{from:quick\?weekStart\(\):from,to:quick\?day\(\):to/);assert.doesNotMatch(jsx,/from:day\(\)\.slice\(0,8\)\+"01"/);assert.match(jsx,/start\("canary-dispatch"\)/);assert.match(jsx,/intake\.manifestTotal/);});

test("contextual primary never starts direct intake without a reviewed fresh report",()=>{
 const a=jsx.indexOf("const nextAction="),b=jsx.indexOf("const differenceControl=",a);assert.ok(a>=0&&b>a);
 const pick=Function("busy","active","differenceBusy","loaded","intake","reportMatches","difference","job","invalid","start","approveDifference","openDifference",jsx.slice(a,b)+"\nreturn nextAction");
 const calls=[],start=mode=>calls.push(mode),approve=()=>calls.push("approve"),open=()=>calls.push("report"),job={id:"qa",autoArchive:false};
 const decide=(x={})=>pick(x.busy||false,false,false,true,null,x.matches||false,x.report||null,x.job||job,false,start,approve,open);
 decide().run();assert.deepEqual(calls.splice(0),["query"]);
 decide({matches:true}).run();assert.deepEqual(calls.splice(0),["report"]);
 decide({matches:true,report:{jobId:"qa",fresh:false,counts:{candidates:1}}}).run();assert.deepEqual(calls.splice(0),["report"]);
 const empty=decide({matches:true,report:{jobId:"qa",fresh:true,counts:{candidates:0}}});assert.equal(empty.disabled,true);
 decide({matches:true,report:{jobId:"qa",fresh:true,counts:{candidates:1}}}).run();assert.deepEqual(calls.splice(0),["approve"]);
 assert.equal(decide({busy:true}).disabled,true);
 assert.match(jsx,/fingerprint:a\.fingerprint,confirm:true/);assert.match(jsx,/window\.confirm/);
});
test("application intake confirmation is accessible, scoped and consumes the snapshot before network IO",()=>{
 const modal=jsx.slice(jsx.indexOf("function IntakeApprovalDialog("),jsx.indexOf("export default function IsnetOfficeReadWorkspace"));
 assert.match(modal,/showModal\(\)/);assert.match(modal,/aria-labelledby/);assert.match(modal,/onCancel/);assert.match(modal,/cancel.current\?\.focus/);
 for(const field of ["approval.slug","approval.from","approval.to","approval.entries.length","r.ettn"])assert.ok(modal.includes(field));
 const actions=jsx.slice(jsx.indexOf(" function approvalCurrent("),jsx.indexOf(" const nextAction="));
 assert.doesNotMatch(actions,/window\.confirm/);assert.match(actions,/a\.filterKey===filterKey/);assert.match(actions,/fingerprint:a\.fingerprint/);assert.match(actions,/a\.manifestUpdatedAt/);
 assert.ok(actions.indexOf("started.current=true;closeIntakeApproval()")<actions.indexOf("await apiPost"));
 assert.match(actions,/!disabled&&!started.current/);assert.match(actions,/accepted\.id!==a\.jobId/);
});

test("manual approval status is independent of normal query polling and exact scope readback",()=>{
 assert.match(jsx,/manualApproval:"1"/);assert.match(jsx,/id&&v.job\?\.id!==id/);assert.match(jsx,/v.intake.queryId!==v.job\?\.id/);
 assert.match(jsx,/trackRef.current!==initial/);assert.match(jsx,/sessionStorage.getItem\(trackingKey\)/);
 assert.match(jsx,/readSelection.current=\{filterKey,id:a.jobId\}/);
 assert.match(jsx,/phase:rejected\?"REJECTED":"UNKNOWN"/);
});

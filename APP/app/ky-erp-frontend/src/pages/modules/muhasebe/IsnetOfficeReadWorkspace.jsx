import {useEffect,useRef,useState,useId} from "react";
import {createPortal} from "react-dom";
import {apiFetch,apiGet,apiPost,apiPut} from "../../../utils/api";
import {recoveryRequestFor,submitRecoveryIntent} from "../../../utils/isnetRecoveryRequest.js";
import "./isnetOfficeReadWorkspace.css";
import {officeTransferRangeError,officeCanaryScope} from "./isnetOfficeTransferRange.js";
import {submitScopeRequest} from "../../../utils/isnetScopeRequest.js";
import {awaitIsnetXmlRead} from "../../../utils/isnetXmlRead.js";
import OfficeIntakeReceipt,{OfficeXmlReviewReceipt} from "./IsnetOfficeIntakeReceipt.jsx";
const sources=[["INVOICE_IN","Gelen e-Fatura"],["INVOICE_OUT","Giden e-Fatura"],["ARCHIVE_OUT","Giden e-Arşiv"],["DISPATCH_IN","Gelen e-İrsaliye"],["DISPATCH_OUT","Giden e-İrsaliye"]];
const day=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const weekStart=()=>new Date(Date.parse(day()+"T00:00:00Z")-6*86400000).toISOString().slice(0,10);
const showTime=value=>value?new Date(value).toLocaleString("tr-TR",{timeZone:"Europe/Istanbul"}):"Henüz yok";
const xmlStages={SCOPE_CANDIDATE:"Arşiv adayı",DRIVE_ORIGINAL:"Drive özgünü",ERP_STAGING:"ERP özgünü ve bütünlük"};
const xmlCodes={
 ISNET_XML_UNSUPPORTED_SOURCE:"Belirlenen kaynak XML dosya biçimiyle uyumlu değil.",
 ISNET_XML_STAGING_UNAVAILABLE:"ERP’de kayıtlı özgün XML okunamadı.",
 ISNET_XML_BYTES_MISMATCH:"İki kaynağın dosya içeriği veya boyutu eşleşmiyor.",
 ISNET_XML_READ_TIMEOUT:"Bu adım zamanında tamamlanamadı.",
 ISNET_XML_READ_UNAVAILABLE:"Kaynak okuma tamamlanamadı.",
 ISNET_XML_PROOF_CHANGED:"Tarama veya kaynak değişti; yeniden doğrulama gerekiyor.",
};
const xmlStatusMessages={
 ISNET_XML_RECEIPT_DELAYED:"Başlangıç yanıtı gecikti; kayıt okunuyor.",
 ISNET_XML_STATUS_TIMEOUT:"Durum okuması gecikti; yalnız durum okunmaya devam ediyor.",
 ISNET_XML_STATUS_NOT_AVAILABLE:"Durum ekranı geçici olarak erişilemiyor; belgeye dokunulmadı.",
 ISNET_XML_STATUS_UNAVAILABLE:"Durum geçici olarak okunamadı.",
 ISNET_XML_STATUS_AUTH_REQUIRED:"Yetkili oturum doğrulanamadı; yeniden giriş gerekiyor.",
 ISNET_XML_RECEIPT_UNCONFIRMED:"İsteğin kaydı henüz doğrulanmadı. Yeniden göndermeden durumu okuyabilirsin.",
 ISNET_XML_STATUS_PENDING:"Kayıt bulundu. Sonuç henüz kesinleşmedi; yalnız durum okunabilir.",
 ISNET_XML_START_REJECTED:"Doğrulama isteği kabul edilmedi.",
 ISNET_XML_STATUS_REJECTED:"Doğrulama durumu okunamadı.",
 ISNET_ADAPTER_INACTIVE:"Bu firmanın İşNet bağlantısı etkin değil.",
 ISNET_XML_SCOPE_NOT_READY:"Bu arşiv taraması XML doğrulamasına hazır değil.",
 ISNET_XML_INPUT_INVALID:"Doğrulama isteğinin kapsamı geçersiz.",
 ISNET_XML_READ_BUSY:"Başka bir XML doğrulaması sürüyor.",
};
const indexConflictReasons={
 MULTIPLE_AT_PATH:"Aynı yola birden fazla dizin kaydı bağlı.",
 MULTIPLE_FOR_IDENTITY:"Aynı dosya kimliğine birden fazla dizin kaydı bağlı.",
 PATH_POINTS_TO_OTHER_FILE:"Bu yol dizinde başka bir dosyayı gösteriyor.",
 INDEX_UNAVAILABLE:"Dizin kaydı kullanılabilir durumda değil.",
 INDEX_ASSET_MISMATCH:"Dizindeki dosya varlığı eksik veya uyuşmuyor.",
 INDEX_PATH_OUTSIDE_SCOPE:"Önceki dizin yolu bu e-Belge kökünün dışında.",
 INDEX_PATH_OCCUPIED:"Önceki dizin yolunu başka bir dosya veya klasör kullanıyor.",
 INDEX_FILE_NOT_IN_PROOF:"Dizinde açık görünen dosya kayıtlı Drive taramasında yok.",
};
const pdfEvidenceStatus={
 NOT_SINGLE_PDF:"Bu taramada tek bir kayıp PDF dizin kaydı doğrulanamadı.",
 INDEX_AMBIGUOUS:"Dizin kaydı veya mevcut ilişkiler tekil olarak doğrulanamadı.",
 NO_CANDIDATE:"Kayıtlı e-Belge taramasında uygun aday yok.",
 MULTIPLE_CANDIDATES:"Birden fazla aday bulundu; hiçbir dosya eşleştirilmedi.",
 CANDIDATE_UNSUPPORTED:"Adayın adı veya biçimi doğrulanamadı.",
 INSUFFICIENT:"İki özgün PDF’in içeriği karşılaştırılamadı. Değişiklik yapılamaz.",
 CONTENT_DIFFERS:"İki özgün PDF’in SHA-256 değerleri farklı. Eşleştirme yapılamaz.",
 EXACT_BYTES_ONLY:"İki özgün PDF’in baytları aynı. Bu, eski kaydı kaldırma veya bağlantıyı değiştirme onayı değildir.",
};
const intakeFailureLabels={
 WSDL_FIELD_ORDER_CHANGED:"İşNet servis alan sırası değişmiş; ofis ajanı uyumluluğu kontrol edilmeli.",
 DOCUMENT_READ_FAILED:"İşNet özgün belge okuması başarısız.",
 DOCUMENT_XML_MISSING:"İşNet XML dosyası döndürmedi.",
 UBL_FILE_REQUIRED:"Özgün XML teslim edilmedi.",
 UBL_IDENTITY_INVALID:"XML belge kimliği veya tarihi doğrulanamadı.",
 UBL_KIND_MISMATCH:"XML türü sorgudaki belge türüyle uyuşmuyor.",
 UBL_TENANT_MISMATCH:"XML firma/yön kimliği uyuşmuyor.",
 UBL_TR_REQUIRED_FIELDS_MISSING:"XML belge numarası, tarihi veya kalemleri eksik.",
 INTAKE_XML_REVIEW:"XML kimliği veya kalemleri doğrulanamadı.",
 INTAKE_ORIGINAL_CONFLICT:"Özgün dosyanın bütünlük kontrolü uyuşmadı.",
 INTAKE_EXISTING_REVIEW:"Mevcut belge kimliği inceleme gerektiriyor.",
 INTAKE_PARTIAL_REVIEW:"ERP belge veya kalem bağlantısı yeniden doğrulanmalı.",
 INTAKE_RESULT_UNCERTAIN:"İşlem sonucu kesinleşmedi; kayıt kontrolü gerekli.",
 INTAKE_DOCUMENT_REVIEW:"Alım sırasında sınıflandırılmamış hata; teknik inceleme gerekli.",
 INTAKE_STORAGE_UNAVAILABLE:"Alım kuyruğu depolaması geçici olarak erişilemiyor.",
 INTAKE_STORAGE_FAILED:"Özgün belge güvenli depolama aşamasında kaydedilemedi.",
 INTAKE_ERP_WRITE_FAILED:"ERP kayıt aşaması tamamlanamadı; olası kısmi kayıt doğrulanmalı.",
 COMPANY_IDENTITY_CHANGED:"Firma kimliği değişmiş.",
};
const states={QUEUED:"Sırada",RUNNING:"Devam ediyor",COMPLETE:"Tamamlandı",REVIEW_REQUIRED:"Kontrol gerekli",EXPIRED:"Süre doldu"};
const stageNames={XML_ARCHIVE_INDEX:"XML Drive yazma / hash / indeks",PDF_ARCHIVE_INDEX:"PDF Drive yazma / hash / indeks",VALIDATE_SOURCE:"İşNet orijinal doğrulaması",PDF_SOURCE:"İşNet PDF kaynağı"};
const running=j=>["QUEUED","RUNNING"].includes(j?.state);
const unwrap=(slug,r)=>{const v=r?.ok===true?r.data:r;if(!v||v.mainCompanySlug!==slug||!("job" in v))throw Error("Firma sorgu sonucu doğrulanamadı.");return v.job};
function IntakeApprovalDialog({approval,onCancel,onConfirm}){
 const dialog=useRef(null),cancel=useRef(null),titleId=useId(),descriptionId=useId();
 useEffect(()=>{const el=dialog.current,previous=document.activeElement;if(!el)return;el.showModal();cancel.current?.focus();return()=>{if(el.open)el.close();if(previous?.isConnected)previous.focus()}},[]);
 return createPortal(<dialog ref={dialog} className="io-intake-confirm" aria-labelledby={titleId} aria-describedby={descriptionId} onCancel={e=>{e.preventDefault();onCancel()}}>
 <h3 id={titleId}>ERP belge alımını onayla</h3><p id={descriptionId}>Yalnız aşağıdaki adayların XML/PDF doğrulaması başlatılır. Çelişkiler incelemede kalır. Drive yazımı, muhasebe onayı ve resmî gönderim yok.</p>
 <dl><dt>Firma</dt><dd>{approval.slug}</dd><dt>Dönem</dt><dd>{approval.from} – {approval.to}</dd><dt>Aday sayısı</dt><dd>{approval.entries.length}</dd></dl>
 <div className="io-intake-confirm-list" tabIndex={0} aria-label="Onay kapsamındaki ETTN listesi"><ul>{approval.entries.map(r=><li key={r.source+":"+r.ettn}><strong>{sources.find(x=>x[0]===r.source)?.[1]||r.source}</strong><br/>{r.ettn}</li>)}</ul></div>
 <footer><button ref={cancel} type="button" onClick={onCancel}>Vazgeç</button><button type="button" className="io-primary" onClick={onConfirm}>Onayla ve ERP alımını başlat</button></footer>
 </dialog>,document.body);
}
export default function IsnetOfficeReadWorkspace(props){return <OfficeWorkspace key={props.slug} {...props}/>;}
function OfficeWorkspace({slug,openModule,quick=false,disabled=false,onVerifiedReceipt}){
 const [from,setFrom]=useState(weekStart),[to,setTo]=useState(day),[selected,setSelected]=useState(()=>sources.map(x=>x[0])),[job,setJob]=useState(null),[intake,setIntake]=useState(null),[archive,setArchive]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[loaded,setLoaded]=useState(false),[pollError,setPollError]=useState("");
 const readSelection=useRef(null);
 const trackingKey="kyerp:isnet:manual:"+slug;
 const [tracked,setTracked]=useState(null),trackRef=useRef(null),trackDismissed=useRef(false);
 const updateTrack=(v)=>{trackRef.current=v;setTracked(v);try{if(v?.queryId&&["SENDING","UNKNOWN","WAITING","QUEUED","RUNNING"].includes(v.phase))sessionStorage.setItem(trackingKey,v.queryId);else sessionStorage.removeItem(trackingKey)}catch{/* Browser storage may be unavailable; server readback remains authoritative. */}};
 const trackingBusy=["SENDING","UNKNOWN","WAITING","QUEUED","RUNNING"].includes(tracked?.phase);

 const sourceKey=(quick?sources.map(x=>x[0]):selected).slice().sort().join(","),queryFrom=quick?weekStart():from,queryTo=quick?day():to,filterKey=[slug,queryFrom,queryTo,sourceKey].join("|");
 const life=useRef(null),version=useRef(0),started=useRef(false),autoWaiting=job?.state==="COMPLETE"&&job?.autoArchiveState==="WAITING"&&(job.directIntake?intake?.queryId!==job.id:archive?.queryId!==job.id),active=running(job)||running(intake)||running(archive)||running(archive?.recovery)||autoWaiting||trackingBusy;
 const [automation,setAutomation]=useState(null),[automationBusy,setAutomationBusy]=useState(false),[automationError,setAutomationError]=useState("");
 const automationLock=useRef(false),pendingRecovery=useRef(null),scopeLock=useRef(false),scopeLife=useRef(null);
 useEffect(()=>{const token={live:true};scopeLife.current=token;return()=>{token.live=false}},[]);
 useEffect(()=>{
  let alive=true,loading=false,initialReadDone=false;
  try{const id=sessionStorage.getItem(trackingKey);if(id&&!trackRef.current)updateTrack({queryId:id,phase:"UNKNOWN"});}catch{/* Storage may be unavailable. */}
  const refresh=async()=>{
   if(!alive||loading||started.current||trackDismissed.current||document.visibilityState==="hidden")return;
   let id=trackRef.current?.queryId;
   if(!id){try{id=sessionStorage.getItem(trackingKey)||undefined}catch{/* Browser storage may be unavailable; server readback remains authoritative. */}}
   if(trackRef.current?.phase==="LOCAL_REJECT"||!id&&initialReadDone||["COMPLETE","EXPIRED","NOTHING","REVIEW"].includes(trackRef.current?.phase))return;
   loading=true;const initial=trackRef.current;
   try{
    const raw=await apiGet("/isnet/office/read-job",{mainCompanySlug:slug,manualApproval:"1",...(id?{jobId:id}:{})},{forceFresh:true});
    const v=raw?.ok===true?raw.data:raw;
    if(!alive||trackRef.current!==initial||trackDismissed.current)return;
    if(v?.mainCompanySlug!==slug||!("job" in v)||!("intake" in v)||id&&v.job?.id!==id||v.intake&&v.intake.queryId!==v.job?.id)throw Error("APPROVAL_READBACK_MISMATCH");
    const j=v.job,i=v.intake;initialReadDone=true;
    if(id&&j?.id===id&&v.notStarted===true&&!j.manualApprovedAt&&!j.autoArchive&&!i&&initial?.phase!=="SENDING"){updateTrack(null);return;}
    if(!j?.manualApprovedAt&&!j?.autoArchive){
     if(id&&initial?.phase!=="REJECTED")updateTrack({...initial,queryId:id,phase:"UNKNOWN",detail:"Onay kaydı henüz doğrulanmadı. Otomatik yeniden gönderim yok."});
     return;
    }
    if(!j?.manualApprovedAt&&!id)return;
    const phase=i?.state||j.autoArchiveState||"UNKNOWN";
    updateTrack({queryId:j.id,phase,job:j,intake:i,detail:j.autoArchiveError||i?.error||i?.haltReason||null,http:initial?.http??null});
   }catch(e){if(alive&&trackRef.current===initial&&id&&initial?.phase!=="REJECTED")updateTrack({...initial,queryId:id,phase:initial?.phase||"UNKNOWN",detail:"İş durumu okunamadı: "+(e.code||e.message||"READ_FAILED")})}
   finally{loading=false}
  };
  void refresh();const timer=setInterval(refresh,5000);return()=>{alive=false;clearInterval(timer)};
 },[slug]); // eslint-disable-line react-hooks/exhaustive-deps
 function dismissTracked(){if(trackingBusy)return;trackDismissed.current=true;updateTrack(null)}
 const [technicalOpen,setTechnicalOpen]=useState(false);
 const [scopeProof,setScopeProof]=useState(null),[scopeBusy,setScopeBusy]=useState(false),[scopeError,setScopeError]=useState(""),[scopeKnown,setScopeKnown]=useState(false);
 const [scopePreview,setScopePreview]=useState(null),[groupLimit,setGroupLimit]=useState(100),[repairGroups,setRepairGroups]=useState([]),[undoProgress,setUndoProgress]=useState(null);
 const [repairReceipts,setRepairReceipts]=useState(null),[receiptError,setReceiptError]=useState("");
 const [conflictDetails,setConflictDetails]=useState(null);
 const [pdfEvidence,setPdfEvidence]=useState(null);
 const [retireState,setRetireState]=useState(null),retireLock=useRef(null);
 const [xmlCheck,setXmlCheck]=useState(null);
 const xmlIntent=useRef(null);
 const [xmlTransport,setXmlTransport]=useState(null);
 async function inspectScopeConflict(){
  const proofId=scopeProof?.proofId,token=scopeLife.current;
  if(!proofId||scopeProof.error!=="DRIVE_SCOPE_INDEX_MISMATCH"||!(scopeProof.diff?.conflicts>0)||conflictDetails?.busy)return;
  setConflictDetails({proofId,busy:true});
  try{
   const r=await apiGet("/isnet/office/archive-scope",{mainCompanySlug:slug,conflictProofId:proofId},{forceFresh:true});
   const v=r?.ok===true?r.data:r;
   if(v?.mainCompanySlug!==slug||v.diagnostic?.proofId!==proofId||v.diagnostic.basis!=="STORED_SCOPE_CHECKPOINT"||!Array.isArray(v.diagnostic.items))throw Error("Dizin çakışması doğrulanamadı.");
   if(token?.live)setConflictDetails({proofId,diagnostic:v.diagnostic});
  }catch(e){if(token?.live)setConflictDetails({proofId,error:e.message||"Dizin çakışması okunamadı."})}
 }
 async function inspectPdfEvidence(){
  const proofId=scopeProof?.proofId,token=scopeLife.current;
  if(!proofId||scopeProof.error!=="DRIVE_SCOPE_INDEX_MISMATCH"||scopeBusy||pdfEvidence?.busy)return;
  setPdfEvidence({proofId,busy:true});
  try{
   const r=await apiGet("/isnet/office/archive-scope",{mainCompanySlug:slug,conflictProofId:proofId,pdfEvidence:"1"},{forceFresh:true,timeoutMs:18000});
   const v=r?.ok===true?r.data:r;
   if(v?.mainCompanySlug!==slug||v.pdfEvidence?.proofId!==proofId||v.pdfEvidence.basis!=="SINGLE_PDF_READ_ONLY")throw Error("Özgün PDF kanıtı doğrulanamadı.");
   if(token?.live)setPdfEvidence({proofId,value:v.pdfEvidence});
  }catch(e){if(token?.live)setPdfEvidence({proofId,error:e.message||"Özgün PDF kanıtı okunamadı."})}
 }
 async function retireOldPdfLocation(){
  const proofId=scopeProof?.proofId,token=scopeLife.current;
  if(!proofId||scopeBusy||active||started.current||retireLock.current===proofId||pdfEvidence?.proofId!==proofId||pdfEvidence.value?.oldProvider!=="TRASHED")return;
  retireLock.current=proofId;
  scopeLock.current=true;
  setScopeBusy(true);
  setRetireState({proofId,busy:true});
  let sent=false;
  try{
   const r=await apiGet("/isnet/office/archive-scope",{mainCompanySlug:slug,conflictProofId:proofId,retirePreview:"1"},{forceFresh:true,timeoutMs:24000});
   const v=r?.ok===true?r.data:r;
   if(!token?.live)return;
   if(v?.mainCompanySlug!==slug||v.proofId!==proofId||!v.retirement)throw Error("Eski konumun pasife alınması için gerekli kanıt ve kullanım kontrolleri tamamlanmadı.");
   if(!window.confirm("Yalnız eski, kullanılmayan PDF dizin konumu pasife alınacak. Drive dosyaları, mevcut ERP belgesi ve ilişkiler değişmeyecek. Onaylıyor musun?")){setRetireState(null);return;}
   sent=true;
   const {nonce,digest,expiresAt}=v.retirement;
   const response=await apiPost("/isnet/office/archive-job",{mainCompanySlug:slug,action:"RETIRE_STALE_PDF_LOCATION",proofId,nonce,digest,expiresAt},{timeoutMs:28000});
   const result=response?.ok===true?response.data:response;
   if(result?.state!=="RETIRED"||result.mainCompanySlug!==slug||result.requiresNewScan!==true)throw Error("Sonuç doğrulanamadı.");
   if(token?.live)setRetireState({proofId,done:true});
  }catch(e){if(token?.live)setRetireState({proofId,error:sent?"İşlem sonucu doğrulanmadı. Tekrar göndermeden önce arşivi yeniden doğrula.":e.message||"Ön kontrol okunamadı.",sent})}
  finally{scopeLock.current=false;if(!sent)retireLock.current=null;if(token?.live)setScopeBusy(false)}
 }
 const scopeResponse=r=>{const v=r?.ok===true?r.data:r;if(v?.mainCompanySlug!==slug||!("scope" in v))throw Error("Arşiv durumu doğrulanamadı.");return v.scope};
 async function verifyScope(){
  if(scopeLock.current||busy||running(archive)||running(archive?.recovery)||started.current)return;
  scopeLock.current=true;setScopeBusy(true);setScopeError("");const token=scopeLife.current;
  try{
   const result=await submitScopeRequest({uuid:()=>crypto.randomUUID(),read:async()=>scopeResponse(await apiGet("/isnet/office/archive-scope",{mainCompanySlug:slug},{forceFresh:true})),post:async intent=>scopeResponse(await apiPost("/isnet/office/archive-job",{mainCompanySlug:slug,...intent},{timeoutMs:15000}))});
   if(token?.live){setScopeProof(result.scope);setScopeKnown(result.observed);if(result.uncertain)setScopeError(result.observed?"Yanıt gecikti; mevcut kayıt okundu, yeni tarama açılmadı.":"İstek sonucu kesinleşmedi. Yeni işlemden önce durum yeniden okunacak.")}
  }catch(e){if(token?.live){setScopeKnown(false);setScopeError("Son kayıt okunamadı; yeni tarama başlatılmadı. "+(e.message||""))}}
  finally{scopeLock.current=false;if(token?.live)setScopeBusy(false)}
 }
 async function repairScope(){
  if(scopeLock.current||busy||active||started.current||!scopeProof?.proofId||scopeProof.state!=="REVIEW_REQUIRED")return;
  const d=scopeProof.diff;if(!d||!(d.missingPdf+d.pathDiff>0))return;
  scopeLock.current=true;setScopeBusy(true);setScopeError("");setScopePreview(null);const token=scopeLife.current;
  try{
   const proofId=scopeProof.proofId,base={mainCompanySlug:slug,proofId,previewLimit:groupLimit,expectedMissingPdf:d.missingPdf,expectedPathDiff:d.pathDiff};
   const raw=await apiPost("/isnet/office/archive-job",{...base,action:"PREVIEW_SCOPE_INDEX"},{timeoutMs:25000}),v=raw?.ok===true?raw.data:raw;
   const preview=v?.preview;
   if(v?.mainCompanySlug!==slug||preview?.proofId!==proofId||!Array.isArray(preview.items)||!preview.items.length||preview.items.length>groupLimit||new Set(preview.items.map(x=>x.providerFileId)).size!==preview.items.length||!preview.digest)throw Error("Dizin önizlemesi doğrulanamadı.");
   if(token?.live)setScopePreview({base,preview,approvedIds:preview.items.map(x=>x.providerFileId)});
  }catch(e){if(token?.live)setScopeError(e.message||"Dizin önizlemesi kontrol gerektiriyor.")}
  finally{scopeLock.current=false;if(token?.live)setScopeBusy(false)}
 }
 async function approveScopePreview(){
  if(scopeLock.current||busy||active||started.current||!scopePreview||scopePreview.preview.proofId!==scopeProof?.proofId||scopeProof.state!=="REVIEW_REQUIRED"||scopeProof.repair)return;
  const {base,preview,approvedIds}=scopePreview;if(!approvedIds.length)return;const token=scopeLife.current;scopeLock.current=true;setScopeBusy(true);setScopeError("");setScopePreview(null);
  try{
   const r=await apiPost("/isnet/office/archive-job",{...base,action:"REPAIR_SCOPE_INDEX",previewDigest:preview.digest,approvedIds},{timeoutMs:25000}),result=r?.ok===true?r.data:r;
   if(result?.mainCompanySlug!==slug||!result.scope||result.scope.repair?.state!=="ACTIVE")throw Error("Dizin onayı doğrulanamadı.");
   if(token?.live)setScopeProof(result.scope);
  }catch(e){
   if(token?.live){setScopeKnown(false);setScopeError("Onay sonucu doğrulanamadı. Yeniden göndermeden önce arşiv durumunu okuyun. "+(e.message||""));}
  }finally{scopeLock.current=false;if(token?.live)setScopeBusy(false)}
 }
 async function readRepairReceipts(repairId){
  const r=await apiGet("/isnet/office/archive-scope",{mainCompanySlug:slug,repairReceipts:"1",...(repairId?{repairId}:{})},{forceFresh:true}),v=r?.ok===true?r.data:r;
  if(v?.mainCompanySlug!==slug||!Array.isArray(v.receipts))throw Error("Dizin makbuzları doğrulanamadı.");
  if(Array.isArray(v.groups))setRepairGroups(v.groups);return v.receipts;
 }
 async function showRepairReceipts(repairId){
  if(scopeLock.current)return;const token=scopeLife.current;
  scopeLock.current=true;setScopeBusy(true);setReceiptError("");
  try{const rows=await readRepairReceipts(repairId);if(token?.live)setRepairReceipts(rows)}
  catch(e){if(token?.live)setReceiptError(e.message||"Dizin makbuzları okunamadı.")}
  finally{scopeLock.current=false;if(token?.live)setScopeBusy(false)}
 }
 async function undoRepairReceipt(receipt){
  if(scopeLock.current||busy||active||started.current||!receipt.canUndo||scopeProof?.repair?.state==="ACTIVE")return;
  if(!window.confirm("Bu makbuzun yalnız indeks değişikliği geri alınacak. Drive dosyaları, mevcut ERP kayıtları ve ilişkiler korunacak.\n"+receipt.receiptId+"\n"+receipt.path))return;
  const token=scopeLife.current;scopeLock.current=true;setScopeBusy(true);setReceiptError("");
  try{
   const r=await apiPost("/isnet/office/archive-job",{mainCompanySlug:slug,action:"UNDO_SCOPE_INDEX",receiptId:receipt.receiptId,confirm:true},{timeoutMs:25000}),v=r?.ok===true?r.data:r;
   if(v?.mainCompanySlug!==slug||v.state!=="UNDONE"||v.receiptId!==receipt.receiptId||v.requiresNewScan!==true)throw Error("Geri alma makbuzu doğrulanamadı.");
   const rows=await readRepairReceipts();
   if(!rows.some(x=>x.receiptId===receipt.receiptId&&x.state==="UNDONE"))throw Error("Geri alma kaydı geri okunamadı.");
   const scope=scopeResponse(await apiGet("/isnet/office/archive-scope",{mainCompanySlug:slug},{forceFresh:true}));
   if(token?.live){setRepairReceipts(rows);setScopeProof(scope);setScopeKnown(true);setScopePreview(null)}
  }catch(e){if(token?.live){setScopeKnown(false);setReceiptError("Geri alma sonucu doğrulanamadı. Önce makbuzları yeniden okuyun. "+(e.message||""));}}
  finally{scopeLock.current=false;if(token?.live)setScopeBusy(false)}
 }
 async function undoRepairGroup(group){
  if(scopeLock.current||busy||active||started.current||scopeProof?.repair?.state==="ACTIVE"||!group.applied)return;
  if(!window.confirm("Bu grubun "+group.applied+" indeks işlemi sırayla geri alınacak. ERP kayıtları ve orijinaller korunur. Hata olursa kalan işlemler durur. Devam edilsin mi?"))return;
  const token=scopeLife.current;scopeLock.current=true;setScopeBusy(true);setReceiptError("");setUndoProgress({done:0,total:group.applied});
  let done=0;
  try{
   const rows=await readRepairReceipts(group.repairId),applied=rows.filter(r=>r.state==="APPLIED");
   if(rows.length!==group.total||applied.length!==group.applied||applied.some(r=>!r.canUndo||r.repairId!==group.repairId))throw Error("Grup makbuzları değişti. Yeniden okuyun.");
   for(const receipt of applied){
    if(!token?.live)throw Error("Ekran kapsamı değişti.");
    const raw=await apiPost("/isnet/office/archive-job",{mainCompanySlug:slug,action:"UNDO_SCOPE_INDEX",receiptId:receipt.receiptId,confirm:true},{timeoutMs:25000}),v=raw?.ok===true?raw.data:raw;
    if(v?.mainCompanySlug!==slug||v.state!=="UNDONE"||v.receiptId!==receipt.receiptId||v.requiresNewScan!==true)throw Error("Geri alma makbuzu doğrulanamadı.");
    done++;if(token?.live)setUndoProgress({done,total:applied.length});
   }
   const result=await readRepairReceipts(group.repairId);
   if(result.length!==rows.length||result.some(r=>r.state!=="UNDONE"))throw Error("Grup geri alma makbuzları doğrulanamadı.");
   const scope=scopeResponse(await apiGet("/isnet/office/archive-scope",{mainCompanySlug:slug},{forceFresh:true}));
   if(token?.live){setRepairReceipts(result);setScopeProof(scope);setScopeKnown(true);setScopePreview(null)}
  }catch(e){if(token?.live){setScopeKnown(false);setReceiptError(done+" işlem doğrulandı. Kalan işlemler durdu; tekrar göndermeden önce makbuzları okuyun. "+(e.message||""));}}
  finally{scopeLock.current=false;if(token?.live)setScopeBusy(false)}
 }
 async function checkScopeXml(link){
  if(scopeLock.current||locked||uncertain||!scopeProof?.proofId)return;
  const proofId=scopeProof.proofId;
  if(link&&(xmlCheck?.state!=="VERIFIED"||xmlCheck.proofId!==proofId))return;
  scopeLock.current=true;setScopeBusy(true);setScopeError("");const token=scopeLife.current;
  const unpack=r=>{const v=r?.ok===true?r.data:r;
   if(v?.mainCompanySlug!==slug||!Object.hasOwn(v,"xml"))throw Error("XML doğrulama sonucu okunamadı.");
   return v.xml;
  };
  try{
   if(link){
    const v=unpack(await apiPost("/isnet/office/archive-job",{mainCompanySlug:slug,action:"LINK_SCOPE_XML",proofId,confirmDigest:xmlCheck.proofDigest},{timeoutMs:30000}));
    if(v?.state!=="LINKED")throw Error("XML bağlantı sonucu okunamadı.");
    if(token?.live)setXmlCheck({...v,proofId});
   }else{
    const prior=xmlIntent.current,resume=prior?.proofId===proofId&&!prior.done;
    const requestId=resume?prior.requestId:crypto.randomUUID();
    xmlIntent.current={proofId,requestId,done:false};
    if(!resume)setXmlCheck(null);
    setXmlTransport({proofId,code:resume?"ISNET_XML_STATUS_PENDING":"AWAITING_RECEIPT"});
    const outcome=await awaitIsnetXmlRead({
      knownJob:resume&&xmlCheck?.proofId===proofId&&xmlCheck?.id?xmlCheck:null,
      start:resume?null:async()=>unpack(await apiPost("/isnet/office/archive-job",{mainCompanySlug:slug,action:"VERIFY_SCOPE_XML",proofId,requestId},{timeoutMs:8000})),
      read:async()=>unpack(await apiGet("/isnet/office/archive-xml-proof",{mainCompanySlug:slug,proofId},{forceFresh:true,timeoutMs:4000})),
      alive:()=>Boolean(token?.live),delay:()=>new Promise(resolve=>setTimeout(resolve,1500)),
      onProgress:q=>{if(token?.live&&q?.proofId===proofId)setXmlCheck({...q,...q.result})},
      onTransport:status=>{if(token?.live)setXmlTransport(status?{...status,proofId}:null)},
    });
    if(token?.live&&outcome){
     const result=outcome.job;
     const done=result?.state==="VERIFIED"||result?.state==="REVIEW_REQUIRED";
     xmlIntent.current={proofId,requestId:result?.id||requestId,done};
    }
   }
  }catch(e){if(token?.live){if(!link)setXmlTransport({proofId,code:"ISNET_XML_STATUS_UNAVAILABLE"});else setScopeError(e.message||"XML bağlantı sonucu okunamadı.")}}
  finally{scopeLock.current=false;if(token?.live)setScopeBusy(false)}
 }
 const [startDateDraft,setStartDateDraft]=useState("");
 useEffect(()=>{setStartDateDraft(automation?.startDate||"")},[automation?.startDate,slug]);
 const policy=automation?.policy;
 const directSchedule=policy?.directWeekdaysOnly===false&&Number.isFinite(policy?.directIntervalMinutes)&&policy.directIntervalMinutes>0&&Array.isArray(policy.directSources)&&policy.directSources.includes("INVOICE_IN")&&policy.directSources.includes("DISPATCH_IN");
 const scheduleLabel=directSchedule?("7/24 · işler arasında en az "+policy.directIntervalMinutes+" dk · gelen fatura/irsaliye ideal tur "+(policy.directIdealMaxSourceGapMinutes?.INVOICE_IN??"?")+"/"+(policy.directIdealMaxSourceGapMinutes?.DISPATCH_IN??"?")+" dk · gidenler "+(policy.directIdealMaxSourceGapMinutes?.INVOICE_OUT??"?")+"/"+(policy.directIdealMaxSourceGapMinutes?.DISPATCH_OUT??"?")+"/"+(policy.directIdealMaxSourceGapMinutes?.ARCHIVE_OUT??"?")+" dk · işlem ve bekleme süresi ayrıca eklenir; sağlayıcı kapasitesi doğrulanmadı"):policy?.intervalMinutes===20&&policy?.weekdaysOnly===true?"Hafta içi 20 dakikada bir": "Sunucu çalışma aralığı henüz doğrulanmadı";
 const readAutomation=r=>{const v=r?.ok===true?r.data:r;if(v?.mainCompanySlug!==slug||typeof v.automation?.enabled!=="boolean"||typeof v.automation?.autoArchive!=="boolean")throw Error("Otomasyon ayarı doğrulanamadı.");return v.automation};
 useEffect(()=>{if(quick)return;let live=true;apiGet("/isnet/office/automation",{mainCompanySlug:slug},{forceFresh:true}).then(readAutomation).then(v=>{if(live)setAutomation(v)}).catch(()=>{if(live)setAutomationError("Otomasyon ayarı okunamadı.")});return()=>{live=false}},[slug,quick]); // eslint-disable-line react-hooks/exhaustive-deps
 async function changeAutomation(mode,saveDate=false){if(!automation||automationLock.current)return;const next={enabled:mode!=="off",autoArchive:mode==="archive",...(saveDate?{startDate:startDateDraft}:automation.startDate?{startDate:automation.startDate}:{})};if(saveDate&&(!startDateDraft||startDateDraft>day())){setAutomationError("Geçerli bir başlangıç tarihi seçin.");return;}if(next.autoArchive&&!window.confirm("Bu firma için sunucunun doğruladığı çalışma aralığında İşNet sorgusu ve doğrudan ERP belge alımı otomatik çalışacak. Drive arşivi ayrı işlenir. Muhasebe onayı ve resmî gönderim ayrı kalır. Etkinleştirilsin mi?"))return;automationLock.current=true;setAutomationBusy(true);setAutomationError("");try{const saved=readAutomation(await apiPut("/isnet/office/automation",{mainCompanySlug:slug,...next}));const actual=readAutomation(await apiGet("/isnet/office/automation",{mainCompanySlug:slug},{forceFresh:true}));if(saved.enabled!==next.enabled||saved.autoArchive!==next.autoArchive||actual.enabled!==next.enabled||actual.autoArchive!==next.autoArchive||(next.startDate&&(saved.startDate!==next.startDate||actual.startDate!==next.startDate)))throw Error("Otomasyon ayarı geri okunamadı.");setAutomation(actual)}catch(e){setAutomationError(e.message||"Otomasyon ayarı doğrulanamadı.")}finally{automationLock.current=false;setAutomationBusy(false)}}
 const rangeError=automation?.startDate&&from<automation.startDate?"Entegrasyon başlangıç tarihinden önce sorgu yapılamaz.":officeTransferRangeError(from,to);
 const usedQuery=Boolean(job&&archive&&archive.queryId===job.id);
 const filtersMatch=Boolean(job&&job.from===from&&job.to===to&&job.counts.length===selected.length&&job.counts.every(c=>selected.includes(c.source)));
 const uncertain=archive?.state==="REVIEW_REQUIRED"&&archive?.error==="ARCHIVE_RESULT_UNCERTAIN";
 const resumeRequired=archive?.error==="ARCHIVE_RECONCILED_MANUAL_RESUME";
 const currentArchive=Boolean(archive&&(running(archive)||usedQuery||uncertain||archive.recovery));
 useEffect(()=>{
  const token={live:true};life.current=token;let loading=false;
  const load=async()=>{
   if(loading||started.current||document.visibilityState==="hidden")return;loading=true;const epoch=version.current;
   try{
    const [r,a,s,i]=await Promise.allSettled([!sourceKey?Promise.resolve({ok:true,data:{mainCompanySlug:slug,job:null}}):apiGet("/isnet/office/read-job",{mainCompanySlug:slug,...(readSelection.current?.filterKey===filterKey?{jobId:readSelection.current.id}:{from:queryFrom,to:queryTo,sources:sourceKey})},{forceFresh:true}),apiGet("/isnet/office/archive-job",{mainCompanySlug:slug},{forceFresh:true}),quick?Promise.resolve(null):apiGet("/isnet/office/archive-scope",{mainCompanySlug:slug},{forceFresh:true}),apiGet("/isnet/office/intake-job",{mainCompanySlug:slug},{forceFresh:true})]);
    if(!token.live||epoch!==version.current)return;
    const errors=[];let jobOk=false,scopeOk=false;
    if(r.status==="fulfilled"){try{setJob(unwrap(slug,r.value));jobOk=true}catch{errors.push("Belge sorgusu")}}else errors.push("Belge sorgusu");
    if(a.status==="fulfilled"){try{setArchive(unwrap(slug,a.value));}catch{errors.push("Arşiv işi")}}else errors.push("Arşiv işi");
    if(!quick){if(s.status==="fulfilled"){try{const v=scopeResponse(s.value);scopeOk=true;if(!scopeLock.current)setScopeProof(v)}catch{errors.push("Drive taraması")}}else errors.push("Drive taraması");}
    let intakeOk=false;if(i.status==="fulfilled"){try{setIntake(unwrap(slug,i.value));intakeOk=true}catch{errors.push("ERP aktarımı")}}else errors.push("ERP aktarımı");
    setLoaded(jobOk&&intakeOk);setScopeKnown(scopeOk);setPollError(errors.length?errors.join(", ")+" durumu geçici olarak okunamadı.":"");
   }finally{loading=false}
  };void load();const t=setInterval(load,active||scopeProof?.state==="SCANNING"||scopeProof?.repair?.state==="ACTIVE"?5000:15000);return()=>{token.live=false;clearInterval(t)}
 },[slug,active,quick,filterKey,scopeProof?.state,scopeProof?.repair?.state]); // eslint-disable-line react-hooks/exhaustive-deps
 async function start(mode){if(disabled||!loaded||active||started.current||(scopeLock.current&&(mode==="archive"||mode==="reconcile")))return;if(uncertain&&mode==="archive")return;if(mode==="reconcile"&&!uncertain)return;const canary=mode==="canary-invoice"||mode==="canary-dispatch";const readOnly=mode==="query",read=readOnly||mode==="read"||canary;if(read&&(!selected.length||rangeError))return;let canaryRequest;try{if(canary)canaryRequest=officeCanaryScope({from:quick?weekStart():from,to:quick?day():to,selected:quick?sources.map(x=>x[0]):selected,source:mode==="canary-invoice"?"INVOICE_IN":"DISPATCH_IN",startDate:automation?.startDate})}catch(e){setError(e.message);return;}if(canary&&!window.confirm(canaryRequest.from+" – "+canaryRequest.to+" aralığındaki gelen "+(mode==="canary-invoice"?"faturalardan":"irsaliyelerden")+" yalnız bir aktarım adayı ERP’ye alınacak. XML/PDF doğrulanacak; muhasebe onayı ve resmî gönderim yapılmaz. Devam edilsin mi?"))return;if(mode==="read"&&intake?.autoPaused&&!window.confirm("Önceki aktarım ortak hata nedeniyle durdu. Yeni sorguyla kontrollü yeniden deneme başlatılsın mı?"))return;if(mode==="archive"&&(!scopeKnown||scopeProof?.state!=="READY"||scopeProof?.pendingFolders!==0||scopeProof?.unlinkedXml!==0))return;if(mode==="archive"&&(job?.resumeRequiresFreshManifest||!filtersMatch||usedQuery||!job||job.state!=="COMPLETE"||!job.counts.some(c=>c.missing>0||c.repairPdf>0)))return;if(mode==="reconcile"&&!window.confirm("Yalnız kilitli belge kontrol edilecek. Mevcut XML ve ERP kaydı değişmeyecek; varsa yalnız eksik PDF tamamlanacak. Devam edilsin mi?"))return;if(mode==="archive"&&!window.confirm("Seçili sorgunun eksik orijinalleri Drive arşivine aktarılacak. Devam edilsin mi?"))return;started.current=true;version.current++;const token=life.current;setBusy(true);setError("");try{const path=read?"/isnet/office/read-job":"/isnet/office/archive-job",body=read?{mainCompanySlug:slug,from,to,sources:selected,autoArchive:!readOnly,...(quick?{from:weekStart(),to:day(),sources:sources.map(x=>x[0])}:{}),...(canaryRequest||{})}:mode==="reconcile"?{mainCompanySlug:slug,action:"RECONCILE",jobId:archive.id}:{mainCompanySlug:slug,queryId:job.id};if(mode==="reconcile"){
 const intent=recoveryRequestFor(archive,pendingRecovery.current,()=>crypto.randomUUID());pendingRecovery.current=intent;
 console.info("ISNET_RECOVERY_QUEUE",{phase:"BROWSER_SEND",requestId:intent.requestId});
 const result=await submitRecoveryIntent({intent,post:async input=>unwrap(slug,await apiPost(path,{mainCompanySlug:slug,...input},{timeoutMs:15000})),read:async()=>unwrap(slug,await apiFetch(path,{params:{mainCompanySlug:slug},timeoutMs:5000}))});
 if(token?.live){if(result.job){setArchive(result.job);setLoaded(true)}else setLoaded(false);if(result.observed){pendingRecovery.current=null;setError("");console.info("ISNET_RECOVERY_QUEUE",{phase:"BROWSER_CONFIRMED",requestId:intent.requestId})}else{setError("Mutabakat yanıtı kesinleşmedi. İş durumu yeniden okunduysa aynı isteği tekrar gönderebilirsiniz; yeni iş oluşturulmaz. İstek: "+intent.requestId);console.info("ISNET_RECOVERY_QUEUE",{phase:"BROWSER_UNCERTAIN",requestId:intent.requestId})}}
 }else{const r=await apiPost(path,body,{timeoutMs:15000});if(token?.live){if(read){const next=unwrap(slug,r);readSelection.current=next&&canary?{filterKey,id:next.id}:null;setJob(next)}else setArchive(unwrap(slug,r))}}}catch(e){if(token?.live){setLoaded(false);setError(e.message||"İşlem başlatılamadı. Sonucu yeniden okuyun.")}}finally{started.current=false;if(token?.live)setBusy(false)}}
 const complete=job?.state==="COMPLETE",totals=complete?job.counts.reduce((v,c)=>({provider:v.provider+c.read,matched:v.matched+c.matched,unmatched:v.unmatched+c.missing,repair:v.repair+(c.repairPdf||0)}),{provider:0,matched:0,unmatched:0,repair:0}):null;
 const missing=totals?totals.unmatched+totals.repair:0;
 const locked=busy||active||scopeBusy;
 const setPeriod=(mode)=>{const today=day();const yesterday=new Date(today+"T12:00:00Z");yesterday.setUTCDate(yesterday.getUTCDate()-1);const d=mode==="yesterday"?yesterday.toISOString().slice(0,10):today;setFrom(mode==="week"?weekStart():mode==="month"?d.slice(0,8)+"01":d);setTo(d);};
 const scanning=scopeKnown&&scopeProof?.state==="SCANNING",repairing=scopeKnown&&scopeProof?.repair?.state==="ACTIVE"&&!scopeProof.repair.expired;
 const ready=scopeKnown&&scopeProof?.state==="READY"&&scopeProof?.pendingFolders===0&&scopeProof?.unlinkedXml===0;
 const invalid=Boolean(rangeError)||selected.length===0;
 // The normal ERP intake does not require scope readiness or the old archive.
 const scopeStatus=scanning?"Arşiv taraması sürüyor":repairing?"Arşiv dizini düzenleniyor":!scopeKnown?"Arşiv durumu okunamadı":ready?"Arşiv hazır":"Arşiv kontrolü gerekli";
 const [difference,setDifference]=useState(null),[differenceBusy,setDifferenceBusy]=useState(false),[differenceError,setDifferenceError]=useState("");
 const differenceEpoch=useRef(0);
 useEffect(()=>{differenceEpoch.current++;setDifference(null);setDifferenceError("");setDifferenceBusy(false)},[slug,job?.id]);
 const reportMatches=Boolean(job&&job.state==="COMPLETE"&&(quick?job.from===weekStart()&&job.to===day()&&job.counts.length===sources.length:filtersMatch)&&Date.now()-job.updatedAt<=30*60*1000);
 async function openDifference(){
  if(differenceBusy||!job||job.state!=="COMPLETE")return;const epoch=++differenceEpoch.current;
  setDifferenceBusy(true);setDifferenceError("");
  try{const raw=await apiGet("/isnet/office/read-job",{mainCompanySlug:slug,jobId:job.id,difference:"1"},{forceFresh:true});const result=raw?.data?.data??raw?.data??raw;if(epoch!==differenceEpoch.current)return;
   if(result?.mainCompanySlug!==slug||result?.difference?.jobId!==job.id||result.difference.readOnly!==true)throw Error("Doğrulanmış fark manifesti bulunamadı.");
   setDifference(result.difference)
  }catch(e){if(epoch===differenceEpoch.current){setDifference(null);setDifferenceError(e.message||"Fark dökümü okunamadı.")}}finally{if(epoch===differenceEpoch.current)setDifferenceBusy(false)}
 }
 async function continueTail(){
  if(disabled||!loaded||busy||active||started.current||!intake?.canContinueTail)return;
  if(!window.confirm("Kısmi kayıt incelemede kalacak. Aynı makbuzda yalnız denenmemiş "+intake.remaining+" belgeye devam edilsin mi?"))return;
  const token=life.current;started.current=true;version.current++;setBusy(true);setError("");
  try{
   const r=await apiPost("/isnet/office/read-job",{mainCompanySlug:slug,action:"CONTINUE_INTAKE_TAIL",jobId:intake.id,cursor:intake.processed,confirm:true},{timeoutMs:15000});
   if(token?.live)setIntake(unwrap(slug,r));
  }catch{if(token?.live){setLoaded(false);setError("Devam durumu doğrulanamadı. Makbuzu yenileyin.")}}
  finally{started.current=false;if(token?.live)setBusy(false)}
 }
 const [intakeApproval,setIntakeApproval]=useState(null),intakeApprovalRef=useRef(null);
 function closeIntakeApproval(){intakeApprovalRef.current=null;setIntakeApproval(null)}
 function approvalCurrent(a){
  // The dialog is an immutable user-reviewed scope. An unrelated read poll
  // must not cancel it; the server revalidates the exact ID and fingerprint.
  return Boolean(a&&!disabled&&!started.current&&!scopeLock.current&&!trackingBusy&&a.slug===slug&&a.filterKey===filterKey&&
   Date.now()>=a.manifestUpdatedAt&&Date.now()-a.manifestUpdatedAt<=30*60*1000);
 }
 function approveDifference(selection){
  if(intakeApprovalRef.current||disabled||!loaded||!reportMatches||!difference?.fresh||difference.jobId!==job?.id||job.autoArchive||!difference.counts.candidates||busy||active||started.current||scopeLock.current)return;
  const candidates=difference.rows.filter(r=>r.candidate);
  const entries=selection?candidates.filter(r=>r.source===selection.source&&r.ettn===selection.ettn&&r.state==="MISSING"):candidates;
  if(candidates.length!==difference.counts.candidates||!entries.length||entries.length>500||(selection&&entries.length!==1)||new Set(entries.map(r=>r.ettn)).size!==entries.length||!difference.fingerprint)return;
  const a={slug,filterKey,jobId:job.id,fingerprint:difference.fingerprint,epoch:differenceEpoch.current,manifestUpdatedAt:difference.manifestUpdatedAt,from:difference.from,to:difference.to,entries:entries.map(r=>({source:r.source,ettn:r.ettn})),selection:selection?{source:selection.source,ettn:selection.ettn}:undefined};
  readSelection.current={filterKey,id:a.jobId};version.current++;intakeApprovalRef.current=a;setIntakeApproval(a);
 }
 async function confirmIntakeApproval(){
  const a=intakeApprovalRef.current;if(!a)return;
  if(!approvalCurrent(a)){closeIntakeApproval();updateTrack({queryId:a.jobId,phase:"LOCAL_REJECT",detail:"Onay isteği gönderilmedi: kapsam, yetki veya manifest süresi değişti."});return}
  started.current=true;closeIntakeApproval();version.current++;setBusy(true);setDifferenceError("");
  trackDismissed.current=false;readSelection.current={filterKey:a.filterKey,id:a.jobId};
  updateTrack({queryId:a.jobId,phase:"SENDING",detail:"Onay isteği gönderiliyor."});
  try{
   const response=await apiPost("/isnet/office/read-job",{mainCompanySlug:a.slug,action:a.selection?"APPROVE_SINGLE_DIFFERENCE":"APPROVE_DIFFERENCE",jobId:a.jobId,fingerprint:a.fingerprint,confirm:true,...(a.selection?{selection:a.selection}:{})},{timeoutMs:15000});
   if(!scopeLife.current?.live)return;
   const accepted=unwrap(a.slug,response);
   if(!accepted||accepted.id!==a.jobId||accepted.autoArchive!==true||accepted.directIntake!==true)throw Error("APPROVAL_READBACK_MISMATCH");
   updateTrack({queryId:a.jobId,phase:accepted.autoArchiveState||"WAITING",job:accepted,http:response?.data?.approvalHttpStatus===202?202:null});
   setJob(accepted);setDifference(null);
  }catch(e){
   if(scopeLife.current?.live){
    const status=Number(e.status||0),rejected=status>=400&&status<500;
    updateTrack({queryId:a.jobId,phase:rejected?"REJECTED":"UNKNOWN",http:status||null,detail:(e.code||e.message||"APPROVAL_UNKNOWN")});
    setDifference(null);setLoaded(false);
   }
  }finally{started.current=false;if(scopeLife.current?.live)setBusy(false)}
 }
 const trackedLabel=tracked&&({SENDING:"Onay gönderiliyor",LOCAL_REJECT:"Onay gönderilmedi",REJECTED:"Onay reddedildi",UNKNOWN:"Onay sonucu belirsiz — salt okunur kontrol",WAITING:"Onay kaydedildi — ofis ajanı bekleniyor",QUEUED:"ERP işi sırada",RUNNING:"XML/PDF doğrulama ve ERP kaydı sürüyor",COMPLETE:"ERP alımı tamamlandı",REVIEW:"Onay incelemede",REVIEW_REQUIRED:"ERP alımı incelemede",NOTHING:"Yeni belge gerekmiyor",EXPIRED:"İş süresi doldu"})[tracked.phase];
 const trackedPanel=tracked&&<section className="io-alert" aria-label="İşNet onay takip kaydı" role="status" aria-live="polite">
  <strong>{trackedLabel||tracked.phase}</strong>
  <p style={{overflowWrap:"anywhere"}}>Sorgu işi: {tracked.queryId}{tracked.http?" · HTTP "+tracked.http:""}</p>
  {tracked.job&&<p>{tracked.job.from} – {tracked.job.to} · Onaylanan aday: {tracked.job.approvedCount??"—"}</p>}
  {tracked.detail&&<p role="alert">{tracked.detail}</p>}
  {tracked.intake&&<><p style={{overflowWrap:"anywhere"}}>ERP aktarım makbuzu: {tracked.intake.id}</p>{running(tracked.intake)&&<><progress aria-label="Onaylanan ERP işi" max={Math.max(1,tracked.intake.total)} value={tracked.intake.processed}/><p>{tracked.intake.processed} / {tracked.intake.total} · {tracked.intake.claimPending?"ERP kayıt ve orijinal doğrulama aşaması":"Ofis ajanı belge okuma aşaması"}</p></>}<OfficeIntakeReceipt intake={tracked.intake}/></>}
  {!trackingBusy&&<button type="button" onClick={dismissTracked}>Takibi kapat</button>}
 </section>;
 const intakeApprovalDialog=intakeApproval&&<IntakeApprovalDialog approval={intakeApproval} onCancel={closeIntakeApproval} onConfirm={()=>void confirmIntakeApproval()}/>;
 const nextAction=busy||active||differenceBusy?{label:"İşlem devam ediyor",disabled:true}:!loaded?{label:"Belge bağlantısı okunuyor",disabled:true}:intake?.autoPaused?{label:"Tek Fatura ile Test",run:()=>start("canary-invoice"),disabled:invalid}:reportMatches?difference?.jobId===job.id&&difference?.fresh?job.autoArchive?{label:"Yeni fark sorgusu",run:()=>start("query"),disabled:invalid}:{label:difference.counts.candidates?"Doğrulanacak eksikleri ERP'ye al":"Fark dökümü hazır",run:()=>approveDifference(),disabled:!difference.counts.candidates||invalid}:{label:"Eşitleme farkını göster",run:openDifference,disabled:invalid}:{label:"Belgeleri eşitle · önce sorgula",run:()=>start("query"),disabled:invalid};
 const differenceControl=<section className="io-alert">{intakeApprovalDialog}{trackedPanel}<button type="button" disabled={differenceBusy||busy||active||job?.state!=="COMPLETE"} onClick={()=>void openDifference()}>Salt okunur eşitleme farkı</button>{differenceError&&<small role="alert">{differenceError}</small>}{difference&&<details open><summary>{difference.from} – {difference.to} · Eşleşen {difference.counts.matched} · Eksik {difference.counts.missing} · Çelişkili {difference.counts.conflict} · Alım adayı {difference.counts.candidates} · İnceleme {difference.counts.quarantined} · Yalnız ERP {difference.counts.erpOnly}</summary><p>Mevcut yetkili sorgu manifesti. Sağlayıcının tekil tarihi ve orijinal dosya baytları bu listede doğrulanmaz. Eksik tarih tahmin edilmez.</p><div className="ebo-table-scroll"><table className="ebo-draft-table"><thead><tr><th>ETTN</th><th>Yön / tür</th><th>ERP tarihi</th><th>Durum</th><th>XML/PDF indeks</th><th>İşlem</th></tr></thead><tbody>{difference.rows.map((r,i)=><tr key={r.source+":"+r.ettn+":"+i}><td>{r.ettn}</td><td>{r.direction} / {r.kind}</td><td>{r.erpDate||"Doğrulanmadı"}</td><td>{r.state}{r.quarantined?" · XML inceleme":r.candidate?" · Alım adayı":""}</td><td>{r.xml} / {r.pdf}</td><td>{r.candidate&&r.state==="MISSING"&&<button type="button" disabled={!reportMatches||!difference.fresh||job?.autoArchive||busy||active||disabled} onClick={()=>void approveDifference({source:r.source,ettn:r.ettn})}>Yalnız bu ETTN</button>}</td></tr>)}</tbody></table></div>{difference.erpOnly?.length>0&&<details><summary>Yalnız ERP (aktarılmaz veya silinmez)</summary>{difference.erpOnly.map((r,i)=><p key={r.source+":"+r.ettn+":"+i}>{r.ettn||"ETTN doğrulanmadı"} · {r.direction} / {r.kind} · {r.erpDate} · {r.xml} / {r.pdf}</p>)}</details>}</details>}{intake?.heldXmlReviews?.length>0&&<details><summary>Önceki XML incelemeleri</summary>{intake.heldXmlReviews.map((r,i)=><p key={r.ettn+":"+i}>{r.source} · {r.ettn} · {r.reasons.join(", ")||r.code}</p>)}</details>}{intake?.documentReviews?.length>0&&<details><summary>Belge bazlı inceleme</summary>{intake.documentReviews.map((r,i)=><p key={r.ettn+":"+i}>{r.source} · {r.ettn} · {r.code} · {r.reasons.join(", ")||"Alt neden kaydedilmedi"}</p>)}</details>}</section>;

 const intakeFailures=Object.entries(intake?.failureCodes||{}).filter(([code,n])=>/^[A-Z][A-Z0-9_]{1,79}$/.test(code)&&Number.isSafeInteger(n)&&n>0).sort((a,b)=>b[1]-a[1]);
 const allFailed=Boolean(intake?.state==="REVIEW_REQUIRED"&&intake.total>0&&intake.failed===intake.total&&intake.registered===0&&intake.existing===0);
 const priorIntake=Boolean(intake&&(tracked?intake.queryId!==tracked.queryId:job&&intake.queryId!==job.id)&&!running(intake));
 const dailyStatus=trackedLabel|| (running(intake)?"Belgeler ERP’ye alınıyor":running(job)?"İşNet belgeleri okunuyor":autoWaiting?"ERP aktarım sırası hazırlanıyor":running(archive)?"Önceki arşiv işlemi tamamlanıyor":!loaded?"Belge bağlantısı okunuyor":priorIntake&&complete?"Son sorgu tamamlandı":allFailed?"ERP aktarımı başarısız — hiçbir belge doğrulanmadı":intake?.autoPaused?"ERP aktarımı durduruldu — ortak hata veya belirsiz kayıt":intake?.state==="REVIEW_REQUIRED"?"ERP aktarımı: bazı belgeler kontrol bekliyor":intake?.state==="COMPLETE"?"ERP aktarımı tamamlandı":complete&&missing>0?"Eksik belgeler bulundu":complete?"Sorgu tamamlandı":"Aktarım başlatılabilir");
 const receiptRef=useRef(undefined);
 const receiptKey=loaded&&job?.state==="COMPLETE"&&job?.directIntake
  ?job.autoArchiveState==="NOTHING"?job.id+":NOTHING"
   :intake?.queryId===job.id&&["COMPLETE","REVIEW_REQUIRED","EXPIRED"].includes(intake.state)?intake.id+":"+intake.state+":"+intake.processed:null
  :null;
 useEffect(()=>{
  if(!quick||!loaded)return;
  const previous=receiptRef.current;receiptRef.current=receiptKey;
  if(previous!==undefined&&receiptKey&&previous!==receiptKey)onVerifiedReceipt?.();
 },[quick,loaded,receiptKey,onVerifiedReceipt]);
 if(quick)return <div className="io-quick" aria-label="İşNet doğrudan belge güncellemesi">
  <button type="button" className="eb-primary" title="İşNet: son 7 gün, tüm belge türleri. Muhasebe onayı ve resmî gönderim ayrı." disabled={disabled||nextAction.disabled===true} onClick={nextAction.run}>{busy||active?"Belgeler güncelleniyor…":nextAction.label}</button>
  <div className="io-quick-status" role="status" aria-live="polite"><small>{dailyStatus}</small>
   {running(intake)&&<progress aria-label="ERP belge aktarımı" max={Math.max(1,intake.total)} value={intake.processed}/>}
   {intake&&!tracked&&intake.queryId===job?.id&&<small>{intake.registered} yeni · {intake.existing} mevcut · {intake.failed} kontrol · {intake.pdfPending} PDF bekliyor</small>}
   {intake?.autoPaused&&<small>Otomatik aktarım duraklatıldı. Ortak hata: {intake.haltReason||intake.error||"İnceleme gerekli"}</small>}
   {intake?.failed>0&&<details><summary>Hata nedenleri</summary>{intakeFailures.length?intakeFailures.map(([code,n])=><small key={code}>{n} belge · {code} · {intakeFailureLabels[code]||"Teknik inceleme gerekli."}</small>):<small>Hata nedenleri okunamadı.</small>}</details>}
   {intake?.id&&!tracked&&<p>ERP aktarım makbuzu · {intake.id}</p>}
   {intake?.canContinueTail&&<button type="button" disabled={disabled||!loaded||active||busy} onClick={()=>void continueTail()}>Yalnız denenmemiş belgelere devam et ({intake.remaining})</button>}
   {differenceControl}{error&&<small role="alert">{error}</small>}{pollError&&<small role="alert">{pollError}</small>}
  </div>
 </div>;
 const archivePanel=archive&&<div className="io-archive-content"><div className="io-section-head"><div><h4>Aktarım sonucu</h4><small>{archive.from} – {archive.to}</small></div><strong>{states[archive.state]||"Kontrol gerekli"}</strong></div><div className="io-progress"><progress max={Math.max(1,archive.total)} value={archive.processed}/><strong>{archive.processed} / {archive.total}</strong></div><div className="io-metrics"><div><small>XML arşivlenen</small><strong>{archive.xml}</strong></div><div><small>{archive.archiveOnly?"PDF arşivlenen":"PDF bağlı"}</small><strong>{archive.pdf}</strong></div><div><small>Zaten kayıtlı</small><strong>{archive.existing}</strong></div><div><small>Kontrol gereken</small><strong>{archive.failed+archive.pdfPending+(archive.blockedCurrent?1:0)}</strong></div></div>{archive.recovery&&<div className="io-alert" role="status"><strong>Tek belge mutabakatı: {archive.recovery.state==="QUEUED"?"İş kaydedildi, ofis ön kontrolü bekleniyor":archive.recovery.state==="RUNNING"?"Ofis kontrolü sürüyor":archive.recovery.xmlVerified?"XML kimliği ve bütünlüğü doğrulandı":"XML doğrulaması bekliyor"}</strong><span>{archive.recovery.pdfState==="MISSING"?"PDF sağlayıcıda yok / bekliyor":archive.recovery.pdfState==="LINK_PENDING"?"PDF arşivlendi; ERP ilişkisi bekliyor":archive.recovery.pdfState==="VERIFIED"?"PDF ve ERP ilişkisi doğrulandı":"PDF kontrolü bekliyor"} {archive.recovery.code||""}{archive.recovery.failureStage?` · Aşama: ${archive.recovery.failureStage}`:""}{archive.recovery.failureHttpStatus?` · HTTP ${archive.recovery.failureHttpStatus}`:""}</span>{archive.recovery.pdfChecks&&<small>Yeni İşNet PDF karşılaştırması: Boyut {archive.recovery.pdfChecks.size} · MIME {archive.recovery.pdfChecks.mime} · SHA-256 {archive.recovery.pdfChecks.sha256}. {archive.recovery.pdfChecks.proof==="PRESERVED_REVISION"?"Önceden doğrulanmış, değişmemiş Drive revizyonu ve gerçek SHA-256 okuması kabul edildi.":archive.recovery.pdfChecks.proof==="EXACT"?"Birebir orijinal doğrulandı.":""}</small>}</div>}{uncertain&&<button type="button" className="io-primary" disabled={!loaded||busy||active} onClick={()=>start("reconcile")}>Yalnız Kilitli Belgeyi Mutabıkla</button>}{resumeRequired&&<div className="io-alert" role="status">Tek belge mutabakatı kaydedildi. Toplu aktarım başlatılmadı. Yeni salt okunur sorgudan sonra ayrı arşiv işlemi başlatılabilir.</div>}{archive.error&&!resumeRequired&&<div className="io-alert" role="alert"><strong>Aktarım kontrol gerektiriyor.</strong><span>{archive.blockedCurrent?"Sıradaki orijinal kısmen yazılmış olabilir. ":""}Önce arşiv ve Belge Havuzunu kontrol edin.</span></div>}{(archive.error||Object.keys(archive.failureCodes||{}).length>0)&&<details className="io-details"><summary>Teknik hata ayrıntıları</summary><p>{archive.error||""} {archive.failureStage?stageNames[archive.failureStage]||archive.failureStage:""} {archive.failureCode||""} {archive.failureSource?sources.find(s=>s[0]===archive.failureSource)?.[1]||archive.failureSource:""}</p>{Object.entries(archive.failureCodes||{}).map(([code,n])=><p key={code}>{code}: {n}</p>)}</details>}{archive.archiveOnly&&<small>File Hub işleme sırasına verilen: {archive.pendingIntake??"—"}. ERP kaydı ve muhasebe onayı ayrı doğrulanır.</small>}</div>;
 return <section className="ebo-workspace ebo-office-read io-workspace">
 <header className="io-header"><div><span className="io-eyebrow">İŞNET / E-BELGE</span><h3>Belge Aktarım Merkezi</h3><p>Canlı firma ve belge sorgusu veya tek işlemle sorgula ve arşivle. Muhasebe onayı ayrı.</p></div><span className="io-state" role="status">{loaded?"Sorgu durumu okundu":busy?"İşlem sürüyor":"Durum doğrulanmadı"}</span></header>
 <div className="io-panel io-daily">
 {differenceControl}<div className="io-panel io-filter-panel"><div className="io-section-head"><div><h4>Tarih ve belge türleri</h4><small>Önce tarih ve belge türünü seçin.</small></div><div className="io-shortcuts"><button type="button" disabled={locked} onClick={()=>setPeriod("today")}>Bugün</button><button type="button" disabled={locked} onClick={()=>setPeriod("yesterday")}>Dün</button><button type="button" disabled={locked} onClick={()=>setPeriod("week")}>Son 7 gün</button><button type="button" disabled={locked} onClick={()=>setPeriod("month")}>Bu ay</button></div></div>
 <div className="io-dates"><label>Başlangıç<input type="date" value={from} onChange={e=>setFrom(e.target.value)} disabled={locked}/></label><label>Bitiş<input type="date" value={to} onChange={e=>setTo(e.target.value)} disabled={locked}/></label></div>
 {rangeError&&<div className="io-alert" role="status">{rangeError}</div>}
 <div className="io-section-head"><strong>Belge türleri <small>({selected.length}/5)</small></strong><button type="button" className="io-link" disabled={locked} onClick={()=>setSelected(selected.length===sources.length?[]:sources.map(x=>x[0]))}>{selected.length===sources.length?"Seçimi kaldır":"Tümünü seç"}</button></div>
 <div className="io-sources">{sources.map(([id,label])=><label key={id} className={selected.includes(id)?"is-selected":""}><input type="checkbox" checked={selected.includes(id)} disabled={locked} onChange={e=>setSelected(v=>e.target.checked?[...v,id]:v.filter(x=>x!==id))}/><span>{label}</span></label>)}</div>
 </div>
  <div className="io-daily-actions"><button type="button" className="io-primary" disabled={nextAction.disabled===true} onClick={nextAction.run}>{nextAction.label}</button><button type="button" disabled={!loaded||locked||!selected.length||Boolean(rangeError)} onClick={()=>start("query")}>Yalnız Sorgula (Aktarım Yok)</button><button type="button" disabled={!loaded||locked||disabled||Boolean(rangeError)||!selected.includes("INVOICE_IN")} onClick={()=>start("canary-invoice")}>Tek Fatura ile Test</button><button type="button" disabled={!loaded||locked||disabled||Boolean(rangeError)||!selected.includes("DISPATCH_IN")} onClick={()=>start("canary-dispatch")}>Tek İrsaliye ile Test</button><button type="button" aria-expanded={technicalOpen} onClick={()=>setTechnicalOpen(v=>!v)}> {technicalOpen?"Ayrıntıları gizle":"Aktarım ayrıntıları"} </button></div>
  <div className="io-daily-status" role="status" aria-live="polite"><strong>{dailyStatus}</strong>
   {running(intake)&&<><progress aria-label="ERP belge aktarımı" max={Math.max(1,intake.total)} value={intake.processed}/><span>{intake.processed} / {intake.total} belge</span></>}
   {intake&&!priorIntake&&!tracked?.intake&&<OfficeIntakeReceipt intake={intake}/> }{intake&&<OfficeXmlReviewReceipt intake={intake}/>}
   {running(archive)&&<><progress aria-label="Belge aktarım ilerlemesi" max={Math.max(1,archive.total)} value={archive.processed}/><span>{archive.processed} / {archive.total} belge</span></>}
   {running(job)&&<span>{job.counts.filter(c=>c.complete).length} / {job.counts.length} belge türü tamamlandı · {job.counts.reduce((n,c)=>n+c.read,0)} belge okundu</span>}
   {intake&&<small>Son ERP aktarımı: {intake.from} – {intake.to} · {intake.processed} / {intake.total} · {showTime(intake.updatedAt)}</small>}
   {running(intake)&&!intake.preflightVerified&&<small>Ön kontrol: ilk gerçek ERP kaydı doğrulanıyor. Aynı hata tekrar ederse toplu işlem durur.</small>}
   {intake?.autoPaused&&<div className="io-alert" role="status"><strong>{priorIntake?"Önceki aktarım duraklatıldı":"Otomatik aktarım güvenli biçimde duraklatıldı"}</strong><span>{intake.remaining??Math.max(0,intake.total-intake.processed)} belge henüz denenmedi. Sorgu devam edebilir; ortak hata çözülmeden otomatik toplu aktarım tekrarlanmaz.</span></div>}
   {intake?.canary&&<small>Tek belge kabulü: {intake.processed}/{intake.total} · {intake.manifestTotal} aday arasından yalnız bir belge seçildi. Diğer adaylar yeni sorguya bırakıldı; otomatik aktarım ayarı değiştirilmedi.</small>}{intake?.failed>0&&<small>{priorIntake?"Önceki aktarım: ":""}{intake.failed} belge kontrol bekliyor. Aktarım ayrıntılarından inceleyin.</small>}
   <small>Drive arşivi ayrı: {scopeStatus}. ERP belge alımı arşiv taramasını beklemez.</small>
   {complete&&<span>Son sorgu anı: {totals.provider} belge · {totals.matched} ERP eşleşti · {totals.unmatched} eşleşme bekliyordu</span>}
   {pollError&&<small>Canlı durum güncellenemedi; son kayıt korunuyor.</small>}
  </div>

 </div>

 <div className="io-panel"><div className="io-section-head"><div><h4>Otomatik belge senkronizasyonu</h4><small>{scheduleLabel}. {automation?.startDate?`Başlangıç ${automation.startDate}; en fazla son 31 gün tekrar karşılaştırılır.`:"Yetkili ofis cihazı son 14 günü tekrar karşılaştırır."} {directSchedule?"Gelen fatura ve irsaliye önceliklidir; her kaynak ayrı işlenir. Bağlantı, kuyruk ve sağlayıcı yanıtına göre süre değişebilir.":policy?.weekdaysOnly===true?"Hafta sonu yeni otomatik iş başlatılmaz; mevcut işler güvenle tamamlanır.":""} Tarayıcının açık kalması gerekmez. Drive arşivi bağımsızdır; resmî gönderim ve muhasebe onayı ayrı.</small></div><select aria-label="Otomatik belge senkronizasyonu" disabled={!automation||automationBusy} value={!automation?"":!automation.enabled?"off":automation.autoArchive?"archive":"query"} onChange={e=>void changeAutomation(e.target.value)}>{!automation&&<option value="">Okunuyor</option>}<option value="off">Kapalı</option><option value="query">Otomatik sorgu</option><option value="archive">Otomatik sorgu ve aktarım</option></select></div><div className="io-filter-panel"><label>Sistem başlangıç tarihi <input aria-label="Sistem başlangıç tarihi" type="date" max={day()} value={startDateDraft} disabled={!automation||automationBusy} onChange={e=>setStartDateDraft(e.target.value)}/></label><button type="button" disabled={!automation||automationBusy||!startDateDraft||startDateDraft===automation?.startDate||startDateDraft>day()} onClick={()=>void changeAutomation(!automation.enabled?"off":automation.autoArchive?"archive":"query",true)}>Başlangıç tarihini kaydet</button><small>Bu tarihten itibaren İşNet belge sorgusu ve aktarımı devralınır. Eski belgeler silinmez; ayar firma bazında sunucuda saklanır.</small>{automation?.startDate&&<small role="status">Kayıtlı başlangıç: {automation.startDate.split("-").reverse().join(".")}</small>}</div>{automationError&&<p role="alert">{automationError}</p>}{automation?.enabled&&<small role="status">{automation.autoArchive?"Otomatik sorgu ve ERP aktarımı seçili":"Yalnız otomatik sorgu seçili; belgeler kendiliğinden aktarılmaz."} {job?.updatedAt?`Son sorgu hareketi: ${new Date(job.updatedAt).toLocaleString("tr-TR",{timeZone:"Europe/Istanbul"})}.`:"Henüz sorgu hareketi yok."}</small>}{archive?.state==="REVIEW_REQUIRED"&&<small>Önceki Drive arşivi kontrol gerektiriyor; ERP belge alımı bundan bağımsızdır.</small>}</div>

 {job?.resumeRequiresFreshManifest&&<div className="io-alert" role="status">Eski türlerin karşılaştırması arşiv için güncel değil. Aktarım öncesi yeni salt-okunur karşılaştırma gerekli.</div>}{pollError&&<div className="io-alert" role="alert">Canlı durum okunamadı: {pollError}. Son sorgu korunuyor.</div>}{error&&<div className="io-alert" role="alert">{error}</div>}
 {technicalOpen&&<>
   {intake?.failed>0&&<div className="io-alert" role="status"><strong>ERP aktarım hata nedenleri · {intake.from} – {intake.to}</strong>{intakeFailures.length?intakeFailures.map(([code,n])=><div key={code}><strong>{n} belge · {code}</strong><p>{intakeFailureLabels[code]||"Bu kodun teknik incelemesi gerekli."}</p></div>):<span>Sunucu neden dağılımı döndürmedi; yeniden aktarım yapmadan teknik kayıt kontrol edilmeli.</span>}{allFailed&&<small>Önce ortak hata nedenini inceleyin. Aynı aktarımı tekrar başlatmak sorunu çözmez.</small>}</div>}
 {job&&<div className="io-panel"><div className="io-section-head"><div><h4>Sorgu sonucu</h4><small>{job.from} – {job.to} · {job.companyVerified?"Firma doğrulandı":"Firma kontrolü bekliyor"} · {job.autoArchive?"Sorgu ve aktarım":"Yalnız sorgu"}</small></div><strong role="status">{states[job.state]||"Kontrol gerekli"}</strong></div>
 {!filtersMatch&&<div className="io-alert" role="status">Gösterilen sonuç önceki filtrelere ait. Aktarım için yeni sorgu başlatın.</div>}{job.error&&<div className="io-alert" role="alert">{job.error}</div>}
 {totals&&<div className="io-metrics"><div><small>İşNet kimlikleri</small><strong>{totals.provider}</strong></div><div><small>ERP eşleşen</small><strong>{totals.matched}</strong></div><div><small>ERP eşleşmeyen</small><strong>{totals.unmatched}</strong></div><div><small>PDF onarımı</small><strong>{totals.repair}</strong></div></div>}
 <div className="ebo-table-scroll io-table"><table className="ebo-draft-table"><thead><tr><th>Belge</th><th>İşNet</th><th>Okunan</th><th>ERP</th><th>Eşleşmeyen</th><th>XML / PDF</th><th>Eksik XML / PDF</th><th>Muhasebeleşen / bekleyen</th><th>Durum</th></tr></thead><tbody>{job.counts.map(c=><tr key={c.source}><td data-label="Belge">{sources.find(s=>s[0]===c.source)?.[1]||c.source}</td><td data-label="İşNet">{c.total??"—"}</td><td data-label="Okunan">{c.read}</td><td data-label="ERP">{c.matched}</td><td data-label="Eşleşmeyen">{c.complete?c.missing:"—"}</td><td data-label="XML / PDF">{c.withXml} / {c.withPdf}</td><td data-label="Eksik XML / PDF">{c.complete?`${c.missingXml??"—"} / ${c.missingPdf??"—"}`:"—"}</td><td data-label="Muhasebeleşen / bekleyen">{c.posted} / {c.unposted??"—"}</td><td data-label="Durum">{job.retry?.source===c.source?`Sayfa ${job.retry.page} · yeniden deneme ${job.retry.attempts}/3 (${job.retry.code}${job.retry.diagnostic?.httpStatus?" / HTTP "+job.retry.diagnostic.httpStatus:""})`:c.error?"Kontrol gerekli: "+c.error+(c.diagnostic?.httpStatus?" / HTTP "+c.diagnostic.httpStatus:""):c.complete?"Tamamlandı":"Bekliyor"}</td></tr>)}</tbody></table></div>
 </div>}
 {<div className="io-panel"><div className="io-section-head"><div><h4>Ayrı Drive arşiv yönetimi</h4><small>{complete?`${missing} aday belge / PDF onarımı`:"Sorgu tamamlanınca aday sayısı belirlenir."}</small></div>{!job?.autoArchive&&<button type="button" className="io-primary" disabled={!loaded||locked||uncertain||!filtersMatch||usedQuery||missing<1||missing>500||!scopeKnown||job?.resumeRequiresFreshManifest||scopeProof?.state!=="READY"||scopeProof?.pendingFolders!==0||scopeProof?.unlinkedXml!==0} onClick={()=>start("archive")}>Önceki Sorguyu Arşivle</button>}</div>
 {!job?.autoArchive&&<p role="status">Bu sorgu otomatik arşiv başlatmaz. Dosya aktarımı yalnız ayrı arşiv işlemiyle yapılır.</p>}<p>Mevcut orijinaller korunur. Aktarım ekran kapansa da ofis ajanı üzerinden devam eder.</p>{autoWaiting&&<div className="io-alert" role="status">{job.autoArchiveError==="DRIVE_INDEX_NOT_READY"?"Arşiv indeksi / bekleyen XML işlemleri hazırlanıyor. Sistem otomatik yeniden kontrol eder.":"Sorgu tamamlandı. Otomatik arşiv sırası hazırlanıyor."}</div>}{job?.autoArchiveState==="NOTHING"&&<p role="status">Yeni aktarım gerektiren belge bulunmadı.</p>}{job?.autoArchiveState==="REVIEW"&&<div className="io-alert" role="alert">Otomatik arşiv başlatılamadı: {job.autoArchiveError==="READ_MANIFEST_REQUIRED"?"Sorgunun süresi doldu. Arşiv ve Belge Havuzunu kontrol ederek yeni sorgu başlatın.":job.autoArchiveError||"Kontrol gerekli"}</div>}
 {usedQuery&&!active&&archive?.state==="REVIEW_REQUIRED"&&<div className="io-alert" role="alert">Aktarımda kontrol gereken kayıt var. Mevcut orijinal korunuyor.</div>}
 {currentArchive&&archivePanel}
 <div className="io-alert" role="status"><strong>Bağımsız e-Belge Drive doğrulaması</strong><span>Yalnız bağlı e-Belge kökü okunur. Diğer bölümlerin dosyaları ve ortak tarama hatası değiştirilmez. Aktarım öncesi tüm dosya kimlikleri ve XML ilişkileri kontrol edilir.</span><button type="button" disabled={busy||scopeBusy||running(archive)||running(archive?.recovery)||uncertain||(scopeProof?.repair?.state==="ACTIVE"&&!scopeProof.repair.expired)} onClick={()=>void verifyScope()}>{scopeBusy?"e-Belge kökü doğrulanıyor…":scopeProof?.state==="SCANNING"?"e-Belge doğrulamasını sürdür":"e-Belge Drive arşivini doğrula"}</button>{scopeProof&&<small>{scopeProof.state==="READY"?"Kök doğrulandı; aktarım öncesi yeniden değişiklik kontrolü yapılır.":scopeProof.state==="SCANNING"?"Tarama sürüyor":scopeProof.error||"Kontrol gerekli"} · {scopeProof.files} dosya · {scopeProof.folders} klasör · {scopeProof.pages} sayfa · {scopeProof.pendingFolders} bekleyen klasör</small>}{scopeProof?.retry&&<small role="status">Geçici hata: {scopeProof.retry.code} · Deneme {scopeProof.retry.attempts}/4 · Kalıcı ilerleme korunuyor.</small>}{scopeProof?.diff&&<small>Eksik PDF dizini {scopeProof.diff.missingPdf} · Yol farkı {scopeProof.diff.pathDiff} · Diğer eksik {scopeProof.diff.missingOther} · Çakışma {scopeProof.diff.conflicts} · Bağlantısız XML {scopeProof.diff.unlinkedXml}</small>}{scopeProof?.repair?.state==="ACTIVE"&&<small role="status">Onaylı dizin planı ofis ajanında işlenecek; ekranı açık tutmanız gerekmez.</small>}{scopeProof?.repair&&<small role="status">Son ilerleme: {scopeProof.repair.lastProgressAt?new Date(scopeProof.repair.lastProgressAt).toLocaleString("tr-TR"):"Bilinmiyor"} · Kalan: {scopeProof.repair.remaining??"Bilinmiyor"} · {scopeProof.repair.expired||scopeProof.repair.state==="REVIEW_REQUIRED"?"Sıradaki adım: yeni bağımsız Drive doğrulaması.":"Sıradaki adım: onaylı planı sürdür."}</small>}{scopeProof?.repair?.retry&&<small role="status">Geçici hata: {scopeProof.repair.retry.code} · Deneme {scopeProof.repair.retry.attempts}/3</small>}{scopeProof?.repair?.error&&<small role="alert">{scopeProof.repair.error==="DRIVE_SCOPE_REPAIR_EXPIRED"?"Onarım kanıtının süresi doldu; eski plan korunuyor.":scopeProof.repair.error}</small>}{scopeProof?.state==="REVIEW_REQUIRED"&&!scopeProof.repair&&scopeProof.diff&&(scopeProof.diff.missingPdf+scopeProof.diff.pathDiff>0)&&<><label>Grup üst sınırı <select aria-label="Dizin grup üst sınırı" disabled={locked||scopeBusy} value={groupLimit} onChange={e=>{setGroupLimit(Number(e.target.value));setScopePreview(null)}}>{[1,10,25,50,100].map(n=><option key={n} value={n}>{n}</option>)}</select></label><button type="button" disabled={locked||uncertain} onClick={()=>void repairScope()}>Yalnız PDF dizini ve yol kaydını mutabıkla</button></>}
 {scopePreview&&scopePreview.preview.proofId===scopeProof?.proofId&&!scopeProof?.repair&&<div className="io-alert" role="region" aria-label="Doğrulanmış dizin önizlemesi"><strong>Doğrulanmış dizin önizlemesi</strong><p>Bu grup: {scopePreview.preview.items.length} · Grup dışı: {scopePreview.preview.remainingOutside} · Onaylanacak: {scopePreview.approvedIds.length} · Reddedilen: {scopePreview.preview.items.length-scopePreview.approvedIds.length}</p><div style={{maxHeight:360,overflow:"auto"}}><table className="ebo-draft-table"><thead><tr><th>Onay</th><th>Dosya / yol</th><th>Revizyon / SHA-256</th></tr></thead><tbody>{scopePreview.preview.items.map(item=><tr key={item.providerFileId}><td><input type="checkbox" aria-label={"Onay "+item.providerFileId} checked={scopePreview.approvedIds.includes(item.providerFileId)} onChange={e=>setScopePreview(v=>({...v,approvedIds:e.target.checked?[...v.approvedIds,item.providerFileId]:v.approvedIds.filter(id=>id!==item.providerFileId)}))}/></td><td style={{overflowWrap:"anywhere"}}>{item.path}<small>Dosya ID: {item.providerFileId}<br/>Önceki yol: {item.oldPath||"Yok"}</small></td><td style={{overflowWrap:"anywhere"}}>{item.revision}<small>{item.sha256}</small></td></tr>)}</tbody></table></div><small>Yalnız seçili ve doğrulanmış adaylar uygulanır. Drive orijinallerine ve ERP ilişkilerine yazılmaz.</small><button type="button" disabled={locked||!scopePreview.approvedIds.length} onClick={()=>void approveScopePreview()}>Doğrulanmış grubu onayla ({scopePreview.approvedIds.length})</button><button type="button" disabled={scopeBusy} onClick={()=>setScopePreview(null)}>Vazgeç</button></div>}
 <button type="button" disabled={scopeBusy||busy} onClick={()=>void showRepairReceipts()}>Dizin işlem makbuzlarını oku</button>
 {repairGroups.length>0&&<div className="io-alert" aria-label="Dizin işlem grupları"><strong>Dizin işlem grupları</strong>{repairGroups.map(g=><div key={g.repairId}><p>Grup: {g.repairId} · Toplam {g.total} · Uygulandı {g.applied} · Geri alındı {g.undone}</p><button type="button" disabled={scopeBusy} onClick={()=>void showRepairReceipts(g.repairId)}>Grup makbuzlarını oku ({g.total})</button>{g.applied>0&&<button type="button" disabled={locked||scopeProof?.repair?.state==="ACTIVE"} onClick={()=>void undoRepairGroup(g)}>Grubu geri al ({g.applied})</button>}</div>)}</div>}
 {undoProgress&&<small role="status">Grup geri alma: {undoProgress.done} / {undoProgress.total} doğrulandı.</small>}
 {receiptError&&<small role="alert">{receiptError}</small>}
 {repairReceipts&&<div className="io-alert" role="region" aria-label="Dizin işlem makbuzları"><strong>Dizin işlem makbuzları</strong><div style={{maxHeight:340,overflow:"auto"}}>{!repairReceipts.length&&<small>Henüz makbuz yok.</small>}{repairReceipts.map(r=><div key={r.receiptId} style={{overflowWrap:"anywhere"}}><p>{r.kind==="PDF_INDEX"?"PDF dizini":"Yol farkı"} · {r.state==="UNDONE"?"Geri alındı":"Uygulandı"}</p><small>Makbuz: {r.receiptId}</small><p>{r.path}</p><small>Revizyon: {r.revision} · SHA-256: {r.sha256}</small>{r.canUndo&&<button type="button" disabled={locked||scopeProof?.repair?.state==="ACTIVE"} onClick={()=>void undoRepairReceipt(r)}>Bu indeks işlemini geri al</button>}</div>)}</div></div>}
{scopeProof?.state==="REVIEW_REQUIRED"&&scopeProof.error==="DRIVE_SCOPE_UNLINKED_XML"&&scopeProof.diff?.unlinkedXml===1&&!(xmlCheck?.state==="LINKED"&&xmlCheck.proofId===scopeProof.proofId)&&
  <button type="button" disabled={locked||uncertain} onClick={()=>void checkScopeXml(false)}>{xmlIntent.current?.proofId===scopeProof.proofId&&!xmlIntent.current.done?"Mevcut XML doğrulama durumunu oku":"Tek bağlantısız XML'i doğrula"}</button>}
 {scopeProof?.proofId&&scopeProof.state==="REVIEW_REQUIRED"&&scopeProof.error==="DRIVE_SCOPE_INDEX_MISMATCH"&&scopeProof.diff?.conflicts>0&&<div>
  <button type="button" disabled={scopeBusy||conflictDetails?.busy} onClick={()=>void inspectScopeConflict()}>{conflictDetails?.busy?"Dizin çakışması okunuyor…":"Dizin çakışmasını yalnız oku"}</button>
  {conflictDetails?.proofId===scopeProof.proofId&&conflictDetails.error&&<small role="alert">{conflictDetails.error}</small>}
  {conflictDetails?.proofId===scopeProof.proofId&&conflictDetails.diagnostic&&<div role="status">
   <small>Yalnız kayıtlı tarama ile dizin karşılaştırıldı. Canlı Drive yeniden taranmadı, hiçbir kayıt değiştirilmedi.</small>
   <ul>{conflictDetails.diagnostic.items.map((item,i)=><li key={i}>{indexConflictReasons[item.code]||"Dizin çakışması"} {item.path&&<code>{item.path}</code>}</li>)}</ul>
   {conflictDetails.diagnostic.truncated&&<small>Toplam {conflictDetails.diagnostic.total} çakışma. İlk kayıtlar gösteriliyor.</small>}
   {conflictDetails.diagnostic.total===1&&conflictDetails.diagnostic.items[0]?.code==="INDEX_FILE_NOT_IN_PROOF"&&/\.pdf$/i.test(conflictDetails.diagnostic.items[0].path||"")&&<div>
    <button type="button" disabled={scopeBusy||pdfEvidence?.busy} onClick={()=>void inspectPdfEvidence()}>{pdfEvidence?.busy?"PDF kanıtı okunuyor…":"Tek PDF kanıtını yalnız oku"}</button>
    {pdfEvidence?.proofId===scopeProof.proofId&&pdfEvidence.error&&<small role="alert">{pdfEvidence.error}</small>}
    {pdfEvidence?.proofId===scopeProof.proofId&&pdfEvidence.value&&<div role="status">
     <small>{pdfEvidenceStatus[pdfEvidence.value.status]||"PDF kanıtı yetersiz."} Hiçbir dosya veya bağ değiştirilmedi.</small>
     {pdfEvidence.value.candidatePath&&<small>Aday: <code>{pdfEvidence.value.candidatePath}</code></small>}
     {pdfEvidence.value.identity==="DIFFERENT"&&<small>Drive dosya kimlikleri farklı.</small>}
     {pdfEvidence.value.indexedSha==="MATCH"&&<small>Aday, kayıtlı dizin SHA-256 değeriyle eşleşiyor. Bu, eski özgünün baytlarını doğrulamaz.</small>}
     {pdfEvidence.value.indexedSha==="DIFFERS"&&<small>Aday, kayıtlı dizin SHA-256 değerinden farklı.</small>}
     {pdfEvidence.value.oldProvider==="TRASHED"&&<small>Eski Drive dosyası çöp kutusunda.</small>}
     {pdfEvidence.value.oldUsage&&<small>Eski varlık: {pdfEvidence.value.oldUsage.relations} dosya ilişkisi, {pdfEvidence.value.oldUsage.activePointers} aktif ERP belge kaydı.</small>}
     {pdfEvidence.value.candidateUsage&&<small>Aday varlık: {pdfEvidence.value.candidateUsage.relations} dosya ilişkisi, {pdfEvidence.value.candidateUsage.activePointers} aktif ERP belge kaydı.</small>}
     {pdfEvidence.value.oldProvider==="TRASHED"&&pdfEvidence.value.identity==="DIFFERENT"&&pdfEvidence.value.oldUsage?.relations===0&&pdfEvidence.value.oldUsage.activePointers===0&&pdfEvidence.value.candidateUsage?.relations===1&&pdfEvidence.value.candidateUsage.activePointers===1&&<div>
      <button type="button" disabled={locked||uncertain||retireState?.proofId===scopeProof.proofId&&(retireState.busy||retireState.done||retireState.sent)} onClick={()=>void retireOldPdfLocation()}>Yalnız eski PDF dizin konumunu pasife al</button>
      {retireState?.proofId===scopeProof.proofId&&retireState.error&&<small role="alert">{retireState.error}</small>}
      {retireState?.proofId===scopeProof.proofId&&retireState.done&&<small role="status">Yalnız eski konum pasife alındı. Aktarım açılmadı; arşivi yeniden doğrula.</small>}
     </div>}
    </div>}
   </div>}
  </div>}
 </div>}
 {xmlTransport&&scopeProof?.proofId&&xmlTransport.proofId===scopeProof.proofId&&<small role="status">{xmlTransport.code==="AWAITING_RECEIPT"?"XML doğrulama isteğinin kaydı bekleniyor.":(xmlStatusMessages[xmlTransport.code]||"XML durumu okunamadı.")+" ("+xmlTransport.code+")"}</small>}
 {xmlCheck&&scopeProof?.proofId&&xmlCheck.proofId===scopeProof.proofId&&["QUEUED","RUNNING","REVIEW_REQUIRED"].includes(xmlCheck?.state)&&<small role="status">
  XML doğrulaması · {xmlStages[xmlCheck.stage]} · {xmlCheck.code?(xmlCodes[xmlCheck.code]||"Kontrol gerekli.")+" ("+xmlCheck.code+")":"İşlem sürüyor"}
  {xmlCheck.candidate&&<span> · Drive adayı: {xmlCheck.candidate.name} · {xmlCheck.candidate.path} · ETTN {xmlCheck.candidate.ettn} · ERP bağı doğrulanmadı</span>}</small>}
 {xmlCheck?.state==="VERIFIED"&&xmlCheck.proofId===scopeProof?.proofId&&<div><small>{xmlCheck.documentNo} · Orijinal dosyalar birebir eşleşiyor · {xmlCheck.sizeBytes} bayt · SHA-256: {xmlCheck.sha256}</small>
 <button type="button" disabled={locked||uncertain} onClick={()=>void checkScopeXml(true)}>Bu tek XML bağlantısını onayla</button></div>}
 {xmlCheck?.state==="LINKED"&&<small role="status">{xmlCheck.documentNo} bağlantısı doğrulandı. Aktarımdan önce e-Belge Drive arşivini yeniden doğrulayın.</small>}
 {scopeError&&<small role="alert">{scopeError}</small>}</div>
 <details className="io-details"><summary>Arşiv ayarları ve işlem koşulları</summary><p>e-Belge arşiv ataması, yazma izni ve ilgili indeks hazır olmalıdır. XML'i olmayan eski kayıtlar ayrı mutabakat gerektirir. Muhasebeleştirme ve resmî gönderim yapılmaz.</p><div className="ebo-actions"><button type="button" onClick={()=>openModule?.("depolama",{tabKey:"depolama-atamalar"})}>Arşiv Ataması ve İzinler</button><button type="button" onClick={()=>openModule?.("depolama",{tabKey:"depolama-senkronizasyon"})}>Dosya Servisi Durumu</button></div></details>
 </div>}
 {archive&&!currentArchive&&<details className="io-panel io-history"><summary>Önceki aktarım · {archive.from} – {archive.to} · {states[archive.state]||"Kontrol gerekli"}</summary>{archivePanel}</details>}
 </>}
 </section>
}

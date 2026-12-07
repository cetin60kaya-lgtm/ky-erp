import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, apiGet, apiUpload } from "../../utils/api";
import "./model-files-panel.css";
import { ImagePlus, Ruler, Layers, FolderOpen, UploadCloud, Eye, CheckCircle2, History, MoreHorizontal, FileText, RefreshCw, X } from "lucide-react";
import DesenImage from "../../pages/desen/DesenImage";
import { folderSubpath, modelSourceFileType, modelFileCategory } from "./model-folder-path";

const CATEGORY_ICONS={MODEL_IMAGE:ImagePlus,MODEL_SOURCE:FolderOpen,OUTGOING_DESIGN:Layers,PLACEMENT:Ruler};
const REVISION_LABELS={APPROVED:"Onaylı",CANDIDATE:"Onay bekliyor",HISTORY:"Önceki sürüm",DETACHED:"Bağlantı kaldırıldı"};
const categoryOf=f=>f.revision?.role||f.role;
const acceptFor=role=>({MODEL_IMAGE:".jpg,.jpeg,.png,.webp",PLACEMENT:".pdf",MODEL_SOURCE:".psd,.psb,.ai,.svg,.eps,.zip,.pdf,.tif,.tiff,.jpg,.jpeg,.png,.webp",OUTGOING_DESIGN:".psd,.psb,.pdf"}[role]||"");
const CATEGORIES = [
  ["MODEL_IMAGE", "Model Görseli — JPG / PNG"],
  ["MODEL_SOURCE", "Gelen Model Dosyaları — AI / PDF / TIFF / PSD"],
  ["OUTGOING_DESIGN", "Giden Kalıplar"],
  ["PLACEMENT", "Yerleşim / Kalıp"],
];
const PRINT_AREAS = [["", "Baskı bölgesi seçilmedi"], ["FRONT", "Ön"], ["BACK", "Arka"], ["ARM", "Kol"], ["NECK", "Yaka"], ["NECK_LABEL", "Yaka etiketi"], ["LEFT_SLEEVE", "Sol Kol"], ["RIGHT_SLEEVE", "Sağ Kol"], ["LEFT_LEG", "Sol Paça"], ["RIGHT_LEG", "Sağ Paça"], ["POCKET", "Cep"], ["COLLAR", "Yaka Parçası"], ["FRONT_HEM", "Ön Etek Ucu"], ["BACK_HEM", "Arka Etek Ucu"], ["HOOD", "Kapüşon"], ["SIDE_PANEL", "Yan Parça"], ["STRIP", "Şerit"], ["OTHER", "Diğer"]];
async function filesFromDrop(dataTransfer) {
  const entries=[...(dataTransfer.items||[])].map((item)=>item.webkitGetAsEntry?.()).filter(Boolean);
  if(!entries.some((entry)=>entry.isDirectory))return [...(dataTransfer.files||[])].map((file)=>({file,relative:""}));
  const out=[];
  async function read(entry,path) {
    if(entry.isFile){
      const file=await new Promise((resolve,reject)=>entry.file(resolve,reject));
      out.push({file,relative:path+entry.name});
    }else if(entry.isDirectory){
      const reader=entry.createReader();
      for(;;){
        const batch=await new Promise((resolve,reject)=>reader.readEntries(resolve,reject));
        if(!batch.length)break;
        for(const child of batch)await read(child,path+entry.name+"/");
      }
    }
  }
  for(const entry of entries)await read(entry,"");
  return out;
}
const rowsOf = (data) => Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
const filePath = (id, fileId) => `/model-files/${encodeURIComponent(id)}/file/${encodeURIComponent(fileId)}`;

export default function ModelFilesPanel({ modelId, modelName = "", activeMainCompany, models = [], onUploaded, readOnly = false }) {
  const slug = String(activeMainCompany?.slug || activeMainCompany?.id || "").trim();
  const fileInput = useRef(null);
  const categoryInput=useRef(null);
  const nextPick=useRef({role:"",parent:null});
  const [revisionParent,setRevisionParent]=useState(null);
  const [revisionBusy,setRevisionBusy]=useState("");
  const [revisionDialog,setRevisionDialog]=useState(null);
  const [history,setHistory]=useState(false);
  const [compare,setCompare]=useState(null);
  const [compareBusy,setCompareBusy]=useState(false);
  const [comparisonTarget,setComparisonTarget]=useState("");
  const folderInput = useRef(null);
  const [files, setFiles] = useState([]);
  const [incoming, setIncoming] = useState([]);
  const [role, setRole] = useState("MODEL_SOURCE");
  const [folderMode, setFolderMode] = useState(false);
  const [folderPreview, setFolderPreview] = useState(null);
  const [folderBusy, setFolderBusy] = useState(false);
  const [selectedFolderIds, setSelectedFolderIds] = useState([]);
  const folderScope = JSON.stringify([slug, String(modelId || "")]);
  const currentFolderScope = useRef(folderScope);
  currentFolderScope.current = folderScope;
  const previewInScope = folderPreview?.scope === folderScope ? folderPreview : null;
  const [psdQuery, setPsdQuery] = useState("");
  const [psdItems, setPsdItems] = useState([]);
  const [selectedPsd, setSelectedPsd] = useState(null);
  const [psdBusy, setPsdBusy] = useState(false);
  const [assignments, setAssignments] = useState([]);
  const [busy, setBusy] = useState(false);
  const [busyFile, setBusyFile] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [preview,setPreview]=useState(null);
  const [previewBusy,setPreviewBusy]=useState("");
  const [toolsOpen,setToolsOpen]=useState(false);
  useEffect(()=>()=>{if(preview?.url)URL.revokeObjectURL(preview.url);},[preview]);
  useEffect(()=>()=>{compare?.items?.forEach(item=>URL.revokeObjectURL(item.url));},[compare]);
  const [drag, setDrag] = useState(false);
  const query = useMemo(() => ({ mainCompanySlug: slug }), [slug]);

  const refresh = useCallback(async () => {
    if (!slug || !modelId) return;
    setLoading(true);
    try {
      const result = await apiGet(`/model-files/${encodeURIComponent(modelId)}`, query, { forceFresh: true });
      if(currentFolderScope.current===JSON.stringify([slug,String(modelId||"")]))setFiles(rowsOf(result.data || result));
    } catch (err) {
      setError(err?.message || "Dosyalar listelenemedi.");
    } finally { setLoading(false); }
  }, [modelId, query, slug]);
  useEffect(() => { setFiles([]); setIncoming([]); setFolderPreview(null); setSelectedFolderIds([]); setError(""); setNotice("");setPreview(null);setPreviewBusy("");setToolsOpen(false);setRevisionParent(null);setRevisionBusy("");setRevisionDialog(null);setCompare(null);setComparisonTarget("");setHistory(false);refresh(); }, [refresh]);

  const options = useMemo(() => {
    const list = [{ id: String(modelId), modelName: String(modelName || "") }, ...models];
    return [...new Map(list.filter((m) => m?.id).map((m) => [String(m.id), m])).values()];
  }, [modelId, modelName, models]);

  const pickFiles = (selection, directory = false, explicitRole = "", parent = null) => {
    if(readOnly||busy||revisionBusy)return;
    const list=[...(selection||[])].map((entry)=>entry?.file ? entry : {file:entry,relative:entry?.webkitRelativePath||""})
      .filter((entry)=>entry.file instanceof File);
    if(!list.length)return;
    const isFolder=directory||list.some((entry)=>String(entry.relative).includes("/"));
    const suggested=modelFileCategory(list[0]?.file?.name,isFolder);
    if(!explicitRole&&!isFolder&&new Set(list.map(({file})=>modelFileCategory(file.name,false))).size>1){setError("Farklı dosya türlerini ilgili kategoriye ayrı ayrı sürükleyin.");return;}
    if(["INVOICE","DELIVERY_NOTE"].includes(suggested)){
      setError("İşNet fatura ve irsaliyelerini Muhasebe > e-Belge Merkezi üzerinden yükleyin. Desen modeli teknik dosyaları burada tutulur.");
      setIncoming([]);return;
    }
    if(parent&&list.length!==1){setError("Revizyon için bir dosya seçin.");return;}
    if(explicitRole&&list.some(({file})=>!acceptFor(explicitRole).split(",").includes("."+String(file.name).split(".").pop().toLowerCase()))){setError("Seçilen dosya bu kategoriye uygun değil.");return;}
    setRevisionParent(parent);
    setIncoming(list);
    setSelectedPsd(null);
    setFolderMode(isFolder);
    setRole(explicitRole||suggested);
    setAssignments(parent?.variants?.length?parent.variants.map((v,i)=>({key:"rev-"+i,modelId:String(modelId),boy:v.boy||"",printArea:v.printArea||""})):[{ key: "primary", modelId: String(modelId), boy: "", printArea: "" }]);
    setError(""); setNotice(""); setExpanded(true);
  };
  function chooseCategory(code,parent=null){
    if(busy||revisionBusy||incoming.length)return;
    nextPick.current={role:code,parent};if(categoryInput.current){categoryInput.current.accept=acceptFor(code);categoryInput.current.multiple=!parent;categoryInput.current.click();}
  }
  async function checkDriveFolder() {
    if(!slug||!modelId||folderBusy||readOnly)return;
    const scope=folderScope;
    setFolderBusy(true);setFolderPreview(null);setSelectedFolderIds([]);setError("");setNotice("");
    try{
      const result=await apiGet(`/model-files/${encodeURIComponent(modelId)}/folder-preview`,query,{forceFresh:true});
      if(currentFolderScope.current===scope)setFolderPreview({...(result?.data||result),scope});
    }catch(err){if(currentFolderScope.current===scope)setError(err?.message||"Drive model klasörü kontrol edilemedi.");}
    finally{setFolderBusy(false);}
  }
  function toggleFolderSource(file,checked) {
    if(folderBusy||readOnly||!previewInScope?.snapshot||!file.eligible||file.alreadyLinked)return;
    const limit=Math.min(previewInScope.selectionLimit||30,30);
    setSelectedFolderIds(prev=>checked?(prev.length<limit&& !prev.includes(file.id)?[...prev,file.id]:prev):prev.filter(id=>id!==file.id));
  }
  async function linkDriveFolder() {
    if(!previewInScope?.snapshot||!selectedFolderIds.length||folderBusy||readOnly)return;
    const scope=folderScope;
    const eligible=new Set((previewInScope.files||[]).filter(f=>f.eligible&&!f.alreadyLinked).map(f=>f.id));
    if(selectedFolderIds.some(id=>!eligible.has(id)))return;
    setFolderBusy(true);setError("");setNotice("");
    try{
      const result=await apiFetch(`/model-files/${encodeURIComponent(modelId)}/link-existing-folder`,{
        method:"POST",params:query,body:{snapshot:previewInScope.snapshot,selectedAssetIds:selectedFolderIds}
      });
      if(currentFolderScope.current!==scope)return;
      const info=result?.data||result;
      setNotice(`${info.linked||0} dosya bağlandı; ${info.alreadyLinked||0} dosya zaten bağlıydı. Drive orijinalleri değişmedi.`);
      setFolderPreview(null);setSelectedFolderIds([]);
      await refresh();onUploaded?.();
    }catch(err){
      if(currentFolderScope.current===scope){
        setFolderPreview(null);setSelectedFolderIds([]);
        setError(err?.message||"Dosyalar bağlanamadı. Klasörü yeniden tarayın.");
      }
    }finally{setFolderBusy(false);}
  }
  async function searchExistingPsd() {
    if(psdQuery.trim().length<2 || psdBusy || readOnly)return;
    setPsdBusy(true);setPsdItems([]);setSelectedPsd(null);setError("");setNotice("");
    try{
      const result=await apiGet("/model-files/library/outgoing",{...query,q:psdQuery.trim()},{forceFresh:true});
      setPsdItems(result?.data?.items||[]);
      if(!result?.data?.items?.length)setNotice("Aranan PSD indeks içinde bulunamadı. Giden desenler Drive bağlantısı ve taraması kontrol edilmeli.");
    }catch(err){setError(err?.message||"Giden PSD arşivi açılamadı.");}
    finally{setPsdBusy(false);}
  }
  async function linkExistingPsd() {
    if(!selectedPsd || psdBusy || readOnly)return;
    if(!assignments.length || assignments.some(a=>!a.modelId||!a.boy.trim())){
      setError("PSD içindeki her model için BOY alanını seçin.");return;
    }
    setPsdBusy(true);setError("");setNotice("");
    try{
      const payload=await apiFetch(`/model-files/${encodeURIComponent(modelId)}/link-existing-outgoing`,{
        method:"POST",params:query,body:{assetId:selectedPsd.id,assignments:assignments.map(({modelId:id,boy,printArea})=>({modelId:id,boy:boy.trim(),printArea}))}
      });
      const info=payload?.data||payload;
      if(info.copied!==0)throw new Error("Fiziksel kopyalama sonucu beklenmiyor; kayıt kontrol edilmeli.");
      setNotice(`${info.fileName} → ${info.linkedModels} model bağlantısı kaydedildi. PSD Drive'da yerinde kaldı.`);
      setSelectedPsd(null);setPsdItems([]);setPsdQuery("");
      await refresh();onUploaded?.();
    }catch(err){setError(err?.message||"Giden PSD bağlantısı kurulamadı.");}
    finally{setPsdBusy(false);}
  }
  const isPsd = role === "OUTGOING_DESIGN";
  const setAssignment = (key, field, value) => setAssignments((prev) => prev.map((a) => a.key === key ? { ...a, [field]: value } : a));
  const addAssignment = () => setAssignments((prev) => [...prev, { key: String(Date.now()) + "-" + prev.length, modelId: String(modelId), boy: "", printArea: "" }]);
  const removeAssignment = (key) => setAssignments((prev) => prev.filter((a) => a.key !== key));

  const assignmentEditor = (
    <div className="ky-model-psd-assignments">
      <p><strong>PSD içindeki modeller, BOY ve baskı bölgeleri</strong> — Her satır aynı fiziksel PSD'nin ayrı ilişkisidir.</p>
      {assignments.map((item) => <div className="ky-model-files-assignment" key={item.key}>
        <label>Model
          <select value={item.modelId} disabled={busy||psdBusy} onChange={(ev) => setAssignment(item.key, "modelId", ev.target.value)}>
            {options.map((m) => <option key={m.id} value={m.id}>{m.modelName || m.name || m.id}</option>)}
          </select>
        </label>
        <label>BOY <input value={item.boy} disabled={busy||psdBusy} onChange={(ev) => setAssignment(item.key, "boy", ev.target.value)} placeholder="Küçük Boy / Büyük Boy / Özel Boy: ölçü" /></label>
        <label>Baskı bölgesi <select value={item.printArea} disabled={busy||psdBusy} onChange={(ev) => setAssignment(item.key, "printArea", ev.target.value)}>{PRINT_AREAS.map(([code, title]) => <option key={code} value={code}>{title}</option>)}</select></label>
        <button type="button" onClick={() => removeAssignment(item.key)} disabled={busy||psdBusy||assignments.length===1} aria-label="Model BOY bağlantısını kaldır">Sil</button>
      </div>)}
      <button type="button" onClick={addAssignment} disabled={busy||psdBusy||assignments.length>=30}>+ Model / BOY Ekle</button>
    </div>
  );
  async function save() {
    if (!incoming.length || !modelId || !slug || busy) return;
    if (isPsd && assignments.some((a) => !a.modelId || !a.boy.trim())) {
      setError("Giden PSD için her model bağlantısında BOY yazılmalıdır."); return;
    }
    if (incoming.some(({file}) => file.size > 24 * 1024 * 1024)) {
      setError("24 MB üzeri büyük PSD/PSB dosyalarını mevcut Drive giden desenler klasörüyle senkronize edin; bu form küçük dosyalar içindir."); return;
    }
    setError(""); setNotice(""); setBusy(true);
    let completed = 0;
    try {
      for (const {file,relative} of incoming) {
        setBusyFile(file.name);
        const form = new FormData();
        form.append("file", file);
        form.append("fileRole", role);
        if(folderMode)form.append("sourceSubfolder",folderSubpath(relative));
        if (isPsd||revisionParent?.variants?.some(v=>v.boy)) form.append("assignments", JSON.stringify(assignments.map(({ modelId: id, boy, printArea }) => ({ modelId: id, boy: boy.trim(), printArea }))));
        if(revisionParent){form.append("revisionOf",revisionParent.revision.relationId);form.append("revisionParentUpdatedAt",revisionParent.relationUpdatedAt);}
        const result = await apiUpload(`/model-files/${encodeURIComponent(modelId)}/upload?mainCompanySlug=${encodeURIComponent(slug)}`, form);
        const item = result?.data || result;
        if (item?.archived !== true) throw new Error("Drive arşivleme doğrulanamadı.");
        completed++;
        if(revisionParent&&item.revisionLinked!==true){setIncoming([]);setRevisionParent(null);setExpanded(false);await refresh();onUploaded?.();setError(item.revisionError||"Dosya kaydedildi; revizyon grubunu dosya kartından seçin.");return;}
      }
      setNotice(`${completed} dosya Drive arşivine eklendi. Model bağlantıları oluşturuldu.`);
      setIncoming([]);
      setRevisionParent(null);
      setFolderMode(false);
      setExpanded(false);
      await refresh();
      onUploaded?.();
    } catch (err) {
      setError(`${completed} dosya kaydedildi; sonraki dosyada işlem durdu: ${err?.message || "Yükleme hatası"}`);
      setIncoming((prev) => prev.slice(completed));
      await refresh();
    } finally { setBusy(false); setBusyFile(""); }
  }
  const extension=file=>String(file.fileName||"").split(".").pop().toLowerCase();
  const isPsdFile=file=>["psd","psb"].includes(extension(file));
  async function revisionAction(file,action,extra={}){
    if(readOnly||revisionBusy||!file?.revision?.relationId)return;
    const scope=folderScope;setRevisionBusy(file.revision.relationId);setError("");setNotice("");
    try{const result=await apiFetch("/model-files/"+encodeURIComponent(modelId)+"/revision",{method:"POST",params:query,body:{action,relationId:file.revision.relationId,expectedUpdatedAt:file.relationUpdatedAt,...extra},timeoutMs:45000});if(result?.ok===false)throw Error(result?.error?.message||"İşlem doğrulanamadı.");if(currentFolderScope.current!==scope)return;setRevisionDialog(null);setComparisonTarget("");await refresh();onUploaded?.();setNotice(action==="APPROVE"?"Onaylı sürüm güncellendi.":action==="DETACH"?"Bağlantı kaldırıldı; orijinal Drive dosyası korunuyor.":action==="RESTORE"?"Bağlantı aday olarak geri alındı.":"Revizyon grubu kaydedildi.");}
    catch(e){if(currentFolderScope.current===scope){setError(e?.message||"Dosya işlemi doğrulanamadı.");await refresh();}}
    finally{if(currentFolderScope.current===scope)setRevisionBusy("");}
  }
  async function previewBlob(file){
    const path="/file-hub/files/"+encodeURIComponent(file.id)+"/preview";
    let blob;if(isPsdFile(file)){const result=await apiFetch(path+"/request",{method:"POST",params:{...query,verified:"1"},timeoutMs:15000});if(result?.data?.status!=="READY")throw Error("Kalıp önizlemesi hazırlama sırasına alındı.");blob=await apiFetch(path,{params:query,responseType:"blob",timeoutMs:15000});}
    else if(extension(file)==="pdf")blob=await apiFetch(filePath(modelId,file.id),{params:query,responseType:"blob",timeoutMs:25000});else blob=await apiFetch(path,{params:query,responseType:"blob",timeoutMs:15000});
    const mime=String(blob?.type||"").toLowerCase();if(!blob?.size||!(mime.startsWith("image/")||mime==="application/pdf")||(isPsdFile(file)&&!mime.startsWith("image/")))throw Error("Doğrulanmış önizleme henüz hazır değil.");return {url:URL.createObjectURL(blob),mime,name:file.fileName};
  }
  async function compareFiles(first,second){
    if(compareBusy||!second)return;const scope=folderScope;let items=[];setCompareBusy(true);setError("");
    try{for(const file of [first,second])items.push(await previewBlob(file));if(currentFolderScope.current!==scope){items.forEach(x=>URL.revokeObjectURL(x.url));return;}setCompare({items});setRevisionDialog(null);}
    catch(e){items.forEach(x=>URL.revokeObjectURL(x.url));if(currentFolderScope.current===scope)setError(e?.message||"Karşılaştırma hazırlanamadı.");}
    finally{setCompareBusy(false);}
  }
  async function openPreview(file){
    if(previewBusy)return;
    const scope=folderScope;setPreviewBusy(file.id);setError("");
    try{
      const path="/file-hub/files/"+encodeURIComponent(file.id)+"/preview";
      let blob;
      if(isPsdFile(file)){
        const result=await apiFetch(path+"/request",{method:"POST",params:{...query,verified:"1"},timeoutMs:15000});
        if(result?.data?.status!=="READY")throw Error("Kalıp önizlemesi hazırlama sırasına alındı. Hazır olduğunda Önizle düğmesiyle açılır.");
        blob=await apiFetch(path,{params:query,responseType:"blob",timeoutMs:15000});
      }else if(extension(file)==="pdf"){
        blob=await apiFetch(filePath(modelId,file.id),{params:query,responseType:"blob",timeoutMs:25000});
      }else{
        blob=await apiFetch(path,{params:query,responseType:"blob",timeoutMs:15000});
      }
      const mime=String(blob?.type||"").toLowerCase();
      if(!blob?.size||!(mime.startsWith("image/")||mime==="application/pdf")||(isPsdFile(file)&&!mime.startsWith("image/")))throw Error("Doğrulanmış önizleme henüz hazır değil.");
      if(currentFolderScope.current!==scope)return;
      setPreview({url:URL.createObjectURL(blob),mime,name:file.fileName,isPsd:isPsdFile(file)});
    }catch(e){if(currentFolderScope.current===scope)setError(e?.message||"Önizleme açılamadı.");}
    finally{if(currentFolderScope.current===scope)setPreviewBusy("");}
  }
  async function prepareStaffPreview(file){
    if(previewBusy||readOnly||!isPsdFile(file)||file.role!=="OUTGOING_DESIGN")return;
    if(!window.confirm("Giden Desenler / PSD Önizleme klasöründeki aynı adlı PNG, bu PSD’nin güncel tam tuval görüntüsü mü?"))return;
    const scope=folderScope;setPreviewBusy(file.id);setError("");setNotice("");
    try{
      const result=await apiFetch("/desen/bridge/ready-png",{method:"POST",body:{mainCompanySlug:slug,modelId,assetId:file.id,confirmedContent:true},timeoutMs:45000});
      if(currentFolderScope.current!==scope)return;
      if(result?.data?.linked!==true)throw Error("Hazır PNG ilişkisi doğrulanamadı.");
      setNotice("Hazır PNG bağlandı: "+result.data.name+". Personel yalnız bu görseli açabilir.");
    }catch(e){if(currentFolderScope.current===scope)setError(e?.message||"Önizleme kuyruğu doğrulanamadı.");}
    finally{if(currentFolderScope.current===scope)setPreviewBusy("");}
  }
  async function downloadPreviewFile(file){
    if(previewBusy)return;const scope=folderScope;setPreviewBusy(file.id);setError("");let item;
    try{item=await previewBlob(file);if(currentFolderScope.current!==scope)return;const ext=item.mime==="image/png"?"png":item.mime==="image/webp"?"webp":item.mime==="application/pdf"?"pdf":"jpg";const link=document.createElement("a");link.href=item.url;link.download=file.fileName.replace(/\.[^.]+$/,"")+"_ONIZLEME."+ext;link.click();}
    catch(e){if(currentFolderScope.current===scope)setError(e?.message||"Önizleme indirilemedi.");}
    finally{if(item)window.setTimeout(()=>URL.revokeObjectURL(item.url),1500);if(currentFolderScope.current===scope)setPreviewBusy("");}
  }
  function downloadPreview(){
    if(!preview?.url)return;
    const ext=preview.mime==="application/pdf"?"pdf":preview.mime==="image/png"?"png":preview.mime==="image/webp"?"webp":"jpg";
    const link=document.createElement("a");link.href=preview.url;link.download=preview.name.replace(/\.[^.]+$/,"")+"_ONIZLEME."+ext;link.click();
  }
  async function openFile(file) {
    if(isPsdFile(file)){await openPreview(file);return;}
    setError("");
    try {
      const data = await apiFetch(filePath(modelId, file.id), { params: query, responseType: "blob", timeoutMs: 90000 });
      const url = URL.createObjectURL(data);
      const link = document.createElement("a");
      link.href = url; link.download = file.fileName || "dosya"; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (err) { setError(err?.message || "Dosya açılamadı."); }
  }

  const stateOf=f=>f.revision?.state||"";
  const visibleFiles=files.filter(f=>history||!["HISTORY","DETACHED"].includes(stateOf(f)));
  const candidatesFor=(file,groupOnly=false)=>files.filter(f=>f.revision?.relationId&&f.revision.relationId!==file?.revision?.relationId&&categoryOf(f)===categoryOf(file)&&stateOf(f)!=="DETACHED"&&(!groupOnly||f.revision.groupId===file.revision.groupId));
  const closeDialog=()=>{if(!revisionBusy&&!compareBusy){setRevisionDialog(null);setComparisonTarget("");}};
  return (
    <section className="ky-model-files" aria-label="Model kartı dosyaları">
      <div className="ky-model-files-head">
        <div><strong>Model dosyaları</strong><small>{files.length} bağlı dosya</small></div>
        <div className="ky-model-files-actions">
          <button type="button" onClick={refresh} disabled={loading || busy}>{loading ? "Okunuyor…" : "Yenile"}</button>
          <button type="button" onClick={()=>setHistory(v=>!v)} aria-pressed={history}><History size={15}/> {history?"Geçmişi gizle":"Sürüm geçmişi"}</button>
          {!readOnly&&<input ref={categoryInput} type="file" hidden onChange={e=>{const p=nextPick.current;pickFiles(e.target.files,false,p.role,p.parent);e.target.value="";}}/>}
        </div>
      </div>
      {!readOnly&&<div className={"ky-model-quickdrop "+(drag?"is-dragging":"")} onDragOver={e=>{e.preventDefault();if(!busy&&!incoming.length)setDrag(true);}} onDragLeave={()=>setDrag(false)} onDrop={async e=>{e.preventDefault();setDrag(false);if(busy||incoming.length)return;try{pickFiles(await filesFromDrop(e.dataTransfer));}catch(err){setError(err?.message||"Dosya okunamadı.");}}}><UploadCloud size={28}/><div><strong>Dosya veya klasörü sürükle bırak</strong><small>{modelName} · Drive arşivine ve aynı model kartına eklenir</small></div><button type="button" disabled={busy||incoming.length>0} onClick={()=>fileInput.current?.click()}>+ Dosya ekle</button><button type="button" disabled={busy||incoming.length>0} onClick={()=>folderInput.current?.click()}>Klasör ekle</button></div>}
      {!readOnly && <><button type="button" className="ky-model-tools-toggle" onClick={()=>setToolsOpen(v=>!v)} aria-expanded={toolsOpen}>{toolsOpen?"Dosya işlemlerini gizle":"Dosya işlemleri ▾"}</button><div hidden={!toolsOpen&&!expanded}>
        <div className="ky-model-folder-import">
          <div><strong>Drive'daki mevcut model klasörü</strong><small>Örn. MAMBI klasöründeki MAMBI.pdf + MAMBI FT ÖLÇÜ.pdf — kaynaklar kopyalanmaz.</small></div>
          <button type="button" onClick={checkDriveFolder} disabled={folderBusy||busy}>{folderBusy?"Kontrol ediliyor…":"Drive Klasörünü Tara"}</button>
          {previewInScope && <div className="ky-model-folder-preview">
            <span>{previewInScope.found||0} dosya bulundu · {previewInScope.alreadyLinked||0} zaten bağlı</span>
            <small>{previewInScope.folder}</small>
            {previewInScope.files?.length ? <>
              <fieldset disabled={folderBusy||busy}>
                <legend>Yalnız bu modele ait kaynakları seçin (en çok {Math.min(previewInScope.selectionLimit||30,30)})</legend>
                <ul>{previewInScope.files.map(file=><li key={file.id}>
                  <label>
                    <input type="checkbox" checked={selectedFolderIds.includes(file.id)}
                      disabled={!previewInScope.snapshot||!file.eligible||file.alreadyLinked||(!selectedFolderIds.includes(file.id)&&selectedFolderIds.length>=Math.min(previewInScope.selectionLimit||30,30))}
                      onChange={ev=>toggleFolderSource(file,ev.target.checked)} />
                    {file.fileName} <small>{file.relativePath}</small>
                    {file.alreadyLinked?" · Zaten bağlı":file.reason?" · "+file.reason:""}
                  </label>
                </li>)}</ul>
              </fieldset>
              <button type="button" onClick={linkDriveFolder} disabled={folderBusy||busy||!previewInScope.snapshot||selectedFolderIds.length===0}>
                {selectedFolderIds.length} Seçili Dosyayı Bağla
              </button>
            </> : <small>Uygun klasör kaydı bulunamadı. Drive File Hub taramasını ve klasör adını kontrol edin.</small>}
          </div>}
        </div>
        <details className="ky-model-psd-existing">
          <summary>Drive'da zaten bulunan giden PSD'yi bağla (büyük dosyalar için)</summary>
          <div className="ky-model-psd-search">
            <label>Dosya adı <input type="search" value={psdQuery} onChange={(ev)=>setPsdQuery(ev.target.value)} placeholder="Giden PSD dosya adında ara" /></label>
            <button type="button" disabled={psdBusy||psdQuery.trim().length<2} onClick={searchExistingPsd}>Drive Arşivinde Ara</button>
          </div>
          {!!psdItems.length && <div className="ky-model-psd-results">{psdItems.map((item)=>(
            <button type="button" key={item.id} className={selectedPsd?.id===item.id?"is-selected":""} onClick={()=>{
              setSelectedPsd(item);setRole("OUTGOING_DESIGN");
              setAssignments([{key:"primary",modelId:String(modelId),boy:"",printArea:""}]);setError("");setNotice("");
            }}>{item.fileName} · {(item.size/1048576).toFixed(1)} MB</button>
          ))}</div>}
          {selectedPsd && <div className="ky-model-files-editor">
            <strong>Seçilen PSD: {selectedPsd.fileName}</strong>
            {assignmentEditor}
            <div className="ky-model-files-actions">
              <button type="button" onClick={()=>setSelectedPsd(null)} disabled={psdBusy}>Vazgeç</button>
              <button type="button" onClick={linkExistingPsd} disabled={psdBusy}>{psdBusy?"Bağlanıyor…":"PSD Bağlantılarını Kaydet"}</button>
            </div>
          </div>}
        </details>
        <div
          className={`ky-model-files-drop ${drag ? "is-dragging" : ""}`}
          onDragEnter={(ev) => { ev.preventDefault(); setDrag(true); }}
          onDragOver={(ev) => { ev.preventDefault(); }}
          onDragLeave={(ev) => { ev.preventDefault(); setDrag(false); }}
          onDrop={async (ev) => {
            ev.preventDefault();setDrag(false);
            try{const dropped=await filesFromDrop(ev.dataTransfer);pickFiles(dropped);}
            catch(err){setError(err?.message||"Klasör okunamadı. Klasör Seç düğmesini kullanın.");}
          }}
        >
          <input ref={fileInput} type="file" hidden multiple accept=".jpg,.jpeg,.png,.webp,.pdf,.xml,.psd,.psb,.ai,.eps,.svg,.zip,.tif,.tiff" onChange={(ev) => { pickFiles(ev.target.files); ev.target.value = ""; }} />
          <input ref={folderInput} type="file" hidden multiple webkitdirectory="" onChange={(ev) => { pickFiles(ev.target.files,true); ev.target.value = ""; }} />
          <div className="ky-model-files-actions">
            <button type="button" onClick={() => fileInput.current?.click()} disabled={busy}>Dosya Ekle</button>
            <button type="button" onClick={() => folderInput.current?.click()} disabled={busy}>Klasör Seç</button>
          </div>
          <small>Dosyaları veya model klasörünü bu alana sürükleyebilirsiniz. Klasörün tüm dosyaları kendi adlarıyla tek model paketine girer.</small>
        </div></div>
      </>}
      {!readOnly && expanded && incoming.length > 0 && (
        <div className="ky-model-files-editor">
          {revisionParent&&<div className="ky-rev-callout"><RefreshCw size={16}/> Revize: {revisionParent.fileName} · Eski sürüm korunur.</div>}
          <label>Dosya türü
            <select value={role} onChange={(ev) => setRole(ev.target.value)} disabled={busy||folderMode||Boolean(revisionParent)}>{CATEGORIES.map(([code, title]) => <option key={code} value={code}>{title}</option>)}</select>
          </label>
          <div className="ky-model-files-selected">{incoming.map(({file,relative},i) => <span key={relative + file.name + i}>{relative||file.name} · {(file.size / 1048576).toFixed(1)} MB · {folderMode?modelSourceFileType(file.name):role}</span>)}</div>
          {isPsd && assignmentEditor}
          <div className="ky-model-files-actions">
            <button type="button" onClick={() => { setIncoming([]);setRevisionParent(null); setExpanded(false); }} disabled={busy}>Vazgeç</button>
            <button type="button" onClick={save} disabled={busy}>{busy ? `Kaydediliyor: ${busyFile}` : `${incoming.length} Dosyayı Drive'a Kaydet`}</button>
          </div>
        </div>
      )}
      {error && <p className="ky-model-files-error" role="alert">{error}</p>}
      {notice && <p className="ky-model-files-success" role="status">{notice}</p>}
      <div className="ky-model-files-list" aria-label="Model arşiv kaynakları">
        {loading?<p role="status">Model dosyaları okunuyor…</p>:null}
        {[...CATEGORIES,["OTHER","Diğer bağlı dosyalar"]].map(([code,title])=>{
          const list=visibleFiles.filter(f=>code==="OTHER"?!CATEGORIES.some(([known])=>known===categoryOf(f)):categoryOf(f)===code).sort((a,b)=>Number(stateOf(b)==="APPROVED")-Number(stateOf(a)==="APPROVED")||String(b.createdAt||"").localeCompare(String(a.createdAt||"")));
          if(code==="OTHER"&&!list.length)return null;
          const Icon=CATEGORY_ICONS[code]||FileText;
          return <section key={code} className="ky-file-section" onDragOver={e=>{if(!readOnly&&code!=="OTHER"){e.preventDefault();e.stopPropagation();}}} onDrop={async e=>{if(readOnly||code==="OTHER")return;e.preventDefault();e.stopPropagation();if(busy||incoming.length)return;try{pickFiles(await filesFromDrop(e.dataTransfer),false,code);}catch(err){setError(err?.message||"Dosya okunamadı.");}}}>
            <header className="ky-file-section-head"><h4><Icon size={18}/>{title} <span>{list.length}</span></h4>{!readOnly&&code!=="OTHER"&&<button type="button" disabled={busy||incoming.length>0} onClick={()=>chooseCategory(code)}>+ Ekle</button>}</header>
            {!loading&&!list.length?<p className="ky-file-empty">Henüz dosya yok. {readOnly?"":"Ekle veya buraya sürükle."}</p>:null}
            <ul className="ky-file-cards">{list.map(f=>{
              const state=stateOf(f),detached=state==="DETACHED",canManage=!readOnly&&f.revisionEditable&&!!f.revision?.relationId;
              const visual=["psd","psb","pdf","jpg","jpeg","png","webp"].includes(extension(f));
              const key=f.revision?.relationId||f.id;
              return <li key={key} data-state={state}>
                <div className="ky-file-card-top"><button type="button" className="ky-file-thumb" disabled={!visual||detached||Boolean(previewBusy)} onClick={()=>openPreview(f)} aria-label={f.fileName+" önizle"}>{!detached&&f.previewReady&&["jpg","jpeg","png","webp","psd","psb"].includes(extension(f))?<DesenImage src={"/api/file-hub/files/"+encodeURIComponent(f.id)+"/preview"} alt={f.fileName}/>:<FileText size={26}/>}</button><div className="ky-file-title"><span className="ky-file-kind">{extension(f).toUpperCase()}</span>{state&&<span className={"ky-rev-status "+state.toLowerCase()}>{REVISION_LABELS[state]||state}</span>}<strong title={f.fileName}>{f.fileName}</strong><small>{f.createdAt?new Date(f.createdAt).toLocaleDateString("tr-TR"):""}{f.size?" · "+(f.size/1048576).toFixed(1)+" MB":""}</small>{(f.variants||[]).map((v,i)=><small key={i}>{v.boy||""}{v.printArea?" · "+v.printArea:""}</small>)}</div></div>
                <div className="ky-file-card-actions">{visual&&!detached&&<button type="button" disabled={Boolean(previewBusy)} onClick={()=>openPreview(f)}><Eye size={14}/>{previewBusy===f.id?"Açılıyor…":"Önizle"}</button>}
                {canManage&&["CANDIDATE","HISTORY"].includes(state)&&<button type="button" className="ky-file-approve" disabled={Boolean(revisionBusy)} onClick={()=>{setRevisionDialog({file:f,action:"APPROVE"});setComparisonTarget("");}}><CheckCircle2 size={14}/>Onayla</button>}
                {canManage&&detached&&<button type="button" disabled={Boolean(revisionBusy)} onClick={()=>revisionAction(f,"RESTORE")}>Geri al</button>}
                {canManage&&!detached&&<details className="ky-file-more"><summary aria-label="Dosya işlemleri"><MoreHorizontal size={19}/></summary><div><button type="button" disabled={busy||incoming.length>0} onClick={()=>chooseCategory(code,f)}>Revize ekle</button>{state==="CANDIDATE"&&!f.revision.managed&&candidatesFor(f).length>0&&code!=="MODEL_IMAGE"&&<button type="button" onClick={()=>{setRevisionDialog({file:f,action:"GROUP"});setComparisonTarget("");}}>Önceki sürüme bağla</button>}{visual&&candidatesFor(f).some(x=>["psd","psb","pdf","jpg","jpeg","png","webp"].includes(extension(x)))&&<button type="button" onClick={()=>{setRevisionDialog({file:f,action:"COMPARE"});setComparisonTarget("");}}>Karşılaştır</button>}{isPsdFile(f)?<><button type="button" disabled={Boolean(previewBusy)} onClick={()=>downloadPreviewFile(f)}>Önizleme indir</button>{f.role==="OUTGOING_DESIGN"&&<button type="button" disabled={Boolean(previewBusy)} onClick={()=>prepareStaffPreview(f)}>Hazır PNG bağla</button>}</>:<button type="button" onClick={()=>openFile(f)}>İndir</button>}<button type="button" className="ky-file-danger" onClick={()=>{setRevisionDialog({file:f,action:"DETACH"});setComparisonTarget("");}}>Bağlantıyı kaldır</button></div></details>}
                {!canManage&&!detached&&<button type="button" disabled={Boolean(previewBusy)} onClick={()=>isPsdFile(f)?downloadPreviewFile(f):openFile(f)}>{isPsdFile(f)?"Önizleme indir":"İndir"}</button>}</div>
              </li>;
            })}</ul>
          </section>;
        })}
      </div>
      {revisionDialog&&<div className="ky-rev-overlay" role="presentation"><section className="ky-rev-dialog" role="dialog" aria-modal="true" aria-label="Dosya işlemi"><header><strong>{({APPROVE:"Onaylı sürüm seç",DETACH:"Bağlantıyı kaldır",GROUP:"Önceki sürüme bağla",COMPARE:"Dosyaları karşılaştır"})[revisionDialog.action]}</strong><button type="button" onClick={closeDialog} aria-label="Kapat"><X size={18}/></button></header><p>{revisionDialog.file.fileName}</p>{revisionDialog.action==="DETACH"?<p>Yalnız bu model ilişkisi kaldırılır. Orijinal Drive dosyası ve diğer modeller korunur.{stateOf(revisionDialog.file)==="APPROVED"?" Mevcut onay geri çekilir. Bağlı yerleşim teknik kontrole döner.":""}</p>:revisionDialog.action==="APPROVE"?<p>Seçili dosya bu revizyon grubunun onaylı sürümü olur. Önceki sürüm saklanır. Üretim teknik onayı ayrı kalır.</p>:<label>Diğer dosya<select value={comparisonTarget} onChange={e=>setComparisonTarget(e.target.value)}><option value="">Dosya seç</option>{candidatesFor(revisionDialog.file).filter(f=>revisionDialog.action!=="COMPARE"||["psd","psb","pdf","jpg","jpeg","png","webp"].includes(extension(f))).map(f=><option key={f.revision.relationId} value={f.revision.relationId}>{f.fileName} · {REVISION_LABELS[stateOf(f)]}</option>)}</select></label>}{error&&<p role="alert" className="ky-model-files-error">{error}</p>}<footer><button type="button" disabled={Boolean(revisionBusy)||compareBusy} onClick={closeDialog}>Vazgeç</button><button type="button" disabled={Boolean(revisionBusy)||compareBusy||(["GROUP","COMPARE"].includes(revisionDialog.action)&&!comparisonTarget)} onClick={()=>{const {file,action}=revisionDialog;const other=files.find(f=>f.revision?.relationId===comparisonTarget);if(action==="COMPARE")compareFiles(file,other);else if(action==="GROUP"&&other)revisionAction(file,action,{parentRelationId:other.revision.relationId,parentUpdatedAt:other.relationUpdatedAt});else revisionAction(file,action,{clearApproval:action==="DETACH"&&stateOf(file)==="APPROVED"});}}>{revisionBusy||compareBusy?"İşleniyor…":revisionDialog.action==="DETACH"?"Bağlantıyı kaldır":revisionDialog.action==="COMPARE"?"Karşılaştır":"Onayla"}</button></footer></section></div>}
      {compare&&<div className="ky-rev-overlay"><section className="ky-rev-dialog ky-compare-dialog" role="dialog" aria-modal="true" aria-label="Sürüm karşılaştırma"><header><strong>Sürüm karşılaştırma</strong><button type="button" onClick={()=>setCompare(null)}><X size={18}/> Kapat</button></header><div className="ky-compare-grid">{compare.items.map((item,i)=><div key={i}><strong>{item.name}</strong>{item.mime==="application/pdf"?<iframe src={item.url} title={item.name}/>:<img src={item.url} alt={item.name}/>}</div>)}</div></section></div>}
      {preview&&<section className="ky-file-preview" role="region" aria-label="Dosya önizlemesi"><header><strong>{preview.name}</strong><div><button type="button" onClick={downloadPreview}>Önizlemeyi indir</button><button type="button" onClick={()=>setPreview(null)}>Kapat</button></div></header>{preview.mime==="application/pdf"?<iframe src={preview.url} title={preview.name}/>:<img src={preview.url} alt={preview.name}/>}</section>}
    </section>
  );
}

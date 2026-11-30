import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiDelete, apiGet, apiPost, apiPut } from "../../../utils/api";
import { createMailDraft, listCommunicationFiles, listMailAccounts, sendMailDraft, saveMicrosoftOutlookDraft } from "../../../services/mailApi";
import { documentKey, matchingPdfFiles, matchingRecipientRoutes, makeInvoiceMailContent, parseRecipientEmails, invoiceMailEventId, parseDeliveryNumbers, INVOICE_MAIL_TEMPLATES, contactsForInvoiceRoute, routeContactRecipients } from "./invoiceMailRouting";
import "./invoiceMailWorkspace.css";

const unwrap = (value) => value?.data?.data ?? value?.data ?? value ?? [];
const emptyRoute = () => ({ id: "", customerName: "", groupCode: "", department: "", plannerName: "", plannerEmail: "", to: "", cc: "" });
const emptyContact = () => ({ id:"", firstName:"", lastName:"", email:"", phone:"", employeeNo:"", businessCenter:"", department:"", jobTitle:"", mobilePhone:"", phoneExtension:"", recipientKind:"TO", active:true });
const displayName = (row) => [row.customerName, row.groupCode, row.department, row.plannerName].filter(Boolean).join(" / ");
const isMailActive = (row) => String(row?.status || "").toUpperCase() === "ACTIVE" && Number(row?.provider_connected ?? row?.providerConnected ?? 0) === 1;
const stringifyEmails = (value) => (Array.isArray(value) ? value : []).join("; ");
const isOutlookActive = (row) => isMailActive(row) && String(row?.provider_type || row?.providerType || "").toUpperCase() === "MICROSOFT_365";

export default function InvoiceMailWorkspace({ activeMainCompany, selectedInvoice = null, hidePendingList = false }) {
  const companySlug = activeMainCompany?.slug || "";
  const modelId = selectedInvoice?.model_id || selectedInvoice?.modelId || "";
  const [routes, setRoutes] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [contactForm, setContactForm] = useState(emptyContact);
  const [savingContact, setSavingContact] = useState(false);
  const [templateId, setTemplateId] = useState("STANDARD");
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState("");
  const [routeId, setRouteId] = useState("");
  const [canonicalRoute,setCanonicalRoute]=useState(null);
  const [canonicalLoading,setCanonicalLoading]=useState(false);
  const [routeForm, setRouteForm] = useState(emptyRoute);
  const [manage, setManage] = useState(false);
  const [savingRoute, setSavingRoute] = useState(false);
  const [savingDefaults,setSavingDefaults]=useState(false);
  const [modelName, setModelName] = useState("");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [deliveryNo, setDeliveryNo] = useState("");
  const [toText, setToText] = useState("");
  const [ccText, setCcText] = useState("");
  const [bccText, setBccText] = useState("");
  const [subjectOverride, setSubjectOverride] = useState(null);
  const [bodyOverride, setBodyOverride] = useState(null);
  const [modelFiles, setModelFiles] = useState([]);
  const [invoiceFiles, setInvoiceFiles] = useState([]);
  const [deliveryFiles, setDeliveryFiles] = useState([]);
  const [invoiceAssetId, setInvoiceAssetId] = useState("");
  const [deliveryAssetIds, setDeliveryAssetIds] = useState({});
  const [draft, setDraft] = useState(null);
  const [sent, setSent] = useState(false);
  const [mailHistory, setMailHistory] = useState([]);
  const [working, setWorking] = useState(false);
  const [dispatchLocked, setDispatchLocked] = useState(false);
  const [acceptedDraft, setAcceptedDraft] = useState(null);
  const [linkNeedsRepair, setLinkNeedsRepair] = useState(false);
  const [linkRevision, setLinkRevision] = useState(0);
  const [remoteAttempt, setRemoteAttempt] = useState(null);
  const [pendingOpen,setPendingOpen]=useState(false);
  const [pendingCursor,setPendingCursor]=useState(null);
  const [pendingPage,setPendingPage]=useState(null);
  const [pendingError,setPendingError]=useState("");
  const [pendingRefresh,setPendingRefresh]=useState(0);
  const pendingIdentity=useRef(0);
  const [phase, setPhase] = useState("IDLE");
  const actionGuard = useRef(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [sendAcknowledged, setSendAcknowledged] = useState(false);
  const deliveryNos=useMemo(()=>{try{return parseDeliveryNumbers(deliveryNo);}catch{return [];}},[deliveryNo]);

  const refresh = useCallback(async () => {
    if (!companySlug) return;
    try {
      const [saved, mailAccounts, savedContacts] = await Promise.all([
        apiGet("/muhasebe/invoice-mail-routes", { mainCompanySlug: companySlug }),
        listMailAccounts(),
        apiGet("/muhasebe/invoice-mail-contacts", { mainCompanySlug: companySlug }),
      ]);
      const loaded = unwrap(saved);
      const available = unwrap(mailAccounts);
      const directory = unwrap(savedContacts);
      setRoutes(Array.isArray(loaded) ? loaded : []);
      setContacts(Array.isArray(directory) ? directory : []);
      setAccounts(Array.isArray(available) ? available : []);
      const enabled = (Array.isArray(available) ? available : []).filter(isOutlookActive);
      const preferred = enabled.find((row) => Number(row.is_default_send ?? row.isDefaultSend ?? 0) === 1) || enabled[0];
      setAccountId((current) => enabled.some((row) => row.id === current) ? current : preferred?.id || "");
      setError("");
    } catch (e) {
      setError(e?.message || "Alıcı profilleri, kişi listesi veya posta kutuları okunamadı.");
    }
  }, [companySlug]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    let cancelled=false;
    setModelFiles([]);
    if (!modelId || !companySlug) return undefined;
    listCommunicationFiles({q:modelId,take:200}).then((result) => {
      if (!cancelled) setModelFiles(Array.isArray(unwrap(result)) ? unwrap(result) : []);
    }).catch((e) => { if (!cancelled) setError(e?.message || "Model kartı dosya ilişkileri doğrulanamadı."); });
    return () => {cancelled=true;};
  }, [modelId,companySlug]);
  useEffect(() => {
    setInvoiceNo(String(selectedInvoice?.document_no || selectedInvoice?.invoiceNo || ""));
    setDeliveryNo((Array.isArray(selectedInvoice?.delivery_nos)?selectedInvoice.delivery_nos:[selectedInvoice?.delivery_no||selectedInvoice?.deliveryNo||""]).filter(Boolean).join("; "));
    setModelName(String(selectedInvoice?.model_name || selectedInvoice?.modelName || ""));
    setRouteForm((current) => ({ ...current, customerName: String(selectedInvoice?.party_name || current.customerName || "") }));
    setDraft(null); setSent(false); setInvoiceAssetId(""); setDeliveryAssetIds({});
    setSubjectOverride(null); setBodyOverride(null); setBccText("");
    setDispatchLocked(false); setPhase("IDLE"); setSendAcknowledged(false);
    setAcceptedDraft(null); setLinkNeedsRepair(false); setRemoteAttempt(null);
  }, [selectedInvoice]);

  const suggested = useMemo(() => {
    try { return makeInvoiceMailContent(modelName, invoiceNo, deliveryNo, templateId); }
    catch { return { subject: "", bodyText: "" }; }
  }, [modelName, invoiceNo, deliveryNo, templateId]);
  const subject = subjectOverride === null ? suggested.subject : subjectOverride;
  const bodyText = bodyOverride === null ? suggested.bodyText : bodyOverride;
  const invalidate = () => { setDraft(null); setSent(false); setNotice(""); setPhase("IDLE"); setSendAcknowledged(false); };
  const invalidateDocument = () => { invalidate(); setSubjectOverride(null); setBodyOverride(null); };
  useEffect(() => {
    let cancelled=false;
    const invoice=documentKey(invoiceNo);
    if (!modelId && !/^HKN[0-9]{8,18}$/.test(invoice)) {setMailHistory([]);return undefined;}
    const timer=window.setTimeout(async () => {
      try {
        const params={mainCompanySlug:companySlug};
        if (/^HKN[0-9]{8,18}$/.test(invoice)) params.invoiceNo=invoice;
        if (modelId) params.modelId=modelId;
        const result=unwrap(await apiGet("/muhasebe/invoice-mail-links",params));
        if (!cancelled) setMailHistory(Array.isArray(result)?result:[]);
      } catch {if(!cancelled)setMailHistory([]);}
    },300);
    return ()=>{cancelled=true;window.clearTimeout(timer);};
  },[companySlug,invoiceNo,modelId,sent,linkRevision]);
  // The persisted job, not the browser state, owns post-reload send status.
  useEffect(() => {
    let cancelled = false;
    const hkn = documentKey(invoiceNo);
    if (!companySlug || !/^HKN[0-9]{8,18}$/.test(hkn)) {
      setRemoteAttempt(null);
      return undefined;
    }
    const timer = window.setTimeout(async () => {
      try {
        const result = unwrap(await apiGet("/muhasebe/invoice-mail-dispatch-status", {
          mainCompanySlug: companySlug, invoiceNo: hkn,
        }));
        if (cancelled) return;
        setRemoteAttempt(result);
        if (result?.status && result.status !== "NOT_STARTED") {
          setDispatchLocked(true);
          if (result.providerAccepted) {
            setSent(true); setPhase("ACCEPTED");
            if (!result.linked && result.draftId) {
              setAcceptedDraft({
                id: result.draftId, invoiceNo: hkn, deliveryNos: result.deliveryNos || deliveryNos,
                modelId, modelName, routeId,
              });
              setLinkNeedsRepair(true);
            } else {
              setLinkNeedsRepair(false);
            }
          } else {
            setPhase("UNKNOWN_REVIEW_REQUIRED");
          }
        }
      } catch (e) {
        if (!cancelled) setError(e?.message || "Gönderim geçmişi okunamadı; gönderim güvenle doğrulanamıyor.");
      }
    }, 350);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [companySlug, invoiceNo, deliveryNos, modelId, modelName, routeId, sent, linkRevision]);

  // Refresh a provider-accepted job without creating another draft or send.
  useEffect(()=>{
    if(remoteAttempt?.status!=="ACCEPTED"||remoteAttempt?.sentVerified===true||!companySlug)return undefined;
    const no=documentKey(invoiceNo);
    if(!/^HKN[0-9]{8,18}$/.test(no))return undefined;
    let cancelled=false,inFlight=false;
    const timer=window.setInterval(async()=>{
      if(inFlight)return;
      inFlight=true;
      try{
        const result=unwrap(await apiGet("/muhasebe/invoice-mail-dispatch-status",{mainCompanySlug:companySlug,invoiceNo:no},{forceFresh:true}));
        if(!cancelled&&result?.sentVerified===true){setRemoteAttempt(result);setPendingRefresh(v=>v+1);}
      }catch{/* Remain unconfirmed. */}finally{inFlight=false;}
    },30000);
    return()=>{cancelled=true;window.clearInterval(timer);};
  },[companySlug,invoiceNo,remoteAttempt?.status,remoteAttempt?.sentVerified]);
  useEffect(()=>{
    setPendingCursor(null);setPendingPage(null);setPendingError("");
  },[companySlug]);
  useEffect(()=>{
    if(hidePendingList||!pendingOpen||!companySlug)return undefined;
    const identity=++pendingIdentity.current;
    let cancelled=false,inFlight=false;
    const load=async()=>{
      if(inFlight)return;
      inFlight=true;
      try{
        const result=unwrap(await apiGet("/muhasebe/invoice-mail-pending",{mainCompanySlug:companySlug,...(pendingCursor||{})}));
        if(!cancelled&&identity===pendingIdentity.current){
          if(!Array.isArray(result?.items))throw Error("Bekleyen fatura listesi doğrulanamadı.");
          setPendingPage(result);setPendingError("");
        }
      }catch(e){if(!cancelled&&identity===pendingIdentity.current)setPendingError(e?.message||"Bekleyen faturalar okunamadı.");}
      finally{inFlight=false;}
    };
    void load();
    const timer=window.setInterval(load,60000);
    return()=>{cancelled=true;window.clearInterval(timer);};
  },[hidePendingList,pendingOpen,companySlug,pendingCursor,pendingRefresh]);

  const chosenRoute = routes.find((row) => row.id === routeId);
  const account = accounts.find((row) => row.id === accountId);
  const possibleRoute = useMemo(() =>
    chosenRoute ? matchingRecipientRoutes(routes, chosenRoute.groupCode, chosenRoute.plannerName) : [],
  [routes, chosenRoute]);

  function chooseRoute(id) {
    setRouteId(id);
    const row = routes.find((item) => item.id === id);
    const recipients = routeContactRecipients(contacts, row);
    if(!canonicalRoute?.ready){setToText(stringifyEmails(recipients.to));setCcText(stringifyEmails(recipients.cc));setBccText("");}
    setContactForm(emptyContact());
    invalidate();
  }
  const roster = useMemo(() => contactsForInvoiceRoute(contacts, chosenRoute), [contacts, chosenRoute]);
  const selectedAddresses = useMemo(() =>
    new Set([toText, ccText].flatMap((value) => String(value || "").split(/[,;\n]+/))
      .map((email) => email.trim().toLowerCase()).filter(Boolean)), [toText, ccText]);
  function toggleContact(person, enabled) {
    const email=String(person.email||"").toLowerCase();
    const split=(value)=>String(value||"").split(/[,;\n]+/).map((v)=>v.trim()).filter(Boolean);
    const to=split(toText).filter((v)=>v.toLowerCase()!==email);
    const cc=split(ccText).filter((v)=>v.toLowerCase()!==email);
    if(enabled && person.active!==false && email){
      (String(person.recipientKind||"TO").toUpperCase()==="CC"?cc:to).push(email);
    }
    setToText([...new Set(to)].join("; "));
    setCcText([...new Set(cc)].join("; "));
    invalidate();
  }
  async function saveRecipientDefaults(){
    if(savingDefaults||working||dispatchLocked||!chosenRoute?.id)return;
    const targetId=chosenRoute.id;
    setSavingDefaults(true);setError("");setNotice("");
    try{
      const to=parseRecipientEmails(toText);
      const cc=String(ccText||"").trim()?parseRecipientEmails(ccText):[];
      const saved=unwrap(await apiPost("/muhasebe/invoice-mail-routes/"+encodeURIComponent(targetId)+"/recipient-defaults",{
        mainCompanySlug:companySlug,expectedUpdatedAt:chosenRoute.updatedAt,to,cc
      }));
      if(saved?.id!==targetId||saved.recipientDefaultsExplicit!==true)throw new Error("Varsayılan kayıt doğrulanamadı.");
      setRoutes(current=>current.map(row=>row.id===targetId?{...row,...saved}:row));
      setNotice("Son seçilen alıcılar bu grup ve sorumlu için varsayılan olarak kaydedildi.");
      invalidate();
    }catch(e){setError(e?.message||"Varsayılan alıcılar kaydedilemedi.");}
    finally{setSavingDefaults(false);}
  }
  async function saveCanonicalDefaults(){
    if(savingDefaults||working||dispatchLocked||!canonicalRoute?.ready||!canonicalRoute.responsibleContactId)return;
    const target={companyId:canonicalRoute.companyId,departmentCode:canonicalRoute.departmentCode,
      responsibleContactId:canonicalRoute.responsibleContactId,scope:"RESPONSIBLE",mainCompanySlug:companySlug};
    setSavingDefaults(true);setError("");setNotice("");
    try{
      const chosen=[...parseRecipientEmails(toText),...(ccText.trim()?parseRecipientEmails(ccText):[])];
      if(bccText.trim())throw new Error("Gizli alıcılar varsayılan kişi listesine kaydedilemez.");
      const config=unwrap(await apiGet("/isnet/business-settings/recipient-defaults",target));
      if(!config?.revision||!Array.isArray(config.contacts))throw new Error("Gerçek kişi kartı listesi doğrulanamadı.");
      const contactIds=chosen.map(address=>{
        const matches=config.contacts.filter(p=>String(p.email||"").trim().toLowerCase()===address&&p.canReceiveInvoiceMail===true&&p.canReceiveDispatchMail===true);
        if(matches.length!==1)throw new Error("Alıcı bu sorumlunun aktif ve yetkili kişi kartlarından seçilmeli.");
        return matches[0].id;
      });
      if(new Set(contactIds).size!==contactIds.length)throw new Error("Aynı alıcı iki kez seçilemez.");
      const result=unwrap(await apiPut("/isnet/business-settings/recipient-defaults",{
        ...target,expectedRevision:config.revision,invoiceRecipientContactIds:contactIds,dispatchRecipientContactIds:contactIds
      }));
      if(!result?.revision||!Array.isArray(result.invoiceRecipientContactIds)||contactIds.some(id=>!result.invoiceRecipientContactIds.includes(id))||
        !Array.isArray(result.dispatchRecipientContactIds)||contactIds.some(id=>!result.dispatchRecipientContactIds.includes(id)))throw new Error("Varsayılan kişi kaydı doğrulanamadı.");
      const fresh=unwrap(await apiGet("/muhasebe/invoice-mail-responsible-route",{mainCompanySlug:companySlug,invoiceNo:documentKey(invoiceNo),invoiceAssetId}));
      if(!fresh?.ready)throw new Error("Kaydedilen alıcılar tekrar çözümlenemedi.");
      setCanonicalRoute(fresh);invalidate();
      setNotice("Seçili kişiler gerçek model sorumlusu için varsayılan kaydedildi. Sonraki taslakta Kime listesine gelir.");
    }catch(e){setError(e?.message||"Varsayılan kişiler kaydedilemedi.");}
    finally{setSavingDefaults(false);}
  }
  async function saveContact() {
    if(savingContact || !chosenRoute)return;
    setSavingContact(true);setError("");setNotice("");
    try {
      await apiPost("/muhasebe/invoice-mail-contacts",{
        ...contactForm,mainCompanySlug:companySlug,customerName:chosenRoute.customerName,
        groupCode:chosenRoute.groupCode,
      });
      const fresh=unwrap(await apiGet("/muhasebe/invoice-mail-contacts",{mainCompanySlug:companySlug}));
      const next=Array.isArray(fresh)?fresh:[];
      setContacts(next);
      const recipients=routeContactRecipients(next,chosenRoute);
      if(!canonicalRoute?.ready){setToText(stringifyEmails(recipients.to));setCcText(stringifyEmails(recipients.cc));}
      setContactForm(emptyContact());
      invalidate();
      setNotice("Kişi kaydedildi; departmanın aktif alıcı listesi yenilendi.");
    } catch(e){setError(e?.message||"Kişi kaydedilemedi.");}
    finally{setSavingContact(false);}
  }
  function editContact(person){
    setContactForm({id:person.id,firstName:person.firstName,lastName:person.lastName,
      email:person.email,phone:person.phone||"",employeeNo:person.employeeNo||"",businessCenter:person.businessCenter||"",department:person.department||"",jobTitle:person.jobTitle||"",mobilePhone:person.mobilePhone||"",phoneExtension:person.phoneExtension||"",recipientKind:person.recipientKind||"TO",active:person.active!==false});
  }

  useEffect(() => {
    let cancelled = false;
    const wanted = documentKey(invoiceNo);
    setInvoiceFiles([]); setInvoiceAssetId("");
    if (!/^HKN[0-9]{8,18}$/.test(wanted) || !companySlug) return undefined;
    const timer = window.setTimeout(async () => {
      try {
        const result = unwrap(await listCommunicationFiles({ q: wanted, take: 100 }));
        if (cancelled) return;
        const matches = matchingPdfFiles(result, wanted, "HKN").filter((file) => !modelId || modelFiles.some((related) => related.id === file.id));
        setInvoiceFiles(matches);
        if (matches.length === 1) setInvoiceAssetId(matches[0].id);
      } catch (e) { if (!cancelled) setError(e?.message || "HKN dosyaları aranamadı."); }
    }, 300);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [invoiceNo, companySlug, modelId, modelFiles]);

  // Actual selected HKN and File Hub identity determine recipient defaults.
  useEffect(()=>{
    let cancelled=false;
    setCanonicalRoute(null);setCanonicalLoading(false);
    setToText("");setCcText("");setBccText("");setDraft(null);setSendAcknowledged(false);
    const no=documentKey(invoiceNo);
    if(!companySlug||!invoiceAssetId||!/^HKN[0-9]{8,18}$/.test(no))return undefined;
    setCanonicalLoading(true);
    apiGet("/muhasebe/invoice-mail-responsible-route",{mainCompanySlug:companySlug,invoiceNo:no,invoiceAssetId})
      .then(result=>{
        if(cancelled)return;
        const data=unwrap(result);
        setCanonicalRoute(data);
        if(data?.ready){
          setToText(stringifyEmails(data.recipients));
          if(Array.isArray(data.dispatchNos)&&data.dispatchNos.length)setDeliveryNo(data.dispatchNos.join("; "));
        }
      })
      .catch(e=>{if(!cancelled)setCanonicalRoute({ready:false,reason:e?.message||"Alıcı doğrulaması başarısız."});})
      .finally(()=>{if(!cancelled)setCanonicalLoading(false);});
    return()=>{cancelled=true;};
  },[companySlug,invoiceNo,invoiceAssetId]);

  useEffect(()=>{
    let cancelled=false;setDeliveryFiles([]);setDeliveryAssetIds({});
    if(!deliveryNos.length||!companySlug)return undefined;
    const timer=window.setTimeout(async()=>{
      try{
        const groups=await Promise.all(deliveryNos.map(no=>listCommunicationFiles({q:no,take:100})));
        if(cancelled)return;
        const files=groups.flatMap(result=>Array.isArray(unwrap(result))?unwrap(result):[]);
        // The HKN is shared: another model can own a DDM from this same invoice package.
        // Each PDF is still tenant/permission scoped by /mail/files and checked server-side.
        const matches=[...new Map(files.filter(file=>deliveryNos.some(no=>matchingPdfFiles([file],no,"DDM").length===1))
          .map(file=>[file.id,file])).values()];
        const selected={};
        deliveryNos.forEach(no=>{const found=matchingPdfFiles(matches,no,"DDM");if(found.length===1)selected[no]=found[0].id;});
        setDeliveryFiles(matches);setDeliveryAssetIds(selected);
      }catch(e){if(!cancelled)setError(e?.message||"DDM PDF dosyaları bulunamadı.");}
    },300);
    return()=>{cancelled=true;window.clearTimeout(timer);};
  },[deliveryNos,companySlug]);

  const editRoute = (row) => {
    setRouteForm({ id: row.id, customerName: row.customerName, groupCode: row.groupCode,
      department: row.department || "", plannerName: row.plannerName,
      plannerEmail: row.plannerEmail || "", to: stringifyEmails(row.to), cc: stringifyEmails(row.cc) });
    setManage(true);
  };

  const saveRoute = async () => {
    if (savingRoute) return;
    setSavingRoute(true); setError(""); setNotice("");
    try {
      const payload = {
        ...routeForm, mainCompanySlug: companySlug,
        to: parseRecipientEmails(routeForm.to),
        cc: String(routeForm.cc || "").trim() ? parseRecipientEmails(routeForm.cc) : [],
      };
      const saved = unwrap(await apiPost("/muhasebe/invoice-mail-routes", payload));
      setRouteForm(emptyRoute());
      setNotice("Grup ve alıcı profili KY ERP'ye kaydedildi.");
      await refresh();
      if (saved?.id) { setRouteId(saved.id); if(!canonicalRoute?.ready){setToText(stringifyEmails(saved.to));setCcText(stringifyEmails(saved.cc));} invalidate(); }
    } catch (e) {
      setError(e?.message || "Alıcı profili kaydedilemedi.");
    } finally { setSavingRoute(false); }
  };

  const removeRoute = async (row) => {
    if (!window.confirm(displayName(row) + " için alıcı profilini kaldırmak istiyor musunuz? Mevcut e-postalar silinmez.")) return;
    setError("");
    try {
      await apiDelete("/muhasebe/invoice-mail-routes/" + encodeURIComponent(row.id), { mainCompanySlug: companySlug });
      if (routeId === row.id) chooseRoute("");
      await refresh();
      setNotice("Alıcı profili kaldırıldı; geçmiş e-postalar korunur.");
    } catch (e) { setError(e?.message || "Alıcı profili kaldırılamadı."); }
  };

  const createVerifiedDraft = async () => {
    if (!canonicalRoute?.ready) throw new Error("Faturanın gerçek model sorumlusu ve alıcıları kesin doğrulanmalıdır.");
    if (!account || !isOutlookActive(account)) throw new Error("Aktif Microsoft Outlook gönderim hesabı seçin.");
    const content = makeInvoiceMailContent(modelName, invoiceNo, deliveryNos, templateId);
    const deliveryAssets=deliveryNos.map(no=>({deliveryNo:no,deliveryAssetId:deliveryAssetIds[no]||""}));
    if(!deliveryNos.length||!invoiceFiles.some(file=>file.id===invoiceAssetId)||deliveryAssets.some(item=>
       !matchingPdfFiles(deliveryFiles,item.deliveryNo,"DDM").some(file=>file.id===item.deliveryAssetId)))
      throw new Error("HKN ve bütün DDM PDF dosyalarını File Hub üzerinden doğrulayın.");
    const to = parseRecipientEmails(toText);
    const cc = String(ccText || "").trim() ? parseRecipientEmails(ccText) : [];
    const bcc = String(bccText || "").trim() ? parseRecipientEmails(bccText) : [];
    const finalSubject = String(subjectOverride === null ? content.subject : subjectOverride).trim();
    const finalBody = String(bodyOverride === null ? content.bodyText : bodyOverride).trim();
    if (!finalSubject || finalSubject.length > 250 || !finalBody || finalBody.length > 20000)
      throw new Error("Mail konusu ve mesajı zorunludur.");
    const logicalEventId = invoiceMailEventId(companySlug, invoiceNo, deliveryNos);
    const verified = unwrap(await apiPost("/muhasebe/invoice-mail-preflight", {
      mainCompanySlug: companySlug, accountId, routeId: "", modelId,
      invoiceNo: documentKey(invoiceNo), deliveryAssets,
      invoiceAssetId, subject: finalSubject, bodyText: finalBody,
      to, cc, bcc,
    }));
    if (verified?.verified !== true || verified?.logicalEventId !== logicalEventId)
      throw new Error("ERP gönderim ön kontrolü doğrulanamadı; mail gönderilmedi.");
    const created = unwrap(await createMailDraft({
      accountId, subject: finalSubject, bodyText: finalBody,
      recipients: { to, cc, bcc },
      attachmentRefs: [{ fileAssetId: invoiceAssetId }, ...deliveryAssets.map(item=>({fileAssetId:item.deliveryAssetId}))],
      mainCompanySlug: companySlug,
    }));
    if (!created?.id) throw new Error("Posta taslağı KY ERP'de doğrulanamadı.");
    const prepared = { ...created, to, cc, bcc, subject: finalSubject, bodyText: finalBody, invoiceAssetId, deliveryAssets,
      invoiceNo: documentKey(invoiceNo), deliveryNo: deliveryNos[0], deliveryNos, modelId, modelName, routeId:"" };
    setDraft(prepared);
    return prepared;
  };

  const persistInvoiceMailLink = (prepared) => apiPost("/muhasebe/invoice-mail-links", {
    mainCompanySlug: companySlug, draftId: prepared.id,
    invoiceNo: prepared.invoiceNo, deliveryNos: prepared.deliveryNos,
    modelId: prepared.modelId, modelName: prepared.modelName, routeId: prepared.routeId,
  });

  const repairLink = async () => {
    if (!acceptedDraft?.id || !linkNeedsRepair || working || actionGuard.current) return;
    actionGuard.current = true; setWorking(true); setError("");
    try {
      await persistInvoiceMailLink(acceptedDraft);
      setLinkNeedsRepair(false);
      setLinkRevision((current) => current + 1);
      setNotice("Mevcut mailin ERP yazışma bağı doğrulandı. Yeni e-posta gönderilmedi.");
    } catch (e) {
      setError((e?.message || "Yazışma bağı doğrulanamadı.") + " E-posta yeniden gönderilmedi.");
    } finally {
      actionGuard.current = false; setWorking(false);
    }
  };

  // A click on Gönder is the explicit send action. The provider draft remains
  // an invisible technical detail; Taslak Kaydet never initiates dispatch.
  const processMail = async (sendNow) => {
    if (actionGuard.current || working || dispatchLocked || sent) return;
    if (sendNow && !sendAcknowledged) {
      setError("Gönderimden önce alıcıları, HKN ve bütün DDM PDF eklerini kontrol edip onaylayın.");
      return;
    }
    actionGuard.current = true;
    let submitStarted = false;
    setWorking(true); setError(""); setNotice(""); setPhase("PREPARING");
    try {
      const prepared = draft || await createVerifiedDraft();
      // Saving to Outlook is independently retryable on the SAME canonical
      // KY ERP draft. If Graph fails, the prepared draft stays in state.
      const mirrored = unwrap(await saveMicrosoftOutlookDraft(prepared.id));
      if (!mirrored?.providerDraftId || mirrored?.sent)
        throw new Error("Outlook Taslaklar klasörüne kaydetme doğrulanamadı. Mail gönderilmedi.");
      if (!sendNow) {
        setPhase("DRAFT_SAVED");
        setNotice("Taslak KY ERP ve Outlook Taslaklar klasörüne kaydedildi. Mail gönderilmedi.");
        return;
      }
      const logicalEventId = invoiceMailEventId(companySlug, invoiceNo, deliveryNos);
      // A saved draft is NOT lasting permission to send. Re-check current
      // account/route/model/PDF ownership and duplicate lock immediately
      // before Graph, without creating a second draft or changing screens.
      const verified = unwrap(await apiPost("/muhasebe/invoice-mail-preflight", {
        mainCompanySlug: companySlug, accountId, routeId: "", modelId,
        invoiceNo: prepared.invoiceNo, deliveryAssets: prepared.deliveryAssets,
        invoiceAssetId: prepared.invoiceAssetId,
        subject: prepared.subject, bodyText: prepared.bodyText,
        to: prepared.to, cc: prepared.cc, bcc: prepared.bcc,
      }));
      if (verified?.verified !== true || verified?.logicalEventId !== logicalEventId) {
        throw new Error("Outlook gönderim ön kontrolü değişti; mail gönderilmedi.");
      }
      setDispatchLocked(true); setPhase("SENDING"); submitStarted = true;
      const result = unwrap(await sendMailDraft(prepared.id, logicalEventId));
      if (!["PROVIDER_ACCEPTED", "ACCEPTED"].includes(String(result?.status || "").toUpperCase()))
        throw new Error("Microsoft Graph gönderimi kabul ettiğini doğrulamadı.");
      setSent(true); setPhase("ACCEPTED"); setAcceptedDraft(prepared);
      try {
        await persistInvoiceMailLink(prepared);
        setLinkNeedsRepair(false);
        setLinkRevision((current) => current + 1);
        setNotice("Microsoft gönderim isteğini kabul etti. HKN ve ilgili DDM PDFleri ile model ilişkisi kaydedildi; teslim/okundu kanıtı değildir.");
      } catch (linkError) {
        setLinkNeedsRepair(true);
        setNotice("Microsoft isteği kabul etti; ERP yazışma bağı henüz doğrulanamadı: " +
          (linkError?.message || "Kayıt hatası") + ". Yalnız bağlantı kaydını yeniden doğrulayabilirsiniz; maili tekrar göndermeyin.");
      }
    } catch (e) {
      if (submitStarted) {
        setPhase("UNKNOWN_REVIEW_REQUIRED");
        setError((e?.message || "Gönderim sonucu belirsiz.") +
          " Tekrar gönderim kilitlendi. Mail & Dosyalar gönderim geçmişinden sonucu denetleyin.");
      } else {
        setPhase("ERROR");
        setError(e?.message || "Mail hazırlığı tamamlanamadı; herhangi bir gönderim başlatılmadı.");
      }
    } finally {
      actionGuard.current = false;
      setWorking(false);
    }
  };

  return <section className="invoice-mail-workspace">
    <header className="imw-head">
      <div><h3>Modelden Fatura / İrsaliye Maili</h3><p>İşNet belgesi → File Hub PDF → Outlook/Graph. Gönder tek tıkla ERP içinde çalışır; Taslak Kaydet ayrı işlemdir.</p></div>
      <button type="button" onClick={() => setManage((value) => !value)}>{manage ? "Alıcı Düzenini Kapat" : "Grup / Kişi Tanımları"}</button>
    </header>

    {error ? <p role="alert" className="imw-error">{error}</p> : null}
    {notice ? <p role="status" className="imw-notice">{notice}</p> : null}
    {!hidePendingList?<section className="imw-directory">
      <button type="button" onClick={()=>{setPendingOpen(v=>!v);setPendingCursor(null);setPendingPage(null);}}>{pendingOpen?"Bekleyen faturaları kapat":"Mail gönderimi doğrulanmamış faturalar"}</button>
      {pendingOpen?<div>
        <p>Yalnız doğrulanmış Outlook gönderimleri listeden düşer. Eski manuel gönderimler henüz eşleşmemiş olabilir.</p>
        {pendingError?<p role="alert" className="imw-error">{pendingError}</p>:null}
        {!pendingPage&&!pendingError?<p>Faturalar okunuyor...</p>:null}
        {pendingPage&&!pendingError?<div className="imw-directory-list">
          {pendingPage.items.map(row=><div key={row.id}><strong>{row.invoiceNo}</strong><small>{row.partyName} · {row.date} · {row.status==="ACCEPTED"?"Gönderilenler doğrulaması bekleniyor":row.status==="NOT_STARTED"?"KYERP gönderim kanıtı yok":"Gönderim kontrolü gerekli"}</small></div>)}
          {!pendingPage.items.length?<p>Bu sayfada doğrulama bekleyen fatura yok.{pendingPage.hasMore?" Sonraki kayıtları kontrol edebilirsiniz.":""}</p>:null}
        </div>:null}
        <div className="imw-actions">
          <button type="button" onClick={()=>{setPendingPage(null);setPendingCursor(null);setPendingRefresh(v=>v+1);}}>İlk sayfayı yenile</button>
          {pendingPage?.hasMore&&pendingPage?.nextCursor?<button type="button" onClick={()=>{setPendingCursor(pendingPage.nextCursor);setPendingPage(null);}}>Sonraki faturalar</button>:null}
        </div>
      </div>:null}
    </section>:null}

    {manage ? <section className="imw-directory">
      <h4>Grup ve fatura alıcıları</h4>
      <p>Planlamacı (modeli atayan kişi) ile faturayı işleyen kişi aynı olmak zorunda değildir. Alt grup ve departman bilgisini ayrı kaydedin.</p>
      <div className="imw-form-grid">
        <label>Müşteri / cari firma<input value={routeForm.customerName} onChange={(e) => setRouteForm({...routeForm,customerName:e.target.value})} placeholder="Müşteri firma" /></label>
        <label>Grup / alt ekip<input value={routeForm.groupCode} onChange={(e) => setRouteForm({...routeForm,groupCode:e.target.value})} placeholder="165-6" /></label>
        <label>Departman<input value={routeForm.department} onChange={(e) => setRouteForm({...routeForm,department:e.target.value})} placeholder="Pijama / CK1" /></label>
        <label>Modeli atayan planlamacı<input value={routeForm.plannerName} onChange={(e) => setRouteForm({...routeForm,plannerName:e.target.value})} placeholder="İsim soyisim" /></label>
        <label>Planlamacı e-postası<input type="email" value={routeForm.plannerEmail} onChange={(e) => setRouteForm({...routeForm,plannerEmail:e.target.value})} placeholder="İsteğe bağlı" /></label>
        <label>Fatura alıcıları (TO)<input value={routeForm.to} onChange={(e) => setRouteForm({...routeForm,to:e.target.value})} placeholder="mail1@firma.com; mail2@firma.com" /></label>
        <label>Bilgi (CC)<input value={routeForm.cc} onChange={(e) => setRouteForm({...routeForm,cc:e.target.value})} placeholder="İsteğe bağlı" /></label>
      </div>
      <div className="imw-actions"><button type="button" disabled={savingRoute} onClick={saveRoute}>{savingRoute ? "Kaydediliyor..." : routeForm.id ? "Alıcı Profilini Güncelle" : "Alıcı Profili Ekle"}</button><button type="button" onClick={() => setRouteForm(emptyRoute())}>Yeni / Temizle</button></div>
      <div className="imw-directory-list">{routes.map((row) => <div key={row.id}><strong>{displayName(row)}</strong><small>{stringifyEmails(row.to)}{row.cc?.length ? " · CC: " + stringifyEmails(row.cc) : ""}</small><span><button type="button" onClick={() => editRoute(row)}>Düzenle</button><button type="button" onClick={() => void removeRoute(row)}>Çıkar</button></span></div>)}{!routes.length ? <p>Henüz kayıtlı grup/alıcı profili yok.</p> : null}</div>

      <h4>Departmanın kişi listesi</h4>
      <p>Her kişi aynı firma içinde yalnız bir gruba bağlıdır. İzne çıkan kişiyi pasifleştirin; kaydı ve geçmiş yazışmaları silinmez.</p>
      <label>Firma / departman
        <select value={routeId} onChange={(e)=>chooseRoute(e.target.value)}>
          <option value="">Önce kayıtlı departmanı seçin</option>
          {routes.map((item)=><option key={item.id} value={item.id}>{displayName(item)}</option>)}
        </select>
      </label>
      {chosenRoute ? <>
        <div className="imw-form-grid">
          <label>Ad<input value={contactForm.firstName} onChange={(e)=>setContactForm({...contactForm,firstName:e.target.value})} /></label>
          <label>Soyad<input value={contactForm.lastName} onChange={(e)=>setContactForm({...contactForm,lastName:e.target.value})} /></label>
          <label>E-posta<input type="email" value={contactForm.email} onChange={(e)=>setContactForm({...contactForm,email:e.target.value})} /></label>
          <label>Telefon / iletişim<input value={contactForm.phone} onChange={(e)=>setContactForm({...contactForm,phone:e.target.value})} /></label>
          <label>Sicil No<input value={contactForm.employeeNo||""} onChange={(e)=>setContactForm({...contactForm,employeeNo:e.target.value})} /></label>
          <label>İşletme Merkezi<input value={contactForm.businessCenter||""} onChange={(e)=>setContactForm({...contactForm,businessCenter:e.target.value})} /></label>
          <label>Departman adı<input value={contactForm.department||""} onChange={(e)=>setContactForm({...contactForm,department:e.target.value})} /></label>
          <label>Görevi<input value={contactForm.jobTitle||""} onChange={(e)=>setContactForm({...contactForm,jobTitle:e.target.value})} /></label>
          <label>Cep telefonu<input value={contactForm.mobilePhone||""} onChange={(e)=>setContactForm({...contactForm,mobilePhone:e.target.value})} /></label>
          <label>Dahili numara<input value={contactForm.phoneExtension||""} onChange={(e)=>setContactForm({...contactForm,phoneExtension:e.target.value})} /></label>
          <label>Alıcı türü<select value={contactForm.recipientKind} onChange={(e)=>setContactForm({...contactForm,recipientKind:e.target.value})}><option value="TO">Kime (TO)</option><option value="CC">Bilgi (CC)</option></select></label>
          <label><input type="checkbox" checked={contactForm.active} onChange={(e)=>setContactForm({...contactForm,active:e.target.checked})} /> Aktif alıcı</label>
        </div>
        <div className="imw-actions">
          <button type="button" disabled={savingContact} onClick={()=>void saveContact()}>{savingContact?"Kaydediliyor...":contactForm.id?"Kişiyi Güncelle":"Kişi Ekle"}</button>
          <button type="button" onClick={()=>setContactForm(emptyContact())}>Yeni Kişi</button>
        </div>
        <div className="imw-directory-list">{roster.map((person)=><div key={person.id}>
          <strong>{person.firstName} {person.lastName} · {person.recipientKind==="CC"?"CC":"TO"} {person.active===false?"(Pasif)":""}</strong>
          <small>{person.email}{person.phone?" · "+person.phone:""}{person.employeeNo?" · Sicil No: "+person.employeeNo:""}{person.businessCenter?" · "+person.businessCenter:""}</small>
          <span><button type="button" onClick={()=>editContact(person)}>Düzenle</button></span>
        </div>)}{!roster.length?<p>Bu departmanda henüz kişi yok.</p>:null}</div>
      </>:null}

    </section> : null}

    <div className="imw-form-grid">
      <label>Gönderici posta hesabı<select disabled={working || dispatchLocked} value={accountId} onChange={(e) => { setAccountId(e.target.value); invalidate(); }}>
        <option value="">Hesap seçin</option>{accounts.filter(isOutlookActive).map((item) => <option key={item.id} value={item.id}>{item.email_address || item.display_name}</option>)}
      </select></label>
      <div className="imw-wide"><strong>Model sorumlusu / otomatik alıcılar</strong>
        <p>{canonicalLoading?"Gerçek fatura ve model ilişkileri doğrulanıyor...":canonicalRoute?.ready?"Departman: "+canonicalRoute.departmentCode+" · "+canonicalRoute.modelIds.length+" model":canonicalRoute?"Alıcılar doğrulanamadı: "+canonicalRoute.reason:"Önce gerçek HKN PDF dosyası seçin."}</p>
        {canonicalRoute?.ready ? <div className="imw-directory-list">{canonicalRoute.allowedRecipients.map(address=><label key={address}>
          <input type="checkbox" disabled={working||dispatchLocked} checked={selectedAddresses.has(address)} onChange={e=>toggleContact({email:address,recipientKind:"TO",active:true},e.target.checked)} /> {address}
        </label>)}</div>:null}
        {canonicalRoute?.ready&&canonicalRoute.responsibleContactId?<div className="imw-actions">
          <button type="button" disabled={savingDefaults||working||dispatchLocked} onClick={()=>void saveCanonicalDefaults()}>{savingDefaults?"Kaydediliyor...":"Seçili kişileri varsayılan kaydet"}</button>
          <small>Sonraki taslakta seçili kişiler Kime alanına gelir; CC/BCC dağılımı bu kayıtla kalıcılaştırılmaz.</small>
        </div>:null}
      </div>
      <label>Model adı<input disabled={working || dispatchLocked} value={modelName} onChange={(e) => {setModelName(e.target.value);invalidateDocument();}} placeholder="Model kartındaki ad" /></label>
      <label>HKN fatura no<input disabled={working || dispatchLocked} value={invoiceNo} onChange={(e) => {setInvoiceNo(e.target.value);invalidateDocument();}} placeholder="HKN2026..." /></label>
      <label>DDM irsaliye noları (; ile ayır)<input disabled={working || dispatchLocked} value={deliveryNo} onChange={(e) => {setDeliveryNo(e.target.value);invalidateDocument();}} placeholder="DDM2026...; DDM2026..." /></label>
      <label>HKN fatura PDF<select disabled={working || dispatchLocked} value={invoiceAssetId} onChange={(e) => {setInvoiceAssetId(e.target.value);invalidate();}}>
        <option value="">{invoiceFiles.length ? "PDF seçin" : "Tam HKN numarasıyla File Hub'da dosya aranıyor / bulunamadı"}</option>
        {invoiceFiles.map((file) => <option key={file.id} value={file.id}>{file.file_name} · {file.provider_type || "Dosya"}</option>)}
      </select></label>
      {deliveryNos.map(no=><label key={no}>DDM {no} PDF
        <select disabled={working||dispatchLocked} value={deliveryAssetIds[no]||""}
          onChange={e=>{setDeliveryAssetIds(current=>({...current,[no]:e.target.value}));invalidate();}}>
          <option value="">Doğrulanmış PDF seçin</option>
          {matchingPdfFiles(deliveryFiles,no,"DDM").map(file=><option key={file.id} value={file.id}>{file.file_name} · {file.provider_type||"Dosya"}</option>)}
        </select>
      </label>)}
      <label>Faturayı alanlar (TO)<textarea disabled={working || dispatchLocked} value={toText} onChange={(e) => {setToText(e.target.value);invalidate();}} rows={2} placeholder="Alıcı profili seçildiğinde doldurulur, değiştirilebilir" /></label>
      <label>Bilgi alıcıları (CC)<textarea disabled={working || dispatchLocked} value={ccText} onChange={(e) => {setCcText(e.target.value);invalidate();}} rows={2} placeholder="Gerekli diğer alıcılar" /></label>
      <label>Gizli bilgi (BCC)<textarea disabled={working || dispatchLocked} value={bccText} onChange={(e) => {setBccText(e.target.value);invalidate();}} rows={2} placeholder="İsteğe bağlı" /></label>
      {!canonicalRoute?.ready && chosenRoute && roster.length ? <div className="imw-wide">
        <strong>Departman alıcıları — tek tıkla seç / çıkar</strong>
        <div className="imw-actions"><button type="button" disabled={savingDefaults||working||dispatchLocked} onClick={()=>void saveRecipientDefaults()}>{savingDefaults?"Kaydediliyor...":"Seçili alıcıları varsayılan kaydet"}</button></div>
        <small>Son kaydedilen Kime ve Bilgi alıcıları sonraki taslağa gelir. Yeni kişi önce kişi kartından eklenir.</small>
        <div className="imw-directory-list">{roster.map((person)=>
          <label key={person.id}>
            <input type="checkbox" disabled={working || dispatchLocked || person.active===false}
              checked={person.active!==false && selectedAddresses.has(String(person.email||"").toLowerCase())}
              onChange={(e)=>toggleContact(person,e.target.checked)} />
            {" "}{person.firstName} {person.lastName} · {person.email} ({person.recipientKind||"TO"}) {person.active===false?"— İzinli / pasif":""}
          </label>)}</div>
      </div> : null}
      <label>Hazır konu ve mesaj şablonu
        <select disabled={working || dispatchLocked} value={templateId} onChange={(e)=>{setTemplateId(e.target.value);setSubjectOverride(null);setBodyOverride(null);invalidate();}}>
          {INVOICE_MAIL_TEMPLATES.map((t)=><option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
      </label>
      <label>Mail konusu<input disabled={working || dispatchLocked} value={subject} maxLength={250} onChange={(e) => {setSubjectOverride(e.target.value);invalidate();}} placeholder="Konu" /></label>
      <label className="imw-wide">Mail mesajı<textarea disabled={working || dispatchLocked} value={bodyText} rows={5} onChange={(e) => {setBodyOverride(e.target.value);invalidate();}} placeholder="Alıcıya iletilecek mesaj" /></label>
    </div>

    {modelId ? <p className="imw-foot">Model kartı bağlantısı: {modelName || "Seçili model"}. Yalnız bu modele File Hub üzerinden gerçekten bağlı HKN/DDM PDF dosyaları seçilebilir.</p> : null}
    {possibleRoute.length > 1 ? <p className="imw-error">Aynı grupta birden çok kişi var; doğru planlamacı ve fatura alıcısını ayrıca kontrol edin.</p> : null}
    <div className="imw-preview">
      <strong>{remoteAttempt?.sentVerified === true ? "Outlook Gönderilenler doğrulandı" : phase === "ACCEPTED" ? "Microsoft kabul etti — Gönderilenler doğrulaması bekleniyor" : phase === "DRAFT_SAVED" ? "Taslak kaydedildi — gönderilmedi" : "Gönderim önizlemesi"}</strong>
      <p>Hesap: {account?.email_address || "Henüz seçilmedi"} · Konu: {subject || "Eksik"}</p>
      <p>TO: {toText || "Eksik"}{ccText ? " · CC: " + ccText : ""}{bccText ? " · BCC: " + bccText : ""}</p>
      <p>Ekler: {invoiceFiles.find(file=>file.id===invoiceAssetId)?.file_name||"HKN PDF seçilmedi"} / {deliveryNos.map(no=>deliveryFiles.find(file=>file.id===deliveryAssetIds[no])?.file_name||no+" PDF seçilmedi").join(" / ")}</p>
    </div>
    <div className="imw-send-review">
      <label><input type="checkbox" checked={sendAcknowledged} disabled={working || dispatchLocked || sent}
        onChange={(event) => setSendAcknowledged(event.target.checked)} />
        Alıcıları, HKN ve bütün DDM PDF eklerini, konu ve mesajı bu ekranda kontrol ettim. Gönderim onayım sadece bu hazırlık içindir.
      </label>
      <small>Önizleme ve taslak aynı ekranda kalır. "Outlook Taslaklarına Kaydet" mail göndermez; "Gönder" Microsoft Graph'a açık gönderim isteğidir.</small>
    </div>
    <div className="imw-actions">
      <button type="button" disabled={!accountId || !canonicalRoute?.ready || canonicalLoading || working || dispatchLocked || sent} onClick={() => void processMail(false)}>Outlook Taslaklarına Kaydet</button>
      <button type="button" disabled={!accountId || !canonicalRoute?.ready || canonicalLoading || !sendAcknowledged || working || dispatchLocked || sent} className="imw-send" onClick={() => void processMail(true)}>
        {phase === "PREPARING" ? "Hazırlanıyor..." : phase === "SENDING" ? "Gönderiliyor..." : phase === "ACCEPTED" ? (remoteAttempt?.sentVerified === true ? "Gönderildi" : "Gönderilenler bekleniyor") : "Gönder"}
      </button>
    </div>
    {linkNeedsRepair && acceptedDraft?.id ? <div className="imw-actions">
      <button type="button" disabled={working} onClick={() => void repairLink()}>ERP Gönderim Kaydını Onar (mail göndermez)</button>
    </div> : null}
    {remoteAttempt?.status === "ACCEPTED" && remoteAttempt?.sentVerified !== true ? <p className="imw-foot">Microsoft isteği kabul etti. Gönderilenler kaydında aynı alıcılar ve PDF içerikleri doğrulanmadan mail tamamlandı sayılmaz.</p> : null}
    {remoteAttempt?.status === "ACCEPTED" && !remoteAttempt?.linked && !remoteAttempt?.draftId ?
      <p className="imw-foot">Önceki gönderim kabul edilmiş ancak ilişki kaydı eksik. Bu gönderimi başlatan kullanıcı veya yönetici ilişkiyi doğrulamalıdır.</p> : null}
    {phase === "UNKNOWN_REVIEW_REQUIRED" ? <p className="imw-error" role="alert">Gönderim sonucu belirsiz. Bu ekranda yeniden gönderme kapalıdır; önce kayıtları uzlaştırın.</p> : null}
    {mailHistory.length ? <section className="imw-history"><strong>Fatura / model yazışma geçmişi</strong>{mailHistory.map((item) => <div key={item.draftId}><span>{item.invoiceNo} · {item.modelName || modelName} · {item.recordedAt ? new Date(item.recordedAt).toLocaleDateString("tr-TR") : ""}</span><small>{Array.isArray(item.to) ? item.to.join("; ") : ""} · Microsoft sağlayıcı kabulü; teslim kanıtı değil</small></div>)}</section> : null}
    <p className="imw-foot">PDF kaynakları önce File Hub ve model bağıyla denetlenir. Taslak hiçbir zaman e-Fatura/e-İrsaliye resmî gönderimi değildir. Tekrar gönderim iş anahtarıyla engellenir.</p>
  </section>;
}

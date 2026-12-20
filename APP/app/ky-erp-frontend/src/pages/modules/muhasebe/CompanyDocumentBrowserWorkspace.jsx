import {useCallback,useEffect,useRef,useState} from 'react';
import {apiGet,apiPatch,getApiActiveMainCompanySlug} from '../../../utils/api';
import {canonicalCompanySlug} from '../../../utils/companyIdentity';
import {getEBelgePool,getEBelgeDetail,getEBelgeFilePreview} from '../../../services/eBelgeApi';
import CompanyDocumentBrowser from './CompanyDocumentBrowser.js';
import {verifiedBillingRoles,verifiedBrowserDetail,verifiedOriginalBytes,verifiedCompanyProfile,verifiedPartyDefaults} from './companyDocumentBrowserAdapter.js';
import './companyDocumentBrowser.css';
const unwrap=v=>v?.ok===true&&Object.hasOwn(v,'data')?v.data:v;
const current=scope=>{if(!scope.tenant||getApiActiveMainCompanySlug()!==scope.tenant)throw Error('Ana firma değişti.');};
export default function CompanyDocumentBrowserWorkspace({activeMainCompany,direction,family,supplierOnly=false,refreshKey=0,onOpenDocument}){
 const tenant=canonicalCompanySlug(activeMainCompany);
 const [period,setPeriod]=useState({from:'',to:''});const {from,to}=period;const key=JSON.stringify([tenant,direction,family,from,to]);
 const [state,setState]=useState({key:'',snapshot:null,error:'',busy:false});const sequence=useRef(0);
 const load=useCallback(async()=>{const scope={tenant,direction,family},seq=++sequence.current;setState(s=>({key,snapshot:s.key===key?s.snapshot:null,error:'',busy:true}));try{current(scope);if(from&&to&&from>to)throw Error('Tarih aralığı geçersiz.');
   const filter=direction==='OUTGOING'&&family==='INVOICE'?'OUTGOING_EINVOICE':`${direction}_${family}`;
   let snapshot=await getEBelgePool({mainCompanySlug:tenant,direction,filter,officialOnly:true,companyBrowser:'1',browserFamily:family,...(from?{from}:{}),...(to?{to}:{})},{forceFresh:true});current(scope);
   if(snapshot?.tenant!==tenant||snapshot.direction!==direction||snapshot.family!==family||snapshot.complete!==true)throw Error('Belge kapsamı doğrulanamadı.');
   if(direction==='INCOMING'&&family==='DISPATCH'){const b=unwrap(await apiGet('/muhasebe/incoming-dispatches/billing',{mainCompanySlug:tenant,_ts:Date.now()}));current(scope);snapshot=verifiedBillingRoles(snapshot,b);}
   if(seq===sequence.current)setState({key,snapshot,error:'',busy:false});
 }catch(e){if(seq===sequence.current)setState({key,snapshot:null,error:e.message||'Belge kapsamı okunamadı.',busy:false});}},[tenant,direction,family,key,from,to]);
 const invalidate=useCallback(()=>{sequence.current++;},[]);
 useEffect(()=>{void load();return invalidate;},[load,refreshKey,invalidate]);
 useEffect(()=>{const onRefresh=()=>void load();window.addEventListener('kyerp:accounting-refresh',onRefresh);return()=>window.removeEventListener('kyerp:accounting-refresh',onRefresh);},[load]);
 const readDetail=async({scope,documentId})=>{current(scope);const raw=await getEBelgeDetail(documentId,scope.tenant);current(scope);return verifiedBrowserDetail(raw,scope,documentId);};
 const readFile=async({scope,documentId,assetId})=>{const detail=await readDetail({scope,documentId});const blob=await verifiedOriginalBytes(detail,scope,documentId,assetId,async id=>{current(scope);const result=await getEBelgeFilePreview(id);current(scope);return result;});current(scope);return {...scope,documentId,assetId,blob};};
 const readCompany=async({scope,companyId})=>{current(scope);const raw=unwrap(await apiGet(`/muhasebe/firma-profilleri/${encodeURIComponent(companyId)}`,{mainCompanySlug:scope.tenant,companyBrowser:'1',_ts:Date.now()},{forceFresh:true}));current(scope);const profile=verifiedCompanyProfile(raw,scope,companyId);let defaults=null;try{const settings=unwrap(await apiGet('/e-belge/operator-party-defaults',{mainCompanySlug:scope.tenant,partyId:companyId},{forceFresh:true}));current(scope);defaults=verifiedPartyDefaults(settings,scope,companyId);}catch{/* Optional existing settings unavailable, no inferred defaults. */}current(scope);return {...profile,defaults};};
 const saveCompany=async({scope,companyId,expectedUpdatedAt,changes})=>{current(scope);const result=unwrap(await apiPatch(`/muhasebe/firma-profilleri/${encodeURIComponent(companyId)}`,{...changes,mainCompanySlug:scope.tenant,expectedUpdatedAt}));current(scope);if(result?.id!==companyId||result.tenant!==scope.tenant||!result.updatedAt||result.updatedAt===expectedUpdatedAt)throw Error('Kayıt makbuzu doğrulanamadı.');const saved=await readCompany({scope,companyId});if(saved.updatedAt!==result.updatedAt)throw Error('Kayıt başka işlemle değişti; yeniden açın.');return saved;};
 const scope={tenant,direction,family};
 const ready=state.key===key&&state.snapshot;
 return <><section className="cdb cdb-period"><label>Başlangıç<input type="date" value={from} onChange={e=>setPeriod(p=>({...p,from:e.target.value}))}/></label><label>Bitiş<input type="date" value={to} onChange={e=>setPeriod(p=>({...p,to:e.target.value}))}/></label><button type="button" onClick={load} disabled={state.busy}>Yenile</button><small>Boş dönem: mevcut e-Belge aktif başlangıç sınırı.</small></section>{ready?<><div role="status">{state.busy?'Firma belge listesi güncelleniyor…':''}</div><CompanyDocumentBrowser key={key} scope={scope} snapshot={state.snapshot} initialRole={supplierOnly?'SUPPLIER':'ALL'} supplierOnly={supplierOnly} onOpenDocument={onOpenDocument} periodManaged readDetail={readDetail} readFile={readFile} readCompany={readCompany} saveCompany={saveCompany} onProfileChanged={()=>window.dispatchEvent(new CustomEvent('kyerp:accounting-refresh',{detail:{source:'firma-belge'}}))}/></>:<section className="cdb" role={state.key===key&&state.error?'alert':'status'}>{state.key===key&&state.error?state.error:'Firma belgeleri okunuyor…'}</section>}</>;
}

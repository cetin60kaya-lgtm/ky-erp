// Fixed production read methods. Never sends or modifies official documents.
// XML parser shared by extraction from existing bounded SOAP implementation.
import {createHash} from "node:crypto";
import {LIVE_ENDPOINTS,LIVE_NOT_BEFORE} from "./live-wsdl-probe.mjs";
const fail=(code,details={})=>{throw Object.assign(Error(code),{code,...details})};
const esc=s=>String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&apos;");
function unescape(s){return s.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g,m=>{const named={"&amp;":"&","&lt;":"<","&gt;":">","&quot;":'"',"&apos;":"'"};if(named[m])return named[m];const n=m.startsWith("&#x")?parseInt(m.slice(3,-1),16):Number(m.slice(2,-1));if(!Number.isInteger(n)||n<1||n>0x10ffff)fail("XML_ENTITY");return String.fromCodePoint(n);});}
export function parseSoapXml(xml){
 if(typeof xml!=="string"||xml.length>12000000||/<!DOCTYPE|<!ENTITY/i.test(xml))fail("XML_LIMIT");
 const doc={children:[],ns:{xml:"http://www.w3.org/XML/1998/namespace"},text:""},stack=[doc];
 const token=/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<\/[A-Za-z_][\w.:-]*\s*>|<[A-Za-z_][\w.:-]*(?:[^"'<>]|"[^"]*"|'[^']*')*>|[^<]+/gy;
 let pos=xml.charCodeAt(0)===0xfeff?1:0,count=0;
 while(pos<xml.length){token.lastIndex=pos;const m=token.exec(xml);if(!m)fail("XML_SYNTAX");pos=token.lastIndex;const t=m[0],parent=stack.at(-1);
  if(t.startsWith("<!--")||t.startsWith("<?"))continue;
  if(t.startsWith("<![CDATA[")){parent.text+=t.slice(9,-3);continue;}
  if(t.startsWith("</")){if(stack.length===1||parent.raw!==t.slice(2,-1).trim())fail("XML_CLOSE");stack.pop();continue;}
  if(!t.startsWith("<")){parent.text+=unescape(t);continue;}
  if(++count>120000||stack.length>80)fail("XML_LIMIT");
  const tag=t.match(/^<([A-Za-z_][\w.:-]*)/),raw=tag[1],tail=t.slice(tag[0].length,t.endsWith("/>")?-2:-1),attrs={},ns={...parent.ns};
  const ar=/\s+([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gy;let at=0;
  while(at<tail.length){if(!tail.slice(at).trim())break;ar.lastIndex=at;const a=ar.exec(tail);if(!a||Object.hasOwn(attrs,a[1]))fail("XML_ATTR");at=ar.lastIndex;attrs[a[1]]=unescape(a[2]??a[3]);if(a[1]==="xmlns")ns[""]=attrs[a[1]];else if(a[1].startsWith("xmlns:"))ns[a[1].slice(6)]=attrs[a[1]];}
  const parts=raw.split(":");if(parts.length>2||(parts.length===2&&!ns[parts[0]]))fail("XML_NAMESPACE");
  const node={raw,local:parts.at(-1),uri:ns[parts.length===2?parts[0]:""]||"",attrs,ns,text:"",children:[]};parent.children.push(node);if(!t.endsWith("/>"))stack.push(node);
 }
 if(stack.length!==1||doc.children.length!==1||doc.text.trim())fail("XML_ROOT");return doc.children[0];
}

const S="http://schemas.xmlsoap.org/soap/envelope/",T="http://tempuri.org/",M="http://schemas.datacontract.org/2004/07/EInvoice.Service.Model",W="http://schemas.xmlsoap.org/wsdl/",X="http://www.w3.org/2001/XMLSchema",B="http://schemas.xmlsoap.org/wsdl/soap/";
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const defs={INVOICE_IN:["SearchInvoice","Invoice","Incoming","Invoices","InvoiceDate"],INVOICE_OUT:["SearchInvoice","Invoice","Outgoing","Invoices","InvoiceDate"],ARCHIVE_OUT:["SearchArchiveInvoice","Invoice",null,"ArchiveInvoices","InvoiceDate"],DISPATCH_IN:["SearchDespatchAdvice","DespatchAdvice","Incoming","DespatchAdvices","DespatchAdviceDate"],DISPATCH_OUT:["SearchDespatchAdvice","DespatchAdvice","Outgoing","DespatchAdvices","DespatchAdviceDate"]};
const nodes=(n,l,u)=>n?.children.filter(c=>c.local===l&&(!u||c.uri===u))||[];
const one=(n,l,u)=>{const a=nodes(n,l,u);if(a.length!==1)fail("SOAP_FIELD_INVALID");return a[0]};
const scalar=(n,l,u)=>{const a=one(n,l,u);if(a.children.length)fail("SOAP_SCALAR_INVALID");return a.text.trim()};
const descendants=(n,l,u)=>[...nodes(n,l,u),...n.children.flatMap(c=>descendants(c,l,u))];
function boundedDate(s){if(typeof s!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(s)||new Date(s+"T00:00:00Z").toISOString().slice(0,10)!==s)fail("DATE_INVALID");return Date.parse(s+"T00:00:00Z")}
async function responseText(response,limit){if(response.status!==200||!response.body)fail(response.status===429?"NETWORK_RATE_LIMIT":response.status>=500?"NETWORK_HTTP_5XX":"NETWORK_HTTP_ERROR",{httpStatus:response.status,phase:"SOAP_HTTP"});const reader=response.body.getReader();const parts=[];let size=0;try{while(true){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>limit){await reader.cancel();fail("SIZE_LIMIT")}parts.push(Buffer.from(r.value))}}finally{reader.releaseLock()}return new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts))}
let cached=null,cachedAt=0,cachedFetcher=null;
async function contract(fetcher){if(cached&&cachedFetcher===fetcher&&Date.now()-cachedAt<600000)return cached;const xml=await responseText(await fetcher(LIVE_ENDPOINTS.InvoiceService+"?singleWsdl",{method:"GET",redirect:"error",signal:AbortSignal.timeout(15000)}),4000000);const root=parseSoapXml(xml);if(root.local!=="definitions"||root.uri!==W)fail("WSDL_INVALID");cached=root;cachedAt=Date.now();cachedFetcher=fetcher;return root}
export function verifyOperation(root,op,fields){
 const actions=descendants(root,"operation",W).filter(n=>n.attrs.name===op).flatMap(n=>nodes(n,"operation",B)).map(n=>n.attrs.soapAction);
 if(!actions.length||actions.some(a=>a!==T+"IInvoiceService/"+op))fail("WSDL_ACTION_CHANGED");
 const schemas=descendants(root,"schema",X),wrapper=schemas.filter(n=>n.attrs.targetNamespace===T).flatMap(n=>nodes(n,"element",X)).filter(n=>n.attrs.name===op);
 if(wrapper.length!==1)fail("WSDL_WRAPPER_CHANGED");
 const requests=descendants(wrapper[0],"element",X).filter(n=>n.attrs.name==="request");
 if(requests.length!==1)fail("WSDL_REQUEST_CHANGED");
 const req=requests[0],model=schemas.filter(n=>n.attrs.targetNamespace===M);
 // Actual live WCF request types extend the (currently empty) BaseRequest.
 // Resolve declared QNames, not just a matching local name from another namespace.
 function modelType(decl,attr){
  const q=String(decl.attrs[attr]||"").split(":");
  if(q.length!==2||decl.ns[q[0]]!==M||!q[1])fail("WSDL_REQUEST_CHANGED");
  const types=model.flatMap(n=>nodes(n,"complexType",X)).filter(n=>n.attrs.name===q[1]);
  if(types.length!==1)fail("WSDL_REQUEST_CHANGED");return types[0];
 }
 function directSequence(n){
  if(n.children.length!==1||n.children[0].uri!==X||n.children[0].local!=="sequence")fail("WSDL_REQUEST_CHANGED");
  const seq=n.children[0];
  if(seq.children.some(c=>c.uri!==X||c.local!=="element"||c.attrs.ref))fail("WSDL_REQUEST_CHANGED");
  return seq.children;
 }
 const type=modelType(req,"type");
 let elements;
 if(type.children.length===1&&type.children[0].uri===X&&type.children[0].local==="complexContent"){
  const content=type.children[0];
  if(content.children.length!==1||content.children[0].uri!==X||content.children[0].local!=="extension")fail("WSDL_REQUEST_CHANGED");
  const extension=content.children[0],base=modelType(extension,"base");
  if(base.attrs.name!=="BaseRequest"||base===type)fail("WSDL_REQUEST_CHANGED");
  // BaseRequest is intentionally empty in the live contract. Do not silently
  // ignore newly introduced fields, attributes, nested inheritance or restrictions.
  if(directSequence(base).length!==0)fail("WSDL_REQUIRED_FIELD_CHANGED");
  elements=directSequence(extension);
 }else elements=directSequence(type);
 const ordered=elements.map(n=>n.attrs.name);
 if(ordered.some(n=>!n)||new Set(ordered).size!==ordered.length||fields.some(f=>!ordered.includes(f)))fail("WSDL_FIELD_ORDER_CHANGED");
 if(elements.some(n=>n.attrs.minOccurs!=="0"&&!fields.includes(n.attrs.name)))fail("WSDL_REQUIRED_FIELD_CHANGED");
 return ordered.filter(n=>fields.includes(n));
}
function envelope(op,body){return '<s:Envelope xmlns:s="'+S+'"><s:Body><'+op+' xmlns="'+T+'"><request xmlns:a="'+M+'">'+body+'</request></'+op+'></s:Body></s:Envelope>'}
const el=(k,v)=>"<a:"+k+">"+esc(v)+"</a:"+k+">";
async function soap(fetcher,op,body,limit=4000000){
 let r;
 try{r=await fetcher(LIVE_ENDPOINTS.InvoiceService,{method:"POST",redirect:"error",signal:AbortSignal.timeout(20000),headers:{"Content-Type":"text/xml; charset=utf-8",SOAPAction:'"'+T+'IInvoiceService/'+op+'"'},body:envelope(op,body)})}
 catch(e){fail(e?.name==="TimeoutError"||e?.name==="AbortError"?"NETWORK_TIMEOUT":"NETWORK_UNAVAILABLE",{phase:"SOAP_HTTP"})}
 const root=parseSoapXml(await responseText(r,limit));
 if(root.local!=="Envelope"||root.uri!==S)fail("SOAP_ENVELOPE_INVALID",{phase:"SOAP_ENVELOPE",httpStatus:r.status});
 const bodyNode=one(root,"Body",S);
 if(bodyNode.children.length!==1)fail("SOAP_BODY_INVALID",{phase:"SOAP_ENVELOPE",httpStatus:r.status});
 const fault=nodes(bodyNode,"Fault",S)[0];
 if(fault){const faultCode=nodes(fault,"faultcode")[0]?.text?.trim()||"",server=/(?:^|:)Server$/.test(faultCode);fail(server?"SOAP_SERVER_FAULT":"SOAP_CLIENT_FAULT",{phase:"SOAP_RESULT",httpStatus:r.status,providerResult:server?"SERVER_FAULT":"CLIENT_FAULT"})}
 const result=one(one(bodyNode,op+"Response",T),op+"Result",T),providerResult=scalar(result,"Result",M);
 if(providerResult!=="Success"){
  const status=["Error","Failure","Failed"].includes(providerResult)?providerResult.toUpperCase():"NON_SUCCESS";
  const numeric=nodes(result,"ErrorCode",M)[0]?.text?.trim()||nodes(result,"ResultCode",M)[0]?.text?.trim()||"";
  fail("PROVIDER_RESULT_REJECTED",{phase:"SOAP_RESULT",httpStatus:r.status,providerResult:status,...(/^\d{1,6}$/.test(numeric)?{providerCode:numeric}:{})});
 }
 return result;
}
export function officeReadFailure(e,phase="READ"){
 const raw=String(e?.code||e?.message||"");
 const code=e?.name==="TimeoutError"||e?.name==="AbortError"?"NETWORK_TIMEOUT":e?.name==="TypeError"?"NETWORK_UNAVAILABLE":/^(?:PROVIDER|SOAP|WSDL|PAGING|XML|DATE|COMPANY|DOCUMENT|NETWORK|SIZE|SOURCE|IDENTITY|RESPONSE)_[A-Z0-9_]{1,60}$/.test(raw)?raw:"PROVIDER_READ_FAILED";
 const diagnostic={phase:e?.phase||phase};
 if(Number.isInteger(e?.httpStatus)&&e.httpStatus>=100&&e.httpStatus<=599)diagnostic.httpStatus=e.httpStatus;
 if(["FAILURE","ERROR","FAILED","NON_SUCCESS","SERVER_FAULT","CLIENT_FAULT"].includes(e?.providerResult))diagnostic.providerResult=e.providerResult;
 if(typeof e?.providerCode==="string"&&/^\d{1,6}$/.test(e.providerCode))diagnostic.providerCode=e.providerCode;
 return {error:code,diagnostic};
}
export async function readOfficeTask(task,fetcher=fetch){return readOfficePage(task,fetcher,null)}
// Creation-time mode is intentionally private to the bounded read-only QA probe.
// Existing worker tasks keep their issue-date contract until end-to-end acceptance.
async function readOfficePage(task,fetcher,creationWindow){
 const {jobId,source,page,from,to,taxCode,fence,attemptId}=task||{};
 const out={jobId,source,page,fence,...(typeof attemptId==="string"&&UUID.test(attemptId)?{attemptId}:{}),ok:false};let phase="IDENTITY";
 try{
  if(Date.now()<LIVE_NOT_BEFORE||!UUID.test(jobId||"")||!UUID.test(fence||"")||!/^\d{10,11}$/.test(taxCode||"")||!Number.isInteger(page)||page<1||page>250||boundedDate(to)-boundedDate(from)<0||boundedDate(to)-boundedDate(from)>30*86400000)fail("SOURCE_INVALID");
  phase="WSDL";const wsdl=await contract(fetcher);
  if(source==="COMPANY"){
   verifyOperation(wsdl,"GetCompany",["CompanyTaxCode"]);
   phase="SOAP_RESULT";const r=await soap(fetcher,"GetCompany",el("CompanyTaxCode",taxCode));phase="IDENTITY";
   if(scalar(r,"VknTckn",M)!==taxCode)fail("COMPANY_IDENTITY_UNVERIFIED");
   return {...out,ok:true,companyVerified:true};
  }
  const d=defs[source];if(!d)fail("SOURCE_INVALID");
  const [op,base,direction,listName,dateName]=d,dir=base+"Direction",filter=creationWindow?"CreationDate":"Date",max="Max"+base+filter,min="Min"+base+filter;
  const order=verifyOperation(wsdl,op,["CompanyTaxCode",...(direction?[dir]:[]),max,min,"PagingRequest","ResultSet"]);
  const values={CompanyTaxCode:el("CompanyTaxCode",taxCode),[dir]:direction?el(dir,direction):"",[max]:el(max,creationWindow?creationWindow.toUtc:to+"T23:59:59.999+03:00"),[min]:el(min,creationWindow?creationWindow.fromUtc:from+"T00:00:00+03:00"),PagingRequest:"<a:PagingRequest>"+el("PageNumber",page)+el("RecordsPerPage",20)+"</a:PagingRequest>",ResultSet:"<a:ResultSet>"+el("IsPDFIncluded","false")+el("IsXMLIncluded","false")+"</a:ResultSet>"};
  const body=order.map(k=>values[k]).join("");
  phase="SOAP_RESULT";const r=await soap(fetcher,op,body);phase="PAGING";
  // Some archive contracts use Invoices rather than ArchiveInvoices; no other fallback.
  const lists=r.children.filter(c=>c.uri===M&&[listName,...(source==="ARCHIVE_OUT"?["Invoices"]:[])].includes(c.local));
  if(lists.length!==1)fail("SOAP_LIST_INVALID");
  const list=lists[0],rows=list.children,pg=nodes(r,"PagingResponse",M);
  // Empty result without paging is only accepted when an explicit list is present and empty.
  if(pg.length!==1||!pg[0].children.length){if(source==="ARCHIVE_OUT"&&page===1&&!rows.length)return {...out,ok:true,total:0,ids:[]};fail("PAGING_MISSING")}
  const p=pg[0],readNum=k=>{const v=scalar(p,k,M);if(!/^\d+$/.test(v))fail("PAGING_INVALID");return Number(v)};
  const total=readNum("TotalNumberOfRecords"),pages=readNum("TotalNumberOfPages");
  if(readNum("PageNumber")!==page||readNum("RecordsPerPage")!==20||total>5000||pages!==Math.ceil(total/20)||rows.length!==Math.min(20,Math.max(0,total-(page-1)*20)))fail("PAGING_INCONSISTENT");
  const issueDates=[];
  const ids=rows.map(n=>{const id=scalar(n,"ETTN",M).toLowerCase(),date=scalar(n,dateName,M).slice(0,10);if(!UUID.test(id))fail("DOCUMENT_IDENTITY_INVALID");
   if(creationWindow){boundedDate(date);const created=explicitCreationTime(scalar(n,base+"CreationDate",M));if(created<creationWindow.start||created>creationWindow.end)fail("DATE_CREATION_OUTSIDE_WINDOW");issueDates.push(date);}
   else if(date<from||date>to)fail("DOCUMENT_IDENTITY_INVALID");return id;});
  if(new Set(ids).size!==ids.length)fail("PAGING_DUPLICATE");
  return {...out,ok:true,total,ids,...(creationWindow?{issueDates}:{})};
 }catch(e){return {...out,...officeReadFailure(e,phase)}}
}

function explicitCreationTime(value){
 // An offset-free WCF date is not assumed to be UTC or Istanbul time.
 if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,7})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(value))fail("DATE_CREATION_TIMEZONE_REQUIRED");
 boundedDate(value.slice(0,10));const ms=Date.parse(value);if(!Number.isFinite(ms))fail("DATE_INVALID");return ms;
}
/** Bounded, read-only live-contract QA. No uploads, cursor advancement,
 * ERP writes, or document IDs in the returned receipt. */
export async function probeOfficeCreationWindow(input,fetcher=fetch){
 const {taxCode,source,fromUtc,toUtc}=input||{};
 try{
  if(!["INVOICE_IN","DISPATCH_IN"].includes(source)||!/^\d{10,11}$/.test(taxCode||""))fail("SOURCE_INVALID");
  const start=explicitCreationTime(fromUtc),end=explicitCreationTime(toUtc);
  if(new Date(start).toISOString()!==fromUtc||new Date(end).toISOString()!==toUtc||end<=start||end-start>86400000||end>Date.now())fail("DATE_CREATION_WINDOW_INVALID");
  const task={jobId:crypto.randomUUID(),fence:crypto.randomUUID(),taxCode,source,page:1,from:fromUtc.slice(0,10),to:toUtc.slice(0,10)};
  const company=await readOfficeTask({...task,source:"COMPANY"},fetcher);
  if(!company.ok)return {ok:false,source,error:company.error,diagnostic:company.diagnostic};
  const window={fromUtc,toUtc,start,end},seen=new Set();let total=null,olderIssueDates=0,pages=0;
  for(let page=1;page<=5;page++){
   const result=await readOfficePage({...task,page},fetcher,window);
   if(!result.ok)return {ok:false,source,error:result.error,diagnostic:result.diagnostic};
   if(total!==null&&total!==result.total)fail("PAGING_INCONSISTENT");
   total=result.total;if(total>100)fail("PAGING_PROBE_LIMIT");
   for(let i=0;i<result.ids.length;i++){const id=result.ids[i];if(seen.has(id))fail("PAGING_DUPLICATE");seen.add(id);if(result.issueDates[i]<task.from)olderIssueDates++;}
   pages=page;
   if(seen.size===total)return {ok:true,source,total,pages,olderIssueDates,fromUtc,toUtc,companyVerified:true};
  }
  fail("PAGING_PROBE_LIMIT");
 }catch(e){return {ok:false,source:["INVOICE_IN","DISPATCH_IN"].includes(source)?source:null,...officeReadFailure(e,"READ")}}
}

function decodeFile(value){if(typeof value!=="string"||!value.length)return null;const s=value.replace(/\s/g,"");if(s.length>11000000||!(/^[A-Za-z0-9+/]*={0,2}$/.test(s))||s.length%4!==0)fail("DOCUMENT_ENCODING_INVALID");const b=Buffer.from(s,"base64");if(b.toString("base64")!==s)fail("DOCUMENT_ENCODING_INVALID");return b}
export async function readOfficeArchiveTask(task,fetcher=fetch){
 const form=new FormData();for(const k of ["jobId","source","ettn","fence"])form.set(k,String(task?.[k]||""));
 try{
  const {source,ettn,from,to,taxCode,jobId,fence}=task||{},d=defs[source];
  if(!d||!UUID.test(ettn||"")||!UUID.test(jobId||"")||!UUID.test(fence||"")||!/^\d{10,11}$/.test(taxCode||"")||boundedDate(to)-boundedDate(from)<0||boundedDate(to)-boundedDate(from)>30*86400000)fail("SOURCE_INVALID");
  const [op,base,direction,listName,dateName]=d,dir=base+"Direction",max="Max"+base+"Date",min="Min"+base+"Date",wsdl=await contract(fetcher);
  const order=verifyOperation(wsdl,op,["CompanyTaxCode","Ettn",...(direction?[dir]:[]),max,min,"PagingRequest","ResultSet"]);
  const values={CompanyTaxCode:el("CompanyTaxCode",taxCode),Ettn:el("Ettn",ettn),[dir]:direction?el(dir,direction):"",[max]:el(max,to+"T23:59:59.999+03:00"),[min]:el(min,from+"T00:00:00+03:00"),PagingRequest:"<a:PagingRequest>"+el("PageNumber",1)+el("RecordsPerPage",1)+"</a:PagingRequest>",ResultSet:"<a:ResultSet>"+el("IsPDFIncluded","true")+el("IsXMLIncluded","true")+"</a:ResultSet>"};
  const body=order.map(k=>values[k]).join("");
  const r=await soap(fetcher,op,body,12000000);
  const lists=r.children.filter(c=>c.uri===M&&[listName,...(source==="ARCHIVE_OUT"?["Invoices"]:[])].includes(c.local));
  if(lists.length!==1||lists[0].children.length!==1)fail("DOCUMENT_IDENTITY_INVALID");
  const n=lists[0].children[0],date=scalar(n,dateName,M).slice(0,10);
  if(scalar(n,"ETTN",M).toLowerCase()!==ettn||date<from||date>to)fail("DOCUMENT_IDENTITY_INVALID");
  const xb=decodeFile(scalar(n,base+"Xml",M));if(!xb||xb.length>8*1024*1024)fail("DOCUMENT_XML_MISSING");
  const root=parseSoapXml(new TextDecoder("utf-8",{fatal:true}).decode(xb)),ubl="urn:oasis:names:specification:ubl:schema:xsd:",type=source.startsWith("DISPATCH")?"DespatchAdvice":"Invoice";
  if(root.local!==type||root.uri!==ubl+type+"-2"||scalar(root,"UUID",ubl+"CommonBasicComponents-2").toLowerCase()!==ettn)fail("DOCUMENT_IDENTITY_INVALID");
  form.set("xml",new Blob([xb],{type:"application/xml"}),"original.xml");
  if(task.reconcile===true){
   if(source==="ARCHIVE_OUT"){
    const status=scalar(n,"Status",M);if(!/^[A-Za-z0-9_]{1,80}$/.test(status))fail("DOCUMENT_STATUS_INVALID");form.set("providerStatus",status);
    for(const [field,name] of [["ApprovalStatus","archiveApprovalStatus"],["ReportSendingStatus","archiveReportStatus"],["SendingStatus","archiveSendingStatus"]]){const v=scalar(n,field,M);if(!/^[A-Za-z0-9_]{1,80}$/.test(v))fail("DOCUMENT_STATUS_INVALID");form.set(name,v)}
    for(const [field,name] of [["IsCanceled","archiveCanceled"],["IsContested","archiveContested"]]){const v=scalar(n,field,M);if(!["true","false","1","0"].includes(v))fail("DOCUMENT_STATUS_INVALID");form.set(name,v==="true"||v==="1"?"true":"false")}
   }else{
   const status=scalar(n,"Status",M),detail=scalar(n,"DetailStatus",M);
   if(!/^[A-Za-z0-9_]{1,80}$/.test(status)||!/^[A-Za-z0-9_]{1,80}$/.test(detail))fail("DOCUMENT_STATUS_INVALID");
   form.set("providerStatus",status);form.set("providerDetailStatus",detail);
   }
  }
  let pb=null,pdfState="INVALID";const pdfNodes=nodes(n,base+"Pdf",M);
  try{if(pdfNodes.length===0)pdfState="MISSING";else if(pdfNodes.length===1&&!pdfNodes[0].children.length){const raw=pdfNodes[0].text.trim();if(!raw)pdfState="MISSING";else{pb=decodeFile(raw);if(pb&&pb.length+xb.length<=8*1024*1024&&/^%PDF-\d\.\d/.test(pb.subarray(0,8).toString("ascii"))){form.set("pdf",new Blob([pb],{type:"application/pdf"}),"original.pdf");pdfState="AVAILABLE"}}}}catch{/* Invalid is not missing. */}
  form.set("pdfState",pdfState);
  if(task.strictOriginalPair===true){
   if(pdfState!=="AVAILABLE"||!pb)fail("DOCUMENT_PDF_MISSING");
   const issueDate=scalar(root,"IssueDate",ubl+"CommonBasicComponents-2"),documentNo=scalar(root,"ID",ubl+"CommonBasicComponents-2");
   if(issueDate!==date)fail("DOCUMENT_IDENTITY_INVALID");
   const hash=b=>createHash("sha256").update(b).digest("hex");
   // Bound to the exact single SOAP row and bytes, not a separate PDF search.
   form.set("originalPairProof",JSON.stringify({version:1,jobId,fence,source,ettn,date,documentNo,taxHash:hash(taxCode),xmlSha256:hash(xb),pdfSha256:hash(pb)}));
  }
  form.set("result","OK");
 }catch(e){form.delete("xml");form.delete("pdf");form.delete("originalPairProof");form.set("result","FAILED");const code=String(e?.code||e?.message||"");form.set("errorCode",/^(?:PROVIDER|SOAP|WSDL|PAGING|XML|DATE|COMPANY|DOCUMENT|NETWORK|SIZE|SOURCE|IDENTITY|RESPONSE)_[A-Z0-9_]{1,60}$/.test(code)?code:"DOCUMENT_READ_FAILED")}
 return form;
}

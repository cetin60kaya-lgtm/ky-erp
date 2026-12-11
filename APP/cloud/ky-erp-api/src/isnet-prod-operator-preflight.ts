// One preparation record per canonical draft; original XML only in private R2 staging.
// Operator input supplies missing structured addresses, never provider proof or arbitrary XML.
import {buildProdUblFromOperatorDraft,buildSourceLinkedProdUbl,buildArchiveProdUbl} from "./isnet-operator-ubl.ts";
import {normalizeDraft,type DraftKind} from "./e-belge-draft-core.ts";
import {resolveOfficialSourceAllocations,officialSourceAtomicGuard,type OfficialSourceProof} from "./isnet-official-source-proof.ts";
import {queuePreparedLiveSend,liveSendStatus} from "./isnet-prod-send-queue.ts";
import {prodDraftEditGuard} from "./isnet-prod-send-journal.ts";
import {officeFenceCondition,officeLeaseKey,OFFICE_LEASE_SCOPE,OFFICE_HEARTBEAT_SCOPE,type OfficeFence,type VerifiedOfficeDevice} from "./isnet-office-coordinator.ts";
import {LIVE_SEND_CONTRACT_SHA256} from "./isnet-live-send-contract.ts";
import {LIVE_ENDPOINTS} from "./isnet-live-contract.ts";
type DB=Cloudflare.Env["DB"];type Bucket=Cloudflare.Env["FILES"];
type Row=Record<string,any>;
const SCOPE="ISNET_PROD_PREPARATION_V1",ADDRESS_HASH="f241ca3b9f469aa985fd1986c5641eaedf453e02dc9051f5e6e0c67ecb19ea4f",UBL="cb583941b8a8a239c59902c6bc455c0f75d48f2bb81d7d3fbe1ae827f981f7db",GIB="e0fd9136cadbb79bd29f286c7ff80c6f2202ce1a0354338d0bf0739dd88dc29e";
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,HASH=/^[a-f0-9]{64}$/,tax=/^\d{10,11}$/,safeTenant=/^[A-Za-z0-9_-]{1,100}$/;
const clean=(v:unknown)=>typeof v==="string"?v.trim():"";
const digest=async(v:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v))),x=>x.toString(16).padStart(2,"0")).join("");
const key=(tenant:string,id:string)=>SCOPE+":"+JSON.stringify([tenant,id]);
const objectKey=(tenant:string,id:string)=>"isnet-private-send/"+tenant+"/prepare-"+id+".json";
const nowIso=()=>new Date().toISOString();
const assert=(ok:unknown,code:string)=>{if(!ok)throw Error(code)};
function identity(tenant:string,id:string){assert(safeTenant.test(tenant)&&UUID.test(id),"LIVE_PREP_IDENTITY")}
type DraftRow={id:string;kind:DraftKind;provider_key:string;party_company_id:string;payload:string;version:number;state:string};
type Parties={sender:{id:string;name:string;taxNo:string;taxOffice:string;address:string};receiver:{id:string;name:string;taxNo:string;taxOffice:string;address:string}};
type Prep={id:string;tenant:string;draftId:string;version:number;kind:"E_FATURA"|"E_IRSALIYE"|"E_ARSIV";ettn:string;contentSha256:string;payloadSha256:string;snapshotSha256:string;partiesSha256:string;createdBy:string;createdAt:string;expiresAt:number;status:"QUEUED"|"VALIDATING"|"READY_FOR_APPROVAL"|"ARCHIVE_VALIDATED_REVIEW_REQUIRED"|"REVIEW_REQUIRED";attempt?:{id:string;deviceId:string;instanceId:string;fence:string;at:number};error?:string;evidence?:Row;sourceProofSha256?:string};
type Payload={xml:string;senderTax:string;receiverTax:string;preferredTag?:string;sourceProof?:OfficialSourceProof};
type SourceReader=(assetId:string)=>Promise<string|Uint8Array>;
async function snapshot(db:DB,tenant:string,id:string){
 identity(tenant,id);
 const row=await db.prepare("SELECT id,kind,provider_key,party_company_id,payload,version,state FROM accounting_document_drafts WHERE main_company_slug=? AND id=?").bind(tenant,id).first<DraftRow>();
 assert(row&&row.provider_key==="ISNET"&&row.state==="CHECKED"&&["INVOICE","DISPATCH"].includes(row.kind),"LIVE_CHECKED_DRAFT_REQUIRED");
 const d=row!,payload=JSON.parse(d.payload),normalized=normalizeDraft(payload,d.kind);
 // Linked sources can enter the preparation flow; approval remains gated separately.
 assert(!normalized.blockingWarnings.length,"LIVE_DRAFT_CONTROL_REQUIRED");
 const [a,b]=await Promise.all([
 db.prepare("SELECT id,name,legal_name,tax_number,tax_office,address FROM main_companies WHERE slug=? AND is_active=1 LIMIT 2").bind(tenant).all<Row>(),
 db.prepare("SELECT id,name,tax_no,tax_office,address FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL AND is_active=1 LIMIT 2").bind(tenant,d.party_company_id).all<Row>()
 ]);
 assert(a.results.length===1&&b.results.length===1,"LIVE_PARTY_REQUIRED");
 const s=a.results[0]!,r=b.results[0]!;
 const parties:Parties={sender:{id:clean(s.id),name:clean(s.legal_name)||clean(s.name),taxNo:clean(s.tax_number),taxOffice:clean(s.tax_office),address:clean(s.address)},receiver:{id:clean(r.id),name:clean(r.name),taxNo:clean(r.tax_no),taxOffice:clean(r.tax_office),address:clean(r.address)}};
 assert(tax.test(parties.sender.taxNo)&&tax.test(parties.receiver.taxNo)&&parties.sender.taxNo!==parties.receiver.taxNo&&parties.receiver.id===normalized.partyId&&clean(payload.partyTaxNo)===parties.receiver.taxNo,"LIVE_PARTY_CHANGED");
 return {draft:d,normalized,parties,snapshotSha256:await digest(d.payload),partiesSha256:await digest(JSON.stringify(parties))};
}
async function getRow(db:DB,tenant:string,draftId:string):Promise<{raw:string;p:Prep}|null>{
 identity(tenant,draftId);const row=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(key(tenant,draftId),SCOPE,tenant).first<{data:string}>();if(!row)return null;
 const p=JSON.parse(row.data) as Prep;assert(p.tenant===tenant&&p.draftId===draftId&&UUID.test(p.id),"LIVE_PREP_IDENTITY");return {raw:row.data,p};
}
async function readPayload(bucket:Bucket,p:Prep):Promise<Payload>{
 const object=await bucket.get(objectKey(p.tenant,p.id));assert(object&&object.size<=10000000,"LIVE_PREP_PAYLOAD_MISSING");
 const raw=await object!.text();assert(await digest(raw)===p.payloadSha256,"LIVE_PREP_PAYLOAD_CHANGED");const v=JSON.parse(raw) as Payload;
 assert(typeof v.xml==="string"&&await digest(v.xml)===p.contentSha256&&tax.test(v.senderTax)&&tax.test(v.receiverTax)&&v.senderTax!==v.receiverTax,"LIVE_PREP_PAYLOAD_CHANGED");
 assert(v.sourceProof?Array.isArray(v.sourceProof)&&v.sourceProof.length===1&&await digest(JSON.stringify(v.sourceProof))===p.sourceProofSha256:!p.sourceProofSha256,"LIVE_PREP_SOURCE_PROOF_CHANGED");return v;
}
function details(base:Parties["sender"],extra:Row){
 assert(extra&&typeof extra==="object"&&extra.confirmedAddress===true,"LIVE_STRUCTURED_ADDRESS_REQUIRED");
 // Show the recorded address and the structured fields in the approval modal.
 const a=extra.address||{};
 return {id:base.id,name:base.name,taxNo:base.taxNo,taxOffice:base.taxOffice,address:{street:clean(a.street),buildingNumber:clean(a.buildingNumber),district:clean(a.district),city:clean(a.city),postalCode:clean(a.postalCode),country:"Türkiye"},firstName:clean(extra.firstName),familyName:clean(extra.familyName)};
}
function timeIstanbul(now:number){const p=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Istanbul",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(now);return ["hour","minute","second"].map(k=>p.find(v=>v.type===k)?.value).join(":")}
export async function operatorLivePreparationView(db:DB,bucket:Bucket,tenant:string,draftId:string){
 const send=await liveSendStatus(db,tenant,draftId);
 if(send)return {status:send.status,send,canPrepare:false,canApprove:false};
 const s=await snapshot(db,tenant,draftId),old=await getRow(db,tenant,draftId),p=old?.p,now=Date.now();
 const archive=s.normalized.scenario==="EARSIVFATURA";
 const base={draftId,version:s.draft.version,kind:s.draft.kind,archive,parties:s.parties,canPrepare:true,canApprove:false};
 if(!p||p.version!==s.draft.version||p.snapshotSha256!==s.snapshotSha256||p.partiesSha256!==s.partiesSha256)return {...base,status:"PREPARATION_REQUIRED"};
 if(p.expiresAt<=now)return {...base,status:"EXPIRED_REVIEW_REQUIRED"};
 if(archive&&p.kind==="E_ARSIV"&&p.status==="ARCHIVE_VALIDATED_REVIEW_REQUIRED"){const v=await readPayload(bucket,p);return {...base,status:p.status,canPrepare:false,canApprove:false,archiveValidation:{recipientState:p.evidence?.recipientState,companyPermissionVerified:p.evidence?.companyPermissionVerified,series:p.evidence?.series,validationMode:p.evidence?.validation?.mode,recipientNonMemberVerified:false,deliveryContractVerified:false},xml:v.xml,contentSha256:p.contentSha256,preparationId:p.id,expiresAt:p.expiresAt};}
 if(p.status==="READY_FOR_APPROVAL"&&!archive){const v=await readPayload(bucket,p);const linked=s.normalized.sourceReconciliationRequired;return {...base,status:s.normalized.dueDate?"DUE_DATE_VALIDATED_REVIEW_REQUIRED":linked&&!p.sourceProofSha256?"SOURCE_VALIDATED_REVIEW_REQUIRED":p.status,canPrepare:false,canApprove:!s.normalized.dueDate&&(!linked||!!p.sourceProofSha256),sourceValidated:linked&&!!p.sourceProofSha256,preparationId:p.id,contentSha256:p.contentSha256,expiresAt:p.expiresAt,series:p.evidence?.series,receiverTag:p.evidence?.receiverTag,xml:v.xml}}
 return {...base,status:p.status,canPrepare:p.status==="REVIEW_REQUIRED",error:p.error??null};
}
export async function createOperatorLivePreparation(db:DB,bucket:Bucket,tenant:string,userId:string,draftId:string,input:Row,readOriginal?:SourceReader){
 const s=await snapshot(db,tenant,draftId),d=s.draft,n=s.normalized;
 assert(Number(input.version)===d.version&&input.confirmPreparation===true,"LIVE_PREP_VERSION");
 const existing=await getRow(db,tenant,draftId),now=Date.now();assert(!existing||existing.p.expiresAt<=now||existing.p.status==="REVIEW_REQUIRED"||existing.p.version!==d.version||existing.p.snapshotSha256!==s.snapshotSha256||existing.p.partiesSha256!==s.partiesSha256,"LIVE_PREP_ALREADY_ACTIVE");
 const sender=details(s.parties.sender,input.sender),receiver=details(s.parties.receiver,input.receiver);
 const extra=input.shipment||{},ship=d.kind==="DISPATCH"?{value:clean(extra.value),currency:"TRY" as const,deliveryAddress:receiver.address,...(n.transportMode==="CARRIER"?{carrier:{name:n.carrier,taxNo:n.carrierTaxNo}}:{driverFirstName:clean(extra.driverFirstName),driverLastName:clean(extra.driverLastName),driverNationalityId:clean(extra.driverNationalityId),plate:n.plate})}:undefined;
 // Do not infer a different delivery address from the billing address.
 if(ship){assert(extra.confirmedDeliveryAddress===true,"LIVE_DELIVERY_ADDRESS_REQUIRED");const a=extra.deliveryAddress||{};ship.deliveryAddress={street:clean(a.street),buildingNumber:clean(a.buildingNumber),district:clean(a.district),city:clean(a.city),postalCode:clean(a.postalCode),country:"Türkiye"}}
 const id=crypto.randomUUID(),ettn=crypto.randomUUID(),localNumber="LOC"+n.issueDate.slice(0,4)+"000000001";
 const proof=n.sourceReconciliationRequired?await resolveOfficialSourceAllocations(db,tenant,draftId,d.kind,d.payload,sender.taxNo,receiver.taxNo,readOriginal??(async()=>{throw Error("LIVE_SOURCE_ORIGINAL_REQUIRED")})):[];
 const sourceGate=officialSourceAtomicGuard(tenant,draftId,d.kind,d.payload,proof);
 const ublInput={environment:"PROD" as const,kind:d.kind,draft:n,sender,receiver,localEttn:ettn,localDocumentNo:localNumber,issueTime:timeIstanbul(now),shipment:ship};
 const archive=n.scenario==="EARSIVFATURA";
 if(archive)assert(input.confirmArchivePaperDelivery===true&&input.internetSale===false&&!clean(input.preferredTag),"LIVE_ARCHIVE_PAPER_DELIVERY_REQUIRED");
 const built=archive?buildArchiveProdUbl({...ublInput,delivery:"KAGIT",internetSale:false},proof):proof.length?buildSourceLinkedProdUbl(ublInput,proof):buildProdUblFromOperatorDraft(ublInput);
 const preferredTag=clean(input.preferredTag);assert(!preferredTag||/^urn:mail:[^\s<>]{1,490}$/i.test(preferredTag),"LIVE_TAG_SELECTION_INVALID");
 const data:Payload={xml:built.xml,senderTax:sender.taxNo,receiverTax:receiver.taxNo,...(preferredTag?{preferredTag}:{}),...(proof.length?{sourceProof:proof}:{})};
 const raw=JSON.stringify(data),sha=await digest(raw),contentSha256=await digest(data.xml);
 assert(raw.length<=10000000,"LIVE_PREP_PAYLOAD_LIMIT");
 const path=objectKey(tenant,id);await bucket.put(path,raw,{httpMetadata:{contentType:"application/json"},customMetadata:{purpose:"PRIVATE_ISNET_PREPARATION",sha256:sha}});
 const obj=await bucket.get(path);assert(obj&&obj.size<=10000000&&await digest(await obj.text())===sha,"LIVE_PREP_PAYLOAD_READBACK");
 const p:Prep={id,tenant,draftId,version:d.version,kind:built.kind,ettn,contentSha256,payloadSha256:sha,snapshotSha256:s.snapshotSha256,partiesSha256:s.partiesSha256,createdBy:userId,createdAt:new Date(now).toISOString(),expiresAt:now+10*60000,status:"QUEUED",...(proof.length?{sourceProofSha256:await digest(JSON.stringify(proof))}:{})};
 const guard=prodDraftEditGuard(tenant,draftId),ts=nowIso(),rowKey=key(tenant,draftId);
 const q=await db.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM accounting_document_drafts WHERE main_company_slug=? AND id=? AND version=? AND state='CHECKED' AND provider_key='ISNET' AND payload=?)"+guard.sql+sourceGate.sql+" ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at WHERE scope=excluded.scope AND main_company_slug=excluded.main_company_slug AND data=?").bind(rowKey,SCOPE,tenant,rowKey,JSON.stringify(p),ts,ts,tenant,draftId,d.version,d.payload,...guard.args,...sourceGate.args,existing?.raw??"").run();
 assert(Number(q.meta.changes)===1,"LIVE_PREP_CONFLICT");return {status:p.status,preparationId:id};
}
export async function nextOperatorLivePreparation(db:DB,bucket:Bucket,lease:OfficeFence){
 const now=Date.now(),gate=officeFenceCondition(lease,lease.tenant,now);
 const row=await db.prepare("SELECT data FROM json_store WHERE scope=? AND main_company_slug=? AND json_extract(data,'$.status')='QUEUED' AND json_extract(data,'$.expiresAt')>?"+gate.sql+" ORDER BY created_at,id LIMIT 1").bind(SCOPE,lease.tenant,now,...gate.args).first<{data:string}>();
 if(!row)return null;const p=JSON.parse(row.data) as Prep;identity(lease.tenant,p.draftId);if(p.tenant!==lease.tenant||p.status!=="QUEUED")return null;
 const v=await readPayload(bucket,p),attempt={id:crypto.randomUUID(),deviceId:lease.deviceId,instanceId:lease.instanceId,fence:lease.fence,at:now};
 const changed=await db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?"+gate.sql).bind(JSON.stringify({...p,status:"VALIDATING",attempt}),nowIso(),key(lease.tenant,p.draftId),SCOPE,lease.tenant,row.data,...gate.args).run();
 if(Number(changed.meta.changes)!==1)return null;
 return {preparationId:p.id,draftId:p.draftId,attemptId:attempt.id,tenant:p.tenant,deviceId:lease.deviceId,instanceId:lease.instanceId,fence:lease.fence,kind:p.kind,contentSha256:p.contentSha256,expiresAt:p.expiresAt,xml:v.xml,senderTax:v.senderTax,receiverTax:v.receiverTax,preferredTag:v.preferredTag};
}
const fresh=(v:unknown,now:number)=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&Date.parse(v)<=now&&now-Date.parse(v)<=10*60000;
export async function settleOperatorLivePreparation(db:DB,bucket:Bucket,device:VerifiedOfficeDevice,input:Row){
 const old=await getRow(db,device.tenant,clean(input.draftId)),p=old?.p,a=p?.attempt,now=Date.now();
 assert(p&&a&&p.status==="VALIDATING"&&p.expiresAt>now&&p.id===input.preparationId&&a.id===input.attemptId&&a.deviceId===device.deviceId&&a.instanceId===device.instanceId&&a.fence===input.fence,"LIVE_PREP_RECEIPT_IDENTITY");
 const v=await readPayload(bucket,p!),r=input.report||{},e=r.evidence||{},val=r.validation||{};
 let next:Prep={...p!,status:"REVIEW_REQUIRED",error:/^LIVE_[A-Z0-9_]{1,65}$/.test(clean(r.error))?clean(r.error):"LIVE_PREP_VALIDATION_REQUIRED"};
 if(p!.kind==="E_ARSIV"&&r.ok===true&&e.environment==="PROD"&&e.kind==="E_ARSIV"&&e.contractHash===LIVE_SEND_CONTRACT_SHA256&&e.addressContractHash===ADDRESS_HASH&&e.senderHash===await digest(v.senderTax)&&e.receiverHash===await digest(v.receiverTax)&&e.companyPermissionVerified===true&&HASH.test(e.companyResponseSha256||"")&&HASH.test(e.recipientResponseSha256||"")&&/^[A-Z0-9]{3}$/.test(e.series||"")&&["EINVOICE_REGISTERED","NO_ENTRY_UNCONFIRMED"].includes(e.recipientState)&&fresh(e.wsdlVerifiedAt,now)&&fresh(e.companyVerifiedAt,now)&&fresh(e.recipientVerifiedAt,now)&&val.validationMode==="earchive"&&val.contentSha256===p!.contentSha256&&val.ublPackageSha256===UBL&&val.gibPackageSha256===GIB&&val.providerUnsignedInputVerified===true&&val.validationCopySchemaVerified===true&&val.validationCopySchematronVerified===true&&val.localValidationPassed===true&&HASH.test(val.validationCopySha256||"")&&val.validationCopySha256!==p!.contentSha256&&Number.isInteger(val.schematronRuleFirings)&&val.schematronRuleFirings>0&&val.schematronFailureCount===0&&fresh(val.verifiedAt,now)){
  next={...p!,status:"ARCHIVE_VALIDATED_REVIEW_REQUIRED",evidence:{recipientState:e.recipientState,companyPermissionVerified:true,series:e.series,companyResponseSha256:e.companyResponseSha256,recipientResponseSha256:e.recipientResponseSha256,recipientVerifiedAt:e.recipientVerifiedAt,companyVerifiedAt:e.companyVerifiedAt,wsdlVerifiedAt:e.wsdlVerifiedAt,contractHash:e.contractHash,addressContractHash:e.addressContractHash,senderHash:e.senderHash,receiverHash:e.receiverHash,recipientNonMemberVerified:false,deliveryContractVerified:false,validation:{mode:"earchive",contentSha256:p!.contentSha256,validationCopySha256:val.validationCopySha256,verifiedAt:val.verifiedAt,providerUnsignedInputVerified:true,validationCopySchemaVerified:true,validationCopySchematronVerified:true}}};
 }else if(p!.kind!=="E_ARSIV"&&r.ok===true&&e.environment==="PROD"&&e.kind===p!.kind&&e.contractHash===LIVE_SEND_CONTRACT_SHA256&&e.addressContractHash===ADDRESS_HASH&&e.senderHash===await digest(v.senderTax)&&e.receiverHash===await digest(v.receiverTax)&&e.providerTagVerified===true&&e.providerNumberingVerified===true&&HASH.test(e.companyResponseSha256||"")&&HASH.test(e.tagResponseSha256||"")&&/^[A-Z0-9]{3}$/.test(e.series||"")&&/^urn:mail:[^\s<>]{1,490}$/i.test(e.receiverTag||"")&&(!v.preferredTag||v.preferredTag===e.receiverTag)&&fresh(e.wsdlVerifiedAt,now)&&fresh(e.tagVerifiedAt,now)&&fresh(e.providerNumberingVerifiedAt,now)&&val.contentSha256===p!.contentSha256&&val.ublPackageSha256===UBL&&val.gibPackageSha256===GIB&&val.providerUnsignedInputVerified===true&&val.validationCopySchemaVerified===true&&val.validationCopySchematronVerified===true&&val.localValidationPassed===true&&HASH.test(val.validationCopySha256||"")&&val.validationCopySha256!==p!.contentSha256&&Number.isInteger(val.schematronRuleFirings)&&val.schematronRuleFirings>0&&val.schematronFailureCount===0&&fresh(val.verifiedAt,now)){
  next={...p!,status:"READY_FOR_APPROVAL",evidence:{tenant:p!.tenant,environment:"PROD",kind:p!.kind,contractHash:e.contractHash,wsdlVerifiedAt:e.wsdlVerifiedAt,senderHash:e.senderHash,receiverHash:e.receiverHash,receiverTag:e.receiverTag,tagVerifiedAt:e.tagVerifiedAt,providerTagVerified:true,providerNumberingVerified:true,providerNumberingVerifiedAt:e.providerNumberingVerifiedAt,series:e.series,companyResponseSha256:e.companyResponseSha256,tagResponseSha256:e.tagResponseSha256,validation:{contentSha256:p!.contentSha256,providerUnsignedInputVerified:true,validationCopySchemaVerified:true,validationCopySchematronVerified:true,verifiedAt:val.verifiedAt,validationCopySha256:val.validationCopySha256}}};
 }
 const q=await db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND data=?").bind(JSON.stringify(next),nowIso(),key(device.tenant,p!.draftId),SCOPE,device.tenant,old!.raw).run();assert(Number(q.meta.changes)===1,"LIVE_PREP_RECEIPT_CONFLICT");return {status:next.status};
}
async function leader(db:DB,tenant:string):Promise<OfficeFence>{
 const row=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(officeLeaseKey(tenant),OFFICE_LEASE_SCOPE,tenant).first<{data:string}>();
 const f=JSON.parse(row?.data||"null") as OfficeFence|null;assert(f&&f.tenant===tenant&&f.expiresAt>Date.now(),"LIVE_OFFICE_LEADER_REQUIRED");
 const h=await db.prepare("SELECT data FROM json_store WHERE scope=? AND main_company_slug=? AND json_extract(data,'$.deviceId')=? AND json_extract(data,'$.instanceId')=?").bind(OFFICE_HEARTBEAT_SCOPE,tenant,f!.deviceId,f!.instanceId).first<{data:string}>();
 const hb=JSON.parse(h?.data||"null");assert(hb?.prepareProtocol===1&&Number.isSafeInteger(hb.lastSeenAt)&&Date.now()-hb.lastSeenAt>=0&&Date.now()-hb.lastSeenAt<90000,"LIVE_OFFICE_VALIDATOR_NOT_READY");return f!;
}
export async function approveOperatorLivePreparation(db:DB,bucket:Bucket,tenant:string,userId:string,draftId:string,input:Row,readOriginal?:SourceReader){
 const s=await snapshot(db,tenant,draftId),old=await getRow(db,tenant,draftId),p=old?.p,now=Date.now();
 assert(s.normalized.scenario!=="EARSIVFATURA"&&p?.kind!=="E_ARSIV","LIVE_ARCHIVE_SEND_REVIEW_REQUIRED");
 // Keep the optional new vade field in draft/validation only until provider and archive readback acceptance is evidenced.
 assert(!s.normalized.dueDate,"LIVE_DUE_DATE_CONTRACT_REVIEW_REQUIRED");
 assert(p&&p.status==="READY_FOR_APPROVAL"&&p.expiresAt>now&&p.id===input.preparationId&&p.contentSha256===input.contentSha256&&p.version===s.draft.version&&p.version===Number(input.version)&&p.snapshotSha256===s.snapshotSha256&&p.partiesSha256===s.partiesSha256&&input.explicit===true&&input.confirmLegalSend===true,"LIVE_APPROVAL_CHANGED");
 const e=p!.evidence!,data=await readPayload(bucket,p!);
 const linked=s.normalized.sourceReconciliationRequired;
 assert(linked===!!data.sourceProof,"LIVE_SOURCE_PROOF_REQUIRED");
 if(linked){assert(readOriginal,"LIVE_SOURCE_ORIGINAL_REQUIRED");const current=await resolveOfficialSourceAllocations(db,tenant,draftId,s.draft.kind,s.draft.payload,s.parties.sender.taxNo,s.parties.receiver.taxNo,readOriginal!);assert(await digest(JSON.stringify(current))===p!.sourceProofSha256,"LIVE_SOURCE_PROOF_CHANGED");}
 const f=await leader(db,tenant);
 const bytes=new TextEncoder().encode(data.xml);let base64="";for(let i=0;i<bytes.length;i+=3*8192){base64+=btoa(String.fromCharCode(...bytes.subarray(i,i+3*8192)))}
 const draft={tenant,environment:"PROD" as const,kind:p!.kind as "E_FATURA"|"E_IRSALIYE",direction:"OUTGOING" as const,id:draftId,version:String(p!.version),ettn:p!.ettn,contentSha256:p!.contentSha256,status:"APPROVED" as const};
 const profile={tenant,environment:"PROD" as const,contractRevision:LIVE_SEND_CONTRACT_SHA256,endpoint:LIVE_ENDPOINTS.InvoiceService,reviewedEndpoints:[LIVE_ENDPOINTS.InvoiceService],credentialRef:"OFFICE_IP_VERIFIED",companyVerified:true,enabled:true,evidence:[{tenant,environment:"PROD" as const,contractRevision:LIVE_SEND_CONTRACT_SHA256,companyVerified:true,providerVerified:true,evidenceId:String(e.companyResponseSha256),operation:"document.submit" as const,kind:draft.kind,direction:"OUTGOING" as const}]};
 const approval={tenant,environment:"PROD" as const,draftId,version:draft.version,ettn:draft.ettn,contentSha256:draft.contentSha256,userId,approvedAt:new Date(now).toISOString(),explicit:true as const};
 const result=await queuePreparedLiveSend(db,bucket,{prepared:{profile,draft,approval,base64,evidence:e as Parameters<typeof queuePreparedLiveSend>[2]["prepared"]["evidence"],now},fence:f,storedPayload:s.draft.payload,sourceProof:data.sourceProof});
 assert(result,"LIVE_SEND_ALREADY_RESERVED");return result;
}

import {viewerFileGroup,viewerSourceSizeAllowed} from "./desen-viewer-core.ts";
import {readyDrivePreview} from "./desen-drive-ready-preview.ts";
import type { Context } from "hono";
import { readDesenArchiveDriveProof,readReadyDesignDrivePng } from "./file-hub-cloud-oauth";
import { archiveCandidate, archiveId, archiveModelActive, archiveNameCandidate, archivePlacementCorrection, archiveRoleForPath, archiveSelectionNameAllowed, archiveSha, type Row } from "./desen-archive-preview-core.ts";
import { archiveReviewFields,equalArchiveProof,INSERT_ARCHIVE_REVIEW_RELATIONS,PUBLISH_ARCHIVE_REVIEW_RELATIONS, CORRECT_ARCHIVE_PLACEMENT_RELATION } from "./desen-archive-link-core.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
const text=(v:unknown)=>v==null?"":String(v).trim();
const hashSql="CASE WHEN json_valid(a.metadata) THEN json_extract(a.metadata,'$.providerSha256') END";
const eventType="DESEN_ARCHIVE_OPERATOR_REVIEW";
async function exactEvidence(c:Context<Env>,slug:string,model:Row,companyId:string,assetId:string,locationId:string,manualSelected=false,onVerifiedPlacementBytes?: (bytes:Uint8Array)=>void){
 if(!archiveId(assetId)||!archiveId(locationId)||!archiveModelActive(model,companyId))throw Error("ARCHIVE_IDENTITY_UNVERIFIED");
 const active=await c.env.DB.prepare("SELECT id FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL AND COALESCE(is_active,1)=1").bind(slug,companyId).first<Row>();
 if(!active)throw Error("ARCHIVE_COMPANY_UNVERIFIED");
 const rows=(await c.env.DB.prepare(`SELECT a.id asset_id,a.file_name,a.size_bytes,a.updated_at asset_updated_at,l.id location_id,l.updated_at location_updated_at,l.relative_path,l.storage_connection_id,l.provider_file_id,l.provider_modified_at,${hashSql} provider_sha256
 FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug AND a.status='AVAILABLE'
 JOIN file_hub_connections s ON s.id=l.storage_connection_id AND s.main_company_slug=l.main_company_slug AND s.provider_type='GOOGLE_DRIVE' AND s.sync_mode='CLOUD_API' AND s.is_active=1
 WHERE l.main_company_slug=? AND l.file_asset_id=? AND l.id=? AND l.is_available=1`).bind(slug,assetId,locationId).all<Row>()).results||[];
 if(rows.length!==1)throw Error("ARCHIVE_INDEX_CHANGED");
 const row=rows[0];
 const twins=(await c.env.DB.prepare("SELECT id FROM file_hub_locations WHERE main_company_slug=? AND storage_connection_id=? AND provider_file_id=? AND is_available=1 LIMIT 2").bind(slug,row.storage_connection_id,row.provider_file_id).all<Row>()).results||[];
 if(twins.length!==1)throw Error("ARCHIVE_INDEX_ID_CONFLICT");
 const roots=(await c.env.DB.prepare("SELECT storage_connection_id,module_code,purpose_code,root_path FROM file_hub_bindings WHERE main_company_slug=? AND module_code='DESEN' AND read_enabled=1 AND sync_enabled=1 LIMIT 101").bind(slug).all<Row>()).results||[];
 if(roots.length>100)throw Error("ARCHIVE_ROOTS_UNVERIFIED");
 const own=roots.filter(b=>b.storage_connection_id===row.storage_connection_id),role=archiveRoleForPath(own,text(row.relative_path),text(row.file_name));
 if(!role)throw Error("ARCHIVE_BINDING_CHANGED");
 const links=(await c.env.DB.prepare("SELECT id,entity_type,entity_id,relation_type,is_primary,metadata,updated_at FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? LIMIT 101").bind(slug,assetId).all<Row>()).results||[];
 if(links.length>100||links.some(l=>l.entity_type==="DOCUMENT"||["INVOICE","DELIVERY_NOTE"].includes(l.relation_type)))throw Error("ARCHIVE_RELATION_CONFLICT");
 const modelLinks=links.filter(l=>l.entity_type==="MODEL");
 if(modelLinks.some(l=>text(l.entity_id)===text(model.id)&&/^(DETACHED|HISTORY)$/.test((()=>{try{return JSON.parse(l.metadata||"{}").designRevision?.state||""}catch{return ""}})())))throw Error("ARCHIVE_REVISION_NOT_ACTIVE");
 const names=(await c.env.DB.prepare("SELECT model_name,model_code FROM model_records WHERE main_company_slug=? AND deleted_at IS NULL LIMIT 10001").bind(slug).all<Row>()).results||[];
 if(names.length>10000)throw Error("ARCHIVE_MODEL_DICTIONARY_LIMIT");
 const otherImages=role==="MODEL_IMAGE"?(await c.env.DB.prepare(`SELECT l.relative_path,l.storage_connection_id,a.file_name,${hashSql} provider_sha256 FROM file_hub_assets a JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug WHERE a.main_company_slug=? AND lower(a.file_name)=lower(?) AND a.status='AVAILABLE' AND l.is_available=1 AND a.id<>? LIMIT 101`).bind(slug,row.file_name,assetId).all<Row>()).results||[]:[];
 if(otherImages.length>100)throw Error("ARCHIVE_IMAGE_COLLISION_LIMIT");
 const imageTwins=otherImages.filter(t=>archiveRoleForPath(roots.filter(b=>b.storage_connection_id===t.storage_connection_id),text(t.relative_path),text(t.file_name))==="MODEL_IMAGE");
 const state=archiveCandidate(row,role,model,own,modelLinks,imageTwins,[...new Set(names.flatMap(m=>[text(m.model_name),text(m.model_code)]).filter(Boolean))],links);
 const correction=state.reason==="PLACEMENT_ROLE_CORRECTION"?archivePlacementCorrection(links,text(model.id),role):null;
 if(state.reason!=="MODEL_PART_REVISION_PROOF_REQUIRED"&&state.status!=="ALREADY_LINKED"&&!correction)throw Error("ARCHIVE_"+state.reason);
 if(!archiveSelectionNameAllowed(archiveNameCandidate(row,model,role,own),manualSelected,state.status,!!correction))throw Error("ARCHIVE_CANDIDATE_UNVERIFIED");
 if(role==="PLACEMENT"){
   const duplicate=await c.env.DB.prepare(`SELECT 1 FROM file_hub_relations r JOIN file_hub_assets a ON a.id=r.file_asset_id AND a.main_company_slug=r.main_company_slug
    WHERE r.main_company_slug=? AND r.entity_type='MODEL' AND r.entity_id=? AND r.file_asset_id<>?
    AND r.relation_type IN ('MODEL_PDF','MODEL_SOURCE','PLACEMENT')
    AND (lower(a.file_name)=lower(?) OR lower(${hashSql})=lower(?)) LIMIT 1`).bind(slug,text(model.id),assetId,row.file_name,row.provider_sha256).first<Row>();
   if(duplicate)throw Error("ARCHIVE_PLACEMENT_DISTINCT_ASSET_CONFLICT");
 }
 if(onVerifiedPlacementBytes&&(role!=="PLACEMENT"||!/\.pdf$/i.test(text(row.file_name))))throw Error("ARCHIVE_COMPARE_PDF_REQUIRED");
 const live=await readDesenArchiveDriveProof(c,slug,row,role,!!correction||Boolean(onVerifiedPlacementBytes),false,onVerifiedPlacementBytes);
 if(!live.oauthAccountId)throw Error("ARCHIVE_CONNECTION_CHANGED");
 return {alreadyLinked:state.status==="ALREADY_LINKED",proof:{modelId:text(model.id),companyId,assetId,locationId,connectionId:text(row.storage_connection_id),role,correction,...(manualSelected?{manualSelected:true}:{}),fileName:text(row.file_name),assetUpdatedAt:text(row.asset_updated_at),locationUpdatedAt:text(row.location_updated_at),...live}};
}
// Read-only content proof for the selected candidate. No review event, relation or publication.
export async function readDesenArchiveComparison(c:Context<Env>,slug:string,model:Row,input:Row){
 let content:Uint8Array|undefined;
 const current=await exactEvidence(c,slug,model,text(input.companyId),text(input.assetId),text(input.locationId),true,bytes=>{content=bytes});
 const p=current.proof;
 if(!content||!archiveSha(input.sha256)||text(input.sha256).toLowerCase()!==p.sha256||text(input.providerFileId)!==p.providerFileId||text(input.providerModifiedAt)!==p.providerModifiedAt||text(input.relativePath)!==p.relativePath||input.role!=="PLACEMENT")throw Error("ARCHIVE_PREVIEW_CHANGED");
 return new Response(new Uint8Array(content).buffer,{headers:{"Content-Type":"application/pdf","Cache-Control":"private,no-store","X-Content-Type-Options":"nosniff"}});
}
export async function reviewDesenArchiveFile(c:Context<Env>,slug:string,actor:string,model:Row,input:Row){
 if(!actor)throw Error("ARCHIVE_OPERATOR_REQUIRED");
 const current=await exactEvidence(c,slug,model,text(input.companyId),text(input.assetId),text(input.locationId),input.manualSelected===true&&input.confirmedContent===true);
 const proof=current.proof;
 if(!archiveSha(input.sha256)||text(input.sha256).toLowerCase()!==proof.sha256||text(input.providerModifiedAt)!==proof.providerModifiedAt||text(input.providerFileId)!==proof.providerFileId||text(input.relativePath)!==proof.relativePath||text(input.role)!==proof.role)throw Error("ARCHIVE_PREVIEW_CHANGED");
 if(proof.correction && input.confirmRoleCorrection!==true)throw Error("ARCHIVE_ROLE_CORRECTION_CONFIRMATION_REQUIRED");
 const review=archiveReviewFields(input,proof.role);
 const reviewId=crypto.randomUUID();
 await c.env.DB.prepare("INSERT INTO file_hub_events(id,main_company_slug,storage_connection_id,file_asset_id,event_type,actor_type,actor_id,details,created_at) VALUES(?,?,?,?,?,'USER',?,?,?)").bind(reviewId,slug,proof.connectionId,proof.assetId,eventType,actor,JSON.stringify({proof,review}),new Date().toISOString()).run();
 return {reviewId,assetId:proof.assetId,status:current.alreadyLinked?"ALREADY_LINKED":proof.correction?"CORRECTION_READY":"LINKABLE",proofKind:"AUDITED_OPERATOR_CONTENT_REVIEW",providerRevision:proof.providerRevision,providerVersion:proof.providerVersion};
}
async function reviewedArchiveSelection(c:Context<Env>,slug:string,actor:string,model:Row,input:Row,forPublication=false){
 const ids=input.reviewIds,companyId=text(input.companyId);
 if(!actor||!Array.isArray(ids)||!ids.length||ids.length>10||ids.some(id=>!archiveId(id))||new Set(ids).size!==ids.length)throw Error("ARCHIVE_SELECTION_INVALID");
 const approved:Row[]=[];let already=0;
 for(const reviewId of ids){
   const event=await c.env.DB.prepare("SELECT details,created_at FROM file_hub_events WHERE id=? AND main_company_slug=? AND event_type=? AND actor_type='USER' AND actor_id=?").bind(reviewId,slug,eventType,actor).first<Row>();
   if(!event||!event.details)throw Error("ARCHIVE_REVIEW_REQUIRED");
   const saved=JSON.parse(event.details),p=saved.proof;
   if(!p||p.modelId!==text(model.id)||p.companyId!==companyId)throw Error("ARCHIVE_REVIEW_SCOPE_CHANGED");
   const current=await exactEvidence(c,slug,model,companyId,text(p.assetId),text(p.locationId),p.manualSelected===true);
   if(!equalArchiveProof(p,current.proof))throw Error("ARCHIVE_PREVIEW_CHANGED");
   if(current.alreadyLinked)already++;
   if((forPublication||!current.alreadyLinked)&&(Date.now()-Date.parse(text(event.created_at))>60*60*1000||!Number.isFinite(Date.parse(text(event.created_at)))))throw Error("ARCHIVE_REVIEW_EXPIRED");
   approved.push({...p,reviewId,relationId:crypto.randomUUID(),metadata:JSON.stringify({archiveReviewId:reviewId,archiveEvidence:saved.review,archiveProviderRevision:p.providerRevision,archiveProviderVersion:p.providerVersion,archiveSha256:p.sha256,archiveProviderFileId:p.providerFileId,archiveProviderModifiedAt:p.providerModifiedAt,archiveRootId:p.roleRootId,variants:[{printArea:saved.review.part,boy:saved.review.boy,revision:saved.review.designRevision}]})});
 }
 if(new Set(approved.map(p=>p.assetId)).size!==approved.length)throw Error("ARCHIVE_SELECTION_DUPLICATE");
 return {approved,already,companyId};
}
export async function linkDesenArchiveReviewed(c:Context<Env>,slug:string,actor:string,model:Row,input:Row){
 const {approved,already,companyId}=await reviewedArchiveSelection(c,slug,actor,model,input);
 const stamp=new Date().toISOString();
 if(approved.some(p=>p.correction)){
   if(approved.length!==1||input.confirmRoleCorrection!==true)throw Error("ARCHIVE_SINGLE_ROLE_CORRECTION_REQUIRED");
   const p=approved[0];
   const fix=await c.env.DB.prepare(CORRECT_ARCHIVE_PLACEMENT_RELATION).bind(JSON.stringify(approved),slug,text(model.id),companyId,stamp,actor).run();
   if(Number(fix.meta?.changes??0)!==1)throw Error("ARCHIVE_PREVIEW_CHANGED");
   const verified=await c.env.DB.prepare("SELECT id FROM file_hub_relations WHERE id=? AND main_company_slug=? AND file_asset_id=? AND entity_type='MODEL' AND entity_id=? AND relation_type='PLACEMENT'").bind(p.correction.id,slug,p.assetId,text(model.id)).first<Row>();
   if(!verified)throw Error("ARCHIVE_LINK_READBACK_FAILED");
   return {linked:0,alreadyLinked:0,corrected:1,published:0};
 }
 const result=await c.env.DB.prepare(INSERT_ARCHIVE_REVIEW_RELATIONS).bind(JSON.stringify(approved),slug,text(model.id),companyId,stamp).run();
 const linked=Number(result.meta?.changes??0);
 if(linked!==approved.length-already)throw Error("ARCHIVE_PREVIEW_CHANGED");
 // Exact relation readback; all original file/cover/model/production fields remain unchanged.
 for(const p of approved){
   const r=await c.env.DB.prepare("SELECT id FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? AND entity_type='MODEL' AND entity_id=? AND relation_type=?").bind(slug,p.assetId,text(model.id),p.role).first<Row>();
   if(!r)throw Error("ARCHIVE_LINK_READBACK_FAILED");
 }
 return {linked,alreadyLinked:already,published:0};
}

export async function publishDesenArchiveReviewed(c:Context<Env>,slug:string,actor:string,model:Row,input:Row){
 const {approved,already,companyId}=await reviewedArchiveSelection(c,slug,actor,model,input,true);
 if(already!==approved.length)throw Error("ARCHIVE_BIND_FIRST");
 for(const p of approved){
   if(!viewerFileGroup(p.role,text(p.fileName).split(".").at(-1)||"")||!viewerSourceSizeAllowed(text(p.fileName).split(".").at(-1),p.sizeBytes))throw Error("ARCHIVE_VIEWER_FILE_UNSUPPORTED");
 }
 const result=await c.env.DB.prepare(PUBLISH_ARCHIVE_REVIEW_RELATIONS).bind(JSON.stringify(approved),slug,text(model.id),companyId,new Date().toISOString()).run();
 if(Number(result.meta?.changes??0)!==approved.length)throw Error("ARCHIVE_PUBLICATION_CHANGED");
 for(const p of approved){
   const r=await c.env.DB.prepare("SELECT id FROM file_hub_relations WHERE main_company_slug=? AND file_asset_id=? AND entity_type='MODEL' AND entity_id=? AND relation_type=? AND json_extract(metadata,'$.viewerPublished')=1 AND json_extract(metadata,'$.viewerSha256')=? AND json_extract(metadata,'$.viewerProviderModifiedAt')=? AND json_extract(metadata,'$.viewerProviderFileId')=? AND json_extract(metadata,'$.viewerStorageConnectionId')=?").bind(slug,p.assetId,text(model.id),p.role,p.sha256,p.providerModifiedAt,p.providerFileId,p.connectionId).first<Row>();
   if(!r)throw Error("ARCHIVE_PUBLICATION_READBACK_FAILED");
 }
 // Never start an agent or conversion when publishing a model.
 let previewReady=0,previewPending=0;
 for(const p of approved.filter(p=>p.role==="OUTGOING_DESIGN"&&/\.(psd|psb)$/i.test(text(p.fileName)))){
   if(input.confirmReadyPng===true){
     try{await bindReadyDesignPng(c,slug,actor,model,p.assetId);previewReady++;continue;}catch{/* keep source publication; no conversion */}
   }
   previewPending++;
 }
 return {published:approved.length,previewReady,previewPending};
}

export async function bindReadyDesignPng(c:Context<Env>,slug:string,actor:string,model:Row,assetId:string){
 if(!actor||!archiveId(assetId)||!archiveModelActive(model,text(model.company_id||model.customer_id)))throw Error("ARCHIVE_READY_PNG_SCOPE_INVALID");
 const rows=(await c.env.DB.prepare(`SELECT r.id relation_id,r.updated_at relation_updated_at,r.metadata relation_metadata,r.relation_type,a.id asset_id,a.file_name,a.size_bytes,a.extension,l.provider_file_id,l.provider_modified_at,l.storage_connection_id,l.relative_path,
 json_extract(CASE WHEN json_valid(r.metadata) THEN r.metadata ELSE '{}' END,'$.viewerSha256') publication_sha256
 FROM file_hub_relations r JOIN file_hub_assets a ON a.id=r.file_asset_id AND a.main_company_slug=r.main_company_slug AND a.status='AVAILABLE'
 JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1
 WHERE r.main_company_slug=? AND r.entity_type='MODEL' AND r.entity_id=? AND r.file_asset_id=? AND r.relation_type='OUTGOING_DESIGN' AND UPPER(a.extension) IN ('PSD','PSB')
 AND json_valid(r.metadata) AND json_valid(a.metadata) AND json_extract(r.metadata,'$.viewerPublished')=1
 AND json_extract(r.metadata,'$.viewerSha256')=json_extract(a.metadata,'$.providerSha256')
 AND json_extract(r.metadata,'$.viewerProviderFileId')=l.provider_file_id AND json_extract(r.metadata,'$.viewerStorageConnectionId')=l.storage_connection_id AND json_extract(r.metadata,'$.viewerProviderModifiedAt')=l.provider_modified_at LIMIT 2`).bind(slug,text(model.id),assetId).all<Row>()).results||[];
 if(rows.length!==1)throw Error("ARCHIVE_READY_PNG_PUBLISH_SOURCE_FIRST");
 const row=rows[0],{proof}=await readReadyDesignDrivePng(c,slug,row);
 const stamp=new Date().toISOString();
 const result=await c.env.DB.prepare(`UPDATE file_hub_relations SET metadata=json_set(metadata,'$.viewerReadyPng',json(?)),updated_at=?
 WHERE id=? AND main_company_slug=? AND entity_id=? AND updated_at=? AND json_extract(metadata,'$.viewerPublished')=1 AND json_extract(metadata,'$.viewerSha256')=?
 AND EXISTS(SELECT 1 FROM file_hub_assets a JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1 WHERE a.id=file_hub_relations.file_asset_id AND a.main_company_slug=file_hub_relations.main_company_slug AND a.status='AVAILABLE' AND json_extract(a.metadata,'$.providerSha256')=? AND l.provider_file_id=? AND l.storage_connection_id=? AND l.provider_modified_at=?)
 AND EXISTS(SELECT 1 FROM model_records m WHERE m.id=file_hub_relations.entity_id AND m.main_company_slug=file_hub_relations.main_company_slug AND m.deleted_at IS NULL AND coalesce(nullif(m.company_id,''),m.customer_id)=? AND upper(coalesce(m.status,'')) NOT IN ('ARCHIVE','ARCHIVED','CANCELLED','IPTAL'))`).bind(JSON.stringify(proof),stamp,row.relation_id,slug,text(model.id),row.relation_updated_at,proof.sourceSha256,proof.sourceSha256,proof.sourceFileId,proof.connectionId,proof.sourceModifiedAt,text(model.company_id||model.customer_id)).run();
 if(Number(result.meta?.changes||0)!==1)throw Error("ARCHIVE_READY_PNG_CHANGED");
 const saved=await c.env.DB.prepare("SELECT metadata relation_metadata FROM file_hub_relations WHERE id=? AND main_company_slug=? AND entity_id=?").bind(row.relation_id,slug,text(model.id)).first<Row>();
 if(!saved||!readyDrivePreview({...row,...saved}))throw Error("ARCHIVE_READY_PNG_READBACK_FAILED");
 await c.env.DB.prepare("INSERT INTO file_hub_events(id,main_company_slug,storage_connection_id,file_asset_id,event_type,actor_type,actor_id,details,created_at) VALUES(?,?,?,?,?,'USER',?,?,?)").bind(crypto.randomUUID(),slug,proof.connectionId,assetId,"DESEN_READY_PNG_LINKED",actor,JSON.stringify({modelId:text(model.id),proof}),stamp).run();
 return {linked:true,name:proof.name,bytes:proof.bytes};
}

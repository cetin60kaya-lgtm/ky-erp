// Model 360 technical file relations. A relation remains as a tombstone; originals are never removed.
import type { Context } from "hono";
import { readDesenArchiveDriveProof, readVerifiedCloudDesignImage } from "./file-hub-cloud-oauth";
import { isDesignCover } from "./desen-cover-policy";
import { viewerPsdProof } from "./file-hub-psd-proof.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Row=Record<string,any>;
const t=(v:unknown)=>String(v??"").trim();
const obj=(v:unknown):Row=>{try{const x=typeof v==="string"?JSON.parse(v):v;return x&&typeof x==="object"&&!Array.isArray(x)?x as Row:{}}catch{return {}}};
function fail(code:string,message:string,status=409):never{throw Object.assign(Error(message),{code,status})}
export const DESIGN_REVISION_ROLES=["MODEL_IMAGE","REVISION_IMAGE","MODEL_SOURCE","SOURCE_PSD","SOURCE_AI","SOURCE_FILE","PLACEMENT","PLACEMENT_PDF","OUTGOING_DESIGN"];
export const revisionRole=(role:string)=>["MODEL_IMAGE","REVISION_IMAGE"].includes(role)?"MODEL_IMAGE":["MODEL_SOURCE","SOURCE_PSD","SOURCE_AI","SOURCE_FILE"].includes(role)?"MODEL_SOURCE":["PLACEMENT","PLACEMENT_PDF"].includes(role)?"PLACEMENT":role;
const hash=(v:unknown)=>/^[a-f0-9]{64}$/i.test(t(v))?t(v).toLowerCase():"";
const assetOf=(f:Row)=>t(f.fileHubAssetId||f.id);
const urlFor=(id:string)=>"/api/file-hub/files/"+encodeURIComponent(id)+"/preview";
const validState=(x:unknown)=>["CANDIDATE","APPROVED","HISTORY","DETACHED"].includes(t(x));
const REV_SCOPE="DESEN_WORKFLOW_MODEL";
const selectedImage=(model:Row)=>t(model.image_url||obj(model.raw).imageUrl);
const isSameCover=(model:Row,id:string)=>selectedImage(model)===urlFor(id);
export function revisionInfo(row:Row,model:Row,workflow:Row={}){
 const meta=obj(row.relation_metadata??row.metadata),rev=obj(meta.designRevision),role=revisionRole(t(row.relation_type));
 const id=t(row.relation_id??row.id),asset=t(row.asset_id??row.file_asset_id);
 const groupId=t(rev.groupId)||(role==="MODEL_IMAGE"?"COVER":id);
 const op=(Array.isArray(workflow.operations)?workflow.operations:[]).find((o:Row)=>t(o.placementFileId)===asset);
 const state=validState(rev.state)?t(rev.state):role==="MODEL_IMAGE"&&isSameCover(model,asset)?"APPROVED":role==="PLACEMENT"&&op&&["READY","APPROVED"].includes(t(op.placementStatus))?"APPROVED":"CANDIDATE";
 return {groupId,state,role,managed:validState(rev.state),relationId:id,assetId:asset,approvedSha256:t(rev.sha256),changedAt:t(rev.changedAt),previousRelationId:t(rev.previousRelationId)};
}
export function projectRevisionFiles(model:Row,relations:Row[]){
 const managed=relations.filter(r=>validState(obj(obj(r.metadata).designRevision).state));
 if(!managed.length)return model;
 const byAsset=new Map(managed.map(r=>[t(r.file_asset_id),obj(obj(r.metadata).designRevision)]));
 const approvedByGroup=new Map(managed.filter(r=>obj(obj(r.metadata).designRevision).state==="APPROVED").map(r=>[revisionRole(t(r.relation_type))+"|"+t(obj(obj(r.metadata).designRevision).groupId),t(r.file_asset_id)]));
 const approvedCover=managed.find(r=>revisionRole(t(r.relation_type))==="MODEL_IMAGE"&&obj(obj(r.metadata).designRevision).state==="APPROVED");
 const coverTouched=Boolean(approvedCover)||managed.some(r=>revisionRole(t(r.relation_type))==="MODEL_IMAGE"&&obj(obj(r.metadata).designRevision).coverSelectionManaged===true);
 const originalFiles=Array.isArray(model.files)?[...model.files]:[];
 for(const relation of managed){const id=t(relation.file_asset_id),role=revisionRole(t(relation.relation_type));if(!originalFiles.some(f=>assetOf(f)===id)&&relation.file_name&&obj(obj(relation.metadata).designRevision).state!=="DETACHED")originalFiles.push({id,fileHubAssetId:id,fileName:relation.file_name,role:role==="PLACEMENT"?"PLACEMENT_PDF":role,contentType:relation.mime_type,previewUrl:urlFor(id),sourceRelativePath:relation.relative_path||"",createdAt:relation.created_at,sourceSha256:obj(obj(relation.metadata).designRevision).sha256,fileHubManaged:true});}
 const files=originalFiles.filter((f:Row)=>byAsset.get(assetOf(f))?.state!=="DETACHED").map((f:Row)=>{
  const rev=byAsset.get(assetOf(f));return {...f,...(rev?{revisionState:rev.state,revisionGroupId:rev.groupId}:{}),...(coverTouched&&["MODEL_IMAGE","REVISION_IMAGE"].includes(f.role)?{role:assetOf(f)===t(approvedCover?.file_asset_id)?"MODEL_IMAGE":"REVISION_IMAGE"}:{})};
 });
 const operations=(Array.isArray(model.operations)?model.operations:[]).map((o:Row)=>{
  const rev=byAsset.get(t(o.placementFileId));
  if(!rev||(!["DETACHED","HISTORY"].includes(t(rev.state))&&!(rev.state==="CANDIDATE"&&rev.invalidatedReason==="SOURCE_CHANGED")))return o;
  const replacement=rev.state==="CANDIDATE"?t(o.placementFileId):approvedByGroup.get("PLACEMENT|"+t(rev.groupId))||"";
  return {...o,placementFileId:replacement,placementStatus:"WAITING",productionReady:false,manualPlacementConfirmed:false};
 });
 return {...model,files,operations,...(coverTouched?{mainImage:approvedCover?files.find((f:Row)=>assetOf(f)===t(approvedCover.file_asset_id))||null:null,metadata:{...obj(model.metadata),model360CoverManaged:true,model360ApprovedCoverId:t(approvedCover?.file_asset_id)}}:{})};
}
export async function readRevisionRelations(c:Context<Env>,slug:string,modelId?:string){
 const rows=await c.env.DB.prepare(`SELECT r.entity_id,r.file_asset_id,r.relation_type,r.metadata,a.file_name,a.mime_type,a.created_at,(SELECT l.relative_path FROM file_hub_locations l WHERE l.main_company_slug=r.main_company_slug AND l.file_asset_id=r.file_asset_id AND l.is_available=1 LIMIT 1) relative_path FROM file_hub_relations r JOIN file_hub_assets a ON a.id=r.file_asset_id AND a.main_company_slug=r.main_company_slug
 WHERE r.main_company_slug=? AND r.entity_type='MODEL' AND (?='' OR r.entity_id=?) AND json_valid(r.metadata) AND json_extract(r.metadata,'$.designRevision.state') IS NOT NULL`).bind(slug,modelId||"",modelId||"").all<Row>();
 return rows.results||[];
}
// The caller has already checked DESEN edit permission. No caller-supplied proof or file path is trusted.
export async function mutateDesignRevision(c:Context<Env>,slug:string,modelId:string,actor:string,body:Row){
 const action=t(body.action),relationId=t(body.relationId),parentId=t(body.parentRelationId);
 if(!actor||!relationId||!["APPROVE","DETACH","RESTORE","GROUP"].includes(action))fail("REVISION_INPUT","Dosya ve işlem seçilmelidir.",422);
 const model=await c.env.DB.prepare("SELECT * FROM model_records WHERE main_company_slug=? AND id=? AND deleted_at IS NULL").bind(slug,modelId).first<Row>();
 if(!model||["ARCHIVE","ARCHIVED","CANCELLED","IPTAL"].includes(t(model.status).toUpperCase())||!t(model.company_id||model.customer_id)||(model.company_id&&model.customer_id&&model.company_id!==model.customer_id))fail("REVISION_MODEL_INVALID","Aktif ve firması doğrulanmış model gereklidir.");
 const snapshots=(await c.env.DB.prepare("SELECT id,data FROM json_store WHERE main_company_slug=? AND scope=? AND file_name=? LIMIT 2").bind(slug,REV_SCOPE,modelId).all<Row>()).results||[];
 if(snapshots.length!==1)fail("REVISION_WORKFLOW_UNVERIFIED","Model çalışma kaydı doğrulanamadı.");
 const snapshot=snapshots[0],workflow=obj(snapshot.data);
 const rows=(await c.env.DB.prepare(`SELECT r.id relation_id,r.file_asset_id asset_id,r.relation_type,r.metadata relation_metadata,r.updated_at relation_updated_at,
 a.file_name,a.extension,a.mime_type,a.size_bytes,a.status,a.metadata asset_metadata,a.updated_at asset_updated_at,a.preview_status,a.preview_storage_key
 FROM file_hub_relations r JOIN file_hub_assets a ON a.id=r.file_asset_id AND a.main_company_slug=r.main_company_slug
 WHERE r.main_company_slug=? AND r.entity_type='MODEL' AND r.entity_id=? LIMIT 501`).bind(slug,modelId).all<Row>()).results||[];
 if(rows.length>500)fail("REVISION_LIMIT","Model dosya kapsamı inceleme gerektiriyor.");
 const target=rows.find(r=>r.relation_id===relationId);
 if(!target||!DESIGN_REVISION_ROLES.includes(t(target.relation_type)))fail("REVISION_NOT_FOUND","Teknik dosya ilişkisi bulunamadı.",404);
 const info=revisionInfo(target,model!,workflow);
 if(rows.filter(r=>r.asset_id===target.asset_id).length!==1)fail("REVISION_RELATION_AMBIGUOUS","Aynı dosyanın bu kartta birden fazla rolü var; önce ilişkileri ayırın.");
 if(t(body.expectedUpdatedAt)!==t(target.relation_updated_at))fail("REVISION_STALE","Dosya değişti. Listeyi yenileyin.");
 const parent=action==="GROUP"?rows.find(r=>r.relation_id===parentId):null;
 if(action==="GROUP"&&(!parent||parent===target||revisionRole(t(parent.relation_type))!==info.role||info.managed||info.state!=="CANDIDATE"||revisionInfo(parent,model!,workflow).state==="DETACHED"||t(body.parentUpdatedAt)!==t(parent.relation_updated_at)))fail("REVISION_GROUP_CONFLICT","Revizyon grubu değişti veya dosya uygun değil.");
 const variantKey=(r:Row)=>JSON.stringify([...new Set((Array.isArray(obj(r.relation_metadata).variants)?obj(r.relation_metadata).variants:[]).map((v:Row)=>t(v.boy)+"|"+t(v.printArea)).filter((v:string)=>v!=="|"))].sort());
 if(parent&&variantKey(parent)!==variantKey(target))fail("REVISION_VARIANT_CONFLICT","Revizyonun BOY ve baskı bölgesi önceki dosyayla aynı olmalı; farklıysa ilave olarak ekleyin.");
 const groupId=parent?revisionInfo(parent,model!,workflow).groupId:info.groupId;
 const group=rows.filter(r=>revisionInfo(r,model!,workflow).groupId===groupId&&revisionRole(t(r.relation_type))===info.role);
 if(group.filter(r=>revisionInfo(r,model!,workflow).state==="APPROVED").length>1)fail("REVISION_GROUP_CONFLICT","Birden fazla mevcut onay var; önce dosya grubunu doğrulayın.");
 if(action==="APPROVE"&&info.state==="DETACHED")fail("REVISION_DETACHED","Önce bağlantıyı geri alın.");
 if(action==="RESTORE"&&info.state!=="DETACHED")fail("REVISION_NOT_DETACHED","Dosya kaldırılmış değil.");
 if(action==="DETACH"&&info.state==="DETACHED")return {unchanged:true};
 let proof:Row|null=null,location:Row|null=null;
 if(action==="APPROVE"||action==="RESTORE"||action==="GROUP"){
  const locations=(await c.env.DB.prepare("SELECT * FROM file_hub_locations WHERE main_company_slug=? AND file_asset_id=? AND is_available=1 LIMIT 2").bind(slug,target.asset_id).all<Row>()).results||[];
  if(target.status!=="AVAILABLE"||locations.length!==1)fail("REVISION_SOURCE_UNAVAILABLE","Tekil Drive kaynağı bulunamadı.");
  location=locations[0];const sha=hash(obj(target.asset_metadata).providerSha256);
  proof=await readDesenArchiveDriveProof(c,slug,{...location,file_name:target.file_name,size_bytes:target.size_bytes,provider_sha256:sha},info.role,false,true);
  if(info.role==="MODEL_IMAGE"&&action==="APPROVE"){
   const cover={id:target.asset_id,fileName:target.file_name,role:"MODEL_IMAGE",sourceRelativePath:location.relative_path,contentType:target.mime_type,previewUrl:urlFor(target.asset_id)};
   if(!isDesignCover(cover)||!await readVerifiedCloudDesignImage(c,slug,target.asset_id))fail("REVISION_COVER_INVALID","Ana görselin gerçek RGB kaynağı doğrulanamadı.");
  }
  if(action==="APPROVE"&&["PSD","PSB"].includes(t(target.extension).toUpperCase())){const preview=viewerPsdProof({...target,main_company_slug:slug,publication_sha256:proof!.sha256,provider_file_id:location.provider_file_id,storage_connection_id:location.storage_connection_id,provider_modified_at:location.provider_modified_at});const stored=preview?await c.env.FILES.head(t(target.preview_storage_key)):null;if(!preview||!stored||stored.size!==preview.bytes)fail("REVISION_PREVIEW_REQUIRED","Önce kaynak sürümü doğrulanmış tam PNG önizlemesini hazırlayın.");}
 }
 const active=group.find(r=>revisionInfo(r,model!,workflow).state==="APPROVED");
 const fileId=t(target.asset_id),stamp=new Date().toISOString(),eventId=crypto.randomUUID();
 if(action==="DETACH"&&info.state==="APPROVED"&&body.clearApproval!==true)fail("REVISION_APPROVAL_CLEAR_REQUIRED","Onaylı dosya kaldırılıyor. Onayı geri çekmeyi açıkça seçin.");
 const changes=new Map<string,Row>();
 function change(row:Row,state:string,extra:Row={}){
  const old=obj(row.relation_metadata),prior=obj(old.designRevision);
  changes.set(row.relation_id,{...old,designRevision:{...prior,groupId,state,changedAt:stamp,actorId:actor,...extra},...(state!=="APPROVED"?{viewerPublished:0}:{})});
 }
 if(action==="GROUP"){
  if(!group.some(r=>r===parent))fail("REVISION_GROUP_CONFLICT","Kaynak grup bulunamadı.");
  if(!revisionInfo(parent!,model!,workflow).managed)change(parent!,revisionInfo(parent!,model!,workflow).state);
  change(target,"CANDIDATE",{previousRelationId:parentId,sha256:proof!.sha256});
 }else if(action==="APPROVE"){
  for(const row of group){if(row!==target&&revisionInfo(row,model!,workflow).state==="APPROVED")change(row,"HISTORY");}
  change(target,"APPROVED",{...(info.role==="MODEL_IMAGE"?{coverSelectionManaged:true}:{}),sha256:proof!.sha256,providerVersion:proof!.providerVersion,providerRevision:proof!.providerRevision,providerModifiedAt:proof!.providerModifiedAt,invalidatedReason:""});
 }else if(action==="DETACH")change(target,"DETACHED",info.role==="MODEL_IMAGE"&&info.state==="APPROVED"?{coverSelectionManaged:true}:{});
 else change(target,"CANDIDATE",{sha256:proof!.sha256});
 const managedRows=rows.map(r=>({file_asset_id:r.asset_id,relation_type:r.relation_type,metadata:changes.has(r.relation_id)?JSON.stringify(changes.get(r.relation_id)):r.relation_metadata}));
 let next:Row={...workflow,files:Array.isArray(workflow.files)?[...workflow.files]:[]};
 if(action!=="DETACH"&&!next.files.some((f:Row)=>assetOf(f)===fileId)){
  next.files.push({id:fileId,fileHubAssetId:fileId,fileName:target.file_name,role:info.role==="PLACEMENT"?"PLACEMENT_PDF":info.role,contentType:target.mime_type,size:target.size_bytes,sourceSha256:proof?.sha256,sourceRelativePath:location?.relative_path,previewUrl:urlFor(fileId),createdAt:stamp,firstLinkedAt:stamp,fileHubManaged:true});
 }
 // Only existing operation references of this revision group are moved; no technical approval is invented.
 if(info.role==="PLACEMENT"&&(action==="APPROVE"||action==="DETACH")){
  const priorIds=new Set(action==="APPROVE"?group.filter(r=>r!==target).map(r=>t(r.asset_id)):[fileId]);
  next.operations=(Array.isArray(workflow.operations)?workflow.operations:[]).map((o:Row)=>priorIds.has(t(o.placementFileId))?{...o,placementFileId:action==="APPROVE"?fileId:"",placementStatus:"WAITING",productionReady:false,manualPlacementConfirmed:false}:o);
 }
 next=projectRevisionFiles(next,managedRows);
 const coverManaged=next.metadata?.model360CoverManaged===true;
 const coverId=t(next.metadata?.model360ApprovedCoverId);
 const image=coverManaged?(coverId?urlFor(coverId):""):t(model!.image_url);
 const raw={...obj(model!.raw),...(coverManaged?{imageUrl:image,thumbnailUrl:image,mainImage:next.mainImage||null,model360CoverManaged:true,model360ApprovedCoverId:coverId}: {})};
 // All writes are guarded by a single event receipt inserted inside the same atomic D1 batch.
 // Compare every relation, workflow, canonical cover and target source snapshot before inserting it.
 const relationSnapshot=JSON.stringify(rows.map(r=>({id:r.relation_id,metadata:r.relation_metadata??"",updatedAt:r.relation_updated_at??""})));
 const db=c.env.DB;
 const sourceGuard=proof?` AND EXISTS(SELECT 1 FROM file_hub_assets a JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug WHERE a.main_company_slug=? AND a.id=? AND a.status='AVAILABLE' AND COALESCE(a.updated_at,'')=? AND COALESCE(l.updated_at,'')=? AND l.id=? AND l.is_available=1)`:"";
 const guardValues=proof?[slug,fileId,t(target.asset_updated_at),t(location!.updated_at),location!.id]:[];
 const event=db.prepare(`INSERT INTO file_hub_events(id,main_company_slug,file_asset_id,event_type,actor_type,actor_id,details,created_at)
 SELECT ?,?,?,'DESEN_MODEL_FILE_REVISION','USER',?,?,?
 WHERE EXISTS(SELECT 1 FROM json_store WHERE id=? AND main_company_slug=? AND scope=? AND file_name=? AND data=?)
 AND EXISTS(SELECT 1 FROM model_records WHERE id=? AND main_company_slug=? AND deleted_at IS NULL AND COALESCE(raw,'')=? AND COALESCE(image_url,'')=? AND COALESCE(updated_at,'')=?)
 AND (SELECT COUNT(*) FROM file_hub_relations WHERE main_company_slug=? AND entity_type='MODEL' AND entity_id=?)=?
 AND NOT EXISTS(SELECT 1 FROM json_each(?) j LEFT JOIN file_hub_relations r ON r.id=json_extract(j.value,'$.id') AND r.main_company_slug=? AND r.entity_type='MODEL' AND r.entity_id=? WHERE r.id IS NULL OR COALESCE(r.metadata,'')<>json_extract(j.value,'$.metadata') OR COALESCE(r.updated_at,'')<>json_extract(j.value,'$.updatedAt'))`+sourceGuard)
 .bind(eventId,slug,fileId,actor,JSON.stringify({modelId,action,groupId,relationId,previousApprovedRelationId:active?.relation_id||"",changes:[...changes.keys()]}),stamp,snapshot.id,slug,REV_SCOPE,modelId,snapshot.data,modelId,slug,String(model!.raw??""),String(model!.image_url??""),String(model!.updated_at??""),slug,modelId,rows.length,relationSnapshot,slug,modelId,...guardValues);
 const fence=" AND EXISTS(SELECT 1 FROM file_hub_events WHERE id=? AND main_company_slug=?)";
 const statements=[event,...[...changes].map(([id,meta])=>db.prepare("UPDATE file_hub_relations SET metadata=?,updated_at=? WHERE id=? AND main_company_slug=? AND entity_id=?"+fence).bind(JSON.stringify(meta),stamp,id,slug,modelId,eventId,slug)),
 db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE id=? AND main_company_slug=?"+fence).bind(JSON.stringify({...next,updatedAt:stamp}),stamp,snapshot.id,slug,eventId,slug)];
 if(proof&&!hash(obj(target.asset_metadata).providerSha256))statements.push(db.prepare("UPDATE file_hub_assets SET metadata=json_set(CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,'$.providerSha256',?),updated_at=? WHERE id=? AND main_company_slug=?"+fence).bind(proof.sha256,stamp,fileId,slug,eventId,slug));
 if(coverManaged)statements.push(db.prepare("UPDATE model_records SET image_url=?,raw=?,updated_at=? WHERE id=? AND main_company_slug=? AND deleted_at IS NULL"+fence).bind(image||null,JSON.stringify(raw),stamp,modelId,slug,eventId,slug));
 const result=await db.batch(statements);
 if(result.some(x=>Number(x.meta?.changes||0)!==1))fail("REVISION_STALE","Model veya kaynak değişti. Listeyi yenileyip tekrar kontrol edin.");
 const expectedState=obj(changes.get(relationId)?.designRevision).state;
 const readback=await db.prepare("SELECT json_extract(metadata,'$.designRevision.state') state,json_extract(metadata,'$.designRevision.groupId') group_id FROM file_hub_relations WHERE id=? AND main_company_slug=? AND entity_id=?").bind(relationId,slug,modelId).first<Row>();
 if(readback?.state!==expectedState||readback?.group_id!==groupId)fail("REVISION_READBACK_CHANGED","Sonuç yeniden doğrulanamadı; listeyi yenileyin.");
 if(coverManaged){const verified=await db.prepare("SELECT image_url FROM model_records WHERE main_company_slug=? AND id=? AND deleted_at IS NULL").bind(slug,modelId).first<Row>();if(t(verified?.image_url)!==image)fail("REVISION_COVER_READBACK_CHANGED","Ana görsel değişti; listeyi yenileyin.");}
 return {relationId,groupId,state:expectedState,eventId};
}

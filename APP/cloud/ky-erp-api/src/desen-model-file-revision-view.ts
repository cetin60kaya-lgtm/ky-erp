export type Row=Record<string,any>;
export const t=(v:unknown)=>String(v??"").trim();
export const obj=(v:unknown):Row=>{try{const x=typeof v==="string"?JSON.parse(v):v;return x&&typeof x==="object"&&!Array.isArray(x)?x as Row:{}}catch{return {}}};
export function fail(code:string,message:string,status=409):never{throw Object.assign(Error(message),{code,status})}
export const DESIGN_REVISION_ROLES=["MODEL_IMAGE","REVISION_IMAGE","MODEL_SOURCE","SOURCE_PSD","SOURCE_AI","SOURCE_FILE","PLACEMENT","PLACEMENT_PDF","PLACEMENT_IMAGE","PLACEMENT_FILE","OUTGOING_DESIGN"];
export const revisionRole=(role:string)=>["MODEL_IMAGE","REVISION_IMAGE"].includes(role)?"MODEL_IMAGE":["MODEL_SOURCE","SOURCE_PSD","SOURCE_AI","SOURCE_FILE"].includes(role)?"MODEL_SOURCE":["PLACEMENT","PLACEMENT_PDF","PLACEMENT_IMAGE","PLACEMENT_FILE"].includes(role)?"PLACEMENT":role;
export const hash=(v:unknown)=>/^[a-f0-9]{64}$/i.test(t(v))?t(v).toLowerCase():"";
export const assetOf=(f:Row)=>t(f.fileHubAssetId||f.id);
export const urlFor=(id:string)=>"/api/file-hub/files/"+encodeURIComponent(id)+"/preview";
const validState=(x:unknown)=>["CANDIDATE","APPROVED","HISTORY","DETACHED"].includes(t(x));
export const REV_SCOPE="DESEN_WORKFLOW_MODEL";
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
 for(const relation of managed){const id=t(relation.file_asset_id),role=revisionRole(t(relation.relation_type));if(!originalFiles.some(f=>assetOf(f)===id)&&relation.file_name&&obj(obj(relation.metadata).designRevision).state!=="DETACHED")originalFiles.push({id,fileHubAssetId:id,fileName:relation.file_name,role:role==="PLACEMENT"?(/^image\/(jpeg|png|webp)$/i.test(t(relation.mime_type))?"PLACEMENT_IMAGE":"PLACEMENT_PDF"):role,contentType:relation.mime_type,previewUrl:urlFor(id),sourceRelativePath:relation.relative_path||"",createdAt:relation.created_at,sourceSha256:obj(obj(relation.metadata).designRevision).sha256,fileHubManaged:true});}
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

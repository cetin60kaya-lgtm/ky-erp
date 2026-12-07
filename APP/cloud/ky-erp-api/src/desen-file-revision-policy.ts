// Pure policy: caller must enforce authorization, source proof and atomic persistence.
export type RevisionState="CANDIDATE"|"APPROVED"|"HISTORY"|"DETACHED";
export type RevisionScope={tenantId:string;modelId:string;groupId:string};
export type RevisionEntry={id:string;assetId:string;state:RevisionState;sha256:string};
export type RevisionGroup=RevisionScope&{version:number;entries:RevisionEntry[]};
type Action={type:"ADD";entry:RevisionEntry}|{type:"APPROVE"|"DETACH"|"RESTORE";id:string};
const fail=(reason:string):never=>{throw new Error(reason)};
const validHash=(sha:string)=>/^[a-f0-9]{64}$/i.test(sha);
export function transitionDesignRevision(group:RevisionGroup,scope:RevisionScope,expectedVersion:number,action:Action):RevisionGroup {
 if(!scope.tenantId||!scope.modelId||!scope.groupId||group.tenantId!==scope.tenantId||group.modelId!==scope.modelId||group.groupId!==scope.groupId)fail("REVISION_SCOPE_CONFLICT");
 if(!Number.isSafeInteger(group.version)||group.version<0||group.version!==expectedVersion)fail("REVISION_STALE");
 if(group.entries.filter(e=>e.state==="APPROVED").length>1||new Set(group.entries.map(e=>e.id)).size!==group.entries.length||group.entries.some(e=>!e.id||!e.assetId||!["CANDIDATE","APPROVED","HISTORY","DETACHED"].includes(e.state)))fail("REVISION_GROUP_INVALID");
 if(action.type==="ADD"){
  const e=action.entry;
  if(!e.id||!e.assetId||e.state!=="CANDIDATE"||!validHash(e.sha256))fail("REVISION_SOURCE_UNVERIFIED");
  const old=group.entries.find(row=>row.id===e.id||row.assetId===e.assetId);
  if(old){
   if(old.id===e.id&&old.assetId===e.assetId&&old.sha256.toLowerCase()===e.sha256.toLowerCase()&&old.state!=="DETACHED")return group;
   fail("REVISION_ASSET_CONFLICT");
  }
  return {...group,version:group.version+1,entries:[...group.entries,{...e,sha256:e.sha256.toLowerCase()}]};
 }
 const target=group.entries.find(e=>e.id===action.id);
 if(!target)fail("REVISION_NOT_FOUND");
 if(action.type==="APPROVE"){
  if(target!.state==="DETACHED"||!validHash(target!.sha256))fail("REVISION_SOURCE_UNVERIFIED");
  if(target!.state==="APPROVED")return group;
  return {...group,version:group.version+1,entries:group.entries.map(e=>({...e,state:e.id===action.id?"APPROVED":e.state==="APPROVED"?"HISTORY":e.state}))};
 }
 if(action.type==="DETACH"){
  if(target!.state==="APPROVED")fail("REVISION_APPROVED_REPLACEMENT_REQUIRED");
  if(target!.state==="DETACHED")return group;
  return {...group,version:group.version+1,entries:group.entries.map(e=>e.id===action.id?{...e,state:"DETACHED"}:e)};
 }
 if(target!.state!=="DETACHED")fail("REVISION_RESTORE_NOT_DETACHED");
 if(!validHash(target!.sha256))fail("REVISION_SOURCE_UNVERIFIED");
 return {...group,version:group.version+1,entries:group.entries.map(e=>e.id===action.id?{...e,state:"CANDIDATE"}:e)};
}

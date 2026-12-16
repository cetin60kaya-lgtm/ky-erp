// Observations are not live identity verification or permission to redirect writes.
type Signal={id:string;path:string|null;state:"OBSERVED"|"UNAVAILABLE";at?:string};
export function mergeFolderReview(previous:any,signals:Signal[],at:string){
 if(!signals.length)return previous||null;
 const prior=Array.isArray(previous?.signals)?previous.signals:[];
 const map=new Map<string,Signal>();
 for(const item of prior){if(item?.id)map.set(item.id,item)}
 for(const item of signals){if(!item.id)continue;map.delete(item.id);map.set(item.id,{id:item.id,path:item.path,state:item.state,at})}
 const all=[...map.values()];
 return {observedAt:at,signals:all.slice(-32),truncated:Boolean(previous?.truncated||all.length>32)};
}
export function bindingFolderReview(row:any,folderId:string,review:any){
 const base={bindingId:row.id,moduleCode:row.module_code,purposeCode:row.purpose_code,rootPath:row.root_path,updatedAt:row.updated_at};
 if(!review?.observedAt||review.observedAt<=String(row.updated_at||""))return {...base,state:"NO_NEW_SIGNAL"};
 if(!folderId)return {...base,state:"IDENTITY_NOT_RECORDED",observedAt:review.observedAt};
 const signal=Array.isArray(review.signals)?review.signals.find((x:any)=>x.id===folderId&&x.at>row.updated_at):null;
 if(signal?.state==="UNAVAILABLE")return {...base,state:"FOLDER_UNAVAILABLE_SIGNAL",observedAt:signal.at};
 if(signal?.state==="OBSERVED"&&signal.path!==row.root_path)return {...base,state:"PATH_CHANGE_SIGNAL",currentPath:signal.path,observedAt:signal.at};
 return {...base,state:"REVIEW_SUGGESTED",observedAt:review.observedAt};
}

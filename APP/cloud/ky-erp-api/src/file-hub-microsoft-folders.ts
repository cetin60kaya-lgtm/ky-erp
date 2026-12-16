// Microsoft drive IDs and ancestor identity, not caller-supplied paths, fence folder writes.
type Row=Record<string,any>;
type Request=(url:string,init?:RequestInit)=>Promise<Row>;
const str=(v:unknown)=>String(v??"").trim();
const eqName=(a:unknown,b:unknown)=>String(a??"").normalize("NFC").toLowerCase()===String(b??"").normalize("NFC").toLowerCase();
const fail=(code:string)=>{throw new Error(code)};
const endpoint=(driveId:string)=>"https://graph.microsoft.com/v1.0/drives/"+encodeURIComponent(driveId);
const select="?$select=id,name,folder,parentReference,deleted,remoteItem";
export async function microsoftFolderContext(request:Request,configuredDrive:string,rootRef:string,folderRef:string){
 const driveId=configuredDrive||str((await request("https://graph.microsoft.com/v1.0/me/drive?$select=id")).id);
 if(!driveId)return fail("FOLDER_DRIVE_UNVERIFIED");
 const base=endpoint(driveId);
 const read=async(id:string)=>{
  const row=await request(base+(id==="root"?"/root":"/items/"+encodeURIComponent(id))+select);
  if(!str(row.id)||!row.folder||row.deleted||row.remoteItem||row.parentReference?.driveId&&row.parentReference.driveId!==driveId||id!=="root"&&row.id!==id)return fail("FOLDER_IDENTITY_INVALID");
  return row;
 };
 const root=await read(rootRef||"root");
 if(folderRef==="root"&&rootRef&&rootRef!=="root")return fail("FOLDER_OUTSIDE_ROOT");
 const actual=folderRef==="root"?str(root.id):folderRef;
 let current=actual;const segments:string[]=[];const visited=new Set<string>();
 for(let depth=0;depth<40;depth++){
  if(current===root.id)return {driveId,rootId:str(root.id),folderId:actual,path:segments.reverse().join("/")};
  if(!current||visited.has(current))return fail("FOLDER_OUTSIDE_ROOT");
  visited.add(current);
  const row=await read(current),name=str(row.name);
  if(!name||name.includes("/")||name.includes("\\")||name==="."||name==="..")return fail("FOLDER_PATH_INVALID");
  segments.push(name);current=str(row.parentReference?.id);
 }
 return fail("FOLDER_OUTSIDE_ROOT");
}
async function exactChild(request:Request,driveId:string,parent:string,name:string){
 const base=endpoint(driveId),prefix=base+"/items/"+encodeURIComponent(parent)+"/children";
 let next=prefix+select,seen=0,pages=0;const matches:Row[]=[];
 while(next){
  if(++pages>25||!next.startsWith(prefix+"?"))return fail("FOLDER_LIST_UNVERIFIED");
  const result=await request(next);
  if(!Array.isArray(result.value))return fail("FOLDER_LIST_UNVERIFIED");
  seen+=result.value.length;if(seen>5000)return fail("FOLDER_LIST_UNVERIFIED");
  matches.push(...result.value.filter((r:Row)=>eqName(r.name,name)&&!r.deleted));
  next=str(result["@odata.nextLink"]);
 }
 if(!matches.length)return null;
 const row=matches[0];
 if(matches.length!==1||!row.folder||row.remoteItem||!str(row.id)||row.parentReference?.id!==parent||row.parentReference?.driveId!==driveId)return fail("FOLDER_NAME_CONFLICT");
 return row;
}
export async function inspectMicrosoftFolder(request:Request,driveId:string,rootRef:string,folderRef:string,expectedPath?:string){
 const context=await microsoftFolderContext(request,driveId,rootRef,folderRef);
 if(expectedPath!==undefined&&context.path!==expectedPath)return fail("FOLDER_PATH_CHANGED");
 let parent=context.rootId;
 for(const part of context.path?context.path.split("/"):[]){
  const found=await exactChild(request,context.driveId,parent,part);
  if(!found||found.name!==part)return fail("FOLDER_PATH_AMBIGUOUS");
  parent=str(found.id);
 }
 if(parent!==context.folderId)return fail("FOLDER_IDENTITY_CHANGED");
 return context;
}
export async function createMicrosoftFolder(request:Request,driveId:string,rootRef:string,parentRef:string,name:string){
 const parent=await inspectMicrosoftFolder(request,driveId,rootRef,parentRef);
 const before=await exactChild(request,parent.driveId,parent.folderId,name);
 if(before){
  if(before.name!==name)return fail("FOLDER_NAME_CONFLICT");
  return {id:str(before.id),name,path:parent.path?parent.path+"/"+name:name,reused:true};
 }
 const made=await request(endpoint(parent.driveId)+"/items/"+encodeURIComponent(parent.folderId)+"/children",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name,folder:{},"@microsoft.graph.conflictBehavior":"fail"})});
 const after=await exactChild(request,parent.driveId,parent.folderId,name);
 if(!after||after.name!==name||after.id!==made.id)return fail("FOLDER_CREATE_UNVERIFIED");
 const checked=await inspectMicrosoftFolder(request,parent.driveId,rootRef,str(after.id));
 const expected=parent.path?parent.path+"/"+name:name;
 if(checked.path!==expected)return fail("FOLDER_PATH_CHANGED");
 return {id:str(after.id),name,path:expected,reused:false};
}

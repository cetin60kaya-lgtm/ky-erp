// Strict original archive proof. No provider-specific credentials, no storage writes
// except the caller's create-only callbacks. Existing originals are never replaced.
type DriveItem={id:string;name:string;mimeType:string;size?:unknown;sha256Checksum?:unknown;headRevisionId?:unknown;modifiedTime?:unknown;webViewLink?:string};
type Input={rootId:string;boundRoot:string;relativePath:string;mimeType:string;bytes:ArrayBuffer;lookup:(parent:string,name:string)=>Promise<{items:DriveItem[];more:boolean}>;createFolder:(parent:string,name:string)=>Promise<unknown>;createFile:(parent:string,name:string,mime:string,bytes:ArrayBuffer)=>Promise<unknown>;readBytes:(id:string,size:number)=>Promise<ArrayBuffer>;assertIndex:(id?:string)=>Promise<void>};
const FOLDER="application/vnd.google-apps.folder";
const sha=async(v:ArrayBuffer)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",v)),n=>n.toString(16).padStart(2,"0")).join("");
const clean=(v:string)=>v.replace(/\\/g,"/").replace(/^\/+|\/+$/g,"");
const segments=(v:string)=>{const a=v.split("/");if(!v||a.some(p=>!p||p==="."||p===".."||/[\u0000-\u001f\\]/.test(p)))throw Error("ARCHIVE_PATH_INVALID");return a};
export async function verifyAccountingDriveOriginal(v:Input){
 const bound=clean(v.boundRoot),rel=clean(v.relativePath),rootParts=segments(bound),parts=segments(rel);
 if(!rel.startsWith(bound+"/")||parts.length<=rootParts.length||!["application/xml","application/pdf"].includes(v.mimeType)||v.bytes.byteLength<20||v.bytes.byteLength>8*1024*1024)throw Error("ARCHIVE_ORIGINAL_INPUT_INVALID");
 const name=parts.pop()!,expected=await sha(v.bytes);
 const unique=async(parent:string,n:string,folder:boolean)=>{const a=await v.lookup(parent,n);if(a.more||a.items.length>1||a.items.some(x=>!x.id||x.name!==n||(x.mimeType===FOLDER)!==folder))throw Error("ARCHIVE_NAME_COLLISION");return a.items[0]||null};
 await v.assertIndex();
 let parent=v.rootId;
 for(const [i,p] of parts.entries()){
  let f=await unique(parent,p,true);
  if(!f&&i<rootParts.length)throw Error("DRIVE_ROOT_MISSING");
  if(!f){await v.createFolder(parent,p);f=await unique(parent,p,true)}
  if(!f)throw Error("ARCHIVE_FOLDER_UNVERIFIED");parent=f.id;
 }
 let item=await unique(parent,name,false);
 if(!item){await v.createFile(parent,name,v.mimeType,v.bytes);item=await unique(parent,name,false)}
 if(!item)throw Error("ARCHIVE_ORIGINAL_ID_MISSING");
 await v.assertIndex(item.id);
 if(item.mimeType!==v.mimeType||Number(item.size)!==v.bytes.byteLength)throw Error("ARCHIVE_ORIGINAL_METADATA_MISMATCH");
 if(item.sha256Checksum&&String(item.sha256Checksum).toLowerCase()!==expected)throw Error("ARCHIVE_ORIGINAL_SHA256_MISMATCH");
 const snapshot={...item};
 const actual=await v.readBytes(item.id,v.bytes.byteLength);
 if(actual.byteLength!==v.bytes.byteLength||await sha(actual)!==expected)throw Error("ARCHIVE_ORIGINAL_SHA256_MISMATCH");
 const after=await unique(parent,name,false);
 if(!after||after.id!==item.id||after.mimeType!==item.mimeType||Number(after.size)!==v.bytes.byteLength||after.modifiedTime!==snapshot.modifiedTime||after.headRevisionId!==snapshot.headRevisionId||after.sha256Checksum!==snapshot.sha256Checksum)throw Error("ARCHIVE_ORIGINAL_CHANGED");
 await v.assertIndex(item.id);
 return {id:item.id,name,parentId:parent,webUrl:item.webViewLink||"",size:v.bytes.byteLength,sha256:expected,verifiedOriginal:true};
}

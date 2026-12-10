import test from "node:test";import assert from "node:assert/strict";
import {verifyAccountingDriveOriginal} from "./accounting-drive-original-proof.ts";
const bytes=new TextEncoder().encode("<Invoice>synthetic original</Invoice>").buffer as ArrayBuffer;
const folder=(id:string,name:string)=>({id,name,mimeType:"application/vnd.google-apps.folder"});
function fixture(){
 const map=new Map<string,any[]>([["root/MUHASEBE",[folder("m","MUHASEBE")]],["m/e-Belgeler",[folder("e","e-Belgeler")]]]);let writes=0,reads=0;
 const input={rootId:"root",boundRoot:"MUHASEBE/e-Belgeler",relativePath:"MUHASEBE/e-Belgeler/Gelen e-Fatura/2026/TEST.xml",mimeType:"application/xml",bytes,
 lookup:async(p:string,n:string)=>({items:map.get(p+"/"+n)||[],more:false}),
 createFolder:async(p:string,n:string)=>{writes++;map.set(p+"/"+n,[folder(n,n)])},
 createFile:async(p:string,n:string,m:string,b:ArrayBuffer)=>{writes++;map.set(p+"/"+n,[{id:"file",name:n,mimeType:m,size:b.byteLength,modifiedTime:"stable",headRevisionId:"r1"}])},
 readBytes:async()=>{reads++;return bytes.slice(0)},assertIndex:async(_id?:string)=>{}};
 return {input,map,counts:()=>({writes,reads})};
}
test("verified original create and exact replay reuse same provider id without a second write",async()=>{const f=fixture();const a=await verifyAccountingDriveOriginal(f.input),b=await verifyAccountingDriveOriginal(f.input);assert.equal(a.id,b.id);assert.equal(a.sha256,b.sha256);assert.deepEqual(f.counts(),{writes:3,reads:2});});
test("missing bound root and duplicate folder stop before any file creation",async()=>{const f=fixture();f.map.delete("m/e-Belgeler");await assert.rejects(()=>verifyAccountingDriveOriginal(f.input),/DRIVE_ROOT_MISSING/);assert.equal(f.counts().writes,0);f.map.set("m/e-Belgeler",[folder("e","e-Belgeler"),folder("other","e-Belgeler")]);await assert.rejects(()=>verifyAccountingDriveOriginal(f.input),/ARCHIVE_NAME_COLLISION/);assert.equal(f.counts().writes,0);});
test("wrong bytes or competing index never authorize completion",async()=>{const f=fixture();await verifyAccountingDriveOriginal(f.input);const n=f.counts().writes;await assert.rejects(()=>verifyAccountingDriveOriginal({...f.input,readBytes:async()=>new Uint8Array(bytes.byteLength).buffer}),/ARCHIVE_ORIGINAL_SHA256_MISMATCH/);await assert.rejects(()=>verifyAccountingDriveOriginal({...f.input,assertIndex:async()=>{throw Error("ARCHIVE_INDEX_CONFLICT")}}),/ARCHIVE_INDEX_CONFLICT/);assert.equal(f.counts().writes,n);});
test("file revision changes during readback stop safely",async()=>{const f=fixture();await verifyAccountingDriveOriginal(f.input);await assert.rejects(()=>verifyAccountingDriveOriginal({...f.input,readBytes:async()=>{f.map.get("2026/TEST.xml")![0].headRevisionId="r2";return bytes.slice(0)}}),/ARCHIVE_ORIGINAL_CHANGED/);});
test("unverified root and traversal are rejected before provider writes",async()=>{const f=fixture();await assert.rejects(()=>verifyAccountingDriveOriginal({...f.input,relativePath:"MUHASEBE/other/TEST.xml"}),/ARCHIVE_ORIGINAL_INPUT_INVALID/);await assert.rejects(()=>verifyAccountingDriveOriginal({...f.input,relativePath:"MUHASEBE/e-Belgeler/../TEST.xml"}),/ARCHIVE_PATH_INVALID/);assert.equal(f.counts().writes,0);});

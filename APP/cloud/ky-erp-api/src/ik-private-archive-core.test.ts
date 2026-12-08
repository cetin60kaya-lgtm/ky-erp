import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {sealIkArchive,openIkArchive,ikArchiveSha256,encodeIkArchiveLocator,decodeIkArchiveLocator,normalizeIkPrivateRoot,readIkArchiveBytes} from "./ik-private-archive-core.ts";
const bytes=new TextEncoder().encode("Synthetic QA document only").buffer;
const secret="test-only-synthetic-secret";
test("private archive round-trip, wrong scope and tampering fail closed",async()=>{
 const a=await sealIkArchive(bytes,secret,"tenant-a","employee-a","doc-a");
 const b=await sealIkArchive(bytes,secret,"tenant-a","employee-a","doc-a");
 assert.notDeepEqual(a,b);
 assert.equal(a.byteLength,bytes.byteLength+28);
 assert.deepEqual(await openIkArchive(a,secret,"tenant-a","employee-a","doc-a"),bytes);
 await assert.rejects(openIkArchive(a,secret,"tenant-b","employee-a","doc-a"));
 await assert.rejects(openIkArchive(a,secret,"tenant-a","employee-b","doc-a"));
 await assert.rejects(openIkArchive(a,secret,"tenant-a","employee-a","doc-b"));
 await assert.rejects(openIkArchive(a,"wrong","tenant-a","employee-a","doc-a"));
 new Uint8Array(a)[15]^=1;
 await assert.rejects(openIkArchive(a,secret,"tenant-a","employee-a","doc-a"));
});
test("strict locator and private root validation",async()=>{
 const ref={connectionId:"conn-a",providerId:"file-a",size:bytes.byteLength+28,sha256:await ikArchiveSha256(bytes)};
 assert.deepEqual(decodeIkArchiveLocator(encodeIkArchiveLocator(ref)),ref);
 assert.throws(()=>decodeIkArchiveLocator(encodeIkArchiveLocator({...ref,providerId:"https://wrong"})));
 assert.throws(()=>normalizeIkPrivateRoot("../another"));
 assert.throws(()=>normalizeIkPrivateRoot(""));
 assert.deepEqual(normalizeIkPrivateRoot("HR/Private"),["HR","Private"]);
});
test("provider readback strips bearer on cross-origin redirects and checks size",async()=>{
 const sealed=await sealIkArchive(bytes,secret,"a","b","c");
 let calls=0;
 const mock=async(url,options)=>{
  calls++;const h=new Headers(options.headers);
  if(calls===1){assert.equal(h.get("Authorization"),"Bearer synthetic");return new Response(null,{status:302,headers:{Location:"https://drive.usercontent.google.com/download"}})}
  assert.equal(h.get("Authorization"),null);return new Response(sealed,{status:200});
 };
 assert.deepEqual(await readIkArchiveBytes("file-id","synthetic",sealed.byteLength,mock),sealed);
 await assert.rejects(readIkArchiveBytes("file-id","synthetic",sealed.byteLength,async()=>new Response(null,{status:302,headers:{Location:"https://invalid.example/download"}})),/REDIRECT_DENIED/);
 await assert.rejects(readIkArchiveBytes("file-id","synthetic",sealed.byteLength+1,async()=>new Response(sealed,{status:200})),/SIZE_MISMATCH/);
});
test("document access retains tenant join, physical verification and private recovery",()=>{
 const route=readFileSync(new URL("./ik-relational-cloud.ts",import.meta.url),"utf8");
 const w=readFileSync(new URL("./ik-monthly-document-service.ts",import.meta.url),"utf8");
 const cloud=readFileSync(new URL("./file-hub-cloud-oauth.ts",import.meta.url),"utf8");
 assert.match(w,/WHERE d.id=\? AND e.main_company_id=\?/);
 assert.match(w,/path=encodeIkArchiveLocator\(locator\)/);
 assert.match(w,/c.req.query\("source"\)!=="recovery"/);
 assert.match(w,/await c.env.DB.batch\(\[\s*c.env.DB.prepare\(`INSERT INTO hr_employee_documents/);
 assert.match(cloud,/ikArchiveSha256\(readback\)!==sha256/);
 assert.match(cloud,/"ky-private-"\+documentId\+"\.kyenc"/);
 assert.match(route,/IK_LEGACY_WRITE_RETIRED/);
 assert.match(route,/"\/api\/ik\/monthly-adjustments",/);
 assert.match(route,/protect\(uploadAdvancedDocument\)/);
 assert.match(route,/protect\(downloadAdvancedDocument\)/);
});

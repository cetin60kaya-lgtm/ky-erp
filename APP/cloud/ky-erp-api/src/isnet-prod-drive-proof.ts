// Reuse the existing File Hub archive queue and physical provider stream.
// No second folder resolver, no alternate storage or automatic financial posting.
import type {Context} from "hono";
import {processCloudArchiveJobs} from "./accounting-document-archive.ts";
import {streamComplianceFileHubAsset} from "./file-hub-cloud-oauth.ts";
type Env={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type DB=Cloudflare.Env["DB"];
type Target={documentId:string;ettn:string;documentNo:string;xmlSha256:string;pdfSha256:string};
const hash=/^[a-f0-9]{64}$/;
const normalize=(s:string)=>String(s||"").replace(/\\/g,"/").replace(/^\/+|\/+$/g,"");
async function binding(db:DB,tenant:string){
 const rows=(await db.prepare("SELECT b.storage_connection_id,b.root_path,b.read_enabled,b.write_enabled,b.sync_enabled,c.provider_type,c.sync_mode,c.is_active FROM file_hub_bindings b JOIN file_hub_connections c ON c.id=b.storage_connection_id AND c.main_company_slug=b.main_company_slug WHERE b.main_company_slug=? AND b.module_code='E_BELGE' AND b.purpose_code='E_DOCUMENT' LIMIT 2").bind(tenant).all<Record<string,any>>()).results;
 if(rows.length!==1)throw Error("LIVE_DRIVE_BINDING_REQUIRED");
 const r=rows[0]!;
 if(r.provider_type!=="GOOGLE_DRIVE"||r.sync_mode!=="CLOUD_API"||Number(r.is_active)!==1||Number(r.read_enabled)!==1||Number(r.write_enabled)!==1||Number(r.sync_enabled)!==1)throw Error("LIVE_DRIVE_BINDING_REQUIRED");
 return {connectionId:String(r.storage_connection_id),root:normalize(r.root_path)};
}
async function physicalHash(response:Response){
 if(!response.ok||!response.body)throw Error("LIVE_DRIVE_READ_FAILED");
 const reader=response.body.getReader(),parts:Uint8Array[]=[];let size=0;
 try{for(;;){const x=await reader.read();if(x.done)break;size+=x.value.byteLength;if(size>8*1024*1024){await reader.cancel();throw Error("LIVE_DRIVE_READ_LIMIT")}parts.push(x.value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(size);let pos=0;for(const p of parts){bytes.set(p,pos);pos+=p.length}
 return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
}
export async function processLiveDocumentArchive(c:Context<Env>,tenant:string,documentId:string){
 await binding(c.env.DB,tenant);
 return processCloudArchiveJobs(c,tenant,{documentId,limit:2});
}
export async function verifyLiveDrivePair(c:Context<Env>,tenant:string,t:Target){
 if(!hash.test(t.xmlSha256)||!hash.test(t.pdfSha256)||t.xmlSha256===t.pdfSha256)throw Error("LIVE_DRIVE_HASH_REQUIRED");
 const db=c.env.DB,b=await binding(db,tenant);
 const doc=await db.prepare("SELECT xml_file_asset_id,pdf_file_asset_id FROM accounting_documents WHERE main_company_slug=? AND id=? AND LOWER(uuid)=? AND document_no=? AND direction='OUTGOING' AND deleted_at IS NULL").bind(tenant,t.documentId,t.ettn,t.documentNo).first<{xml_file_asset_id:string;pdf_file_asset_id:string}>();
 if(!doc?.xml_file_asset_id||!doc.pdf_file_asset_id)throw Error("LIVE_DRIVE_DOCUMENT_LINK_REQUIRED");
 async function location(asset:string,ext:string){
  const rows=(await db.prepare("SELECT l.provider_file_id,l.relative_path,l.storage_connection_id FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug JOIN file_hub_relations r ON r.file_asset_id=a.id AND r.main_company_slug=a.main_company_slug WHERE l.main_company_slug=? AND l.file_asset_id=? AND l.location_role='PRIMARY' AND l.is_available=1 AND a.status='AVAILABLE' AND UPPER(a.extension)=? AND r.entity_type='DOCUMENT' AND r.entity_id=? AND r.relation_type=? LIMIT 2").bind(tenant,asset,ext,t.documentId,ext).all<{provider_file_id:string;relative_path:string;storage_connection_id:string}>()).results;
  const v=rows[0],path=normalize(v?.relative_path||"");
  if(rows.length!==1||!v?.provider_file_id||v.storage_connection_id!==b.connectionId||!path.toLowerCase().endsWith("."+ext.toLowerCase())||(b.root&&!path.startsWith(b.root+"/")))throw Error("LIVE_DRIVE_LOCATION_REQUIRED");
  return v;
 }
 const [x,p]=await Promise.all([location(doc.xml_file_asset_id,"XML"),location(doc.pdf_file_asset_id,"PDF")]);
 if(x.provider_file_id===p.provider_file_id||normalize(x.relative_path).replace(/\.xml$/i,"")!==normalize(p.relative_path).replace(/\.pdf$/i,""))throw Error("LIVE_DRIVE_PAIR_CONFLICT");
 const [xh,ph]=await Promise.all([physicalHash(await streamComplianceFileHubAsset(c,tenant,doc.xml_file_asset_id)),physicalHash(await streamComplianceFileHubAsset(c,tenant,doc.pdf_file_asset_id))]);
 if(xh!==t.xmlSha256||ph!==t.pdfSha256)throw Error("LIVE_DRIVE_CONTENT_CHANGED");
 const [x2,p2]=await Promise.all([location(doc.xml_file_asset_id,"XML"),location(doc.pdf_file_asset_id,"PDF")]);
 if(JSON.stringify(x)!==JSON.stringify(x2)||JSON.stringify(p)!==JSON.stringify(p2))throw Error("LIVE_DRIVE_LOCATION_CHANGED");
 return true as const;
}

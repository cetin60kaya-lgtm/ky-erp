// Stored-checkpoint export only. No provider, scan, repair or write dependency.
import {classifyScopeIndex,GOOGLE_FOLDER,loadScopeRecord,SCOPE_PROOF,type ScopeProof} from "./isnet-archive-scope.ts";
type DB=Cloudflare.Env["DB"];
type Row=Record<string,any>;
const ROOT="MUHASEBE/e-Belgeler",LIMIT=24000;
const STALE="DRIVE_SCOPE_EXPORT_STALE";
const hex=(v:unknown)=>typeof v==="string"&&/^[a-f0-9]{64}$/i.test(v)?v.toLowerCase():null;
const metadata=(v:unknown):Row=>{try{const o=JSON.parse(String(v||"{}"));return o&&typeof o==="object"?o:{}}catch{return {}}};
export async function readStoredScopeInventory(db:DB,tenant:string,proofId:string,now=Date.now()){
 if(!tenant||!/^[a-f0-9-]{36}$/i.test(proofId))throw Error("DRIVE_SCOPE_EXPORT_INPUT_INVALID");
 const before=await loadScopeRecord(db,tenant);if(!before)throw Error(STALE);
 const p=JSON.parse(before.data) as ScopeProof;
 if(p.id!==proofId||p.config.root!==ROOT||!p.checkpoint||p.queue.length||!p.chain.length||!p.pages||!p.diff||
  p.retry||p.repair?.state==="ACTIVE"||!(p.state==="READY"||p.state==="REVIEW_REQUIRED"&&["DRIVE_SCOPE_INDEX_MISMATCH","DRIVE_SCOPE_UNLINKED_XML"].includes(p.error||"")))throw Error(STALE);
 const prefix=ROOT+"/",scoped="l.main_company_slug=? AND l.storage_connection_id=? AND substr(l.relative_path,1,?)=?";
 const args=[tenant,p.config.connectionId,prefix.length,prefix];
 const inAssets="SELECT l.file_asset_id FROM file_hub_locations l WHERE "+scoped;
 // D1 batch is a single transaction. The proof and all D1 rows are observed together;
 // this does not recreate a historical D1 snapshot that was never retained.
 const result=await db.batch([
  db.prepare("SELECT data,updated_at FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(SCOPE_PROOF+":"+tenant,SCOPE_PROOF,tenant),
  db.prepare("SELECT l.id location_id,l.main_company_slug,l.storage_connection_id,l.relative_path,l.provider_file_id,l.file_asset_id,l.is_available,l.updated_at location_updated_at,a.id asset_id,a.status,a.extension,a.mime_type,a.size_bytes,a.sha256 asset_sha256,a.metadata asset_metadata,a.updated_at asset_updated_at,CASE WHEN UPPER(a.extension)='XML' OR LOWER(l.relative_path) LIKE '%.xml' THEN (SELECT COUNT(*) FROM file_hub_relations r JOIN accounting_documents d ON d.main_company_slug=r.main_company_slug AND d.id=r.entity_id AND d.deleted_at IS NULL AND d.xml_file_asset_id=l.file_asset_id WHERE r.main_company_slug=l.main_company_slug AND r.file_asset_id=l.file_asset_id AND r.entity_type='DOCUMENT' AND r.relation_type='XML') ELSE 0 END xml_links FROM file_hub_locations l LEFT JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug WHERE "+scoped+" ORDER BY l.id LIMIT "+(LIMIT+1)).bind(...args),
  db.prepare("SELECT r.id relation_id,r.file_asset_id,r.entity_id,r.relation_type,r.updated_at relation_updated_at,d.id document_id,d.uuid ettn,d.document_type,d.direction,d.issue_date,d.xml_file_asset_id,d.pdf_file_asset_id,d.deleted_at FROM file_hub_relations r LEFT JOIN accounting_documents d ON d.id=r.entity_id AND d.main_company_slug=r.main_company_slug WHERE r.main_company_slug=? AND r.entity_type='DOCUMENT' AND r.file_asset_id IN ("+inAssets+") ORDER BY r.id LIMIT "+(LIMIT+1)).bind(tenant,...args),
  db.prepare("SELECT d.id document_id,d.uuid ettn,d.document_type,d.direction,d.issue_date,d.xml_file_asset_id,d.pdf_file_asset_id,d.deleted_at FROM accounting_documents d WHERE d.main_company_slug=? AND (d.xml_file_asset_id IN ("+inAssets+") OR d.pdf_file_asset_id IN ("+inAssets+")) ORDER BY d.id LIMIT "+(LIMIT+1)).bind(tenant,...args,...args)
 ]);
 if(result.some(r=>!r || !Array.isArray(r.results)))throw Error("DRIVE_SCOPE_EXPORT_UNAVAILABLE");
 const observed=result[0]?.results?.[0] as Row|undefined;
 if(!observed||observed.data!==before.data||observed.updated_at!==before.updated_at)throw Error(STALE);
 const index=(result[1]?.results??[]) as Row[],relations=(result[2]?.results??[]) as Row[],documents=(result[3]?.results??[]) as Row[];
 if([index,relations,documents].some(x=>x.length>LIMIT))throw Error("DRIVE_SCOPE_EXPORT_LIMIT");
 const current=classifyScopeIndex(p,index).diff,sameCounts=Object.keys(current).every(k=>current[k as keyof typeof current]===p.diff![k as keyof typeof current]);
 const parentIds=new Map([[ROOT,p.chain.at(-1)!.id],...p.nodes.filter(n=>n[2]===GOOGLE_FOLDER).map(n=>[n[1],n[0]] as [string,string])]);
 const drive=p.nodes.filter(n=>n[2]!==GOOGLE_FOLDER).map(([id,path,mime])=>({providerFileId:id,path,mime,parentId:parentIds.get(path.slice(0,path.lastIndexOf("/")))??null,revision:null,providerSha256:null,verifiedContentSha256:null,sizeBytes:null,trashed:null,evidence:"STORED_ID_PATH_MIME_ONLY"}));
 return {version:1,tenant,proofId,checkpoint:p.checkpoint,root:ROOT,rootId:p.chain.at(-1)!.id,connectionId:p.config.connectionId,scanStartedAt:p.startedAt,scanCompletedAt:p.completedAt??null,storedProofUpdatedAt:before.updated_at,indexObservedAt:new Date(now).toISOString(),basis:"STORED_DRIVE_PROOF_AND_CURRENT_D1_READ_TRANSACTION",sameHistoricalCutVerified:false,providerContentVerified:false,storedDiff:p.diff,observedDiff:current,sameCounts,counts:{drive:drive.length,index:index.length,relations:relations.length,documents:documents.length},drive,
  index:index.map(({asset_metadata,...r})=>{const m=metadata(asset_metadata);return {...r,asset_sha256:hex(r.asset_sha256),providerRevision:typeof m.providerRevision==="string"?m.providerRevision:null,providerSha256:hex(m.providerSha256),verifiedContentSha256:null}}),
  relations,documents};
}

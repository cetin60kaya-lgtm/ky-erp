import {approvedManualPlacement,isClosedLegacyPlacement} from "./desen-placement-engine.ts";
// Pure image and technical evidence helpers. Do not infer production from archived filenames.
export function verifiedDesignImageSignature(b:Uint8Array,mime:string){
 if(mime==="image/jpeg")return b.length>=4&&b[0]===255&&b[1]===216&&b[2]===255;
 if(mime==="image/png")return b.length>=8&&[137,80,78,71,13,10,26,10].every((n,i)=>b[i]===n);
 if(mime==="image/webp")return b.length>=12&&String.fromCharCode(...b.slice(0,4))==="RIFF"&&String.fromCharCode(...b.slice(8,12))==="WEBP";
 return false;
}
export function sourceModelFolder(path:string,root:string){
 const p=path.replace(/\\/g,"/").split("/"),r=root.replace(/\\/g,"/").replace(/^\/+|\/+$/g,"").split("/");
 if(!r.length||r.some((x,i)=>!x||x!==p[i])||p.length<r.length+2||p.some(x=>!x||x==="."||x===".."))return "";
 const name=p[r.length].trim();
 if(!name||name.length>160||/(?:\bDTF|MODELLER[İI]?|YAPILACAK|ARŞ[İI]V|KARIŞIK|ESK[İI])$/iu.test(name)||/^(?:MODEL|GENEL|DTF|EMP|\d{4})$/i.test(name))return "";
 return name;
}

// Distinguish an imported default operation from an actual technical work record.
// A file in an archive folder is not a placement approval or production start.
type EvidenceRow=Record<string,any>;
const positive=(v:unknown)=>Number.isFinite(Number(v))&&Number(v)>0;
export function placementEvidenceState(op:EvidenceRow,files:EvidenceRow[]){
 if(isClosedLegacyPlacement(op))return "ARCHIVE_CLOSED";
 if(op.placementStatus==="READY"&&approvedManualPlacement(op))return "READY";
 const placement=files.find(f=>String(f.id)===String(op.placementFileId||"")&&["PLACEMENT_IMAGE","PLACEMENT_PDF","PLACEMENT_FILE","PLACEMENT"].includes(String(f.role))&&(!f.operationId||String(f.operationId)===String(op.id)));
 const dimensions=positive(op.moldWidth)&&positive(op.moldHeight)&&!!op.moldType&&op.moldType!=="UNDEFINED";
 const channels=(Array.isArray(op.channels)?op.channels:[]).filter((ch:EvidenceRow)=>ch.included!==false);
 const hasDetails=!!placement||dimensions||channels.length>0||!!op.channelImageFileId||!!String(op.notes||"").trim()||!!op.placementFileId||positive(op.moldWidth)||positive(op.moldHeight)||(!!op.moldType&&op.moldType!=="UNDEFINED")||op.placementStatus==="REVISION_PENDING";
 if(op.placementStatus==="READY")return placement&&dimensions?"READY":"REVIEW";
 if(op.placementStatus==="REVISION_PENDING")return "REVISION_PENDING";
 return hasDetails?"WAITING":"REVIEW";
}
export function modelTechnicalEvidence(operations:EvidenceRow[],files:EvidenceRow[]){
 const states=operations.map(op=>placementEvidenceState(op,files));
 const placement=states.length&&states.every(s=>s==="ARCHIVE_CLOSED")?"ARCHIVE_CLOSED":states.length&&states.every(s=>s==="READY")?"READY":states.includes("REVISION_PENDING")?"REVISION_PENDING":states.includes("REVIEW")||!states.length?"REVIEW":states.includes("WAITING")?"WAITING":"REVIEW";
 const channels=operations.flatMap(op=>(Array.isArray(op.channels)?op.channels:[]).filter((ch:EvidenceRow)=>ch.included!==false));
 const hasChannels=channels.length>0;
 const dyehouse=hasChannels&&operations.every(op=>op.dyehouseStatus==="READY"&&(op.totals?.activeChannelCount||0)>0&&(op.totals?.uniqueColorCount||0)>0&&(op.totals?.unresolvedColorCount||0)===0);
 const productionPrepared=placement==="READY"&&hasChannels&&operations.every(op=>op.productionReady===true&&(op.totals?.activeChannelCount||0)>0);
 return {placement,hasChannels,dyehouseReady:dyehouse,productionPrepared,operationStates:states};
}

// SQLite treats INDEXED as a keyword. Explicitly quote the projection alias.
export const DESEN_ROLE_INDEX_SQL = "WITH sample AS (SELECT l.file_asset_id FROM file_hub_locations l WHERE l.main_company_slug=? AND l.storage_connection_id=? AND l.relative_path>=? AND l.relative_path<? AND l.is_available=1 ORDER BY l.relative_path LIMIT 501), assets AS (SELECT DISTINCT a.id,a.preview_status FROM sample JOIN file_hub_assets a ON a.id=sample.file_asset_id AND a.main_company_slug=? AND a.status='AVAILABLE') SELECT COUNT(*) AS \"indexed\",SUM(CASE WHEN EXISTS(SELECT 1 FROM file_hub_relations r JOIN model_records m ON m.id=r.entity_id AND m.main_company_slug=r.main_company_slug AND m.deleted_at IS NULL WHERE r.main_company_slug=? AND r.file_asset_id=assets.id AND r.entity_type='MODEL' AND (r.relation_type=? OR (?='MODEL_IMAGE' AND r.relation_type='REVISION_IMAGE'))) THEN 1 ELSE 0 END) linked,SUM(CASE WHEN coalesce(preview_status,'')<>'READY' THEN 1 ELSE 0 END) preview_pending,(SELECT COUNT(*) FROM sample) sampled FROM assets";

// Business records only. Uses existing json_store + File Hub relations; no new image index.
export type Row=Record<string,any>;
export const JOB_SCOPE="DESEN_PRINT_JOB_REVISION";
const t=(v:unknown)=>String(v??"").trim();
const upper=(v:unknown)=>t(v).toUpperCase();
const sha=(v:unknown)=>/^[a-f0-9]{64}$/i.test(t(v))?t(v).toLowerCase():"";
const safe=(v:unknown,max=80)=>{const s=t(v);if(!s||s.length>max||/[\x00-\x1f]/.test(s))throw Error("JOB_FIELD_INVALID");return s};
export const parse=(v:unknown):Row=>{try{const x=typeof v==="string"?JSON.parse(v):v;return x&&typeof x==="object"&&!Array.isArray(x)?x as Row:{}}catch{return {}}};
export async function jobDigest(value:unknown){
 return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)))),n=>n.toString(16).padStart(2,"0")).join("");
}
export function printJobFields(input:Row){
 const type=upper(input.type),stage=upper(input.stage);
 if(!["EMP","DTF"].includes(type)||!["COLLECTION","SAMPLE","PRODUCTION"].includes(stage))throw Error("JOB_TYPE_STAGE_INVALID");
 return {type,stage,part:safe(input.part),size:safe(input.size),variant:safe(input.variant)};
}
export async function printJobId(slug:string,modelId:string,fields:Row){
 return "desen-job:"+await jobDigest([slug,modelId,...["type","stage","part","size","variant"].map(k=>t(fields[k]).normalize("NFC").toLocaleUpperCase("tr-TR"))]);
}
export const SOURCE_SQL="SELECT r.id relation_id,r.entity_id model_id,r.relation_type,r.metadata relation_metadata,a.id asset_id,a.file_name,a.extension,a.mime_type,a.status,a.source_type,a.sha256 asset_sha256,a.metadata asset_metadata,l.id location_id,l.provider_file_id,l.provider_modified_at,l.storage_connection_id FROM file_hub_relations r JOIN file_hub_assets a ON a.id=r.file_asset_id AND a.main_company_slug=r.main_company_slug JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug AND l.is_available=1 JOIN file_hub_connections sc ON sc.id=l.storage_connection_id AND sc.main_company_slug=l.main_company_slug AND sc.is_active=1 WHERE r.main_company_slug=? AND r.entity_type='MODEL' AND r.entity_id=? AND a.status='AVAILABLE' AND r.relation_type IN ('MODEL_IMAGE','REVISION_IMAGE','DTF_IMAGE','MODEL_SOURCE','SOURCE_PSD','SOURCE_FILE','OUTGOING_DESIGN','PLACEMENT','PLACEMENT_PDF','PLACEMENT_IMAGE','PLACEMENT_FILE','DTF_SOURCE','RIP_PDF')";
export function sourceProof(row:Row){
 const meta=parse(row.relation_metadata),asset=parse(row.asset_metadata);
 const hash=sha(row.source_type==="CLOUD_API"?asset.providerSha256:row.asset_sha256||asset.sha256||asset.providerSha256);
 if(!hash||!t(row.provider_modified_at)||!t(row.provider_file_id)||!t(row.storage_connection_id)||!t(row.location_id)||["DETACHED","HISTORY"].includes(t(meta.designRevision?.state)))return null;
 return {relationId:t(row.relation_id),assetId:t(row.asset_id),fileName:t(row.file_name),role:upper(row.relation_type),extension:upper(row.extension),mime:t(row.mime_type),sourceType:t(row.source_type),assetSha256:t(row.asset_sha256),sha256:hash,locationId:t(row.location_id),providerFileId:t(row.provider_file_id),modifiedAt:t(row.provider_modified_at),connectionId:t(row.storage_connection_id),confirmedPrintType:meta.printTypeConfirmation==="CONFIRMED"?upper(meta.printType):"",isDtf:meta.isDtf===true||/(?:^|[\s_-])DTF\s*\.(?:jpe?g|png|webp)$/i.test(t(row.file_name))||["DTF_IMAGE","DTF_SOURCE","RIP_PDF"].includes(upper(row.relation_type)),relationMetadata:t(row.relation_metadata),assetMetadata:t(row.asset_metadata)};
}
export function sourceOptions(rows:Row[]){
 // Multiple active locations are ambiguous; no automatic choice.
 const counts=new Map<string,number>();for(const row of rows)counts.set(t(row.relation_id),(counts.get(t(row.relation_id))||0)+1);
 return rows.filter(r=>counts.get(t(r.relation_id))===1).map(sourceProof).filter((p):p is NonNullable<ReturnType<typeof sourceProof>>=>!!p);
}
export function allowedEvidence(type:string,kind:string,p:Row){
 const role=p.role,ext=p.extension,dtf=p.isDtf===true;
 if(!["EMP","DTF"].includes(type)||(p.confirmedPrintType&&p.confirmedPrintType!==type))return false;
 if(kind==="JPEG")return ext==="JPG"||ext==="JPEG"?type==="DTF"?role==="DTF_IMAGE"&&dtf:!dtf&&["MODEL_IMAGE","REVISION_IMAGE"].includes(role):false;
 if(kind==="PANTONE_SHEET")return ["PDF","JPG","JPEG","PNG","PSD","PSB"].includes(ext)&&!["DTF_IMAGE","RIP_PDF","MODEL_IMAGE","REVISION_IMAGE"].includes(role)&&(type==="DTF"?dtf:!dtf);
 if(type==="DTF"){
  if(kind==="LAYOUT")return ["PLACEMENT","PLACEMENT_PDF","PLACEMENT_IMAGE","PLACEMENT_FILE"].includes(role)&&["PDF","JPG","JPEG","PNG","WEBP"].includes(ext)&&p.confirmedPrintType!=="EMP";
  if(kind==="PDF")return dtf&&role==="RIP_PDF"&&ext==="PDF";
  if(kind==="PRT"||kind==="TEST_PRT")return dtf&&role==="DTF_SOURCE"&&ext==="PRT";
 }else{
  if(kind==="PSD")return !dtf&&["MODEL_SOURCE","SOURCE_PSD","OUTGOING_DESIGN"].includes(role)&&["PSD","PSB"].includes(ext);
  if(kind==="MOLD")return !dtf&&["PLACEMENT","PLACEMENT_PDF","PLACEMENT_IMAGE","PLACEMENT_FILE"].includes(role);
 }
 return false;
}
export function selectJobEvidence(type:string,requested:unknown,options:Row[]){
 if(!Array.isArray(requested)||requested.length<1||requested.length>8)throw Error("JOB_EVIDENCE_REQUIRED");
 const kinds=new Set(),assets=new Set();
 return requested.map(item=>{
  const kind=upper(item?.kind),p=options.find(x=>x.relationId===t(item?.relationId));
  if(!p||!allowedEvidence(type,kind,p)||kinds.has(kind)||assets.has(p.assetId)||sha(item?.sha256)!==p.sha256)throw Error("JOB_EVIDENCE_CONFLICT");
  kinds.add(kind);assets.add(p.assetId);
  return {...p,kind};
 });
}
export function pantoneReferences(value:unknown,hasSheet:boolean){
 if(value===undefined||value===null||value==="")return {status:"PENDING",codes:[] as Row[]};
 if(!Array.isArray(value)||value.length>24)throw Error("PANTONE_FIELDS_INVALID");
 const codes=value.map(x=>{
  const slot=safe(x?.slot,40),code=upper(x?.code).replace(/\s+/g," ");
  if(!/^\d{2}-\d{4}(?: (?:TCX|TPX|TPG))?$/.test(code)&&!/^\d{3,4} [CU]$/.test(code))throw Error("PANTONE_CODE_INVALID");
  // A color sample is a crop of the verified source sheet, never a guessed RGB/HEX.
  let sample:number[]|null=null;
  if(x?.sample!==undefined&&x.sample!==null){
   if(!Array.isArray(x.sample)||x.sample.length!==4||!x.sample.every((n:unknown)=>typeof n==="number"&&Number.isFinite(n)))throw Error("PANTONE_SAMPLE_INVALID");
   const [left,top,width,height]=x.sample;
   if(left<0||top<0||width<=0||height<=0||left+width>1||top+height>1)throw Error("PANTONE_SAMPLE_INVALID");
   sample=[left,top,width,height];
  }
  return {slot,code,sample};
 });
 const unique=[...new Map(codes.map(x=>[JSON.stringify([x.slot.toLocaleUpperCase("tr-TR"),x.code,x.sample]),x])).values()];
 const groups=new Map<string,Set<string>>();for(const x of unique){const k=x.slot.toLocaleUpperCase("tr-TR");if(!groups.has(k))groups.set(k,new Set());groups.get(k)!.add(JSON.stringify([x.code,x.sample]));}
 return {status:[...groups.values()].some(g=>g.size>1)?"CONFLICT":hasSheet&&unique.length?"OPERATOR_CONFIRMED":"PENDING",codes:unique};
}
export function prepareJobRevision(fields:Row,evidence:Row[],input:Row,actor:string,at:string){
 if(!actor||input.confirmed!==true)throw Error("JOB_CONFIRMATION_REQUIRED");
 const has=(kind:string)=>evidence.some(e=>e.kind===kind);
 if(!evidence.some(e=>e.kind!=="PANTONE_SHEET"))throw Error("JOB_SOURCE_REQUIRED");
 const pantone=pantoneReferences(input.pantone,has("PANTONE_SHEET"));
 const sheet=evidence.find(e=>e.kind==="PANTONE_SHEET");
 if(pantone.codes.some(c=>c.sample)&&(!sheet||!["JPG","JPEG","PNG"].includes(sheet.extension)))throw Error("PANTONE_SAMPLE_SOURCE_REQUIRED");
 // A human declaration is not a machine proof. No PDF/PRT/JPEG can mark printing complete.
 const checks={whiteSpot:fields.type==="DTF"&&has("PDF")&&input.whiteSpot===true, ripSettings:fields.type==="DTF"&&has("PDF")&&has("PRT")&&input.ripSettings===true&&input.ripPdfSha256===evidence.find(e=>e.kind==="PDF")?.sha256};
 const printed=input.printed===true;
 if(printed&&!(fields.type==="DTF"?checks.whiteSpot&&checks.ripSettings:has("PSD")&&has("MOLD")))throw Error("PRINT_PREPARATION_REQUIRED");
 const printRecord=printed?{actor,at,note:safe(input.printNote,500),status:"OPERATOR_REPORTED"}:null;
 return {fields,evidence,pantone,checks,printRecord,actor,at};
}
export function revisionStatus(revision:Row,options:Row[]){
 if(revision.withdrawn===true)return "WITHDRAWN";
 const current=(revision.evidence||[]).every((e:Row)=>options.some(p=>allowedEvidence(revision.fields.type,e.kind,p)&&p.relationId===e.relationId&&p.assetId===e.assetId&&p.sha256===e.sha256&&p.locationId===e.locationId&&p.providerFileId===e.providerFileId&&p.modifiedAt===e.modifiedAt&&p.connectionId===e.connectionId&&p.role===e.role));
 if(!current)return "SOURCE_CHANGED_REVIEW";
 const has=(kind:string)=>revision.evidence?.some((e:Row)=>e.kind===kind);
 if(revision.printRecord)return "PRINT_OPERATOR_REPORTED";
 if(revision.fields.type==="EMP")return has("PSD")&&has("MOLD")?"EMP_PSD_MOLD_LINKED":has("PSD")?"EMP_PSD_LINKED":"OPEN";
 if(revision.checks?.whiteSpot&&revision.checks?.ripSettings)return "DTF_RIP_OPERATOR_CHECKED";
 if(has("TEST_PRT"))return "DTF_TEST_PRT_LINKED";
 if(revision.checks?.whiteSpot)return "DTF_PDF_OPERATOR_CHECKED";
 return has("PDF")?"DTF_PDF_LINKED":"OPEN";
}
export const INSERT_REVISION_SQL="INSERT OR IGNORE INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM model_records WHERE main_company_slug=? AND id=? AND deleted_at IS NULL AND COALESCE(NULLIF(company_id,''),customer_id,'')=? AND (COALESCE(company_id,'')='' OR COALESCE(customer_id,'')='' OR company_id=customer_id) AND UPPER(COALESCE(status,'')) NOT IN ('ARCHIVE','ARCHIVED','CANCELLED','IPTAL')) AND COALESCE((SELECT MAX(CAST(json_extract(data,'$.revision') AS INTEGER)) FROM json_store WHERE scope=? AND main_company_slug=? AND json_valid(data) AND json_extract(data,'$.jobId')=?),0)=? AND NOT EXISTS(SELECT 1 FROM json_each(?) e WHERE NOT EXISTS(SELECT 1 FROM file_hub_relations r JOIN file_hub_assets a ON a.id=r.file_asset_id AND a.main_company_slug=r.main_company_slug JOIN file_hub_locations l ON l.file_asset_id=a.id AND l.main_company_slug=a.main_company_slug JOIN file_hub_connections sc ON sc.id=l.storage_connection_id AND sc.main_company_slug=l.main_company_slug AND sc.is_active=1 WHERE r.main_company_slug=? AND r.entity_type='MODEL' AND r.entity_id=? AND r.id=json_extract(e.value,'$.relationId') AND a.id=json_extract(e.value,'$.assetId') AND a.status='AVAILABLE' AND r.relation_type=json_extract(e.value,'$.role') AND UPPER(a.extension)=json_extract(e.value,'$.extension') AND COALESCE(a.source_type,'')=json_extract(e.value,'$.sourceType') AND COALESCE(a.sha256,'')=json_extract(e.value,'$.assetSha256') AND NOT EXISTS(SELECT 1 FROM file_hub_locations other WHERE other.main_company_slug=l.main_company_slug AND other.file_asset_id=l.file_asset_id AND other.is_available=1 AND other.id<>l.id) AND l.is_available=1 AND l.id=json_extract(e.value,'$.locationId') AND l.provider_file_id=json_extract(e.value,'$.providerFileId') AND l.provider_modified_at=json_extract(e.value,'$.modifiedAt') AND l.storage_connection_id=json_extract(e.value,'$.connectionId') AND COALESCE(r.metadata,'')=json_extract(e.value,'$.relationMetadata') AND COALESCE(a.metadata,'')=json_extract(e.value,'$.assetMetadata')))";
export function persistedJobRevision(revision:Row){return {...revision,evidence:(revision.evidence||[]).map(({relationMetadata,assetMetadata,...rest}:Row)=>rest)};}
export function revisionInsertArgs(slug:string,modelId:string,companyId:string,revision:Row,expected:number){
 const id=revision.jobId+":"+revision.revision;
 return [id,JOB_SCOPE,slug,id,JSON.stringify(persistedJobRevision(revision)),revision.at,revision.at,slug,modelId,companyId,JOB_SCOPE,slug,revision.jobId,expected,JSON.stringify(revision.evidence),slug,modelId];
}
export const LATEST_TYPES_SQL="WITH latest AS (SELECT data,ROW_NUMBER() OVER(PARTITION BY json_extract(data,'$.jobId') ORDER BY CAST(json_extract(data,'$.revision') AS INTEGER) DESC) rn FROM json_store WHERE scope=? AND main_company_slug=? AND json_valid(data)) SELECT DISTINCT json_extract(data,'$.modelId') model_id,json_extract(data,'$.fields.type') type FROM latest WHERE rn=1 AND COALESCE(json_extract(data,'$.withdrawn'),0)=0";
export function jobTypesByModel(rows:Row[]){
 const out=new Map<string,Set<string>>();
 for(const row of rows){const id=t(row.model_id),type=t(row.type);if(!id||!["DTF","EMP"].includes(type))continue;if(!out.has(id))out.set(id,new Set());out.get(id)!.add(type);}
 return out;
}

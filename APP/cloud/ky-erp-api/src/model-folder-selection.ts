// A preview fingerprint is concurrency evidence, not a grant of access.
type Row = Record<string, unknown>;
const str = (v:unknown) => v == null ? "" : String(v);
const clean = (v:unknown) => str(v).trim();
export const MAX_FOLDER_SELECTION=30;
const FILE_ID=/^[a-zA-Z0-9_-]{1,128}$/;
const SOURCE_EXTENSIONS=new Set(["PSD","PSB","AI","SVG","EPS","ZIP","PDF","TIF","TIFF","JPG","JPEG","PNG","WEBP"]);
export const folderError=(code:string,message:string,status=409)=>Object.assign(new Error(message),{code,status});
const ascii=/^[\x00-\x7f]+$/;
const same=(a:string,b:string)=>ascii.test(a)&&ascii.test(b)?a.toUpperCase()===b.toUpperCase():a.normalize("NFC").toLocaleUpperCase("tr-TR")===b.normalize("NFC").toLocaleUpperCase("tr-TR");
function parts(value:unknown){
  const path=clean(value).replace(/\\/g,"/").replace(/^\/+|\/+$/g,"").split("/");
  return path.every(p=>p&&p===p.trim()&&p!=="."&&p!==".."&&!/[\x00-\x1f\x7f]/.test(p))?path:[];
}
// Compare full paths, not basenames. Drive can store different IDs at the same path.
const canonicalPath=(p:string[])=>p.map(part=>part.normalize("NFC").toUpperCase().normalize("NFC")).join("/");
export function isInModelFolder(value:unknown,folder:string){
  const path=parts(value),root=parts(folder);
  return !!root.length&&path.length>root.length&&root.every((p,i)=>same(p,path[i]));
}

/** SQLite's LOWER is ASCII-only. Feed it a safe superset of canonical folders:
 * ASCII parts compare exactly; non-ASCII indexed parts keep JS NFC/TR validation.
 * Never let unrelated index rows consume the actual 500-row model-folder limit. */
export function modelFolderIndexSegments(folder:string){
  const root=parts(folder);
  if(!root.length)throw folderError("MODEL_FOLDER_INVALID","Model klasör yolu güvenli değil.",422);
  return JSON.stringify(root.map(p=>({
    ascii:ascii.test(p)?p.toLowerCase():null,
    turkish:p.normalize("NFC").toLocaleUpperCase("tr-TR"),
  })));
}
const normalizedSqlPath="TRIM(REPLACE(TRIM(l.relative_path,CHAR(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)),CHAR(92),'/'),'/')";
const sqlPathParts=`('['||replace(json_quote(${normalizedSqlPath}),'/','","')||']')`;
export const MODEL_FOLDER_INDEX_FILTER=`
  AND json_array_length(${sqlPathParts})>json_array_length(?4)
  AND NOT EXISTS (
    SELECT 1 FROM json_each(?4) expected
    LEFT JOIN json_each(${sqlPathParts}) actual ON actual.key=expected.key
    WHERE actual.value IS NULL OR actual.value=''
      OR (actual.value NOT GLOB '*[^ -~]*' AND CASE WHEN json_extract(expected.value,'$.ascii') IS NOT NULL
          THEN lower(actual.value)<>json_extract(expected.value,'$.ascii')
          ELSE upper(replace(actual.value,'i','İ'))<>json_extract(expected.value,'$.turkish') END)
  )
  AND (l.relative_path,l.id)>(?5,?6)
  ORDER BY l.relative_path,l.id LIMIT 251`;

type Candidate={id:string;fileName:string;relativePath:string;size:number;alreadyLinked:boolean;eligible:boolean;reason:string};
export function folderCandidates(rows:Row[],folder:string,isDocument:(name:string)=>boolean){
  const evidence:[Row,Candidate][]=[];
  const paths=new Map<string,number>();
  for(const row of rows){
    if(!isInModelFolder(row.relative_path,folder))continue;
    const path=parts(row.relative_path),fileName=clean(row.file_name),id=clean(row.id);
    const pathKey=canonicalPath(path);
    paths.set(pathKey,(paths.get(pathKey)||0)+1);
    if(!FILE_ID.test(id))continue;
    const ext=/\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toUpperCase()||"";
    let reason="";
    if(path.slice(parts(folder).length).some(p=>/^[.~]/.test(p)||/(?:\.tmp|\.part|\.crdownload|\.download)(?:\.|$)/i.test(p)))reason="Geçici veya gizli dosya";
    else if(!SOURCE_EXTENSIONS.has(ext)||ext!==clean(row.extension).replace(/^\./,"").toUpperCase()||
      path.at(-1)!==fileName||!clean(row.location_id)||!clean(row.provider_file_id)||
      !Number.isSafeInteger(Number(row.size_bytes))||Number(row.size_bytes)<=0)reason="Doğrulanamayan kaynak kimliği veya dosya biçimi";
    else if(Number(row.accounting_file)===1||isDocument(fileName))reason="Muhasebe belgesi";
    evidence.push([row,{id,fileName,relativePath:clean(row.relative_path),size:Number(row.size_bytes||0),alreadyLinked:Number(row.already_linked)===1,eligible:!reason,reason}]);
  }
  const assets=new Map<string,number>(),providers=new Map<string,number>();
  for(const [r,c] of evidence){
    assets.set(c.id,(assets.get(c.id)||0)+1);
    const p=clean(r.provider_file_id);if(p)providers.set(p,(providers.get(p)||0)+1);
  }
  evidence.sort(([a],[b])=>str(a.location_id)<str(b.location_id)?-1:str(a.location_id)>str(b.location_id)?1:0);
  const byId=new Map<string,{row:Row;candidate:Candidate}>();
  for(const [row,candidate] of evidence){
    if((assets.get(candidate.id)||0)>1||(providers.get(clean(row.provider_file_id))||0)>1){
      candidate.eligible=false;candidate.reason="Birden fazla indeks kaydı";
    }
    if((paths.get(canonicalPath(parts(row.relative_path)))||0)>1){
      candidate.eligible=false;candidate.reason="Aynı Drive yolunda birden fazla kayıt";
    }
    if(!byId.has(candidate.id))byId.set(candidate.id,{row,candidate});
  }
  const files=[...byId.values()].map(x=>x.candidate).sort((a,b)=>a.relativePath.localeCompare(b.relativePath,"tr-TR")||a.id.localeCompare(b.id,"en"));
  const fingerprint=evidence.map(([r,c])=>[
    c.id,str(r.location_id),str(r.provider_file_id),str(r.relative_path),str(r.file_name),str(r.asset_updated_at),
    str(r.location_updated_at),str(r.provider_modified_at),str(r.extension),str(r.mime_type),str(r.size_bytes),c.alreadyLinked,c.eligible,c.reason,str(r.accounting_file),
  ]);
  return {byId,files,fingerprint};
}
export function parseFolderSelection(input:unknown){
  const data=input&&typeof input==="object"&&!Array.isArray(input)?input as Row:{};
  const selected=data.selectedAssetIds;
  if(!Array.isArray(selected)||selected.length<1||selected.length>MAX_FOLDER_SELECTION||
    !selected.every(id=>typeof id==="string"&&FILE_ID.test(id))||new Set(selected).size!==selected.length||
    typeof data.snapshot!=="string"||!/^[a-f0-9]{64}$/.test(data.snapshot)){
    throw folderError("MODEL_FOLDER_SELECTION_REQUIRED","Klasörü yeniden tarayın ve bağlanacak dosyaları tek tek seçin (en çok 30).",422);
  }
  return {selectedAssetIds:selected as string[],snapshot:data.snapshot as string};
}
export async function folderSnapshot(scope:unknown[],fingerprint:unknown[]){
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([scope,fingerprint])));
  return [...new Uint8Array(bytes)].map(n=>n.toString(16).padStart(2,"0")).join("");
}
export function selectedFolderRows(selection:ReturnType<typeof parseFolderSelection>,snapshot:string,candidates:ReturnType<typeof folderCandidates>){
  if(selection.snapshot!==snapshot)throw folderError("MODEL_FOLDER_SNAPSHOT_CHANGED","Drive klasörünün indeksi değişti. Tekrar tarayıp dosyaları yeniden seçin.");
  return selection.selectedAssetIds.map(id=>{
    const selected=candidates.byId.get(id);
    if(!selected?.candidate.eligible)throw folderError("MODEL_FOLDER_FILE_INELIGIBLE","Seçilen dosyalardan biri bu klasördeki uygun model kaynakları arasında değil.",422);
    return selected;
  });
}

// A single guarded write: no partial attachment if one prepared row has changed.
// Already linked files retain all roles, metadata and timestamps.
export const INSERT_SELECTED_FOLDER_RELATIONS=`
WITH approved AS (
  SELECT json_extract(value,'$.relationId') relation_id,json_extract(value,'$.assetId') asset_id,
         json_extract(value,'$.locationId') location_id,json_extract(value,'$.providerFileId') provider_file_id,
         json_extract(value,'$.relativePath') relative_path,json_extract(value,'$.fileName') file_name,
         json_extract(value,'$.assetUpdatedAt') asset_updated_at,json_extract(value,'$.locationUpdatedAt') location_updated_at,
         json_extract(value,'$.providerModifiedAt') provider_modified_at,json_extract(value,'$.relationMetadata') relation_metadata
    FROM json_each(?1)
), bindings AS (
  SELECT b.id,b.storage_connection_id,b.root_path
    FROM file_hub_bindings b JOIN file_hub_connections sc ON sc.id=b.storage_connection_id
      AND sc.main_company_slug=b.main_company_slug AND sc.is_active=1
    WHERE b.main_company_slug=?2 AND b.module_code='DESEN' AND b.purpose_code='MODEL_SOURCE'
      AND b.read_enabled=1 AND b.sync_enabled=1 AND sc.sync_mode='CLOUD_API' AND sc.provider_type='GOOGLE_DRIVE'
), current_rows AS (
  SELECT p.* FROM approved p
    JOIN file_hub_locations l ON l.id=p.location_id AND l.main_company_slug=?2 AND l.file_asset_id=p.asset_id
    JOIN file_hub_assets a ON a.id=p.asset_id AND a.main_company_slug=l.main_company_slug AND a.status='AVAILABLE'
    WHERE l.is_available=1 AND l.storage_connection_id=?5 AND l.provider_file_id=p.provider_file_id
      AND l.relative_path=p.relative_path AND a.file_name=p.file_name
      AND COALESCE(a.updated_at,'')=p.asset_updated_at AND COALESCE(l.updated_at,'')=p.location_updated_at
      AND COALESCE(l.provider_modified_at,'')=p.provider_modified_at
      -- SQLite NOCASE is ASCII-only. Detect same-path races within this insert,
      -- while the freshly read preview handles NFC and Unicode case above.
      AND NOT EXISTS (
        SELECT 1 FROM file_hub_locations twin
         WHERE twin.main_company_slug=?2 AND twin.storage_connection_id=?5
           AND twin.is_available=1 AND twin.id<>p.location_id
           AND TRIM(REPLACE(TRIM(twin.relative_path),CHAR(92),'/'),'/')
               = TRIM(REPLACE(TRIM(p.relative_path),CHAR(92),'/'),'/') COLLATE NOCASE
      )
      AND NOT EXISTS (SELECT 1 FROM file_hub_relations f WHERE f.main_company_slug=?2 AND f.file_asset_id=p.asset_id
                       AND (f.entity_type='DOCUMENT' OR f.relation_type IN ('INVOICE','DELIVERY_NOTE')))
)
INSERT INTO file_hub_relations
  (id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,is_primary,confidence,source,metadata,created_at,updated_at)
SELECT p.relation_id,?2,p.asset_id,'MODEL',?3,'MODEL_SOURCE',1,1,'EXISTING_DRIVE_FOLDER',p.relation_metadata,?9,?9
FROM current_rows p
WHERE (SELECT COUNT(*) FROM current_rows)=(SELECT COUNT(*) FROM approved)
  AND (SELECT COUNT(*) FROM bindings)=1
  AND EXISTS (SELECT 1 FROM bindings b WHERE b.id=?4 AND b.storage_connection_id=?5 AND b.root_path=?6)
  AND EXISTS (SELECT 1 FROM model_records m WHERE m.id=?3 AND m.main_company_slug=?2 AND m.deleted_at IS NULL
    AND m.model_name=?7 AND COALESCE(NULLIF(m.company_id,''),m.customer_id,'')=?8 AND UPPER(COALESCE(m.status,''))<>'ARCHIVE')
  AND NOT EXISTS (SELECT 1 FROM file_hub_relations r JOIN approved p0 ON p0.asset_id=r.file_asset_id
                  WHERE r.main_company_slug=?2 AND r.entity_type='MODEL' AND r.entity_id=?3)`;

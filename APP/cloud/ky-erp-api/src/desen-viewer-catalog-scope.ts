// Canonical read-only shared DESEN catalog. Aliases r,a,l,m refer to the
// existing tenant-scoped relation, asset, location and model. Never write
// publication flags here; explicit zero/stale publication stays blocked.
const rm="CASE WHEN json_valid(r.metadata) THEN r.metadata ELSE '{}' END";
const am="CASE WHEN json_valid(a.metadata) THEN a.metadata ELSE '{}' END";
const value=(key:string)=>"json_extract("+rm+",'"+key+"')";
export const indexedViewerSha="json_extract("+am+",'$.providerSha256')";
export const viewerPublicationShaSql="CASE WHEN "+value("$.viewerPublished")+"=1 THEN "+value("$.viewerSha256")+" ELSE "+indexedViewerSha+" END";
export const viewerPublicationModifiedSql="CASE WHEN "+value("$.viewerPublished")+"=1 THEN "+value("$.viewerProviderModifiedAt")+" ELSE l.provider_modified_at END";
const state=value("$.designRevision.state");
// Historical technical pseudo-models are hidden, never deleted.
export function viewerRealModelSql(expr:string){
 // Keep the normalization pipeline shallow for Cloudflare D1's limit.
 const replacements=JSON.stringify([["ı","I"],["İ","I"],["ş","S"],["Ş","S"],["ğ","G"],["Ğ","G"],["ç","C"],["Ç","C"],["ö","O"],["Ö","O"],["ü","U"],["Ü","U"],["_"," "],["-"," "],["."," "],["/"," "],["("," "],[")"," "],["  "," "],["  "," "],["  "," "]]);
 const tokens=JSON.stringify(["K BOY","B BOY","K B BOY","B K BOY","KBOY","BBOY","KUCUK BOY","BUYUK BOY","PSD","PSB","KALIP","YERLESIM","RIP","KANAL","SEPARATION","SPOT","PANTONE ONIZLEME","MODEL 360 ONIZLEME","MODEL360 ONIZLEME","MODEL 360 PREVIEW","MODEL360 PREVIEW"]);
 return "(NOT EXISTS(WITH RECURSIVE folded(i,n) AS (SELECT 0,upper(COALESCE("+expr+",'')) UNION ALL SELECT i+1,replace(n,json_extract('"+replacements+"','$['||i||'][0]'),json_extract('"+replacements+"','$['||i||'][1]')) FROM folded WHERE i<21) SELECT 1 FROM folded,json_each('"+tokens+"') AS technical_token WHERE i=21 AND instr(' '||trim(n)||' ',' '||technical_token.value||' ')>0))";
}
// A DTF suffix is a technique hint; it must not become the legacy cover.
export function viewerCoverFileSql(expr:string){
 const n="upper(trim(replace(replace(replace(COALESCE("+expr+",''),'_',' '),'-',' '),char(9),' ')))";
 // Match the extension and the trimmed stem separately, including bare DTF.
 const exclusions=["JPG","JPEG","PNG","WEBP"].map(e=>"(' '||rtrim(substr("+n+",1,length("+n+")-"+(e.length+1)+")) LIKE '% DTF' AND "+n+" LIKE '%."+e+"')");
 return "("+viewerRealModelSql(expr)+" AND NOT ("+exclusions.join(" OR ")+"))";
}
export const realModelScopeSql="m.main_company_slug=? AND m.deleted_at IS NULL AND UPPER(COALESCE(m.status,'')) NOT IN ('ARCHIVE','ARCHIVED','CANCELLED','IPTAL') AND (COALESCE(m.company_id,'')='' OR COALESCE(m.customer_id,'')='' OR m.company_id=m.customer_id) AND "+viewerRealModelSql("m.model_name");
const canonicalCover="r.relation_type='MODEL_IMAGE' AND m.image_url='/api/file-hub/files/'||a.id||'/preview'";
export const viewerExplicitProofSql=`(${value("$.viewerPublished")}=1
 AND ${value("$.viewerProviderFileId")}=l.provider_file_id
 AND ${value("$.viewerStorageConnectionId")}=l.storage_connection_id
 AND ${value("$.viewerProviderModifiedAt")}=l.provider_modified_at
 AND ${value("$.viewerSha256")}=${indexedViewerSha})`;
export const viewerAutomaticProofSql=`(json_valid(r.metadata)
 AND ${value("$.viewerPublished")} IS NULL
 AND COALESCE(r.source,'')<>'DESEN_ARCHIVE_REVIEW'
 AND (COALESCE(m.company_id,'')='' OR COALESCE(m.customer_id,'')='' OR m.company_id=m.customer_id)
 AND COALESCE(NULLIF(m.company_id,''),m.customer_id,'')<>''
 AND a.source_type='CLOUD_API'
 AND json_extract(${am},'$.providerFileId')=l.provider_file_id
 AND COALESCE(l.provider_modified_at,'')<>'' AND COALESCE(l.provider_file_id,'')<>''
 AND COALESCE(l.storage_connection_id,'')<>'' AND COALESCE(l.relative_path,'')<>''
 AND a.size_bytes>0
 AND (SELECT COUNT(*) FROM file_hub_locations vl WHERE vl.main_company_slug=a.main_company_slug AND vl.file_asset_id=a.id AND vl.is_available=1)=1
 AND (
  (${state} IS NULL AND (${canonicalCover}))
  OR (${state}='APPROVED' AND ${value("$.designRevision.sha256")}=${indexedViewerSha}
      AND ${value("$.designRevision.providerModifiedAt")}=l.provider_modified_at
      AND (r.relation_type<>'MODEL_IMAGE' OR (${canonicalCover})))
  OR (${state} IS NULL AND r.source='CLOUD_RULE' AND ${value("$.source")}='STD02'
      AND ${value("$.providerFileId")}=l.provider_file_id AND ${value("$.sha256")}=${indexedViewerSha}
      AND r.relation_type IN ('MODEL_SOURCE','PLACEMENT','OUTGOING_DESIGN','RIP_PDF'))
 ))`;
export function viewerProofConditionSql(shared:boolean){
 return `(COALESCE(${state},'') NOT IN ('CANDIDATE','HISTORY','DETACHED')
 AND (${viewerExplicitProofSql} OR ${shared?viewerAutomaticProofSql:"0"})
 AND length(${viewerPublicationShaSql})=64 AND ${viewerPublicationShaSql} NOT GLOB '*[^0-9a-f]*')`;
}
// Published files are optional for the shared account, mandatory for the
// existing occupational viewer. The scoped model record is the sole identity.
export function viewerCatalogModelsSql(shared:boolean,pageScoped=false){
 return `images AS (
 SELECT m.id,m.model_name,m.model_code,m.customer_name,COALESCE(NULLIF(m.company_id,''),m.customer_id,'') company_id,
 p.image_id,p.first_seen_at,p.created_at,p.modified_at,p.file_modified_at,m.updated_at model_updated_at,m.created_at model_opened_at,
 COALESCE(p.file_added_order,julianday(m.updated_at)) file_added_order,p.file_added_at,
 COALESCE(p.placement_count,0) placement_count,COALESCE(p.outgoing_count,0) outgoing_count,
 COALESCE(p.analysis_text,'') analysis_text
 FROM model_records m LEFT JOIN published_files p ON p.id=m.id
 WHERE m.main_company_slug=? AND m.deleted_at IS NULL
 AND UPPER(COALESCE(m.status,'')) NOT IN ('ARCHIVE','ARCHIVED','CANCELLED','IPTAL')
 AND (COALESCE(m.company_id,'')='' OR COALESCE(m.customer_id,'')='' OR m.company_id=m.customer_id)
 ${shared?"AND "+viewerRealModelSql("m.model_name"):"AND p.id IS NOT NULL"}
 ${pageScoped?"AND m.id IN (SELECT id FROM selected_models)":""})`;
}

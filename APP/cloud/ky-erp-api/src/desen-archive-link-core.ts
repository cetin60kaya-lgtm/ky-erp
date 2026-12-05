// One atomic, conditional insert. Existing relations and all business/source rows stay untouched.
export const INSERT_ARCHIVE_REVIEW_RELATIONS=`
WITH approved AS (
 SELECT json_extract(value,'$.relationId') relation_id,json_extract(value,'$.assetId') asset_id,
 json_extract(value,'$.locationId') location_id,json_extract(value,'$.connectionId') connection_id,
 json_extract(value,'$.providerFileId') provider_file_id,json_extract(value,'$.relativePath') relative_path,
 json_extract(value,'$.fileName') file_name,json_extract(value,'$.providerModifiedAt') modified_at,
 json_extract(value,'$.sha256') sha256,json_extract(value,'$.sizeBytes') size_bytes,
 json_extract(value,'$.assetUpdatedAt') asset_updated_at,json_extract(value,'$.locationUpdatedAt') location_updated_at,
 json_extract(value,'$.bindingId') binding_id,json_extract(value,'$.rootPath') root_path,
 json_extract(value,'$.connectionRootSetting') connection_root_setting,json_extract(value,'$.oauthAccountId') oauth_account_id,json_extract(value,'$.reviewId') review_id,
 json_extract(value,'$.role') role,json_extract(value,'$.metadata') relation_metadata
 FROM json_each(?1)
), eligible AS (
 SELECT p.* FROM approved p
 JOIN file_hub_assets a ON a.id=p.asset_id AND a.main_company_slug=?2 AND a.status='AVAILABLE'
 JOIN file_hub_locations l ON l.id=p.location_id AND l.main_company_slug=?2 AND l.file_asset_id=a.id AND l.is_available=1
 JOIN file_hub_connections s ON s.id=p.connection_id AND s.main_company_slug=?2 AND s.is_active=1 AND s.sync_mode='CLOUD_API' AND s.provider_type='GOOGLE_DRIVE'
 JOIN file_hub_bindings b ON b.id=p.binding_id AND b.main_company_slug=?2 AND b.storage_connection_id=s.id AND b.module_code='DESEN' AND b.purpose_code=p.role AND b.root_path=p.root_path AND b.read_enabled=1 AND b.sync_enabled=1
 WHERE COALESCE(NULLIF(s.remote_root_id,''),'root')=p.connection_root_setting
 AND EXISTS(SELECT 1 FROM file_hub_cloud_connection_accounts x WHERE x.main_company_slug=?2 AND x.connection_id=s.id AND x.oauth_account_id=p.oauth_account_id)
 AND l.storage_connection_id=s.id AND l.provider_file_id=p.provider_file_id AND l.relative_path=p.relative_path
 AND l.provider_modified_at=p.modified_at AND l.updated_at=p.location_updated_at
 AND a.updated_at=p.asset_updated_at AND a.file_name=p.file_name AND a.size_bytes=p.size_bytes
 AND CASE WHEN json_valid(a.metadata) THEN lower(json_extract(a.metadata,'$.providerSha256')) END=p.sha256
 AND (SELECT COUNT(*) FROM file_hub_locations t WHERE t.main_company_slug=?2 AND t.storage_connection_id=s.id AND t.provider_file_id=p.provider_file_id AND t.is_available=1)=1
 AND NOT EXISTS(SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=?2 AND r.file_asset_id=a.id AND
   (r.entity_type='DOCUMENT' OR r.relation_type IN ('INVOICE','DELIVERY_NOTE') OR (r.entity_type='MODEL' AND (r.entity_id<>?3 OR r.relation_type<>p.role))))
 AND (p.role<>'PLACEMENT' OR NOT EXISTS(
  SELECT 1 FROM file_hub_relations pr JOIN file_hub_assets pa ON pa.id=pr.file_asset_id AND pa.main_company_slug=pr.main_company_slug
  WHERE pr.main_company_slug=?2 AND pr.entity_type='MODEL' AND pr.entity_id=?3 AND pr.file_asset_id<>a.id
  AND pr.relation_type IN ('MODEL_PDF','MODEL_SOURCE','PLACEMENT')
  AND (lower(pa.file_name)=lower(a.file_name) OR CASE WHEN json_valid(pa.metadata) THEN lower(json_extract(pa.metadata,'$.providerSha256')) END=p.sha256)))
 AND (p.role<>'MODEL_IMAGE' OR NOT EXISTS(SELECT 1 FROM file_hub_assets twin JOIN file_hub_locations tl ON tl.file_asset_id=twin.id AND tl.main_company_slug=twin.main_company_slug AND tl.is_available=1
  JOIN file_hub_bindings tb ON tb.main_company_slug=?2 AND tb.storage_connection_id=tl.storage_connection_id AND tb.module_code='DESEN' AND tb.purpose_code='MODEL_IMAGE' AND tb.read_enabled=1 AND tb.sync_enabled=1
  WHERE twin.main_company_slug=?2 AND twin.status='AVAILABLE' AND twin.id<>a.id AND lower(twin.file_name)=lower(a.file_name)
  AND substr(lower(tl.relative_path),1,length(tb.root_path)+1)=lower(tb.root_path)||'/'
  AND COALESCE(CASE WHEN json_valid(twin.metadata) THEN lower(json_extract(twin.metadata,'$.providerSha256')) END,'')<>p.sha256))
)
INSERT INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,is_primary,confidence,source,metadata,created_at,updated_at)
SELECT e.relation_id,?2,e.asset_id,'MODEL',?3,e.role,0,1,'DESEN_ARCHIVE_REVIEW',e.relation_metadata,?5,?5
FROM eligible e
WHERE (SELECT COUNT(*) FROM eligible)=(SELECT COUNT(*) FROM approved)
AND EXISTS(SELECT 1 FROM model_records m JOIN companies c ON c.id=?4 AND c.main_company_slug=?2 AND c.deleted_at IS NULL AND COALESCE(c.is_active,1)=1
 WHERE m.main_company_slug=?2 AND m.id=?3 AND m.deleted_at IS NULL AND COALESCE(NULLIF(m.company_id,''),m.customer_id,'')=?4
 AND (COALESCE(m.company_id,'')='' OR COALESCE(m.customer_id,'')='' OR m.company_id=m.customer_id)
 AND UPPER(COALESCE(m.status,'')) NOT IN ('ARCHIVE','ARCHIVED','CANCELLED','IPTAL'))
AND NOT EXISTS(SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=?2 AND r.file_asset_id=e.asset_id AND r.entity_type='MODEL' AND r.entity_id=?3 AND r.relation_type=e.role)`;
const text=(v:unknown)=>v==null?"":String(v).trim();
const parts=new Set(["MODEL","FRONT","BACK","ARM","LEFT_SLEEVE","RIGHT_SLEEVE","NECK","NECK_LABEL","LEFT_LEG","RIGHT_LEG","POCKET","COLLAR","OTHER"]);
export function archiveReviewFields(input:Record<string,any>,role:string){
 const part=text(input.part),revision=text(input.designRevision),evidence=text(input.evidenceNote),boy=text(input.boy);
 if(input.confirmedContent!==true||!parts.has(part)||!revision||revision.length>80||evidence.length<12||evidence.length>300||boy.length>80||
   (role==="OUTGOING_DESIGN"&&(part==="MODEL"||part==="OTHER"||!boy)))throw Error("ARCHIVE_OPERATOR_EVIDENCE_REQUIRED");
 return {part,designRevision:revision,evidenceNote:evidence,boy};
}
export const equalArchiveProof=(a:Record<string,any>,b:Record<string,any>)=>JSON.stringify(a)===JSON.stringify(b);

// A second explicit operation; only the same reviewed, already-linked revisions can publish.
export const PUBLISH_ARCHIVE_REVIEW_RELATIONS=INSERT_ARCHIVE_REVIEW_RELATIONS.split("INSERT INTO file_hub_relations")[0]+`
UPDATE file_hub_relations AS target
SET metadata=json_set(CASE WHEN json_valid(target.metadata) THEN target.metadata ELSE '{}' END,
 '$.viewerPublished',1,
 '$.viewerProviderModifiedAt',(SELECT e.modified_at FROM eligible e WHERE e.asset_id=target.file_asset_id),
 '$.viewerProviderFileId',(SELECT e.provider_file_id FROM eligible e WHERE e.asset_id=target.file_asset_id),
 '$.viewerStorageConnectionId',(SELECT e.connection_id FROM eligible e WHERE e.asset_id=target.file_asset_id),
 '$.viewerSha256',(SELECT e.sha256 FROM eligible e WHERE e.asset_id=target.file_asset_id), '$.viewerArchiveReviewId',(SELECT e.review_id FROM eligible e WHERE e.asset_id=target.file_asset_id)),updated_at=?5
WHERE target.main_company_slug=?2 AND target.entity_type='MODEL' AND target.entity_id=?3
 AND (SELECT COUNT(*) FROM eligible)=(SELECT COUNT(*) FROM approved)
 AND (SELECT COUNT(*) FROM eligible e JOIN file_hub_relations r ON r.main_company_slug=?2 AND r.file_asset_id=e.asset_id AND r.entity_type='MODEL' AND r.entity_id=?3 AND r.relation_type=e.role
 JOIN file_hub_events ev ON ev.id=e.review_id AND ev.main_company_slug=?2 AND ev.file_asset_id=e.asset_id AND ev.event_type='DESEN_ARCHIVE_OPERATOR_REVIEW' AND ev.actor_type='USER'
 AND json_extract(ev.details,'$.proof.modelId')=?3 AND json_extract(ev.details,'$.proof.companyId')=?4
 AND json_extract(ev.details,'$.proof.role')=e.role AND json_extract(ev.details,'$.proof.sha256')=e.sha256
 AND json_extract(ev.details,'$.proof.providerFileId')=e.provider_file_id AND json_extract(ev.details,'$.proof.providerModifiedAt')=e.modified_at)=(SELECT COUNT(*) FROM approved)
 AND EXISTS(SELECT 1 FROM model_records m JOIN companies c ON c.id=?4 AND c.main_company_slug=?2 AND c.deleted_at IS NULL AND COALESCE(c.is_active,1)=1
 WHERE m.main_company_slug=?2 AND m.id=?3 AND m.deleted_at IS NULL AND COALESCE(NULLIF(m.company_id,''),m.customer_id,'')=?4
 AND (COALESCE(m.company_id,'')='' OR COALESCE(m.customer_id,'')='' OR m.company_id=m.customer_id)
 AND UPPER(COALESCE(m.status,'')) NOT IN ('ARCHIVE','ARCHIVED','CANCELLED','IPTAL')
 )
 AND EXISTS(SELECT 1 FROM eligible e WHERE e.asset_id=target.file_asset_id AND e.role=target.relation_type)`;

/** One-row compare-and-swap: never insert a new relation or silently publish. */
export const CORRECT_ARCHIVE_PLACEMENT_RELATION=INSERT_ARCHIVE_REVIEW_RELATIONS
 .split("INSERT INTO file_hub_relations")[0]
 .replace("FROM json_each(?1)",` ,json_extract(value,'$.correction.id') old_id,
 json_extract(value,'$.correction.role') old_role,json_extract(value,'$.correction.updatedAt') old_updated_at
 FROM json_each(?1)`)
 .replace("(r.entity_id<>?3 OR r.relation_type<>p.role)", "(r.entity_id<>?3 OR (r.relation_type<>p.role AND r.id<>p.old_id))")+`
UPDATE file_hub_relations AS target
SET relation_type='PLACEMENT',updated_at=?5,
 metadata=json_set(COALESCE(target.metadata,'{}'),'$.archivePlacementCorrection',
  json_object('previousRole',target.relation_type,'reviewId',(SELECT e.review_id FROM eligible e)))
WHERE target.main_company_slug=?2 AND target.entity_type='MODEL' AND target.entity_id=?3
 AND target.relation_type IN ('MODEL_PDF','MODEL_SOURCE') AND target.is_primary=0
 AND (SELECT COUNT(*) FROM approved)=1 AND (SELECT COUNT(*) FROM eligible)=1
 AND (SELECT COUNT(*) FROM file_hub_relations r WHERE r.main_company_slug=?2 AND r.file_asset_id=target.file_asset_id)=1
 AND (target.metadata IS NULL OR CASE WHEN json_valid(target.metadata)
  THEN json_type(target.metadata)='object' AND NOT COALESCE(json_extract(target.metadata,'$.viewerPublished'),0)
  ELSE 0 END)
 AND EXISTS(SELECT 1 FROM model_records m JOIN companies c ON c.id=?4 AND c.main_company_slug=?2 AND c.deleted_at IS NULL AND COALESCE(c.is_active,1)=1
 WHERE m.main_company_slug=?2 AND m.id=?3 AND m.deleted_at IS NULL AND COALESCE(NULLIF(m.company_id,''),m.customer_id,'')=?4
 AND (COALESCE(m.company_id,'')='' OR COALESCE(m.customer_id,'')='' OR m.company_id=m.customer_id)
 AND UPPER(COALESCE(m.status,'')) NOT IN ('ARCHIVE','ARCHIVED','CANCELLED','IPTAL'))
 AND EXISTS(SELECT 1 FROM eligible e JOIN file_hub_events ev ON ev.id=e.review_id AND ev.main_company_slug=?2
  AND ev.file_asset_id=e.asset_id AND ev.event_type='DESEN_ARCHIVE_OPERATOR_REVIEW' AND ev.actor_type='USER' AND ev.actor_id=?6
  AND json_extract(ev.details,'$.proof.modelId')=?3 AND json_extract(ev.details,'$.proof.companyId')=?4
  AND json_extract(ev.details,'$.proof.correction.id')=e.old_id
  AND json_extract(ev.details,'$.proof.correction.role')=e.old_role
  AND json_extract(ev.details,'$.proof.correction.updatedAt')=e.old_updated_at
  AND json_extract(ev.details,'$.proof.role')=e.role AND json_extract(ev.details,'$.proof.sha256')=e.sha256
  AND json_extract(ev.details,'$.proof.providerFileId')=e.provider_file_id
  AND json_extract(ev.details,'$.proof.providerModifiedAt')=e.modified_at
 WHERE e.role='PLACEMENT' AND e.old_id=target.id AND e.old_role=target.relation_type
 AND e.old_updated_at=target.updated_at AND e.asset_id=target.file_asset_id)`;

// Read-only batching for Desen Kalıp Bul. Work scales by bounded groups, not per result.
export const PLATE_BATCH_SIZE=35;
const idsQ=(ids:readonly string[])=>ids.map(()=>"?").join(",");
export function plateBatchSql(ids:readonly string[]){
 if(ids.length<1||ids.length>PLATE_BATCH_SIZE)throw new RangeError("Invalid plate batch size");
 const values=idsQ(ids);
 return {
 asset:`SELECT a.id,a.file_name,a.size_bytes,a.metadata,a.source_type,a.preview_status,
   l.relative_path,l.provider_modified_at
   FROM file_hub_assets a LEFT JOIN file_hub_locations l ON l.id=(
     SELECT p.id FROM file_hub_locations p WHERE p.main_company_slug=a.main_company_slug AND p.file_asset_id=a.id AND p.is_available=1
     ORDER BY p.location_role='PRIMARY' DESC,p.id LIMIT 1)
   WHERE a.main_company_slug=? AND a.id IN (${values}) AND a.status='AVAILABLE' AND UPPER(a.extension) IN ('PSD','PSB')`,
 map:`SELECT file_name,data FROM json_store WHERE scope='DESEN_PLATE_MAP' AND main_company_slug=? AND file_name IN (${values}) ORDER BY updated_at DESC,id DESC`,
 models:`SELECT DISTINCT f.file_asset_id,m.id modelId,m.model_name modelName
   FROM file_hub_relations f JOIN model_records m ON m.id=f.entity_id AND m.main_company_slug=f.main_company_slug
   WHERE f.main_company_slug=? AND f.file_asset_id IN (${values}) AND f.entity_type='MODEL'
   AND COALESCE(f.source,'')<>'SUPERSEDED_MANUAL' AND COALESCE(TRIM(m.deleted_at),'')='' ORDER BY m.model_name,m.id`,
 };
}
export async function readPlateViewsInBatches(db:D1Database,tenant:string,requested:readonly string[]){
 const ids=[...new Set(requested.filter(Boolean))].slice(0,150);
 const assets=new Map<string,Record<string,any>>();
 const maps=new Map<string,unknown>();
 const models=new Map<string,Record<string,any>[]>();
 for(let offset=0;offset<ids.length;offset+=PLATE_BATCH_SIZE){
  const group=ids.slice(offset,offset+PLATE_BATCH_SIZE),q=plateBatchSql(group);
  const [a,m,r]=await db.batch<Record<string,any>>([q.asset,q.map,q.models].map(sql=>db.prepare(sql).bind(tenant,...group)));
  for(const row of a.results||[])assets.set(String(row.id),row);
  for(const row of m.results||[])if(!maps.has(String(row.file_name)))maps.set(String(row.file_name),row.data);
  for(const row of r.results||[]){
   const id=String(row.file_asset_id),rows=models.get(id)||[];
   if(rows.length<70){rows.push(row);models.set(id,rows);}
  }
 }
 return ids.flatMap(id=>assets.has(id)?[{asset:assets.get(id)!,stored:maps.get(id),relations:models.get(id)||[]}]:[]);
}

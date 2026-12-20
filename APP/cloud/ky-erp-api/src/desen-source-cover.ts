import {isDesignCover} from "./desen-cover-policy.ts";
type Row=Record<string,any>;
const text=(v:unknown)=>String(v??"").trim();
const norm=(v:unknown)=>text(v).normalize("NFC").toLocaleLowerCase("tr-TR");
export function exactSourceCover(model:Row,rows:readonly Row[]){
 if(model.mainImage||model.metadata?.model360CoverManaged===true||model.model360CoverManaged===true||model.isDtf===true)return null;
 const name=norm(model.modelName);
 if(!name||/\bdtf\b/i.test(name))return null;
 const id=text(model.id),valid=new Map<string,Row>(),exact=new Map<string,Row>();
 for(const r of rows){
  const asset=text(r.file_asset_id),path=text(r.relative_path),parts=path.split("/");
  if(text(r.entity_id)!==id||parts.length!==4||norm(parts[0])!=="desen"||norm(parts[1])!=="modeller"||norm(parts[2])!==name||norm(parts[3])!==norm(r.file_name))continue;
  if(!["MODEL_SOURCE","MODEL_IMAGE"].includes(r.relation_type)||!["","CANDIDATE","APPROVED"].includes(text(r.revision_state))||!r.sha_verified)continue;
  if(!/^[A-Za-z0-9_-]{8,160}$/.test(asset))continue;
  const previewUrl="/api/file-hub/files/"+encodeURIComponent(asset)+"/preview";
  const f={id:asset,fileHubAssetId:asset,fileName:r.file_name,role:"MODEL_IMAGE",contentType:r.mime_type,sourceRelativePath:path,previewUrl,thumbnailUrl:previewUrl};
  const stem=norm(text(r.file_name).replace(/\.[^.]+$/,""));
  const auxiliary=/(?:^|[ \-_])(?:kart[ıi]?|pantone|ölçü|form|tal[ıi]mat|etiket|tekn[ıi]k|rev(?:izyon)?[ ._-]*[0-9]+)(?:$|[ \-_])/iu.test(stem);
  if(!auxiliary&&isDesignCover(f)){valid.set(asset,f);if(stem===name)exact.set(asset,f);}
 }
 if(exact.size===1)return [...exact.values()][0];
 return exact.size===0&&valid.size===1?[...valid.values()][0]:null;
}
export async function withExactModelSourceCovers(db:D1Database,tenant:string,models:Row[]){
 const missing=models.filter(m=>!m.mainImage&&m.metadata?.model360CoverManaged!==true&&m.model360CoverManaged!==true&&m.isDtf!==true);
 if(!missing.length)return models;
 const groups=[];
 for(let i=0;i<missing.length;i+=60)groups.push(missing.slice(i,i+60).map(m=>text(m.id)));
 const queries=groups.map(ids=>db.prepare(`
 SELECT r.entity_id,r.file_asset_id,r.relation_type,a.file_name,a.mime_type,l.relative_path,
 json_extract(CASE WHEN json_valid(r.metadata) THEN r.metadata ELSE '{}' END,'$.designRevision.state') revision_state,
 length(json_extract(CASE WHEN json_valid(a.metadata) THEN a.metadata ELSE '{}' END,'$.providerSha256'))=64 AS sha_verified
 FROM file_hub_relations r
 JOIN file_hub_assets a ON a.id=r.file_asset_id AND a.main_company_slug=r.main_company_slug AND a.status='AVAILABLE' AND a.mime_type IN ('image/jpeg','image/png','image/webp')
 JOIN file_hub_locations l ON l.main_company_slug=r.main_company_slug AND l.file_asset_id=r.file_asset_id AND l.is_available=1
 JOIN file_hub_connections sc ON sc.main_company_slug=l.main_company_slug AND sc.id=l.storage_connection_id AND sc.is_active=1 AND sc.provider_type='GOOGLE_DRIVE' AND sc.sync_mode='CLOUD_API'
 WHERE r.main_company_slug=? AND r.entity_type='MODEL' AND r.entity_id IN (${ids.map(()=>"?").join(",")})
 AND r.relation_type IN ('MODEL_SOURCE','MODEL_IMAGE') AND COALESCE(r.source,'')<>'SUPERSEDED_MANUAL'
 AND l.relative_path GLOB 'DESEN/Modeller/*' LIMIT 1501`).bind(tenant,...ids));
 const results=await db.batch<Row>(queries);
 const by=new Map<string,Row[]>();
 for(const q of results){
  if(!q.success||(q.results||[]).length>1500)continue;
  for(const row of q.results||[]){const id=text(row.entity_id),group=by.get(id)||[];group.push(row);by.set(id,group);}
 }
 return models.map(m=>{const cover=exactSourceCover(m,by.get(text(m.id))||[]);return cover?{...m,mainImage:cover,coverState:"LINKED",coverSource:"EXACT_MODEL_FOLDER_IMAGE"}:m;});
}

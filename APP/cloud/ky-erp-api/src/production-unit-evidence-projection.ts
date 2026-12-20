import {isProductionUnitId,PRODUCTION_UNIT_SCOPE,productionUnitId,verifiedProductionUnitSql} from "./production-unit-evidence-core.ts";
type Candidate={documentId:string;lineId:string};
type Line=Record<string,any>;

export const productionUnitV2ReceiptQuery=`SELECT id, CASE WHEN json_valid(data) THEN json_extract(data,'$.documentId') END documentId,
 CASE WHEN json_valid(data) THEN json_extract(data,'$.lineId') END lineId
 FROM json_store WHERE main_company_slug=? AND scope=?
 AND CASE WHEN json_valid(data) THEN json_extract(data,'$.version')=2 ELSE 0 END ORDER BY id LIMIT 1001`;
const restrictedProbe=`SELECT d.id documentId,l.id lineId,${verifiedProductionUnitSql("d","l",2)} verified
 FROM json_each(?) c
 CROSS JOIN accounting_document_lines l
 JOIN accounting_documents d ON d.main_company_slug=l.main_company_slug AND d.id=l.document_id AND d.deleted_at IS NULL
 WHERE l.main_company_slug=? AND l.id=json_extract(c.value,'$.lineId') AND d.id=json_extract(c.value,'$.documentId')`;
const key=(doc:string,line:string)=>doc+":"+line;
export async function mergeVerifiedProductionUnitsV2(db:D1Database,tenant:string,lines:Line[]){
 const rows=new Map<string,Line[]>();
 for(const row of lines){
  if(row.verified_production_unit==="ADET"||row.unit_code!=="NIU")continue;
  const doc=row.document_id,line=row.line_id??row.id;
  if(!isProductionUnitId(doc)||!isProductionUnitId(line))continue;
  const k=key(doc,line),a=rows.get(k)||[];a.push(row);rows.set(k,a);
 }
 if(!rows.size)return 0;
 const proofs=(await db.prepare(productionUnitV2ReceiptQuery).bind(tenant,PRODUCTION_UNIT_SCOPE).all<Candidate&{id:string}>()).results||[];
 // Do not fall back to an expensive all-lines scan, even if sidecars overflow.
 if(!proofs.length||proofs.length>1000)return 0;
 const candidates=proofs.filter(p=>isProductionUnitId(p.documentId)&&isProductionUnitId(p.lineId)&&p.id===productionUnitId(tenant,p.documentId,p.lineId)&&rows.has(key(p.documentId,p.lineId)));
 const verified=new Set<string>();
 for(let i=0;i<candidates.length;i+=24){
  const current=candidates.slice(i,i+24).map(({documentId,lineId})=>({documentId,lineId}));
  const batch=(await db.prepare(restrictedProbe).bind(JSON.stringify(current),tenant).all<Candidate&{verified:string|null}>()).results||[];
  for(const v of batch)if(v.verified==="ADET")verified.add(key(v.documentId,v.lineId));
 }
 for(const k of verified)for(const item of rows.get(k)||[])item.verified_production_unit="ADET";
 return verified.size;
}

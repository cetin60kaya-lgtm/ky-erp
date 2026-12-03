// Verified provider originals only: no document creation, XML change or ledger posting.
import {officeFenceCondition,type OfficeFence} from "./isnet-office-coordinator.ts";
type DB=Cloudflare.Env["DB"];
export type VerifiedOfficePdf={tenant:string;jobKey:string;scope:string;claimRaw:string;ettn:string;documentId:string;direction:string;kind:string;connectionId:string;xmlAssetId:string;xmlProviderId:string;xmlPath:string;pdfAssetId:string;pdfProviderId:string;pdfPath:string};
export async function linkVerifiedOfficePdf(db:DB,lease:OfficeFence,v:VerifiedOfficePdf,now=Date.now()){
 if(lease.tenant!==v.tenant||!v.xmlAssetId||!v.pdfAssetId||v.xmlAssetId===v.pdfAssetId||!v.xmlProviderId||!v.pdfProviderId||v.xmlProviderId===v.pdfProviderId||!v.xmlPath.toLowerCase().endsWith(".xml")||v.pdfPath!==v.xmlPath.replace(/\.xml$/i,".pdf"))throw Error("PDF_INDEX_REVIEW");
 const fence=officeFenceCondition(lease,v.tenant,now),ts=new Date(now).toISOString();
 // Same guarded candidate in every statement, executed in one transactional D1 batch.
 const candidate=`WITH candidate AS (SELECT d.id,d.main_company_slug,d.pdf_file_asset_id
 FROM accounting_documents d
 WHERE d.main_company_slug=? AND d.id=? AND d.deleted_at IS NULL AND LOWER(d.uuid)=? AND d.direction=? AND instr(d.document_type,?)>0
 AND d.xml_file_asset_id=? AND (COALESCE(d.pdf_file_asset_id,'')='' OR d.pdf_file_asset_id=?)
 AND (SELECT COUNT(*) FROM accounting_documents z WHERE z.main_company_slug=d.main_company_slug AND z.deleted_at IS NULL AND LOWER(z.uuid)=LOWER(d.uuid))=1
 AND NOT EXISTS(SELECT 1 FROM accounting_documents z WHERE z.main_company_slug=d.main_company_slug AND z.deleted_at IS NULL AND z.id<>d.id AND (z.pdf_file_asset_id=? OR z.xml_file_asset_id=? OR z.file_asset_id=?))
 AND (SELECT COUNT(*) FROM file_hub_relations r WHERE r.main_company_slug=d.main_company_slug AND r.entity_type='DOCUMENT' AND r.entity_id=d.id AND r.relation_type='XML')=1
 AND (SELECT COUNT(*) FROM file_hub_relations r WHERE r.main_company_slug=d.main_company_slug AND r.entity_type='DOCUMENT' AND r.file_asset_id=d.xml_file_asset_id AND r.entity_id=d.id AND r.relation_type='XML')=1
 AND NOT EXISTS(SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=d.main_company_slug AND r.entity_type='DOCUMENT' AND r.file_asset_id=d.xml_file_asset_id AND r.entity_id<>d.id)
 AND NOT EXISTS(SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=d.main_company_slug AND r.entity_type='DOCUMENT' AND ((r.file_asset_id=? AND (r.entity_id<>d.id OR r.relation_type<>'PDF')) OR (r.entity_id=d.id AND r.relation_type='PDF' AND r.file_asset_id<>?)))
 AND (SELECT COUNT(*) FROM file_hub_relations r WHERE r.main_company_slug=d.main_company_slug AND r.entity_type='DOCUMENT' AND r.entity_id=d.id AND r.relation_type='PDF')<=1
 AND (SELECT COUNT(*) FROM file_hub_locations l WHERE l.main_company_slug=d.main_company_slug AND l.storage_connection_id=? AND LOWER(l.relative_path)=LOWER(?) AND l.is_available=1)=1
 AND (SELECT COUNT(*) FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug WHERE l.main_company_slug=d.main_company_slug AND l.storage_connection_id=? AND l.relative_path=? AND l.file_asset_id=d.xml_file_asset_id AND l.provider_file_id=? AND l.is_available=1 AND a.status='AVAILABLE' AND UPPER(a.extension)='XML')=1
 AND (SELECT COUNT(*) FROM file_hub_locations l WHERE l.main_company_slug=d.main_company_slug AND l.storage_connection_id=? AND LOWER(l.relative_path)=LOWER(?) AND l.is_available=1)=1
 AND (SELECT COUNT(*) FROM file_hub_locations l JOIN file_hub_assets a ON a.id=l.file_asset_id AND a.main_company_slug=l.main_company_slug WHERE l.main_company_slug=d.main_company_slug AND l.storage_connection_id=? AND l.relative_path=? AND l.file_asset_id=? AND l.provider_file_id=? AND l.is_available=1 AND a.status='AVAILABLE' AND UPPER(a.extension)='PDF' AND a.mime_type='application/pdf')=1
 AND EXISTS(SELECT 1 FROM json_store j WHERE j.id=? AND j.scope=? AND j.main_company_slug=d.main_company_slug AND j.data=?)`+fence.sql+") ";
 const args=[v.tenant,v.documentId,v.ettn,v.direction,v.kind,v.xmlAssetId,v.pdfAssetId,v.pdfAssetId,v.pdfAssetId,v.pdfAssetId,v.pdfAssetId,v.pdfAssetId,v.connectionId,v.xmlPath,v.connectionId,v.xmlPath,v.xmlProviderId,v.connectionId,v.pdfPath,v.connectionId,v.pdfPath,v.pdfAssetId,v.pdfProviderId,v.jobKey,v.scope,v.claimRaw,...fence.args];
 const stmt=(sql:string,...tail:(string|number)[])=>db.prepare(candidate+sql).bind(...args,...tail);
 const result=await db.batch([
  stmt(`INSERT INTO file_hub_relations(id,main_company_slug,file_asset_id,entity_type,entity_id,relation_type,is_primary,confidence,source,metadata,created_at,updated_at)
   SELECT ?,c.main_company_slug,?,'DOCUMENT',c.id,'PDF',1,1,'E_BELGE','{}',?,? FROM candidate c WHERE NOT EXISTS(SELECT 1 FROM file_hub_relations r WHERE r.main_company_slug=c.main_company_slug AND r.entity_id=c.id AND r.entity_type='DOCUMENT' AND r.relation_type='PDF' AND r.file_asset_id=?)`,crypto.randomUUID(),v.pdfAssetId,ts,ts,v.pdfAssetId),
  stmt("UPDATE accounting_documents SET pdf_file_asset_id=?,updated_at=? WHERE main_company_slug=? AND id IN(SELECT id FROM candidate) AND COALESCE(pdf_file_asset_id,'')=''",v.pdfAssetId,ts,v.tenant),
  stmt(`UPDATE file_hub_assets SET metadata=json_set(CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,'$.accountingImportState','ATTACHED','$.accountingImportUpdatedAt',?) WHERE main_company_slug=? AND id=? AND EXISTS(SELECT 1 FROM candidate c WHERE c.pdf_file_asset_id=? AND (SELECT COUNT(*) FROM file_hub_relations r WHERE r.main_company_slug=c.main_company_slug AND r.entity_id=c.id AND r.entity_type='DOCUMENT' AND r.relation_type='PDF' AND r.file_asset_id=?)=1)`,ts,v.tenant,v.pdfAssetId,v.pdfAssetId,v.pdfAssetId),
  stmt(`SELECT COUNT(*) n FROM candidate c WHERE c.pdf_file_asset_id=? AND (SELECT COUNT(*) FROM file_hub_relations r WHERE r.main_company_slug=c.main_company_slug AND r.entity_id=c.id AND r.entity_type='DOCUMENT' AND r.relation_type='PDF' AND r.file_asset_id=?)=1`,v.pdfAssetId,v.pdfAssetId)
 ]);
 const verified=result[3]?.results?.[0] as {n?:number}|undefined;
 if(result.some(x=>!x.success)||Number(verified?.n)!==1)throw Error("PDF_ERP_LINK_PENDING");
}

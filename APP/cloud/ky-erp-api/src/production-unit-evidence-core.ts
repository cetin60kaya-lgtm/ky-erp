import {legacyProviderSql,legacySourceFingerprintSql} from "./production-unit-evidence-legacy-drive.ts";
// Independent production-only proof; never rewrite a source value.
export const PRODUCTION_UNIT_SCOPE="PRODUCTION_UNIT_EVIDENCE_V1";
const text=(v:unknown)=>String(v??"").trim();
const safeId=(v:unknown)=>/^[A-Za-z0-9_-]{1,160}$/.test(text(v));
export const productionUnitId=(tenant:string,doc:string,line:string)=>`${PRODUCTION_UNIT_SCOPE}:${tenant}:${doc}:${line}`;
export const isProductionUnitId=safeId;
export function positivePieceCount(v:unknown):v is number{
 return typeof v==="number"&&Number.isSafeInteger(v)&&v>0;
}
export function isProofSha(v:unknown):v is string{
 return typeof v==="string"&&/^[0-9a-f]{64}$/.test(v);
}
export function sourceInvoiceOrDispatchType(v:unknown){return ["GIDEN_FATURA","GIDEN_IRSALIYE","GELEN_IRSALIYE"].includes(text(v));}
export function productionUnitModelBindingSql(d:string,l:string,model:string){return `EXISTS(SELECT 1 FROM model_records m
   WHERE m.id=${model} AND m.main_company_slug=${d}.main_company_slug AND m.deleted_at IS NULL AND COALESCE(NULLIF(m.company_id,''),m.customer_id)=${d}.party_company_id
   AND UPPER(COALESCE(m.status,'')) NOT IN ('ARCHIVE','ARCHIVED','CANCELLED','CANCELED','IPTAL','PASIF')
   AND (EXISTS(SELECT 1 FROM accounting_document_model_links x WHERE x.main_company_slug=${l}.main_company_slug AND x.document_id=${l}.document_id AND x.document_line_id=${l}.id AND x.model_id=m.id)
     OR EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(${l}.raw_metadata) THEN ${l}.raw_metadata ELSE '{}' END) j WHERE j.key IN ('modelId','model_id','modelRecordId') AND j.value=m.id))
   AND NOT EXISTS(SELECT 1 FROM accounting_document_model_links x WHERE x.main_company_slug=${l}.main_company_slug AND x.document_id=${l}.document_id AND x.document_line_id=${l}.id AND x.model_id<>m.id)
   AND NOT EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(${l}.raw_metadata) THEN ${l}.raw_metadata ELSE '{}' END) j WHERE j.key IN ('modelId','model_id','modelRecordId') AND length(trim(COALESCE(j.value,'')))>0 AND j.value<>m.id))`;}
// Projection ties immutable recorded identities to current row and canonical assets.
export function verifiedProductionUnitSql(d="d",l="l"){
 const a=(kind:"XML"|"PDF")=>{const key=kind.toLowerCase(),id=`${d}.${key}_file_asset_id`; return `EXISTS(SELECT 1 FROM file_hub_assets pa JOIN file_hub_relations pr ON pr.file_asset_id=pa.id AND pr.main_company_slug=pa.main_company_slug WHERE pa.id=${id} AND pa.main_company_slug=${d}.main_company_slug AND pa.extension='${kind}' AND pa.status='AVAILABLE' AND length(pa.sha256)=64 AND json_extract(p.data,'$.${key}Sha')=lower(pa.sha256) AND json_extract(p.data,'$.${key}UpdatedAt')=pa.updated_at AND pr.entity_type='DOCUMENT' AND pr.entity_id=${d}.id AND pr.relation_type='${kind}')`;};
 return `CASE WHEN ${l}.unit_code='NIU' AND ${l}.quantity>0 AND ${d}.record_scope='OFFICIAL' AND ${d}.duplicate_of_id IS NULL
  AND COALESCE(json_extract(CASE WHEN json_valid(${d}.raw_metadata) THEN ${d}.raw_metadata ELSE '{}' END,'$.officePdfReviewCode'),'')=''
  AND EXISTS(SELECT 1 FROM json_store p WHERE p.id='${PRODUCTION_UNIT_SCOPE}:'||${d}.main_company_slug||':'||${d}.id||':'||${l}.id
   AND p.scope='${PRODUCTION_UNIT_SCOPE}' AND p.main_company_slug=${d}.main_company_slug AND json_valid(p.data)
   AND json_extract(p.data,'$.unit')='ADET' AND json_extract(p.data,'$.sourceUnit')='NIU'
   AND json_extract(p.data,'$.documentId')=${d}.id AND json_extract(p.data,'$.lineId')=${l}.id
   AND json_extract(p.data,'$.ettn')=lower(trim(${d}.uuid)) AND json_extract(p.data,'$.documentNo')=${d}.document_no
   AND json_extract(p.data,'$.lineNo')=${l}.line_no AND json_extract(p.data,'$.qty')=${l}.quantity
   AND json_extract(p.data,'$.companyId')=${d}.party_company_id AND json_extract(p.data,'$.partyTax')=${d}.party_tax_no
   AND ${productionUnitModelBindingSql(d,l,"json_extract(p.data,'$.modelId')")} AND json_extract(p.data,'$.lineVersion')=${l}.updated_at
   AND json_extract(p.data,'$.xmlId')=${d}.xml_file_asset_id AND json_extract(p.data,'$.pdfId')=${d}.pdf_file_asset_id
   AND ((json_extract(p.data,'$.version')=1 AND ${d}.provider_type='ISNET' AND ${a("XML")} AND ${a("PDF")})
    OR (json_extract(p.data,'$.version')=2 AND ${legacyProviderSql(d)} AND json_extract(p.data,'$.issueDate')=${d}.issue_date
    AND json_extract(p.data,'$.direction')=${d}.direction AND json_extract(p.data,'$.kind')=${d}.document_type
    AND ${legacySourceFingerprintSql(d,"XML",key=>`json_extract(p.data,'$.${key}')`)}
    AND ${legacySourceFingerprintSql(d,"PDF",key=>`json_extract(p.data,'$.${key}')`)}))
  ) THEN 'ADET' ELSE NULL END`;
}
export function productionOnlyUnit(source:unknown,verified:unknown){
 return source==="NIU"&&verified==="ADET"?"ADET":source;
}

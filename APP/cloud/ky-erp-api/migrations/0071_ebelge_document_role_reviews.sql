-- Separate document-level internal preparation authority; isolated acceptance only until production schema approval.
CREATE TABLE ebelge_document_role_reviews(
 main_company_slug TEXT NOT NULL,document_id TEXT NOT NULL,party_company_id TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('CUSTOMER_WORK','SUPPLIER_PURCHASE')),
 document_version TEXT NOT NULL,xml_asset_id TEXT NOT NULL,xml_sha256 TEXT NOT NULL CHECK(length(xml_sha256)=64),
 party_tax_no TEXT NOT NULL,lines_json TEXT NOT NULL CHECK(json_valid(lines_json)),
 reviewed_by TEXT NOT NULL,reviewed_at TEXT NOT NULL,source_note TEXT NOT NULL CHECK(length(trim(source_note))>=10 AND length(source_note)<=1000),
 PRIMARY KEY(main_company_slug,document_id)
);
CREATE TRIGGER ebelge_document_role_no_update BEFORE UPDATE ON ebelge_document_role_reviews BEGIN SELECT RAISE(ABORT,'DOCUMENT_ROLE_IMMUTABLE'); END;
CREATE TRIGGER ebelge_document_role_no_delete BEFORE DELETE ON ebelge_document_role_reviews BEGIN SELECT RAISE(ABORT,'DOCUMENT_ROLE_IMMUTABLE'); END;

-- Canonical candidate snapshot: the view is read at the same instant as INSERT/UPDATE reservation.
-- Separating the deeply nested predicates also avoids D1 SQLite parser stack limits.
CREATE VIEW ebelge_document_role_candidates AS
 SELECT d.main_company_slug,d.id AS document_id,d.party_company_id,d.updated_at AS document_version,d.xml_file_asset_id AS xml_asset_id,lower(f.sha256) AS xml_sha256,TRIM(d.party_tax_no) AS party_tax_no,(SELECT json_group_array(json_array(z.id,z.line_no,z.description,z.unit_code,z.quantity,z.updated_at)) FROM (SELECT l.id,l.line_no,l.description,l.unit_code,l.quantity,l.updated_at FROM accounting_document_lines l WHERE l.main_company_slug=d.main_company_slug AND l.document_id=d.id ORDER BY l.line_no,l.id) z) AS lines_json
 FROM accounting_documents d JOIN companies c ON c.main_company_slug=d.main_company_slug AND c.id=d.party_company_id JOIN file_hub_assets f ON f.main_company_slug=d.main_company_slug AND f.id=d.xml_file_asset_id
 WHERE d.direction='INCOMING' AND d.document_type='GELEN_IRSALIYE' AND d.deleted_at IS NULL
 AND d.record_scope='OFFICIAL' AND COALESCE(TRIM(d.duplicate_of_id),'')=''
 AND UPPER(COALESCE(d.status,'')) NOT IN ('','DRAFT','PENDING','FAILED','UNKNOWN_REVIEW_REQUIRED','CANCELLED','CANCELED','REJECTED','IPTAL','REDDEDILDI')
 AND COALESCE(d.updated_at,'')<>'' AND CASE WHEN json_valid(d.raw_metadata) THEN json_extract(d.raw_metadata,'$.ublVerified') ELSE 0 END=1
 AND c.deleted_at IS NULL AND c.is_active=1 AND UPPER(COALESCE(NULLIF(c.company_type,''),c.type,''))='BOTH'
 AND TRIM(COALESCE(c.tax_no,''))=TRIM(COALESCE(d.party_tax_no,'')) AND length(TRIM(COALESCE(c.tax_no,''))) IN (10,11) AND TRIM(c.tax_no) NOT GLOB '*[^0-9]*'
 AND f.status='AVAILABLE' AND length(f.sha256)=64 AND lower(f.sha256) NOT GLOB '*[^a-f0-9]*'
 AND (SELECT count(*) FROM accounting_document_lines l WHERE l.main_company_slug=d.main_company_slug AND l.document_id=d.id) BETWEEN 1 AND 200
 AND NOT EXISTS(SELECT 1 FROM accounting_document_lines l WHERE l.main_company_slug=d.main_company_slug AND l.document_id=d.id AND
 (COALESCE(TRIM(l.id),'')='' OR COALESCE(TRIM(l.description),'')='' OR COALESCE(TRIM(l.unit_code),'')='' OR COALESCE(l.updated_at,'')='' OR l.quantity IS NULL OR l.quantity<=0 OR l.quantity>9999999.999 OR ABS(l.quantity*1000-ROUND(l.quantity*1000))>=0.00001))
 AND NOT EXISTS(SELECT 1 FROM accounting_document_drafts a WHERE a.main_company_slug=d.main_company_slug AND a.kind='DISPATCH' AND a.state IN ('DRAFT','CHECKED') AND CASE
 WHEN NOT json_valid(a.payload) THEN 1
 WHEN COALESCE(json_type(a.payload,'$.lines'),'')<>'array' OR json_array_length(a.payload,'$.lines')=0 THEN 1
 ELSE EXISTS(SELECT 1 FROM json_each(a.payload,'$.lines') j WHERE CASE
  WHEN j.type<>'object' THEN 1
  WHEN COALESCE(json_type(j.value,'$.sourceDocumentId'),'text')<>'text' OR COALESCE(json_type(j.value,'$.sourceLineId'),'text')<>'text' THEN 1
  WHEN (TRIM(COALESCE(json_extract(j.value,'$.sourceDocumentId'),''))='')<>(TRIM(COALESCE(json_extract(j.value,'$.sourceLineId'),''))='') THEN 1
  WHEN COALESCE(json_extract(j.value,'$.sourceDocumentId'),'')<>TRIM(COALESCE(json_extract(j.value,'$.sourceDocumentId'),''))
    OR COALESCE(json_extract(j.value,'$.sourceLineId'),'')<>TRIM(COALESCE(json_extract(j.value,'$.sourceLineId'),'')) THEN 1
  WHEN COALESCE(json_extract(j.value,'$.sourceDocumentId'),'')<>'' THEN CASE
   WHEN COALESCE(json_type(j.value,'$.quantity'),'') NOT IN ('integer','real','text') THEN 1
   WHEN COALESCE(CAST(json_extract(j.value,'$.quantity') AS TEXT),'')='' OR CAST(json_extract(j.value,'$.quantity') AS TEXT) GLOB '*[^0-9.]*' THEN 1
   WHEN CAST(json_extract(j.value,'$.quantity') AS TEXT) LIKE '.%' OR CAST(json_extract(j.value,'$.quantity') AS TEXT) LIKE '%.' OR CAST(json_extract(j.value,'$.quantity') AS TEXT) LIKE '%.%.%' THEN 1
   WHEN CAST(json_extract(j.value,'$.quantity') AS REAL)<=0 OR CAST(json_extract(j.value,'$.quantity') AS REAL)>9999999.999 OR ABS(CAST(json_extract(j.value,'$.quantity') AS REAL)*1000-ROUND(CAST(json_extract(j.value,'$.quantity') AS REAL)*1000))>=0.00001 THEN 1
   ELSE 0 END
  ELSE 0 END) END)
 AND NOT EXISTS(SELECT 1 FROM accounting_document_relations r WHERE r.main_company_slug=d.main_company_slug AND (r.document_id=d.id OR r.related_document_id=d.id) AND r.relation_type IN ('INVOICE_OF','DESPATCH_OF','DISPATCH_OF'));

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

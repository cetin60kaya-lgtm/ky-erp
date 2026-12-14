-- Historical operator-controlled price discrepancy evidence; no ledger or invoice mutation.
CREATE TABLE pricing_invoice_review_records(
 main_company_slug TEXT NOT NULL,id TEXT NOT NULL,case_id TEXT NOT NULL,
 document_id TEXT NOT NULL,line_id TEXT NOT NULL,reference_evidence_id TEXT NOT NULL,
 xml_asset_id TEXT NOT NULL,xml_sha256 TEXT NOT NULL CHECK(length(xml_sha256)=64 AND xml_sha256 NOT GLOB '*[^0-9a-f]*'),
 scope_key TEXT NOT NULL,quantity INTEGER NOT NULL CHECK(quantity>0),currency TEXT NOT NULL,
 reference_scaled TEXT NOT NULL,actual_scaled TEXT NOT NULL,unit_delta_scaled TEXT NOT NULL,total_delta_scaled TEXT NOT NULL,
 source_digest TEXT NOT NULL CHECK(length(source_digest)=64 AND source_digest NOT GLOB '*[^0-9a-f]*'),
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
 reviewed_by TEXT NOT NULL,reviewed_at TEXT NOT NULL,source_note TEXT NOT NULL CHECK(length(trim(source_note))>=10 AND length(source_note)<=4000),
 PRIMARY KEY(main_company_slug,id),UNIQUE(main_company_slug,document_id,line_id),
 FOREIGN KEY(main_company_slug,case_id) REFERENCES pricing_cases(main_company_slug,id),
 FOREIGN KEY(main_company_slug,reference_evidence_id) REFERENCES pricing_decision_evidence(main_company_slug,evidence_id)
);
CREATE INDEX pricing_invoice_reviews_case ON pricing_invoice_review_records(main_company_slug,case_id,reviewed_at DESC);
CREATE TRIGGER pricing_invoice_review_no_update BEFORE UPDATE ON pricing_invoice_review_records BEGIN SELECT RAISE(ABORT,'PRICING_INVOICE_REVIEW_IMMUTABLE'); END;
CREATE TRIGGER pricing_invoice_review_no_delete BEFORE DELETE ON pricing_invoice_review_records BEGIN SELECT RAISE(ABORT,'PRICING_INVOICE_REVIEW_IMMUTABLE'); END;

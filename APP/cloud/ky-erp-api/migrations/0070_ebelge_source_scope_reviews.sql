-- Candidate schema: apply ONLY in isolated test until separate production approval.
-- Manual scope attestation, not provider approval, VAT decision or draft mutation.
CREATE TABLE ebelge_source_price_scope_reviews (
 main_company_slug TEXT NOT NULL, token TEXT NOT NULL CHECK(length(token)=64),
 source_key TEXT NOT NULL CHECK(length(source_key)=64),
 scope_key TEXT NOT NULL CHECK(length(scope_key)=64),
 document_id TEXT NOT NULL, line_id TEXT NOT NULL, case_id TEXT NOT NULL,
 evidence_id TEXT NOT NULL, reviewed_by TEXT NOT NULL, reviewed_at TEXT NOT NULL,
 source_note TEXT NOT NULL CHECK(length(trim(source_note))>=10 AND length(source_note)<=1000),
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
 PRIMARY KEY(main_company_slug,token),
 FOREIGN KEY(main_company_slug,case_id) REFERENCES pricing_cases(main_company_slug,id)
);
CREATE INDEX ebelge_source_price_scope_lookup ON ebelge_source_price_scope_reviews(main_company_slug,source_key,scope_key);
CREATE TRIGGER ebelge_source_price_scope_no_update BEFORE UPDATE ON ebelge_source_price_scope_reviews
 BEGIN SELECT RAISE(ABORT,'SOURCE_PRICE_SCOPE_IMMUTABLE'); END;
CREATE TRIGGER ebelge_source_price_scope_no_delete BEFORE DELETE ON ebelge_source_price_scope_reviews
 BEGIN SELECT RAISE(ABORT,'SOURCE_PRICE_SCOPE_IMMUTABLE'); END;

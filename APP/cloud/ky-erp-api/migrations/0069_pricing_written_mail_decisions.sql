-- Explicit reviewed written decisions, including assignments without a price.
CREATE TABLE pricing_mail_decision_sources(
 main_company_slug TEXT NOT NULL,id TEXT NOT NULL,case_id TEXT NOT NULL,
 account_id TEXT NOT NULL,message_id TEXT NOT NULL,source_key TEXT NOT NULL,
 source_digest TEXT NOT NULL,source_row_key TEXT NOT NULL,
 outcome TEXT NOT NULL CHECK(outcome IN ('PRICE_APPROVED','PRICE_REJECTED','ASSIGNED','ASSIGNED_UNPRICED')),
 amount_scaled TEXT, scope_key TEXT, round_number INTEGER, quantity INTEGER NOT NULL CHECK(quantity>0),
 customer_person_id TEXT NOT NULL, department_code TEXT NOT NULL,sender_email TEXT NOT NULL,
 authority_event_id TEXT NOT NULL,our_person_id TEXT NOT NULL,
 occurred_at TEXT NOT NULL,recorded_at TEXT NOT NULL,recorded_by TEXT NOT NULL,
 source_note TEXT NOT NULL CHECK(length(trim(source_note))>=10 AND length(source_note)<=4000),
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
 PRIMARY KEY(main_company_slug,id),UNIQUE(main_company_slug,account_id,source_key,source_row_key),
 FOREIGN KEY(main_company_slug,case_id) REFERENCES pricing_cases(main_company_slug,id),
 FOREIGN KEY(main_company_slug,authority_event_id) REFERENCES company_contact_authority_events(main_company_slug,id),
 CHECK((outcome='ASSIGNED_UNPRICED' AND amount_scaled IS NULL AND scope_key IS NULL AND round_number IS NULL) OR
 (outcome<>'ASSIGNED_UNPRICED' AND amount_scaled IS NOT NULL AND amount_scaled NOT GLOB '*[^0-9]*' AND length(amount_scaled)>0 AND substr(amount_scaled,1,1)<>'0' AND scope_key IS NOT NULL AND round_number>0))
);
CREATE INDEX pricing_mail_decision_case ON pricing_mail_decision_sources(main_company_slug,case_id,occurred_at,id);
CREATE TRIGGER pricing_mail_decision_no_update BEFORE UPDATE ON pricing_mail_decision_sources BEGIN SELECT RAISE(ABORT,'PRICING_MAIL_DECISION_IMMUTABLE'); END;
CREATE TRIGGER pricing_mail_decision_no_delete BEFORE DELETE ON pricing_mail_decision_sources BEGIN SELECT RAISE(ABORT,'PRICING_MAIL_DECISION_IMMUTABLE'); END;

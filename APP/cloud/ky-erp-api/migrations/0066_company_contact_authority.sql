-- R03: customer authority history. Existing contact identity remains in json_store.
CREATE TABLE company_contact_authority_events (
 main_company_slug TEXT NOT NULL, id TEXT NOT NULL, company_id TEXT NOT NULL,
 contact_id TEXT NOT NULL, department_code TEXT NOT NULL, contact_name TEXT NOT NULL, contact_email TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('PRICE_NEGOTIATOR','PRICE_APPROVER','ASSIGNER','TECHNICAL','DISPATCH','ACCOUNTING')),
 action TEXT NOT NULL CHECK(action IN ('GRANT','REVOKE')),
 effective_at TEXT NOT NULL, recorded_at TEXT NOT NULL,
 verified_by TEXT NOT NULL, request_id TEXT NOT NULL, source_note TEXT NOT NULL CHECK(length(trim(source_note))>=10 AND length(source_note)<=4000),
 PRIMARY KEY(main_company_slug,id), UNIQUE(main_company_slug,verified_by,request_id),
 CHECK(julianday(effective_at) IS NOT NULL AND julianday(recorded_at) IS NOT NULL AND julianday(effective_at)<=julianday(recorded_at))
);
CREATE INDEX company_contact_authority_scope ON company_contact_authority_events(main_company_slug,company_id,contact_id,department_code,role,effective_at,recorded_at);
CREATE TRIGGER company_contact_authority_identity BEFORE INSERT ON company_contact_authority_events
WHEN NOT EXISTS(SELECT 1 FROM json_store j JOIN companies c ON c.main_company_slug=j.main_company_slug AND c.id=NEW.company_id
 WHERE j.main_company_slug=NEW.main_company_slug AND j.scope='MUHASEBE_INVOICE_MAIL_CONTACT' AND j.file_name=NEW.contact_id
 AND c.deleted_at IS NULL AND c.is_active=1
 AND json_extract(CASE WHEN json_valid(j.data) THEN j.data ELSE '{}' END,'$.companyId')=NEW.company_id
 AND json_extract(CASE WHEN json_valid(j.data) THEN j.data ELSE '{}' END,'$.groupCode')=NEW.department_code
 AND LOWER(TRIM(json_extract(CASE WHEN json_valid(j.data) THEN j.data ELSE '{}' END,'$.email')))=NEW.contact_email
 AND (NEW.action='REVOKE' OR json_extract(CASE WHEN json_valid(j.data) THEN j.data ELSE '{}' END,'$.active')=1))
BEGIN SELECT RAISE(ABORT,'CONTACT_AUTHORITY_IDENTITY_UNCONFIRMED'); END;
CREATE TRIGGER company_contact_authority_no_update BEFORE UPDATE ON company_contact_authority_events BEGIN SELECT RAISE(ABORT,'CONTACT_AUTHORITY_IMMUTABLE'); END;
CREATE TRIGGER company_contact_authority_no_delete BEFORE DELETE ON company_contact_authority_events BEGIN SELECT RAISE(ABORT,'CONTACT_AUTHORITY_IMMUTABLE'); END;

CREATE TABLE pricing_verbal_reviews (
 main_company_slug TEXT NOT NULL, event_id TEXT NOT NULL, id TEXT NOT NULL,
 authority_event_id TEXT NOT NULL, reviewer_id TEXT NOT NULL, reviewed_at TEXT NOT NULL,
 source_note TEXT NOT NULL CHECK(length(trim(source_note))>=10 AND length(source_note)<=4000),
 PRIMARY KEY(main_company_slug,event_id), UNIQUE(main_company_slug,id),
 FOREIGN KEY(main_company_slug,event_id) REFERENCES pricing_events(main_company_slug,id),
 FOREIGN KEY(main_company_slug,authority_event_id) REFERENCES company_contact_authority_events(main_company_slug,id)
);
CREATE TRIGGER pricing_verbal_review_guard BEFORE INSERT ON pricing_verbal_reviews
WHEN NOT EXISTS(
 SELECT 1 FROM pricing_events e
 JOIN pricing_cases p ON p.main_company_slug=e.main_company_slug AND p.id=e.case_id
 JOIN pricing_decision_evidence d ON d.main_company_slug=e.main_company_slug AND d.event_id=e.id
 JOIN company_contact_authority_events a ON a.main_company_slug=e.main_company_slug AND a.id=NEW.authority_event_id
 WHERE e.main_company_slug=NEW.main_company_slug AND e.id=NEW.event_id AND e.kind='PHONE_DECLARATION' AND e.source_kind='USER'
 AND e.amount_scaled IS NOT NULL AND e.amount_scaled<>'0' AND d.authority_status='UNCONFIRMED'
 AND d.outcome IN ('PRICE_APPROVED','PRICE_REJECTED','ASSIGNED')
 AND a.company_id=p.customer_id AND a.contact_id=d.decider_person_id AND a.department_code=d.decider_department_id
 AND a.role=CASE WHEN d.outcome='ASSIGNED' THEN 'ASSIGNER' ELSE 'PRICE_APPROVER' END AND a.action='GRANT'
 AND julianday(a.effective_at)<=julianday(e.occurred_at) AND julianday(a.recorded_at)<=julianday(NEW.reviewed_at)
 AND julianday(d.recorded_at)<=julianday(NEW.reviewed_at)
 AND NOT EXISTS(SELECT 1 FROM company_contact_authority_events b WHERE b.main_company_slug=a.main_company_slug AND b.company_id=a.company_id
 AND b.contact_id=a.contact_id AND b.department_code=a.department_code AND b.role=a.role
 AND julianday(b.effective_at)<=julianday(e.occurred_at) AND julianday(b.recorded_at)<=julianday(NEW.reviewed_at)
 AND (julianday(b.effective_at)>julianday(a.effective_at) OR (julianday(b.effective_at)=julianday(a.effective_at) AND b.action='REVOKE')))
)
BEGIN SELECT RAISE(ABORT,'PRICING_VERBAL_AUTHORITY_UNCONFIRMED'); END;
CREATE TRIGGER pricing_verbal_review_no_update BEFORE UPDATE ON pricing_verbal_reviews BEGIN SELECT RAISE(ABORT,'PRICING_VERBAL_REVIEW_IMMUTABLE'); END;
CREATE TRIGGER pricing_verbal_review_no_delete BEFORE DELETE ON pricing_verbal_reviews BEGIN SELECT RAISE(ABORT,'PRICING_VERBAL_REVIEW_IMMUTABLE'); END;

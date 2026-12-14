-- 0065: additive pricing core. Production apply requires explicit migration readiness and backup.
-- Canonical customer/model/order identities must be validated by the API.
PRAGMA foreign_keys=ON;
CREATE TABLE pricing_cases (
  main_company_slug TEXT NOT NULL CHECK(length(trim(main_company_slug))>0),
  id TEXT NOT NULL CHECK(length(trim(id))>0),
  customer_id TEXT NOT NULL CHECK(length(trim(customer_id))>0),
  model_id TEXT NOT NULL CHECK(length(trim(model_id))>0),
  variant_key TEXT NOT NULL CHECK(length(trim(variant_key))>0),
  work_key TEXT NOT NULL CHECK(length(trim(work_key))>0),
  operation_key TEXT NOT NULL CHECK(length(trim(operation_key))>0),
  previous_case_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY(main_company_slug,id),
  UNIQUE(main_company_slug,customer_id,model_id,variant_key,work_key,operation_key),
  FOREIGN KEY(main_company_slug,previous_case_id) REFERENCES pricing_cases(main_company_slug,id),
  CHECK(previous_case_id IS NULL OR previous_case_id<>id)
);
CREATE TABLE pricing_events (
  main_company_slug TEXT NOT NULL,
  id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('REQUEST','HISTORICAL','CUSTOMER_REPORTED','TARGET','DRAFT','OFFER_SENT','CUSTOMER_APPROVAL','PRICE_REJECTED','PHONE_DECLARATION','ASSIGNMENT','INVOICED','REMINDER','PRICE_CHANGE_REQUEST','CANCEL_REQUESTED','CANCELLED')),
  round_number INTEGER CHECK(round_number IS NULL OR round_number>0),
  amount_scaled TEXT CHECK(amount_scaled IS NULL OR (length(amount_scaled)>0 AND amount_scaled NOT GLOB '*[^0-9]*' AND (amount_scaled='0' OR substr(amount_scaled,1,1)<>'0'))),
  currency TEXT,
  unit TEXT CHECK(unit IS NULL OR unit IN ('PIECE','SET','POSITION','JOB','PANEL')),
  tax TEXT CHECK(tax IS NULL OR tax IN ('INCLUDED','EXCLUDED')),
  min_qty INTEGER CHECK(min_qty IS NULL OR min_qty>0),
  max_qty INTEGER CHECK(max_qty IS NULL OR max_qty>0),
  scope_key TEXT,
  source_kind TEXT NOT NULL CHECK(source_kind IN ('MAIL','USER','CANONICAL_DOCUMENT')),
  source_account_key TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_row_key TEXT NOT NULL,
  evidence_digest TEXT NOT NULL CHECK(length(evidence_digest)=64 AND evidence_digest NOT GLOB '*[^0-9a-f]*'),
  actor_id TEXT,
  occurred_at TEXT NOT NULL,
  PRIMARY KEY(main_company_slug,id),
  FOREIGN KEY(main_company_slug,case_id) REFERENCES pricing_cases(main_company_slug,id),
  UNIQUE(main_company_slug,case_id,source_kind,source_account_key,source_id,source_row_key,kind),
  CHECK(min_qty IS NULL OR max_qty IS NULL OR min_qty<=max_qty),
  CHECK(kind NOT IN ('OFFER_SENT','ASSIGNMENT','INVOICED') OR (amount_scaled IS NOT NULL AND currency IS NOT NULL AND unit IS NOT NULL AND tax IS NOT NULL AND scope_key IS NOT NULL)),
  CHECK(kind<>'INVOICED' OR source_kind='CANONICAL_DOCUMENT'),
  CHECK(kind<>'PHONE_DECLARATION' OR source_kind='USER')
);
CREATE INDEX pricing_events_case_history ON pricing_events(main_company_slug,case_id,occurred_at,id);
CREATE TRIGGER pricing_events_no_update BEFORE UPDATE ON pricing_events BEGIN SELECT RAISE(ABORT,'PRICING_EVENTS_IMMUTABLE'); END;
CREATE TRIGGER pricing_events_no_delete BEFORE DELETE ON pricing_events BEGIN SELECT RAISE(ABORT,'PRICING_EVENTS_IMMUTABLE'); END;

-- Evidence metadata is append-only and linked to exactly one price event.
-- Person and authority identifiers must resolve through the existing authenticated firm directory.
CREATE TABLE pricing_decision_evidence (
  main_company_slug TEXT NOT NULL,
  event_id TEXT NOT NULL,
  evidence_id TEXT NOT NULL CHECK(length(trim(evidence_id))>0),
  channel TEXT NOT NULL CHECK(channel IN ('MAIL','PHONE','FACE_TO_FACE')),
  outcome TEXT NOT NULL CHECK(outcome IN ('PRICE_GIVEN','PRICE_APPROVED','PRICE_REJECTED','ASSIGNED','DISCUSSION')),
  our_person_id TEXT NOT NULL CHECK(length(trim(our_person_id))>0),
  customer_person_id TEXT NOT NULL CHECK(length(trim(customer_person_id))>0),
  customer_department_id TEXT,
  giver_side TEXT CHECK(giver_side IN ('OUR','CUSTOMER')),
  giver_person_id TEXT,
  decider_person_id TEXT,
  decider_department_id TEXT,
  authority_status TEXT NOT NULL CHECK(authority_status IN ('CONFIRMED','UNCONFIRMED')),
  authority_evidence_id TEXT,
  recorded_by TEXT NOT NULL CHECK(length(trim(recorded_by))>0),
  recorded_at TEXT NOT NULL,
  source_note TEXT NOT NULL CHECK(length(trim(source_note))>0),
  PRIMARY KEY(main_company_slug,event_id),
  UNIQUE(main_company_slug,evidence_id),
  FOREIGN KEY(main_company_slug,event_id) REFERENCES pricing_events(main_company_slug,id),
  CHECK((giver_side IS NULL AND giver_person_id IS NULL) OR (giver_side IS NOT NULL AND giver_person_id IS NOT NULL AND length(trim(giver_person_id))>0)),
  CHECK(outcome<>'PRICE_GIVEN' OR giver_person_id IS NOT NULL),
  CHECK(outcome NOT IN ('PRICE_APPROVED','PRICE_REJECTED','ASSIGNED') OR (decider_person_id IS NOT NULL AND length(trim(decider_person_id))>0)),
  CHECK(authority_status<>'CONFIRMED' OR (authority_evidence_id IS NOT NULL AND length(trim(authority_evidence_id))>0))
);
CREATE TRIGGER pricing_decision_evidence_source_guard BEFORE INSERT ON pricing_decision_evidence
WHEN NOT EXISTS (
  SELECT 1 FROM pricing_events e WHERE e.main_company_slug=NEW.main_company_slug AND e.id=NEW.event_id
    AND e.actor_id=NEW.recorded_by
    AND julianday(NEW.recorded_at)>=julianday(e.occurred_at)
    AND (NEW.outcome NOT IN ('PRICE_GIVEN','PRICE_APPROVED','PRICE_REJECTED','ASSIGNED') OR (e.amount_scaled IS NOT NULL AND e.currency IS NOT NULL AND e.unit IS NOT NULL AND e.tax IS NOT NULL AND e.scope_key IS NOT NULL))
    AND ((NEW.channel IN ('PHONE','FACE_TO_FACE') AND e.source_kind='USER' AND e.kind='PHONE_DECLARATION')
      OR (NEW.channel='MAIL' AND e.source_kind='MAIL' AND (
        (NEW.outcome='PRICE_GIVEN' AND e.kind IN ('OFFER_SENT','TARGET','CUSTOMER_REPORTED'))
        OR (NEW.outcome='PRICE_APPROVED' AND e.kind='CUSTOMER_APPROVAL')
        OR (NEW.outcome='ASSIGNED' AND e.kind='ASSIGNMENT')
        OR (NEW.outcome='PRICE_REJECTED' AND e.kind='PRICE_REJECTED')
        OR (NEW.outcome='DISCUSSION' AND e.kind IN ('REQUEST','CUSTOMER_REPORTED')))))
) BEGIN SELECT RAISE(ABORT,'PRICING_DECISION_SOURCE_MISMATCH'); END;
CREATE TRIGGER pricing_decision_evidence_no_update BEFORE UPDATE ON pricing_decision_evidence BEGIN SELECT RAISE(ABORT,'PRICING_DECISION_IMMUTABLE'); END;
CREATE TRIGGER pricing_decision_evidence_no_delete BEFORE DELETE ON pricing_decision_evidence BEGIN SELECT RAISE(ABORT,'PRICING_DECISION_IMMUTABLE'); END;

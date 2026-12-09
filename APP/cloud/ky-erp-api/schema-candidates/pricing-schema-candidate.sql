-- Additive schema candidate, NOT registered as a production D1 migration.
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
  kind TEXT NOT NULL CHECK(kind IN ('REQUEST','HISTORICAL','CUSTOMER_REPORTED','TARGET','DRAFT','OFFER_SENT','CUSTOMER_APPROVAL','PHONE_DECLARATION','ASSIGNMENT','INVOICED','REMINDER','PRICE_CHANGE_REQUEST','CANCEL_REQUESTED','CANCELLED')),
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

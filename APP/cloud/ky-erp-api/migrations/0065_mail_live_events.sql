-- Mail Live R02: additive-only. Apply after verified backup and explicit production migration approval.
CREATE TABLE IF NOT EXISTS mail_live_subscriptions (
 id TEXT PRIMARY KEY, main_company_slug TEXT NOT NULL, account_id TEXT NOT NULL,
 provider TEXT NOT NULL CHECK(provider IN ('GMAIL','MICROSOFT')), external_id TEXT NOT NULL,
 mailbox_key TEXT NOT NULL, provider_account_id TEXT NOT NULL, client_state_hash TEXT,
 expires_at TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('ACTIVE','REVIEW','DISABLED')),
 UNIQUE(provider,external_id,mailbox_key)
);
CREATE TABLE IF NOT EXISTS mail_live_provider_wakes (
 wake_id TEXT PRIMARY KEY, subscription_id TEXT NOT NULL, main_company_slug TEXT NOT NULL,
 account_id TEXT NOT NULL, provider TEXT NOT NULL, resource_key TEXT NOT NULL,
 kind TEXT NOT NULL, received_at TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'PENDING',
 FOREIGN KEY(subscription_id) REFERENCES mail_live_subscriptions(id)
);
CREATE INDEX IF NOT EXISTS idx_mail_live_wakes_pending ON mail_live_provider_wakes(state,received_at);
CREATE TABLE IF NOT EXISTS mail_live_outbox (
  event_id TEXT PRIMARY KEY NOT NULL,
  main_company_slug TEXT NOT NULL,
  account_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK(provider IN ('GMAIL','MICROSOFT')),
  account_label TEXT NOT NULL,
  received_at TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','CLAIMED','AWAITING_ACK','ACKNOWLEDGED','REVIEW')),
  lease_id TEXT,
  deadline_at TEXT,
  transport_receipt TEXT,
  acknowledged_at TEXT,
  updated_at TEXT NOT NULL,
  CHECK ((state IN ('CLAIMED','AWAITING_ACK')) = (lease_id IS NOT NULL AND deadline_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_mail_live_outbox_pending ON mail_live_outbox(main_company_slug, account_id, state, received_at);
CREATE TABLE IF NOT EXISTS mail_live_processing_state (
 subscription_id TEXT PRIMARY KEY NOT NULL REFERENCES mail_live_subscriptions(id),
 main_company_slug TEXT NOT NULL, account_id TEXT NOT NULL,
 baseline_at TEXT NOT NULL, account_label TEXT NOT NULL,
 cursor_value TEXT NOT NULL DEFAULT '', history_target TEXT NOT NULL DEFAULT '',
 resource_mode TEXT NOT NULL CHECK(resource_mode IN ('GMAIL_HISTORY','GRAPH_MAILBOX_CREATED')),
 graph_delivery_accepted INTEGER NOT NULL DEFAULT 0 CHECK(graph_delivery_accepted IN (0,1)),
 state TEXT NOT NULL DEFAULT 'READY' CHECK(state IN ('READY','REVIEW','DISABLED')),
 lease_id TEXT, lease_until TEXT, last_processed_at TEXT, last_wake_id TEXT, last_error TEXT NOT NULL DEFAULT '',
 CHECK((lease_id IS NULL)=(lease_until IS NULL)),
 UNIQUE(main_company_slug,account_id)
);
CREATE TABLE IF NOT EXISTS mail_live_setup_journal (
 main_company_slug TEXT NOT NULL, account_id TEXT NOT NULL,
 provider TEXT NOT NULL CHECK(provider IN ('GMAIL','MICROSOFT')), mailbox_key TEXT NOT NULL,
 operation_id TEXT NOT NULL UNIQUE, state TEXT NOT NULL CHECK(state IN ('PREPARING','ACTIVE','REVIEW')),
 updated_at TEXT NOT NULL, PRIMARY KEY(main_company_slug,account_id), UNIQUE(provider,mailbox_key)
);
CREATE INDEX IF NOT EXISTS idx_mail_live_subscription_expiry ON mail_live_subscriptions(state,expires_at);

CREATE TABLE IF NOT EXISTS file_hub_live_subscriptions (
 id TEXT PRIMARY KEY, main_company_slug TEXT NOT NULL, connection_id TEXT NOT NULL,
 oauth_account_id TEXT NOT NULL, provider TEXT NOT NULL CHECK(provider IN ('GOOGLE_DRIVE','ONEDRIVE','SHAREPOINT')),
 root_id TEXT NOT NULL, drive_id TEXT NOT NULL DEFAULT '', external_id TEXT NOT NULL,
 resource_id TEXT NOT NULL, secret_hash TEXT NOT NULL, expires_at TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('PREPARING','ACTIVE','REVIEW','DISABLED')),
 last_error TEXT NOT NULL DEFAULT '', UNIQUE(main_company_slug,connection_id), UNIQUE(provider,external_id)
);
CREATE TABLE IF NOT EXISTS file_hub_live_wakes (
 wake_id TEXT PRIMARY KEY, subscription_id TEXT NOT NULL REFERENCES file_hub_live_subscriptions(id),
 received_at TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','COMPLETE','REVIEW'))
);
CREATE INDEX IF NOT EXISTS idx_file_hub_live_wakes ON file_hub_live_wakes(subscription_id,state);

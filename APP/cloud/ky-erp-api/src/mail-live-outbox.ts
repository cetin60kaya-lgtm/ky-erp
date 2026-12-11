// D1 outbox contract. No live migration or provider side effects on import.
// Provision only through the existing migration/backup gate. A transport receipt is not a Dot ACK.
export const MAIL_LIVE_OUTBOX_SCHEMA = `CREATE TABLE IF NOT EXISTS mail_live_outbox (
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
CREATE INDEX IF NOT EXISTS idx_mail_live_outbox_pending ON mail_live_outbox(main_company_slug, account_id, state, received_at);`;

// Only approved, connected accounts with an explicit notification policy can enqueue or claim.
const eligible = `EXISTS(SELECT 1 FROM mail_accounts a JOIN mail_account_scopes s ON s.main_company_slug=a.main_company_slug AND s.account_id=a.id WHERE a.main_company_slug=mail_live_outbox.main_company_slug AND a.id=mail_live_outbox.account_id AND a.status='ACTIVE' AND a.approval_status='APPROVED' AND a.provider_connected=1 AND a.provider_type=CASE mail_live_outbox.provider WHEN 'MICROSOFT' THEN 'MICROSOFT_365' ELSE 'GMAIL' END AND s.scope_code='MAIL_LIVE_DOT_NOTIFY')`;
export const MAIL_LIVE_SQL = {
  enqueue: `INSERT INTO mail_live_outbox(event_id,main_company_slug,account_id,provider,account_label,received_at,updated_at)
    SELECT ?,a.main_company_slug,a.id,?,?,?,? FROM mail_accounts a
    WHERE a.main_company_slug=? AND a.id=? AND a.status='ACTIVE' AND a.approval_status='APPROVED' AND a.provider_connected=1 AND a.provider_type=?
    AND EXISTS(SELECT 1 FROM mail_account_scopes s WHERE s.main_company_slug=a.main_company_slug AND s.account_id=a.id AND s.scope_code='MAIL_LIVE_DOT_NOTIFY')
    ON CONFLICT(event_id) DO NOTHING`,
  claim: `UPDATE mail_live_outbox SET state='CLAIMED',lease_id=?,deadline_at=?,updated_at=? WHERE event_id=(SELECT event_id FROM mail_live_outbox WHERE main_company_slug=? AND account_id=? AND state='PENDING' AND ${eligible} ORDER BY received_at,event_id LIMIT 1) AND state='PENDING' RETURNING *`,
  transportAccepted: `UPDATE mail_live_outbox SET state='AWAITING_ACK',transport_receipt=?,deadline_at=?,updated_at=? WHERE main_company_slug=? AND account_id=? AND event_id=? AND state='CLAIMED' AND lease_id=? AND deadline_at>? AND ${eligible}`,
  // An authenticated ACK must be validated by the caller; it cannot be inferred from an HTTP 2xx.
  acknowledge: `UPDATE mail_live_outbox SET state='ACKNOWLEDGED',acknowledged_at=?,updated_at=?,lease_id=NULL,deadline_at=NULL WHERE main_company_slug=? AND account_id=? AND event_id=? AND state='AWAITING_ACK' AND lease_id=? AND deadline_at>? AND ${eligible}`,
  // Unknown transport outcome is never replayed automatically. Operator reconciliation is required.
  expire: `UPDATE mail_live_outbox SET state='REVIEW',lease_id=NULL,deadline_at=NULL,updated_at=? WHERE main_company_slug=? AND account_id=? AND state IN ('CLAIMED','AWAITING_ACK') AND deadline_at<=?`,
} as const;

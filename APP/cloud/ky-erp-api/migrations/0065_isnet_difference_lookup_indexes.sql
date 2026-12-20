-- Index only: no financial data or workflow changes. Keeps duplicate detection intact.
CREATE INDEX IF NOT EXISTS ix_ebelge_live_tenant_ettn_normalized
  ON accounting_documents(main_company_slug, lower(trim(uuid)))
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS ix_ebelge_live_tenant_date_order
  ON accounting_documents(main_company_slug, issue_date, id)
  WHERE deleted_at IS NULL;

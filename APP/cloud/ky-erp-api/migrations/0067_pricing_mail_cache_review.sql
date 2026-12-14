-- Additive review index only; no price or provider mutation.
CREATE TABLE pricing_mail_cache_reviews(
 main_company_slug TEXT NOT NULL, account_id TEXT NOT NULL, message_id TEXT NOT NULL,
 folder_id TEXT NOT NULL, source_updated_at TEXT NOT NULL, source_digest TEXT NOT NULL,
 review_kind TEXT NOT NULL CHECK(review_kind IN ('TABLE_CANDIDATE','ATTACHMENT_REVIEW','TEXT_REVIEW','NO_SIGNAL_REVIEW')),
 row_count INTEGER NOT NULL CHECK(row_count>=0), issues_json TEXT NOT NULL, reviewed_at TEXT NOT NULL,
 PRIMARY KEY(main_company_slug,account_id,message_id),
 FOREIGN KEY(message_id) REFERENCES mail_messages(id) ON DELETE CASCADE,
 FOREIGN KEY(account_id) REFERENCES mail_accounts(id) ON DELETE CASCADE
);
CREATE INDEX pricing_mail_cache_reviews_recent ON pricing_mail_cache_reviews(main_company_slug,account_id,reviewed_at DESC,message_id);

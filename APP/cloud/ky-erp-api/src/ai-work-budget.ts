type DB = Cloudflare.Env["DB"];
const scope = "KYERP_AI_BUDGET_V1";
const id = (slug: string) => "kyerp-ai-budget-" + slug;
// Optional spending guard for the assistant. This never changes the subscription.
export async function budget(db: DB, slug: string, now = Date.now()) {
  const entry = await db
    .prepare(
      "SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?",
    )
    .bind(id(slug), scope, slug)
    .first<{ data: string }>();
  const limit = entry ? JSON.parse(entry.data).limit : 0;
  if (!Number.isSafeInteger(limit) || limit < 0)
    throw Error("INVALID_AI_BUDGET");
  const month = new Date(now + 10800000).toISOString().slice(0, 7);
  const start = new Date(month + "-01T00:00:00+03:00").toISOString();
  const ledger = await db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?")
    .bind("company_billing_ledger")
    .first();
  if (!ledger) return { limit, month, used: null, blocked: limit > 0 };
  const r = await db
    .prepare(
      "SELECT coalesce(sum(total_tokens),0) AS used FROM company_billing_ledger WHERE main_company_slug=? AND movement_type='AI_USAGE' AND created_at>=?",
    )
    .bind(slug, start)
    .first<{ used: number }>();
  const used = r?.used ?? 0;
  return { limit, month, used, blocked: limit > 0 && used >= limit };
}
export async function saveBudget(
  db: DB,
  slug: string,
  actor: string,
  limit: number,
) {
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > 1000000000)
    throw Error("INVALID_AI_BUDGET");
  const ts = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at)
 VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at
 WHERE scope=excluded.scope AND main_company_slug=excluded.main_company_slug`,
    )
    .bind(
      id(slug),
      scope,
      slug,
      id(slug),
      JSON.stringify({ actor, limit }),
      ts,
      ts,
    )
    .run();
  return budget(db, slug);
}

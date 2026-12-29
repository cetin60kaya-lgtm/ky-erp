type DB = Cloudflare.Env["DB"];
type Row = Record<string, any>;
const scope = "KYERP_PRIVATE_WORK_V1";
const minute = 60000,
  day = 86400000;
const descriptors = {
  documents: ["MUHASEBE", "Gelen irsaliyeler · XML ve PDF bağları"],
  invoices: ["MUHASEBE", "Fatura bağı olmayan giden irsaliyeler"],
  balances: ["MUHASEBE", "Cari bakiyeler"],
  production: ["IMALAT", "İmalat fişleri · brüt ve fire"],
  designs: ["DESEN", "Model kartları · görsel alanı"],
  colors: ["BOYAHANE", "Boyahane · renk ve reçete sayısı"],
  shifts: ["GUNLUK_OPERASYON", "Günlük İK · puantaj satırları"],
  groups: ["PDKS", "PDKS · aktif çalışma grupları"],
};
type Key = keyof typeof descriptors;
const keys = Object.keys(descriptors) as Key[];
type Plan = {
  tools: Key[];
  period: "today" | "yesterday" | "week" | "month" | "all";
  repeat: "once" | "daily" | "weekday" | "weekly";
  time: string;
  weekday: number;
};
type Result = { key: Key; summary: string; failed: boolean };
type Work = Plan & {
  actor: string;
  revision: string;
  status: "ready" | "running" | "paused" | "done" | "failed";
  due: number;
  attempts: number;
  unread: boolean;
  history: { at: number; results: Result[] }[];
};
type RecordRow = { id: string; main_company_slug: string; data: string };
const tr = (s: string) =>
  s
    .toLocaleLowerCase("tr-TR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i");
const iso = (n: number) => new Date(n).toISOString();
const local = (n: number) => n + 180 * minute;
const days = [
  "pazar",
  "pazartesi",
  "salı",
  "çarşamba",
  "perşembe",
  "cuma",
  "cumartesi",
];
const own = (v: unknown, k: string) =>
  !!v && typeof v === "object" && Object.hasOwn(v, k);
export function validatePlan(p: Row): Plan | null {
  if (
    !p ||
    !Array.isArray(p.tools) ||
    !p.tools.length ||
    p.tools.length > keys.length ||
    !p.tools.every(
      (k: unknown) => typeof k === "string" && own(descriptors, k),
    ) ||
    new Set(p.tools).size !== p.tools.length
  )
    return null;
  if (
    !["today", "yesterday", "week", "month", "all"].includes(p.period) ||
    !["once", "daily", "weekday", "weekly"].includes(p.repeat) ||
    typeof p.time !== "string" ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(p.time) ||
    !Number.isInteger(p.weekday) ||
    p.weekday < 0 ||
    p.weekday > 6
  )
    return null;
  return {
    tools: keys.filter((k) => p.tools.includes(k)),
    period: p.tools.some((k: Key) => dated(k)) ? p.period : "today",
    repeat: p.repeat,
    time: p.repeat === "once" ? "09:00" : p.time,
    weekday: p.repeat === "weekly" ? p.weekday : 1,
  };
}
export function nextDue(p: Plan, now: number) {
  if (p.repeat === "once") return now;
  const [h, m] = p.time.split(":").map(Number);
  let candidate =
    Math.floor(local(now) / day) * day + (60 * h + m - 180) * minute;
  for (let i = 0; i < 8; i++, candidate += day) {
    const w = new Date(local(candidate)).getUTCDay();
    if (
      candidate > now &&
      (p.repeat === "daily" ||
        (p.repeat === "weekday" && w > 0 && w < 6) ||
        (p.repeat === "weekly" && w === p.weekday))
    )
      return candidate;
  }
  throw Error("INVALID_SCHEDULE");
}
export function parseWork(message: string) {
  const q = tr(message),
    weekday = days.findIndex((d) => new RegExp("\\b" + tr(d) + "\\b").test(q));
  const tools: Key[] = [];
  if (
    /irsaliye|xml|pdf|e-belge/.test(q) &&
    (!/giden|fatura|kesilmeyen/.test(q) || /gelen|xml|pdf/.test(q))
  )
    tools.push("documents");
  if (/irsaliye/.test(q) && /giden|fatura|kesilmeyen/.test(q))
    tools.push("invoices");
  if (/cari|bakiye/.test(q)) tools.push("balances");
  if (/uretim|imalat|fire/.test(q)) tools.push("production");
  if (/desen|model|gorsel/.test(q)) tools.push("designs");
  if (/boyahane|recete|renk/.test(q)) tools.push("colors");
  if (/puantaj|gunluk ik/.test(q)) tools.push("shifts");
  if (/pdks|calisma grub/.test(q)) tools.push("groups");
  const clock =
    q.match(/\b(\d{1,2})[:.](\d{2})\b/) ||
    q.match(/(?:saat|sabah|aksam)\s*(\d{1,2})\b/);
  let hour = Number(clock?.[1] ?? 9);
  if (/aksam/.test(q) && hour < 12) hour += 12;
  return validatePlan({
    tools,
    period: /\bdun(?:ku)?\b/.test(q)
      ? "yesterday"
      : /bu ay|aylik/.test(q)
        ? "month"
        : /bu hafta|haftalik/.test(q)
          ? "week"
          : /tum|butun/.test(q)
            ? "all"
            : "today",
    repeat: /hafta ici/.test(q)
      ? "weekday"
      : weekday >= 0 || /haftalik|her hafta/.test(q)
        ? "weekly"
        : /her gun|her sabah|her aksam|gunluk|hergun/.test(q)
          ? "daily"
          : "once",
    time: String(hour).padStart(2, "0") + ":" + (clock?.[2] || "00"),
    weekday: weekday < 0 ? 1 : weekday,
  });
}
function range(p: Plan, now: number) {
  const d = local(now),
    today = iso(d).slice(0, 10),
    yesterday = iso(d - day).slice(0, 10);
  const start = {
    today,
    yesterday,
    week: iso(d - ((new Date(d).getUTCDay() + 6) % 7) * day).slice(0, 10),
    month: today.slice(0, 8) + "01",
    all: "0001-01-01",
  }[p.period];
  return [start, p.period === "yesterday" ? yesterday : today];
}
function privileged(role: string) {
  return ["ADMIN", "SUPER_ADMIN"].includes(role);
}
const policyScope = "KYERP_AI_WORK_ACCESS_V1";
export async function reportPolicy(
  db: DB,
  slug: string,
  actor: string,
  update?: Row,
) {
  const id = "kyerp-work-access-" + slug;
  if (update) {
    if (
      !Array.isArray(update.enabled) ||
      !update.enabled.every(
        (k: unknown) => typeof k === "string" && own(descriptors, k),
      )
    )
      return null;
    const ts = iso(Date.now());
    const data = JSON.stringify({
      enabled: keys.filter((k) => update.enabled.includes(k)),
      actor,
      revision: stamp(),
    });
    const r =
      update.revision === ""
        ? await db
            .prepare(
              "INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
            )
            .bind(id, policyScope, slug, id, data, ts, ts)
            .run()
        : await db
            .prepare(
              "UPDATE json_store SET data=?,updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND json_extract(data,'$.revision')=?",
            )
            .bind(data, ts, id, policyScope, slug, String(update.revision))
            .run();
    if (r.meta.changes !== 1) return null;
  }
  const row = await db
    .prepare(
      "SELECT data FROM json_store WHERE id=? AND scope=? AND main_company_slug=?",
    )
    .bind(id, policyScope, slug)
    .first<Row>();
  const { revision, enabled } = row
    ? JSON.parse(row.data)
    : { revision: "", enabled: keys };
  return {
    revision,
    enabled,
    catalog: keys.map((key) => ({ key, label: descriptors[key][1] })),
  };
}

export async function workAccess(db: DB, slug: string, actor: string) {
  const row = await db
    .prepare(
      `SELECT u.role,u.username,s.role_override,s.main_company_slug,
      (SELECT data FROM json_store WHERE scope='KYERP_CHAT_ACCESS' AND file_name=u.id ORDER BY updated_at DESC LIMIT 1) AS policy FROM auth_users u JOIN auth_user_security s ON s.user_id=u.id JOIN main_companies m ON m.slug=? AND m.is_active=1 WHERE u.id=? AND u.is_active=1`,
    )
    .bind(slug, actor)
    .first<Row>();
  if (!row) return [];
  const role = String(row.role_override || row.role).toUpperCase();
  const policy = row.policy ? JSON.parse(row.policy) : {};
  if (
    policy.enabled === false ||
    policy.readEnabled === false ||
    String(row.username).toLowerCase() === "denetim"
  )
    return [];
  const config = await reportPolicy(db, slug, actor);
  const enabled = keys.filter((k) => config?.enabled?.includes(k));
  if (privileged(role)) return enabled;
  if (row.main_company_slug !== slug || ["PERSONNEL", "DENETIM"].includes(role))
    return [];
  const perms = await db
    .prepare(
      "SELECT module_key FROM auth_user_module_permissions WHERE user_id=? AND can_view=1",
    )
    .bind(actor)
    .all<Row>();
  const allowed = new Set(
    perms.results.map((r) => String(r.module_key).toUpperCase()),
  );
  if (!allowed.has("ASISTAN")) return [];
  if (["MUHASEBE", "ACCOUNTING"].includes(role)) allowed.add("MUHASEBE");
  if (allowed.has("PDKS") || allowed.has("GUNLUK_OPERASYON")) {
    try {
      const hr = await db
        .prepare(
          "SELECT scope FROM ik_user_hr_scope WHERE user_id=? AND main_company_id=?",
        )
        .bind(actor, slug)
        .first<Row>();
      if (String(hr?.scope).toUpperCase() === "AUDIT") {
        allowed.delete("PDKS");
        allowed.delete("GUNLUK_OPERASYON");
      }
    } catch {
      allowed.delete("PDKS");
      allowed.delete("GUNLUK_OPERASYON");
    }
  }
  return enabled.filter((k) => allowed.has(descriptors[k][0]));
}
const dispatch =
  "(d.document_type LIKE '%IRSALIYE%' OR d.document_type LIKE '%DISPATCH%' OR d.document_type LIKE '%DESPATCH%')";
const official =
  "d.main_company_slug=? AND d.deleted_at IS NULL AND COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL'";
const dates = "substr(d.issue_date,1,10) BETWEEN ? AND ?";
const sql: Record<Key, string> = {
  documents: `SELECT count(*) n,count(CASE WHEN coalesce(d.xml_file_asset_id,'')='' THEN 1 END) x,count(CASE WHEN coalesce(d.pdf_file_asset_id,'')='' THEN 1 END) y FROM accounting_documents d WHERE ${official} AND d.direction='INCOMING' AND ${dispatch} AND ${dates}`,
  invoices: `SELECT count(*) n FROM accounting_documents d WHERE ${official} AND d.direction='OUTGOING' AND ${dispatch} AND ${dates} AND NOT EXISTS(SELECT 1 FROM accounting_document_relations r JOIN accounting_documents i ON i.main_company_slug=r.main_company_slug AND i.id=CASE WHEN r.document_id=d.id THEN r.related_document_id ELSE r.document_id END WHERE r.main_company_slug=d.main_company_slug AND (r.document_id=d.id OR r.related_document_id=d.id) AND r.relation_type IN ('INVOICE_OF','DESPATCH_OF','DISPATCH_OF') AND i.deleted_at IS NULL AND i.direction='OUTGOING' AND COALESCE(i.record_scope,'OFFICIAL')='OFFICIAL' AND (i.document_type LIKE '%INVOICE%' OR i.document_type LIKE '%FATURA%' OR i.document_type LIKE '%ARSIV%'))`,
  balances:
    "SELECT count(*) n,count(CASE WHEN current_balance>0 THEN 1 END) x,count(CASE WHEN current_balance<0 THEN 1 END) y FROM companies WHERE main_company_slug=? AND deleted_at IS NULL AND coalesce(is_active,1)=1",
  production:
    "SELECT count(*) n,sum(total_quantity) x,sum(coalesce(print_defect,0)+coalesce(fabric_defect,0)) y FROM production_records WHERE main_company_slug=? AND substr(production_date,1,10) BETWEEN ? AND ? AND json_extract(CASE WHEN json_valid(raw) THEN raw ELSE '{}' END,'$.deletedAt') IS NULL",
  designs:
    "SELECT count(*) n,count(CASE WHEN coalesce(image_url,'')='' THEN 1 END) x FROM model_records WHERE main_company_slug=? AND deleted_at IS NULL",
  colors:
    "SELECT count(CASE WHEN scope='BOYAHANE_REGISTERED_COLOR' THEN 1 END) n,count(CASE WHEN scope='BOYAHANE_RECIPE' THEN 1 END) x FROM json_store WHERE main_company_slug=? AND scope IN ('BOYAHANE_REGISTERED_COLOR','BOYAHANE_RECIPE')",
  shifts:
    "SELECT count(*) n,count(DISTINCT a.employee_id) x FROM hr_daily_attendance a JOIN hr_daily_employees e ON e.id=a.employee_id WHERE e.main_company_id=? AND a.work_date BETWEEN ? AND ?",
  groups:
    "SELECT count(*) n FROM ik_pdks_work_groups WHERE main_company_id=? AND active=1",
};
const dated = (k: Key) =>
  ["production", "documents", "invoices", "shifts"].includes(k);
export async function executeReports(
  db: DB,
  slug: string,
  actor: string,
  p: Plan,
  now: number,
) {
  const allowed = await workAccess(db, slug, actor);
  if (!p.tools.every((k) => allowed.includes(k))) return null;
  const dates = range(p, now),
    reports: Result[] = [];
  for (const key of p.tools) {
    try {
      const r = await db
        .prepare(sql[key])
        .bind(slug, ...(dated(key) ? dates : []))
        .first<Row>();
      if (!r) throw Error("NO_RESULT");
      const [n, x, y] = [r.n, r.x, r.y].map((v) =>
        Number(v ?? 0).toLocaleString("tr-TR"),
      );
      const summary = {
        documents: `${n} gelen irsaliye. XML bağı eksik ${x}, PDF bağı eksik ${y}.`,
        invoices: `${n} giden irsaliyede açık fatura bağı yok. Faturalandırma öncesi mutabakat gerekir.`,
        balances: `${n} aktif cari. Pozitif bakiyeli ${x}, negatif bakiyeli ${y}.`,
        production: `${n} üretim fişi. Brüt ${x}, baskı ve kumaş firesi ${y}. Eski JSON fişleri hariç.`,
        designs: `${n} model kartı. Görsel adresi boş ${x}. Dosya varlığı ayrıca kontrol edilmeli.`,
        colors: `${n} kayıtlı renk, ${x} reçete kaydı.`,
        shifts: `${n} puantaj satırı, ${x} farklı personel.`,
        groups: `${n} aktif PDKS çalışma grubu.`,
      }[key];
      reports.push({
        key,
        summary: (dated(key) ? dates.join(" – ") : "Güncel") + " · " + summary,
        failed: false,
      });
    } catch {
      reports.push({
        key,
        summary: descriptors[key][1] + " sorgulanamadı.",
        failed: true,
      });
    }
  }
  return reports;
}
const read = (row: RecordRow): Work => JSON.parse(row.data);
const stamp = () => crypto.randomUUID();
async function change(db: DB, row: RecordRow, work: Work) {
  const updated = { ...work, revision: stamp() };
  const data = JSON.stringify(updated);
  const r = await db
    .prepare(
      "UPDATE json_store SET data=?,updated_at=? WHERE scope=? AND main_company_slug=? AND id=? AND data=?",
    )
    .bind(data, iso(Date.now()), scope, row.main_company_slug, row.id, row.data)
    .run();
  return r.meta.changes === 1 ? { ...row, data } : null;
}
async function run(db: DB, row: RecordRow, now: number) {
  const work = read(row),
    slug = row.main_company_slug;
  const plan = validatePlan(work);
  if (!plan) return false;
  if (work.status === "paused") return false;
  if (work.status === "running" && work.due > now) return false;
  const claim = await change(db, row, {
    ...work,
    status: "running",
    due: now + 10 * minute,
  });
  if (!claim) return false;
  let results: Result[] | null;
  try {
    results = await executeReports(db, slug, work.actor, plan, now);
  } catch {
    results = plan.tools.map((key) => ({
      key,
      summary: "Yetki doğrulanamadı. İşlem yapılmadı.",
      failed: true,
    }));
  }
  if (!results) {
    await change(db, claim, {
      ...work,
      status: "paused",
      history: [],
      unread: true,
    });
    return false;
  }
  const failed = results.some((r) => r.failed);
  const attempts = failed ? work.attempts + 1 : 0;
  const retry = failed && attempts < 3;
  const repeat = plan.repeat !== "once";
  const status = retry || repeat ? "ready" : failed ? "failed" : "done";
  const due = retry
    ? now + attempts * 5 * minute
    : repeat
      ? nextDue(plan, now)
      : 0;
  const prior = work.history.find((h) => h.results.every((r) => !r.failed));
  const updated = await change(db, claim, {
    ...work,
    status,
    due,
    attempts: retry ? attempts : 0,
    unread:
      work.unread ||
      failed ||
      JSON.stringify(results.map((r) => r.summary.split(" · ").slice(1))) !==
        JSON.stringify(
          prior?.results.map((r) => r.summary.split(" · ").slice(1)),
        ),
    history: [{ at: now, results }, ...work.history].slice(0, 10),
  });
  return Boolean(updated);
}
export async function tickWork(db: DB, now = Date.now()) {
  // A lease can expire after an interrupted run. Only read-only reports are retried.
  const rows = await db
    .prepare(
      `WITH due AS (
 SELECT id,main_company_slug,data,json_extract(data,'$.due') dueAt FROM json_store
 WHERE scope=? AND json_valid(data) AND json_extract(data,'$.status') IN ('running','ready') AND json_extract(data,'$.due')<=?
 ), ranked AS (SELECT *,row_number() OVER(PARTITION BY main_company_slug ORDER BY dueAt,id) AS position FROM due)
 SELECT id,main_company_slug,data FROM ranked ORDER BY position,dueAt,id LIMIT 3`,
    )
    .bind(scope, now)
    .all<RecordRow>();
  for (const row of rows.results)
    await run(db, row, now).catch(() => console.error("AI_WORK_TICK_FAILED"));
}
const error = (status: number, message: string) => ({
  status,
  body: { ok: false, error: { message } },
});
const ok = (data: Row) => ({ status: 200, body: { ok: true, ...data } });
const conflict = () => error(409, "Görev değişti. Listeyi yenileyin.");
export async function handleWork(
  db: DB,
  slug: string,
  actor: string,
  body: Row,
  now = Date.now(),
) {
  if (!slug || !actor) return error(403, "Firma veya kullanıcı doğrulanamadı.");
  const access = await workAccess(db, slug, actor);
  const permitted = (p: Plan) => p.tools.every((k) => access.includes(k));
  const catalog = access.map((key) => ({
    key,
    label: descriptors[key][1],
    dated: dated(key),
  }));
  const where =
    "scope=? AND main_company_slug=? AND CASE WHEN json_valid(data) THEN json_extract(data,'$.actor') END=?";
  const args = [scope, slug, actor];
  if (body.op === "list") {
    const rows = await db
      .prepare(
        "SELECT id,data FROM json_store WHERE " +
          where +
          " ORDER BY updated_at DESC,id LIMIT 40",
      )
      .bind(...args)
      .all<RecordRow>();
    return ok({
      catalog,
      items: rows.results.map((row) => {
        const w = read(row);
        return permitted(w)
          ? { ...w, id: row.id }
          : {
              id: row.id,
              revision: w.revision,
              status: "restricted",
              tools: [],
              history: [],
            };
      }),
    });
  }
  if (body.op === "plan") {
    const plan = parseWork(String(body.message ?? "").slice(0, 1000));
    if (!plan || !permitted(plan))
      return error(
        400,
        "Uygun rapor veya saat bulunamadı. Aşağıdan yetkili raporları seçin.",
      );
    return ok({ plan });
  }
  if (body.op === "save" || body.op === "preview") {
    const p = validatePlan(body.plan);
    if (!p || !permitted(p))
      return error(403, "Geçerli ve yetkili bir rapor seçin.");
    if (body.op === "preview") {
      const results = await executeReports(db, slug, actor, p, now);
      return results ? ok({ results }) : error(403, "Rapor yetkisi değişti.");
    }
    const id = stamp(),
      due = nextDue(p, now);
    const w: Work = {
      ...p,
      actor,
      due,
      status: "ready",
      attempts: 0,
      revision: stamp(),
      unread: false,
      history: [],
    };
    const data = JSON.stringify(w);
    const insert = await db
      .prepare(
        `INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at)
    SELECT ?,?,?,?,?,?,? WHERE (SELECT count(*) FROM json_store WHERE ${where})<40
    AND NOT EXISTS (SELECT 1 FROM json_store WHERE ${where} AND json_extract(data,'$.status') IN ('ready','running','paused')
    AND json_extract(data,'$.tools')=? AND json_extract(data,'$.period')=? AND json_extract(data,'$.repeat')=? AND json_extract(data,'$.time')=? AND json_extract(data,'$.weekday')=?)`,
      )
      .bind(
        id,
        scope,
        slug,
        id,
        data,
        iso(now),
        iso(now),
        ...args,
        ...args,
        JSON.stringify(p.tools),
        p.period,
        p.repeat,
        p.time,
        p.weekday,
      )
      .run();
    if (insert.meta.changes !== 1)
      return error(
        409,
        "Bu görev zaten kayıtlı veya 40 görev sınırına ulaşıldı.",
      );
    if (p.repeat === "once")
      await run(db, { id, data, main_company_slug: slug }, now);
    return ok({ id });
  }
  if (typeof body.id !== "string" || typeof body.revision !== "string")
    return conflict();
  const row = await db
    .prepare(
      "SELECT id,main_company_slug,data FROM json_store WHERE " +
        where +
        " AND id=?",
    )
    .bind(...args, body.id)
    .first<RecordRow>();
  if (!row || read(row).revision !== body.revision) return conflict();
  const w = read(row);
  if (body.op === "remove") {
    const r = await db
      .prepare("DELETE FROM json_store WHERE " + where + " AND id=? AND data=?")
      .bind(...args, row.id, row.data)
      .run();
    return r.meta.changes === 1 ? ok({}) : conflict();
  }
  if (!permitted(w)) return error(403, "Rapor yetkisi yok.");
  if (body.op === "run") return (await run(db, row, now)) ? ok({}) : conflict();
  if (body.op === "seen" && w.status !== "running") w.unread = false;
  else if (body.op === "pause" && w.status === "ready") w.status = "paused";
  else if (body.op === "resume" && w.status === "paused") {
    w.status = "ready";
    w.due = nextDue(w, now);
    w.attempts = 0;
  } else return conflict();
  return (await change(db, row, w)) ? ok({}) : conflict();
}

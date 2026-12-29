import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  reportPolicy,
  handleWork,
  parseWork,
  nextDue,
  tickWork,
  validatePlan,
} from "./ai-work.ts";
import { budget, saveBudget } from "./ai-work-budget.ts";
import { isPrivateAiConversationScope } from "./ai-conversation-ownership.ts";
import {
  proposeAccountingAction,
  confirmAccountingAction,
  cancelAccountingAction,
  parseAccountingAmount,
  detectAccountingActionKind,
  parseAccountingDate,
} from "./accounting-ai-write.ts";

const now = Date.parse("2026-12-25T05:59Z");
const plan = parseWork(
  "Her sabah 09:00 gelen irsaliyeleri ve üretimi kontrol et",
)!;
const user = { id: "u", role: "SUPER_ADMIN" };
function fixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`
 CREATE TABLE json_store(id TEXT PRIMARY KEY,scope,main_company_slug,file_name,data,created_at,updated_at);
 CREATE TABLE auth_users(id,username,role,is_active);
 INSERT INTO auth_users VALUES ('u','tester','SUPER_ADMIN',1),('v','reader','VIEWER',1);
 CREATE TABLE main_companies(slug,is_active);
 INSERT INTO main_companies VALUES('a',1),('b',1);
 CREATE TABLE auth_user_security(user_id,role_override,main_company_slug);
 INSERT INTO auth_user_security VALUES ('u',null,'a'),('v',null,'a');
 CREATE TABLE auth_user_module_permissions(user_id,module_key,can_view);
 INSERT INTO auth_user_module_permissions VALUES ('v','ASISTAN',1),('v','MUHASEBE',1);
 CREATE TABLE accounting_documents(id,main_company_slug,issue_date,document_type,direction,record_scope,deleted_at,xml_file_asset_id,pdf_file_asset_id);
 INSERT INTO accounting_documents VALUES ('1','a','2026-12-25','DESPATCH','INCOMING',null,null,'file',null),
 ('2','b','2026-12-25','DESPATCH','INCOMING',null,null,'file',null),
 ('3','a','2026-12-24','DESPATCH','INCOMING',null,null,'file',null),
 ('4','a','2026-12-25','DESPATCH','OUTGOING',null,null,null,null),
 ('5','a','2026-12-25','DESPATCH','OUTGOING',null,null,null,null),
 ('6','a','2026-12-25','INVOICE','OUTGOING',null,null,null,null);
 CREATE TABLE accounting_document_relations(main_company_slug,document_id,related_document_id,relation_type);
 INSERT INTO accounting_document_relations VALUES ('a','6','5','INVOICE_OF');
 CREATE TABLE companies(id,main_company_slug,name,normalized_name,current_balance,is_active,deleted_at,updated_at);
 INSERT INTO companies VALUES ('c','a','ABC','ABC',20,1,null,null);
 CREATE TABLE current_account_movements(id PRIMARY KEY,company_id,main_company_slug,amount,movement_date,balance_after);
 CREATE TABLE production_records(main_company_slug,production_date,total_quantity,print_defect,fabric_defect,raw);
 INSERT INTO production_records VALUES ('a','2026-12-25',400,3,4,'{}'),('a','2026-12-25',60,1,1,'{"deletedAt":"1"}');
 CREATE TABLE model_records(main_company_slug,image_url,deleted_at);
 CREATE TABLE hr_daily_attendance(employee_id,work_date);
 CREATE TABLE hr_daily_employees(id,main_company_id);
 CREATE TABLE ik_pdks_work_groups(main_company_id,active);
 CREATE TABLE company_billing_ledger(main_company_slug,movement_type,total_tokens,created_at);
 `);
  const db: any = {
    prepare(q: string) {
      const bind = (...args: any[]) => ({
        bind,
        first: async () => sql.prepare(q).get(...args) ?? null,
        all: async () => ({ results: sql.prepare(q).all(...args) }),
        exec: () => ({
          meta: { changes: sql.prepare(q).run(...args).changes },
        }),
        run: async () => bind(...args).exec(),
      });
      return bind();
    },
    async batch(statements: any[]) {
      sql.exec("BEGIN");
      try {
        const result = statements.map((s) => s.exec());
        sql.exec("COMMIT");
        return result;
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  };
  const call = async (op: string, data: any = {}, actor = "u", slug = "a") =>
    handleWork(db, slug, actor, { op, ...data }, now);
  const list = async (actor = "u", slug = "a") =>
    (await call("list", {}, actor, slug)).body.items;
  return { db, sql, call, list, c: { env: { DB: db } } as any };
}
test("TR scheduling, schema allowlist and private scopes", () => {
  assert.deepEqual(plan.tools, ["documents", "production"]);
  assert.equal(plan.repeat, "daily");
  assert.equal(nextDue(plan, now), now + 60000);
  assert.equal(
    new Date(
      nextDue(parseWork("Hafta içi saat 9 üretim")!, now + 60000),
    ).toISOString(),
    "2026-12-28T06:00:00.000Z",
  );
  assert.equal(
    new Date(nextDue(parseWork("Her pazar akşam 8 cari")!, now)).toISOString(),
    "2026-12-27T17:00:00.000Z",
  );
  assert.equal(parseWork("Her gün 28:99 cari"), null);
  assert.equal(validatePlan({ ...plan, tools: ["constructor"] }), null);
  for (const s of [
    "KYERP_PRIVATE_WORK_V1",
    "KYERP_AI_ACTION",
    "KYERP_AI_BUDGET_V1",
    "KYERP_CHAT_ACCESS",
  ])
    assert.ok(isPrivateAiConversationScope(s));
});
test("eight read-only tools, date and company filter, reversed invoice link", async () => {
  const { call, list } = fixture();
  const tools = (await call("list")).body.catalog.map((t) => t.key);
  const r = (await call("preview", { plan: { ...plan, tools } })).body.results;
  assert.equal(r.length, 8);
  assert.ok(r.every((x) => !x.failed));
  assert.match(
    r[0].summary,
    /1 gelen irsaliye.*XML bağı eksik 0, PDF bağı eksik 1/,
  );
  assert.match(r[1].summary, /1 giden/);
  assert.match(r[3].summary, /Brüt 400.*7/);
  assert.deepEqual(await list(), []);
});
test("owner and tenant fences, duplicate plans, lease, stale revision and resume", async () => {
  const { db, call, list } = fixture();
  assert.equal((await call("save", { plan })).status, 200);
  assert.equal(
    (
      await call("save", {
        plan: { ...plan, tools: [...plan.tools].reverse() },
      })
    ).status,
    409,
  );
  const [w] = await list();
  assert.deepEqual(await list("v"), []);
  assert.deepEqual(await list("u", "b"), []);
  const ref = { id: w.id, revision: w.revision };
  assert.equal((await call("remove", ref, "v")).status, 409);
  assert.equal((await call("remove", ref, "u", "b")).status, 409);
  await Promise.all([tickWork(db, now + 60000), tickWork(db, now + 60000)]);
  const [ran] = await list();
  assert.equal(ran.history.length, 1);
  assert.equal(ran.unread, true);
  assert.equal((await call("pause", ref)).status, 409);
  assert.equal((await call("seen", ran)).status, 200);
  await call("pause", (await list())[0]);
  await tickWork(db, now + 90000000);
  assert.equal((await list())[0].history.length, 1);
  await call("resume", (await list())[0]);
  assert.equal((await list())[0].status, "ready");
  await call("remove", (await list())[0]);
  assert.deepEqual(await list(), []);
});
test("rechecks permissions and redacts revoked results", async () => {
  const { db, sql, call, list } = fixture();
  const p = { plan: { ...plan, tools: ["documents"] } };
  assert.equal((await call("save", { plan }, "v")).status, 403);
  assert.equal((await call("preview", p, "v", "b")).status, 403);
  await call("save", p, "v");
  await tickWork(db, now + 60000);
  assert.equal((await list("v"))[0].history.length, 1);
  sql.exec(
    "UPDATE auth_user_module_permissions SET can_view=0 WHERE module_key='MUHASEBE'",
  );
  assert.deepEqual((await list("v"))[0].history, []);
  await tickWork(db, now + 90000000);
  sql.exec("UPDATE auth_user_module_permissions SET can_view=1");
  assert.equal((await list("v"))[0].status, "paused");
  sql.exec(
    "INSERT INTO json_store VALUES('guard','KYERP_CHAT_ACCESS','a','v','{\"enabled\":false}',null,null)",
  );
  assert.equal((await call("preview", p, "v")).status, 403);
});
test("query failure remains visible and retries stop", async () => {
  const { db, sql, call, list } = fixture();
  sql.exec("DROP TABLE production_records");
  await call("save", { plan: { ...plan, repeat: "once" } });
  for (const n of [5, 15, 30]) await tickWork(db, now + n * 60000);
  const [w] = await list();
  assert.equal(w.status, "failed");
  assert.equal(w.history.length, 3);
  assert.ok(w.history[0].results[1].failed);
});
test("company threshold checked at Istanbul month boundary", async () => {
  const { db, sql } = fixture();
  sql.exec(
    "INSERT INTO company_billing_ledger VALUES ('a','AI_USAGE',20,'2026-11-30T21:00:00.000Z'),('a','AI_USAGE',8,'2026-11-30T20:59:59.000Z'),('b','AI_USAGE',100,'2026-12-02T00:00:00.000Z')",
  );
  await saveBudget(db, "a", "u", 20);
  assert.deepEqual(await budget(db, "a", now), {
    used: 20,
    limit: 20,
    blocked: true,
    month: "2026-12",
  });
  assert.equal((await budget(db, "b", now)).blocked, false);
  await assert.rejects(saveBudget(db, "a", "u", -1));
});
test("financial commands reject questions, dates, ambiguous money and invalid days", () => {
  for (const m of [
    "ABC ödeme 11.09.2026",
    "12 TL 3 TL",
    "-12 TL",
    "1.234,555 TL",
    "50 dolar",
    "3000",
  ])
    assert.equal(parseAccountingAmount(m), 0, m);
  assert.equal(parseAccountingAmount("11.09.2026 ABC 12.50 TL"), 12.5);
  for (const m of [
    "Ödeme yaptık mı",
    "ödeme girme",
    "borç alacak ekle",
    "ödeme gir?",
  ])
    assert.equal(detectAccountingActionKind(m), "");
  assert.equal(parseAccountingDate("31.02.2026"), "");
  assert.equal(
    parseAccountingDate("dün", new Date("2026-12-25T22:00Z")),
    "2026-12-25",
  );
});
test("double confirmation and stale recovery never rewind the balance", async () => {
  const { c, sql } = fixture();
  const a = await proposeAccountingAction(
    c,
    "a",
    user,
    "ABC 12,50 TL ödeme gir",
  );
  const confirm = () => confirmAccountingAction(c, "a", user, a.id);
  assert.equal(
    (await confirmAccountingAction(c, "a", { ...user, id: "other" }, a.id))
      .status,
    403,
  );
  const out = await Promise.all([confirm(), confirm()]);
  assert.ok(out.some((r) => r.ok));
  assert.equal(
    sql.prepare("SELECT count(*) n FROM current_account_movements").get().n,
    1,
  );
  assert.equal(
    sql.prepare("SELECT current_balance n FROM companies").get().n,
    32.5,
  );
  sql.exec("UPDATE companies SET current_balance=99");
  assert.equal((await confirm()).idempotent, true);
  assert.equal((await cancelAccountingAction(c, "a", user, a.id)).status, 409);
  sql.exec("UPDATE json_store SET data=json_set(data,'$.status','PENDING')");
  assert.equal((await confirm()).status, 409);
  assert.equal(
    sql.prepare("SELECT current_balance n FROM companies").get().n,
    99,
  );
});
test("failure rolls back receipt and movement, cancellation wins", async () => {
  const { sql, c } = fixture();
  const a = await proposeAccountingAction(
    c,
    "a",
    user,
    "ABC 100 TL tahsilat gir",
  );
  sql.exec(
    "CREATE TRIGGER fail BEFORE UPDATE ON companies BEGIN SELECT RAISE(ABORT,'test rollback'); END;",
  );
  await assert.rejects(confirmAccountingAction(c, "a", user, a.id));
  assert.equal(
    sql.prepare("SELECT count(*) n FROM current_account_movements").get().n,
    0,
  );
  assert.equal((await cancelAccountingAction(c, "a", user, a.id)).ok, true);
  assert.equal((await confirmAccountingAction(c, "a", user, a.id)).status, 409);
});
test("a company may opt out of tools without changing another company or accepting stale updates", async () => {
  const { db, call } = fixture();
  const save = { enabled: ["production"], revision: "" };
  assert.ok(await reportPolicy(db, "a", "u", save));
  assert.equal(await reportPolicy(db, "a", "u", save), null);
  assert.equal((await call("preview", { plan })).status, 403);
  assert.equal((await call("preview", { plan }, "u", "b")).status, 200);
  assert.deepEqual(
    (await call("list")).body.catalog.map((t) => t.key),
    ["production"],
  );
});
test("15 tenants with concurrent due times get one turn each before a second task", async () => {
  const { db, sql, call, list } = fixture();
  const tenants = Array.from({ length: 15 }, (_, i) => "firm-" + i);
  for (const slug of tenants) {
    sql.prepare("INSERT INTO main_companies VALUES (?,1)").run(slug);
    assert.equal((await call("save", { plan }, "u", slug)).status, 200);
  }
  for (let i = 0; i < 5; i++) await tickWork(db, now + 60000 + i * 300000);
  for (const slug of tenants) {
    const [w] = await list("u", slug);
    assert.equal(w.history.length, 1);
    assert.match(w.history[0].results[0].summary, /0 gelen irsaliye/);
  }
});
test("an approved expense is inserted just once and never touches the current balance", async () => {
  const { sql, c } = fixture();
  const a = await proposeAccountingAction(
    c,
    "a",
    user,
    "250 TL kargo gider ekle",
  );
  assert.equal(a.type, "MANUAL_EXPENSE");
  const once = () => confirmAccountingAction(c, "a", user, a.id);
  assert.equal((await once()).ok, true);
  assert.equal((await once()).idempotent, true);
  assert.equal(
    sql
      .prepare(
        "SELECT count(*) n FROM json_store WHERE scope='MUHASEBE_MANUAL_EXPENSE'",
      )
      .get().n,
    1,
  );
  assert.equal(
    sql.prepare("SELECT current_balance n FROM companies").get().n,
    20,
  );
});

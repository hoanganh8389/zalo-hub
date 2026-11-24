/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.108 S108-B3 / T108-31 / T108-33 — số đo thành tích theo domain (brain-standing@1):
//   • luật đếm cap20_customer_only@1 chạy CÙNG fixture s108/standing-rules.cases.json với phía PHP của site (T108-33);
//   • đo trên DB thật (SQLite): chỉ khách, trần 20 / khách / ngày, chủ số không cộng, tool tách riêng, số chạy 7 ngày, nhóm, chuỗi ngày, cô lập giữa tenant;
//   • thân gửi Hub khớp fixture, bỏ tenant 0 / tenant không có số, kết quả các trạng thái HTTP, nhịp ngày chỉ gửi một lần.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { s108Dir } from "../../../contracts/checksum.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { StandingPushResult, TenantStanding } from "./brain-standing.js";

// brain-standing.ts imports config/env.ts: the env MUST point at a throwaway data dir BEFORE it is imported, otherwise the DB test below writes into the developer's real
// data/zalo-agent.db (this happened once — see the cleanup note in 40-MASTER-CHECKLIST). Hence setupTestEnv() first, then a dynamic import.
const dataDir = setupTestEnv();
const {
  addDays, buildStandingBody, cappedTurns, computeStanding, pushStanding, resetStandingTickState, standingTick, standingUrl, streakDays,
  STANDING_CONTRACT, STANDING_RULES,
} = await import("./brain-standing.js");
const db = await import("../../db/index.js");
after(async () => {
  await db.closeDatabase();
  cleanupTestEnv(dataDir);
});

type Cases = {
  cap: number;
  cases: Array<{ name: string; groups: Array<{ contact: string; day: string; turns: number }>; expect: { turns: number; customers: number } }>;
  streak_cases: Array<{ name: string; today: string; days: string[]; expect: number }>;
};
const load = (name: string) => JSON.parse(readFileSync(path.join(s108Dir(), name), "utf8")) as Record<string, unknown>;
const cases = load("standing-rules.cases.json") as unknown as Cases;
// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL2 (C-BM4) — thân gửi Hub giờ là brain-standing@2 ⇒ so với fixture v2 (v1 đóng băng, vẫn được s108-fixtures.test kiểm)
const fixture = load("brain-standing.v2.json") as unknown as { body: { contract: string; cell_id: string; day: string; tenants: TenantStanding[] } };

describe("luật đếm cap20_customer_only@1 (fixture dùng chung với PHP của site)", () => {
  for (const c of cases.cases) {
    it(c.name, () => {
      assert.deepEqual(cappedTurns(c.groups, cases.cap), c.expect);
    });
  }
  for (const c of cases.streak_cases) {
    it(`chuỗi ngày: ${c.name}`, () => {
      assert.equal(streakDays(c.days, c.today), c.expect);
    });
  }
  it("trần mặc định là 20 và addDays qua cuối tháng/năm", () => {
    assert.equal(cases.cap, 20);
    assert.equal(cappedTurns([{ contact: "x", day: "d", turns: 99 }]).turns, 20);
    assert.equal(addDays("2026-10-31", 1), "2026-11-01");
    assert.equal(addDays("2026-01-01", -1), "2025-12-31");
  });
});

describe("buildStandingBody", () => {
  const t = (o: Partial<TenantStanding> = {}): TenantStanding => ({ ...fixture.body.tenants[0], ...o });
  it("đúng thân của fixture s108/brain-standing.v2.json", () => {
    const b = buildStandingBody([t()], "2026-10-28", "zh-hn-1");
    assert.deepEqual(b, fixture.body);
    assert.equal(b?.contract, STANDING_CONTRACT);
    assert.equal(b?.tenants[0].metric_rules, STANDING_RULES);
  });
  it("bỏ tenant 0 (không có Hub client) và tenant không có số; không còn gì ⇒ null", () => {
    const b = buildStandingBody([t({ tenant_id: 0, key_id: 0 }), t({ tenant_id: 7, key_id: 7, numbers_total: 0 }), t({ tenant_id: 9, key_id: 9 })], "2026-10-13");
    assert.deepEqual(b?.tenants.map((x) => x.tenant_id), [9]);
    assert.equal(buildStandingBody([t({ tenant_id: 0 })], "2026-10-13"), null);
    assert.equal(buildStandingBody([], "2026-10-13"), null);
  });
  it("thân không chứa số điện thoại, contact, nội dung hay tiền", () => {
    const text = JSON.stringify(buildStandingBody([t()], "2026-10-13"));
    assert.doesNotMatch(text, /contact_ref|phone|zalo_uid|message|text|usd|vnd|revenue|price|cost/i);
    assert.doesNotMatch(text, /\b0[35789]\d{8}\b/);
  });
});

describe("computeStanding trên DB tạm của test", () => {
  const NOW = new Date("2026-10-13T05:40:00.000Z");
  const seqByTenant = new Map<number, number>();
  const accSeq = new Map<string, number>();
  let ref = 0;

  async function row(o: { tenant: number; account: string; at: string; role: string; contact: string; turn: string; kind?: string; thread?: string; tool?: string; error?: number }): Promise<void> {
    const seq = (seqByTenant.get(o.tenant) ?? 0) + 1;
    seqByTenant.set(o.tenant, seq);
    const ak = `${o.tenant}:${o.account}`;
    const aseq = (accSeq.get(ak) ?? 0) + 1;
    accSeq.set(ak, aseq);
    await db.getDb().run(
      `INSERT INTO token_ledger (tenant_id, seq, account_id, account_seq, entry_kind, ref_request_id, occurred_at, platform, channel_ref, thread_id, turn_id, actor_role, contact_ref, surface, provider, model, tool, is_error, cost_source, prev_hash, row_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'zalo_personal', ?, ?, ?, ?, ?, 'test', 'p', 'm', ?, ?, 'none', 'h0', 'h1')`,
      [o.tenant, seq, o.account, aseq, o.kind ?? "llm", `r${++ref}`, o.at, o.account, o.thread ?? "t-1", o.turn, o.role, o.contact, o.tool ?? null, o.error ?? 0],
    );
  }
  /** `n` lượt khác nhau của một khách, mỗi lượt hai bước LLM (số hàng sổ = 2n, số lượt = n) */
  async function turns(tenant: number, account: string, day: string, contact: string, n: number, o: { role?: string; thread?: string } = {}): Promise<void> {
    for (let i = 1; i <= n; i++) {
      for (const step of [1, 2]) await row({ tenant, account, at: `${day}T0${step}:00:00.000Z`, role: o.role ?? "customer", contact, turn: `${day}-${contact}-${o.thread ?? "t-1"}-${i}`, thread: o.thread });
    }
  }

  before(async () => {
    const accounts = await import("../../config/account-store.js");
    const threads = await import("../../conversation/thread-store.js");
    for (const [id, tenant] of [["a1", 42], ["a2", 42], ["a3", 42], ["b1", 43], ["z0", 0]] as Array<[string, number]>) await accounts.createAccount({ id, label: id, tenantId: tenant });
    await threads.recordThreadActivity({ accountId: "a2", threadId: "g1", threadType: 1, displayName: "Nhóm 1", lastSenderName: "x" });
    await threads.recordThreadActivity({ accountId: "a2", threadId: "g2", threadType: 1, displayName: "Nhóm 2", lastSenderName: "x" });
    await threads.recordThreadActivity({ accountId: "a2", threadId: "u1", threadType: 0, displayName: "Khách", lastSenderName: "x" });

    // tenant 42, số a1: c1 spam 30 lượt ngày 12 + 5 lượt ngày 13, c2 3 lượt ngày 13, CHỦ SỐ chat 50 lượt ngày 13, một lượt cũ ngoài 30 ngày
    await turns(42, "a1", "2026-10-12", "c1", 30);
    await turns(42, "a1", "2026-10-13", "c1", 5);
    await turns(42, "a1", "2026-10-13", "c2", 3);
    await turns(42, "a1", "2026-10-13", "owner-uid", 50, { role: "owner" });
    await turns(42, "a1", "2026-08-01", "c-old", 1);
    // tenant 42, số a2: c3 hai nhóm + một chat riêng cùng ngày 11 (cùng khách, cùng ngày ⇒ gộp 4 lượt)
    await turns(42, "a2", "2026-10-11", "c3", 2, { thread: "g1" });
    await turns(42, "a2", "2026-10-11", "c3", 1, { thread: "g2" });
    await turns(42, "a2", "2026-10-11", "c3", 1, { thread: "u1" });
    // tool: 3 thành công + 1 lỗi + 1 ngoài 30 ngày
    for (let i = 0; i < 3; i++) await row({ tenant: 42, account: "a1", at: "2026-10-12T03:00:00.000Z", role: "customer", contact: "c1", turn: `tool-${i}`, kind: "tool", tool: "web_search" });
    await row({ tenant: 42, account: "a1", at: "2026-10-12T03:00:00.000Z", role: "customer", contact: "c1", turn: "tool-err", kind: "tool", tool: "web_search", error: 1 });
    await row({ tenant: 42, account: "a1", at: "2026-08-01T03:00:00.000Z", role: "customer", contact: "c1", turn: "tool-old", kind: "tool", tool: "web_search" });
    // tenant 43: không được lẫn vào tenant 42
    await turns(43, "b1", "2026-10-13", "c9", 7);
  });
  it("DATA_DIR của test là thư mục tạm, không phải ./data của máy dev, và DB bắt đầu rỗng", async () => {
    const { dataDir: used } = await import("../../config/env.js");
    assert.equal(used, dataDir);
    assert.equal((await db.getDb().all("SELECT id FROM accounts WHERE id IN ('a1','a2','a3','b1','z0')")).length, 5, "chỉ 5 tài khoản test vừa tạo");
    assert.equal((await db.getDb().all("SELECT id FROM accounts")).length, 5, "không có tài khoản nào khác (không phải DB dev)");
  });

  it("tenant 42: chỉ khách, trần 20/khách/ngày, chủ số không cộng, nhóm, số chạy 7 ngày, tool thành công, chuỗi ngày", async () => {
    const all = await computeStanding(NOW);
    const t = all.find((x) => x.tenant_id === 42)!;
    assert.equal(t.numbers_total, 3, "a1, a2, a3 — kể cả số a3 chưa có khách");
    assert.equal(t.numbers_active_7d, 2, "a3 không có khách nào ⇒ không phải số chạy; chủ số chat không làm a1 thành 'chạy' (a1 có khách thật)");
    // c1: min(20,30)=20 ngày 12 + 5 ngày 13 = 25 · c2: 3 · c3: 4 (một ngày, gộp mọi cuộc trò chuyện) · c-old: ngoài 30 ngày
    assert.equal(t.customer_turns_30d, 25 + 3 + 4);
    assert.equal(t.customers_30d, 3, "c1, c2, c3 — chủ số và khách cũ ngoài 30 ngày không tính");
    assert.equal(t.groups_active_30d, 2, "g1 và g2 của a2; chat riêng u1 không phải nhóm");
    assert.equal(t.tool_calls_ok_30d, 3, "tool lỗi và tool ngoài 30 ngày không tính");
    assert.equal(t.active_streak_days, 3, "ngày 11, 12, 13 liền nhau (ngày 10 không có)");
    assert.equal(t.first_active_day, "2026-08-01", "ngày đầu tiên có khách trong sổ, kể cả ngoài cửa sổ 30 ngày");
    assert.equal(t.metric_rules, STANDING_RULES);
    assert.equal(t.key_id, 42);
  });

  it("tenant 43 cô lập; tenant 0 có trong số đo nhưng bị bỏ khi dựng thân gửi", async () => {
    const all = await computeStanding(NOW);
    const t43 = all.find((x) => x.tenant_id === 43)!;
    assert.equal(t43.customer_turns_30d, 7);
    assert.equal(t43.customers_30d, 1);
    assert.equal(t43.groups_active_30d, 0);
    assert.equal(t43.numbers_total, 1);
    const z = all.find((x) => x.tenant_id === 0)!;
    assert.equal(z.customer_turns_30d, 0);
    const sent = buildStandingBody(all, "2026-10-13")?.tenants.map((x) => x.tenant_id) ?? [];
    assert.ok(sent.includes(42) && sent.includes(43), "hai tenant có số đều được gửi");
    assert.ok(!sent.includes(0), "tenant 0 (không Hub client) không bao giờ được gửi");
  });

  it("chạy lại cho cùng thời điểm ⇒ cùng kết quả (không phụ thuộc thứ tự, không đổi sổ)", async () => {
    const a = await computeStanding(NOW);
    const b = await computeStanding(NOW);
    assert.deepEqual(a, b);
  });

  it("hôm qua và hôm nay đều không có khách ⇒ chuỗi 0; ngày xa tương lai không có số chạy", async () => {
    const later = await computeStanding(new Date("2026-10-20T05:40:00.000Z"));
    const t = later.find((x) => x.tenant_id === 42)!;
    assert.equal(t.active_streak_days, 0);
    assert.equal(t.numbers_active_7d, 0, "7 ngày gần nhất không có khách nào");
  });
});

describe("pushStanding / standingTick", () => {
  const mk = (status: number, calls: Array<{ url: string; init: RequestInit }>): typeof fetch =>
    (async (url: string | URL | Request, init?: RequestInit) => { calls.push({ url: String(url), init: init ?? {} }); return new Response("{}", { status }); }) as typeof fetch;
  const NOW = new Date("2026-10-13T05:40:00.000Z");
  const tenants = fixture.body.tenants;
  const base = { baseUrl: "https://hub.test/wp-json/bizcity/v1", cellSecret: "s3cret", now: () => NOW, tenants };
  it("POST đúng URL, Bearer cell secret, thân đúng hợp đồng", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    assert.equal(await pushStanding({ ...base, fetch: mk(200, calls) }), "sent");
    assert.equal(calls[0].url, "https://hub.test/wp-json/bizcity/v1/zalo-hub/brain-standing");
    assert.equal(standingUrl("https://hub.test/wp-json/bizcity/v1/"), calls[0].url);
    assert.equal((calls[0].init.headers as Record<string, string>).authorization, "Bearer s3cret");
    const body = JSON.parse(String(calls[0].init.body));
    assert.equal(body.contract, STANDING_CONTRACT);
    assert.equal(body.tenants.length, 1);
    assert.match(body.day, /^\d{4}-\d{2}-\d{2}$/);
  });
  it("không có CELL_SECRET ⇒ no_hub; không còn gì để gửi ⇒ nothing — đều KHÔNG gọi mạng", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    assert.equal(await pushStanding({ ...base, cellSecret: "", fetch: mk(200, calls) }), "no_hub");
    assert.equal(await pushStanding({ ...base, tenants: [], fetch: mk(200, calls) }), "nothing");
    assert.equal(calls.length, 0);
  });
  it("404 / 5xx / lỗi mạng ⇒ failed (không ném); 400/401 ⇒ rejected", async () => {
    assert.equal(await pushStanding({ ...base, fetch: mk(404, []) }), "failed");
    assert.equal(await pushStanding({ ...base, fetch: mk(500, []) }), "failed");
    assert.equal(await pushStanding({ ...base, fetch: mk(400, []) }), "rejected");
    assert.equal(await pushStanding({ ...base, fetch: mk(401, []) }), "rejected");
    assert.equal(await pushStanding({ ...base, fetch: (async () => { throw new Error("ECONNRESET"); }) as typeof fetch }), "failed");
  });

  it("nhịp ngày: trước 01:00 giờ bot ⇒ bỏ qua; sau đó gửi MỘT lần; thất bại thì nhịp sau thử lại; qua ngày mới gửi lại", async () => {
    resetStandingTickState();
    const results: StandingPushResult[] = [];
    const push = async (): Promise<StandingPushResult> => results.shift() ?? "sent";
    const tz = (await import("../../config/runtime-tuning-settings.js")).botTimeZone();
    // dựng giờ theo múi giờ bot: 00:30 và 08:00 cùng một ngày
    const localDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d);
    const localHour = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: tz }).format(d)) % 24;
    const target = localDay(NOW);
    const at = (h: number): Date => {
      for (let i = 0; i < 96; i++) {
        const cand = new Date(Date.UTC(2026, 9, 12, 12, 0) + i * 30 * 60_000);
        if (localDay(cand) === target && localHour(cand) === h) return cand;
      }
      throw new Error("no such local hour");
    };
    assert.equal(await standingTick(at(0), push), "skipped", "00:xx chưa tới giờ");
    results.push("failed");
    assert.equal(await standingTick(at(2), push), "failed", "lần đầu trong ngày: thử gửi, Hub chưa nhận");
    assert.equal(await standingTick(at(3), push), "sent", "nhịp sau thử lại và được");
    assert.equal(await standingTick(at(4), push), "skipped", "đã gửi hôm nay thì không gửi nữa");
    const next = new Date(at(4).getTime() + 86_400_000);
    assert.equal(await standingTick(next, push), "sent", "ngày mới gửi lại");
  });
});

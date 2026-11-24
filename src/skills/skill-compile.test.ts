/**
 * PHASE-0.101 S102-B9/B10/B2 — dịch lời dặn ⇒ `skill_plans` (model giả), hàng chờ chống trùng, trần ngày, route /wp/skills/{understand,plan}
 * qua tenant thật của wp-surface, và K1 của lượt (`skillForTurn`: kế hoạch cũ ⇒ không ghim, báo cần dịch lại).
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B9 — test.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { Hono } from "hono";
import { MockLanguageModelV4 } from "ai/test";
import { thanhKetQuaStream, type KetQuaGenerate } from "../agent/streaming-model-test-helper.js";
import type { WpEnv } from "../wp-surface/middleware.js";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-surface/wp-test-harness.js";

const KEY = 321;
const OTHER = 654;
const USAGE = { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 50, text: 50, reasoning: 0 } };
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }], finishReason: "stop" as const, usage: USAGE, warnings: [] });
const BODY = `# Nghiên cứu dinh dưỡng

Nếu tôi nhờ tìm nghiên cứu về dinh dưỡng, thì hãy:
1. Tìm ở who.int và viendinhduong.vn trong 5 năm gần đây.
2. Mở từng bài, ghi tiêu đề, năm, kết luận, link.
3. Trả file Excel, các cột: STT, Tiêu đề, Năm, Kết luận, Link.

Đừng lấy blog bán hàng.`;
const REPLY = JSON.stringify({ triggers: ["tìm nghiên cứu về dinh dưỡng", "bằng chứng khoa học về ăn uống"], steps: [{ say: "tìm bài", tool: "web_search" }, { say: "mở bài", tool: "web_fetch" }, { say: "tạo file", tool: "create_excel_file" }] });
const CATALOG = ["web_search", "web_fetch", "create_excel_file", "skills.get"];

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let accountId: string;
let compile: typeof import("./skill-compile.js");
let store: typeof import("./skill-plan-store.js");
let turn: typeof import("./skill-turn.js");
let plan: typeof import("./skill-plan.js");

function mockModel(reply: string | (() => never)) {
  let calls = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => {
      calls++;
      if (typeof reply === "function") reply();
      return thanhKetQuaStream(text(reply as string) as unknown as KetQuaGenerate);
    },
  });
  return { model, calls: () => calls };
}

const input = (over: Partial<import("./skill-compile.js").SkillCompileInput> = {}) => ({ tenantId: KEY, accountId, name: "nghien-cuu-dinh-duong", version: 1, description: "Dùng khi tôi nhờ tìm nghiên cứu dinh dưỡng.", body: BODY, catalog: CATALOG, ...over });

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  accountId = await createTenantAccount(app, KEY, "Số skill", "1733333333333");
  await createTenantAccount(app, OTHER, "Số khác", "1744444444444");
  compile = await import("./skill-compile.js");
  store = await import("./skill-plan-store.js");
  turn = await import("./skill-turn.js");
  plan = await import("./skill-plan.js");
});
after(async () => {
  compile.setSkillCompileDefaultsForTest({});
  await ctx.close();
});
beforeEach(async () => {
  compile.resetSkillCompileState();
  const db = await import("../db/index.js");
  await db.getDb().run("DELETE FROM skill_plans", []);
});

describe("compileSkillNow (S102-B9)", () => {
  it("model trả JSON đúng ⇒ ready, by=model, lưu kế hoạch ≤ 4 KB, usage purpose skill_compile", async () => {
    const m = mockModel(REPLY);
    const usage: string[] = [];
    const st = await compile.compileSkillNow(input(), { model: () => m.model, slot: async () => null, recordUsage: async (u) => void usage.push(u.purpose) });
    assert.equal(st, "ready");
    const row = (await store.getSkillPlan(KEY, "nghien-cuu-dinh-duong"))!;
    assert.equal(row.status, "ready");
    assert.equal(row.plan?.by, "model");
    assert.deepEqual(row.plan?.sources, ["who.int", "viendinhduong.vn"]);
    assert.equal(row.plan?.output.kind, "xlsx");
    assert.ok(row.plan!.triggers.includes("bằng chứng khoa học về ăn uống"));
    assert.equal(row.bodyHash, plan.skillBodyHash(BODY));
    assert.ok(Buffer.byteLength(JSON.stringify(row.plan), "utf8") <= plan.SKILL_PLAN_MAX_BYTES);
    assert.deepEqual(usage, ["skill_compile"]);
    assert.equal(m.calls(), 1);
  });

  it("model trả rác ⇒ rules_only (vẫn có kế hoạch luật cứng), mã model_reply_invalid", async () => {
    const st = await compile.compileSkillNow(input(), { model: () => mockModel("xin lỗi tôi không hiểu").model, slot: async () => null, recordUsage: async () => {} });
    assert.equal(st, "rules_only");
    const row = (await store.getSkillPlan(KEY, "nghien-cuu-dinh-duong"))!;
    assert.equal(row.errorCode, "model_reply_invalid");
    assert.equal(row.plan?.by, "rules");
    assert.equal(row.plan?.output.kind, "xlsx");
  });

  it("model ném lỗi ⇒ rules_only model_error, không ném ra ngoài", async () => {
    const st = await compile.compileSkillNow(input(), { model: () => mockModel(() => { throw new Error("boom"); }).model, slot: async () => null, recordUsage: async () => {} });
    assert.equal(st, "rules_only");
    assert.equal((await store.getSkillPlan(KEY, "nghien-cuu-dinh-duong"))!.errorCode, "model_error");
  });

  it("hết 30 lần/ngày/tenant ⇒ không gọi model, rules_only compile_day_cap; tenant khác không bị ảnh hưởng", async () => {
    const m = mockModel(REPLY);
    const deps = { model: () => m.model, slot: async () => null, recordUsage: async () => {} };
    for (let i = 0; i < compile.SKILL_COMPILE_PER_DAY; i++) await compile.compileSkillNow(input({ name: `s-${i}` }), deps);
    assert.equal(m.calls(), compile.SKILL_COMPILE_PER_DAY);
    assert.equal(await compile.compileSkillNow(input({ name: "s-over" }), deps), "rules_only");
    assert.equal(m.calls(), compile.SKILL_COMPILE_PER_DAY, "không thêm lời gọi model");
    assert.equal((await store.getSkillPlan(KEY, "s-over"))!.errorCode, "compile_day_cap");
    assert.equal(compile.skillCompileBudgetLeft(OTHER), compile.SKILL_COMPILE_PER_DAY);
  });

  it("requestSkillCompile: cùng thân đã dịch ⇒ ready, không gọi model; thân đổi ⇒ queued rồi dịch", async () => {
    const m = mockModel(REPLY);
    const deps = { model: () => m.model, slot: async () => null, recordUsage: async () => {} };
    assert.equal((await compile.requestSkillCompile(input(), deps)).status, "queued");
    await waitFor(async () => (await store.getSkillPlan(KEY, "nghien-cuu-dinh-duong"))?.status === "ready");
    assert.equal((await compile.requestSkillCompile(input(), deps)).status, "ready");
    assert.equal(m.calls(), 1);
    assert.equal((await compile.requestSkillCompile(input({ body: `${BODY}\nThêm: chỉ tiếng Việt.` }), deps)).status, "queued");
    await waitFor(async () => m.calls() === 2);
  });
});

describe("/wp/skills/{understand,plan} (S102-B10)", () => {
  const post = (b: unknown, key = KEY) => app.request("/wp/skills/understand", { method: "POST", headers: hdr(key), body: JSON.stringify(b) });
  const get = (q: string, key = KEY) => app.request(`/wp/skills/plan?${q}`, { headers: hdr(key) });

  it("lưu ⇒ queued ⇒ plan ready + lời thường; sai tên ⇒ 400; account của tenant khác ⇒ 404; chưa có ⇒ none", async () => {
    compile.setSkillCompileDefaultsForTest({ model: () => mockModel(REPLY).model, slot: async () => null, recordUsage: async () => {} });
    const r = await json<{ ok: boolean; status: string; body_hash: string }>(await post({ account_id: accountId, name: "nghien-cuu-dinh-duong", version: 3, description: "Dùng khi tôi nhờ tìm nghiên cứu dinh dưỡng.", body: BODY }));
    assert.equal(r.ok, true);
    assert.equal(r.status, "queued");
    assert.equal(r.body_hash, plan.skillBodyHash(BODY));
    const done = await waitFor(async () => {
      const p = await json<{ status: string; summary: string[]; plan: { version: number } | null }>(await get(`account_id=${accountId}&name=nghien-cuu-dinh-duong`));
      return p.status === "ready" ? p : null;
    });
    assert.equal(done.plan?.version, 3);
    assert.ok(done.summary.some((l) => l.startsWith("Chỉ tìm ở: who.int, viendinhduong.vn")), JSON.stringify(done.summary));
    assert.ok(done.summary.some((l) => l.includes("file Excel")));
    assert.equal((await post({ account_id: accountId, name: "Tên Có Dấu", body: BODY })).status, 400);
    assert.equal((await post({ account_id: accountId, name: "x-y", body: BODY }, OTHER)).status, 404);
    assert.equal((await json<{ status: string }>(await get(`account_id=${accountId}&name=chua-co`))).status, "none");
    assert.equal((await get(`account_id=${accountId}&name=nghien-cuu-dinh-duong`, OTHER)).status, 404);
    compile.setSkillCompileDefaultsForTest({});
  });
});

describe("skillForTurn — K1 của lượt (S102-B2)", () => {
  it("kế hoạch khớp hash gói ⇒ ghim; hash khác ⇒ không ghim, báo cần dịch lại; skill chưa dịch ⇒ báo dịch", async () => {
    await compile.compileSkillNow(input(), { model: () => mockModel(REPLY).model, slot: async () => null, recordUsage: async () => {} });
    const hash = plan.skillBodyHash(BODY);
    const item = { name: "nghien-cuu-dinh-duong", description: "x", tools: [], scope: "site" as const, version: 1, updated_at: "", hash };
    const ok = await turn.skillForTurn({ tenantId: KEY, items: [item], text: "tìm nghiên cứu về dinh dưỡng cho trẻ em" });
    assert.equal(ok.match?.name, "nghien-cuu-dinh-duong");
    assert.deepEqual(ok.stale, []);
    const changed = await turn.skillForTurn({ tenantId: KEY, items: [{ ...item, hash: "0000000000000000" }], text: "tìm nghiên cứu về dinh dưỡng" });
    assert.equal(changed.match, null);
    assert.deepEqual(changed.stale, ["nghien-cuu-dinh-duong"]);
    const missing = await turn.skillForTurn({ tenantId: KEY, items: [{ ...item, name: "chua-dich" }], text: "tìm nghiên cứu về dinh dưỡng" });
    assert.deepEqual(missing.stale, ["chua-dich"]);
    assert.equal((await turn.skillForTurn({ tenantId: OTHER, items: [item], text: "tìm nghiên cứu về dinh dưỡng" })).match, null, "kế hoạch của tenant khác không lọt");
  });

  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7 — lịch chạy skill ghim THEO TÊN, không cần câu khớp
  it("pinName: ghim đúng skill dù câu không khớp; kế hoạch cũ ⇒ không ghim, chỉ báo dịch lại đúng skill đó", async () => {
    await compile.compileSkillNow(input(), { model: () => mockModel(REPLY).model, slot: async () => null, recordUsage: async () => {} });
    const hash = plan.skillBodyHash(BODY);
    const item = { name: "nghien-cuu-dinh-duong", description: "x", tools: [], scope: "site" as const, version: 1, updated_at: "", hash };
    const other = { ...item, name: "khac", hash: "1111111111111111" };
    const r = await turn.skillForTurn({ tenantId: KEY, items: [item, other], text: "Việc theo lịch: omega-3", pinName: "nghien-cuu-dinh-duong" });
    assert.equal(r.match?.name, "nghien-cuu-dinh-duong");
    assert.equal(r.match?.strength, "scheduled");
    assert.deepEqual(r.stale, [], "chỉ báo skill được ghim, không báo skill khác");
    const old = await turn.skillForTurn({ tenantId: KEY, items: [{ ...item, hash: "2222222222222222" }], text: "", pinName: "nghien-cuu-dinh-duong" });
    assert.equal(old.match, null);
    assert.deepEqual(old.stale, ["nghien-cuu-dinh-duong"]);
  });

  it("gói cũ không có hash ⇒ tin theo version", () => {
    assert.equal(turn.planIsFresh({ version: 2 }, { bodyHash: "abc", version: 2 }), true);
    assert.equal(turn.planIsFresh({ version: 3 }, { bodyHash: "abc", version: 2 }), false);
    assert.equal(turn.planIsFresh({ version: 2, hash: "abc" }, { bodyHash: "abd", version: 2 }), false);
  });
});

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { TenantSnapshot } from "../../brain-core/entitlement/schema.js";

// PHASE-0.139 S139-HB16 - per_thread_day enforced by the cell (in-test objects only; contracts/fixtures/s85 untouched)
let dataDir: string;
let guard: typeof import("./quota-call-guard.js");
let registry: typeof import("./tool-registry.js");
let store: typeof import("../../brain-core/entitlement/store.js");
let limit: typeof import("../../brain-core/entitlement/thread-day-limit.js");
let counters: typeof import("../../brain-core/usage/counters.js");
let database: typeof import("../../conversation/database.js");

const TENANT = 7139;
const AGENT = {} as never;
const FAR = new Date(Date.now() + 365 * 86_400_000).toISOString();
const TZ = "Asia/Ho_Chi_Minh";

let stamp = Date.now();
function snap(cap: Record<string, unknown> | undefined): TenantSnapshot {
  stamp += 1000; // putSnapshot keeps only the newest updated_at
  return {
    contract: "bizcity-provider-plane/1.1", key_id: TENANT, allowed: true, reason: "", tier: "t", plan: "p",
    model_policy: { mode: "all" }, max_tokens_cap: null, budget: { state: "ok", remaining_usd: null }, soft_caps: {},
    knowledge_max_bytes: null, key: { hash: "h", domain: "d" }, tz: TZ,
    capabilities: { web_search: { allowed: true, ...(cap ?? {}) } },
    updated_at: new Date(stamp).toISOString(), expires_at: FAR,
  } as unknown as TenantSnapshot;
}

function tool(): { t: never; calls: () => number } {
  let n = 0;
  const t = { description: "x", execute: async () => { n++; return "đã vẽ"; } } as never;
  return { t, calls: () => n };
}
const who = (threadId: string, customer = true) => ({ accountId: "acc", threadId, customer });

before(async () => {
  dataDir = setupTestEnv();
  guard = await import("./quota-call-guard.js");
  registry = await import("./tool-registry.js");
  store = await import("../../brain-core/entitlement/store.js");
  limit = await import("../../brain-core/entitlement/thread-day-limit.js");
  counters = await import("../../brain-core/usage/counters.js");
  database = await import("../../conversation/database.js");
});
after(async () => { await database.closeDatabase(); cleanupTestEnv(dataDir); });
beforeEach(() => { limit.resetThreadDayCounts(); counters.resetThreadUnitsCache(); });

async function put(cap: Record<string, unknown> | undefined): Promise<void> {
  const r = await store.putSnapshot(snap(cap));
  assert.equal(r.applied, true);
  assert.ok(await store.getSnapshot(TENANT), "snapshot warm in cache (evaluate() does this at turn start)");
}
async function call(t: never, w: ReturnType<typeof who>): Promise<unknown> {
  const g = guard.guardQuotaAtCall("web_search", "Vẽ ảnh", t, TENANT, AGENT, w) as unknown as { execute: () => Promise<unknown> };
  return g.execute();
}
const denied = (r: unknown): boolean => typeof r === "object" && r !== null && (r as { ok?: unknown }).ok === false;
const base = { tenantId: 1, accountId: "a", threadId: "t", capKey: "web_search", tz: TZ };

describe("per_thread_day enforced by the cell (S139-HB16)", () => {
  it("under the limit passes, at the limit denies with a guided Vietnamese message", async () => {
    await put({ per_thread_day: 2 });
    const { t, calls } = tool();
    assert.equal(await call(t, who("k1")), "đã vẽ");
    assert.equal(await call(t, who("k1")), "đã vẽ");
    const r = await call(t, who("k1"));
    assert.ok(denied(r));
    assert.match((r as { loi: string }).loi, /hết 2 lượt/);
    assert.match((r as { loi: string }).loi, /ngày mai/);
    assert.equal(calls(), 2, "the tool did not run on the denied call");
  });

  it("decision carries code per_customer_day_reached + message + hint", async () => {
    limit.reserveThreadCall({ ...base, now: new Date() });
    const d = await limit.checkThreadDay({ ...base, now: new Date(), limit: 1, label: "Vẽ ảnh" });
    assert.equal(d.ok, false);
    if (!d.ok) {
      assert.equal(d.code, "per_customer_day_reached");
      assert.equal(d.limit, 1);
      assert.ok(d.message.length > 0 && d.hint.length > 0);
    }
  });

  it("owner / staff principal is never limited", async () => {
    await put({ per_thread_day: 1 });
    const { t, calls } = tool();
    for (let i = 0; i < 4; i++) assert.equal(await call(t, who("chu", false)), "đã vẽ");
    assert.equal(calls(), 4);
  });

  it("another thread is unaffected", async () => {
    await put({ per_thread_day: 1 });
    const { t } = tool();
    assert.equal(await call(t, who("a")), "đã vẽ");
    assert.ok(denied(await call(t, who("a"))));
    assert.equal(await call(t, who("b")), "đã vẽ");
  });

  it("limit absent / 0 / null = unlimited", async () => {
    for (const cap of [undefined, { per_thread_day: 0 }, { per_thread_day: null }]) {
      limit.resetThreadDayCounts();
      await put(cap as never);
      const { t, calls } = tool();
      for (let i = 0; i < 5; i++) assert.equal(await call(t, who("u")), "đã vẽ");
      assert.equal(calls(), 5);
    }
  });

  it("a failed tool gives its unit back", async () => {
    await put({ per_thread_day: 1 });
    let n = 0;
    const flaky = { description: "x", execute: async () => (++n === 1 ? { ok: false, loi: "hỏng" } : "ok") } as never;
    await call(flaky, who("f"));
    assert.equal(await call(flaky, who("f")), "ok");
    assert.ok(denied(await call(flaky, who("f"))));
  });

  it("parallel calls cannot overshoot the limit", async () => {
    await put({ per_thread_day: 2 });
    const { t, calls } = tool();
    const rs = await Promise.all([1, 2, 3, 4].map(() => call(t, who("p"))));
    assert.equal(rs.filter((r) => r === "đã vẽ").length, 2);
    assert.equal(calls(), 2);
  });

  it("next local day resets (day key follows the snapshot tz)", async () => {
    // 16:59 UTC = 23:59 on the 25th in HCM; 17:01 UTC = 00:01 on the 26th
    limit.reserveThreadCall({ ...base, now: new Date("2026-10-25T16:59:00Z") });
    const same = await limit.checkThreadDay({ ...base, now: new Date("2026-10-25T16:59:30Z"), limit: 1, label: "x" });
    const next = await limit.checkThreadDay({ ...base, now: new Date("2026-10-25T17:01:00Z"), limit: 1, label: "x" });
    assert.equal(same.ok, false);
    assert.equal(next.ok, true);
  });

  it("the in-memory map is bounded", () => {
    const now = new Date();
    for (let i = 0; i < 5_500; i++) limit.reserveThreadCall({ ...base, threadId: `t${i}`, now });
    assert.ok(limit.threadDayCountsSize() <= 5_000);
  });

  it("callPrincipalOf: owner UID (even in a group) and staff are not customers; a stranger is", () => {
    const account = { id: "acc", ownerUserId: "own" } as never;
    const p = (senderId: string, role?: string) => registry.callPrincipalOf({ account, message: { threadId: "g", senderId } as never, ...(role ? { axis: { role } as never } : {}) });
    assert.equal(p("own", "customer")?.customer, false);
    assert.equal(p("x", "customer")?.customer, true);
    assert.equal(p("x", "staff")?.customer, false);
    assert.equal(p("x")?.customer, true);
  });
});

/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-15 03:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B1/B2 — hàng `activity` trong CHÍNH sổ cái (D112-1): một chuỗi băm, hàng cũ không đổi băm
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

type Json = Record<string, unknown>;

let dataDir: string;
let math: typeof import("../ledger/ledger-math.js");
let policy: typeof import("../ledger/token-policy.js");
let identity: typeof import("../ledger/usage-identity.js");
let verify: typeof import("../ledger/verify-chain.js");
let record: typeof import("../usage/record.js");
let toolUsage: typeof import("../usage/tool-usage.js");
let act: typeof import("./record-activity.js");
let db: typeof import("../../db/index.js");
let registry: typeof import("../../tenant/tenant-registry.js");
let database: typeof import("../../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "test-secret" });
  math = await import("../ledger/ledger-math.js");
  policy = await import("../ledger/token-policy.js");
  identity = await import("../ledger/usage-identity.js");
  verify = await import("../ledger/verify-chain.js");
  record = await import("../usage/record.js");
  toolUsage = await import("../usage/tool-usage.js");
  act = await import("./record-activity.js");
  db = await import("../../db/index.js");
  registry = await import("../../tenant/tenant-registry.js");
  database = await import("../../conversation/database.js");
  for (const t of [31, 32, 33, 34, 35]) registry.setTenantOf(`acc-${t}`, t);
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(() => {
  policy.clearPolicyCache();
  delete process.env.ACTIVITY_ROWS;
});

const rows = (tenantId: number): Promise<Json[]> => db.getDb().all<Json>("SELECT * FROM token_ledger WHERE tenant_id = ? ORDER BY seq", [tenantId]);
const custIdentity = (t: number, threadKind?: "group" | "direct") =>
  identity.identityOfTurn({ platform: "zalo_personal", channelRef: `zp:acc-${t}`, threadId: "t-1", role: "customer", userHash: "", contactPlatformRef: "h:abcdef0123456789", surface: "zalo", ...(threadKind ? { threadKind } : {}) });

describe("migration 043: bốn cột trên token_ledger", () => {
  it("có đủ thread_kind · event_kind · activity_class · activity_code, NULL được", async () => {
    const cols = (await db.getDb().all<{ name: string }>("SELECT name FROM pragma_table_info('token_ledger')")).map((c) => c.name);
    for (const c of ["thread_kind", "event_kind", "activity_class", "activity_code"]) assert.ok(cols.includes(c), c);
  });
});

describe("canonicalOf: băm hàng cũ không đổi, hàng mới có khoá đo", () => {
  const base = {
    tenant_id: 1, seq: 1, account_id: "a", account_seq: 1, entry_kind: "llm", ref_request_id: "r", occurred_at: "2030-01-01T00:00:00.000Z", platform: "zalo_personal", channel_ref: "zp:a",
    thread_id: "t", turn_id: "1", step_no: 0, actor_role: "customer", actor_user_hash: null, contact_ref: null, surface: "zalo", provider: "p", model: "m", tool: null, tool_kind: null,
    units_e4: 0, is_error: 0, prompt_tokens: 1, completion_tokens: 1, cached_tokens: 0, reasoning_tokens: 0, real_tokens: 2, policy_id: null, markup_bp: 0, usd_vnd_rate_c: null,
    billed_prompt_tokens: 1, billed_completion_tokens: 1, billed_tokens: 2, cost_e8: null, cost_source: "none", revenue_e8: null, prev_hash: "0".repeat(64), row_hash: "",
  };
  it("T112: cột mới null/vắng ⇒ KHÔNG có khoá mới trong chuỗi băm (hàng trước 043 giữ nguyên băm)", () => {
    const keys = Object.keys(math.canonicalOf(base as never));
    for (const k of ["thread_kind", "event_kind", "activity_class", "activity_code"]) assert.ok(!keys.includes(k), k);
    assert.deepEqual(Object.keys(math.canonicalOf({ ...base, thread_kind: null, event_kind: null, activity_class: null, activity_code: null } as never)), keys);
  });
  it("có giá trị ⇒ khoá vào băm, đổi giá trị ⇒ đổi băm (không sửa lén nhãn được)", () => {
    const a = math.rowHash(base.prev_hash, math.canonicalOf({ ...base, thread_kind: "direct" } as never));
    const b = math.rowHash(base.prev_hash, math.canonicalOf({ ...base, thread_kind: "group" } as never));
    const none = math.rowHash(base.prev_hash, math.canonicalOf(base as never));
    assert.notEqual(a, b);
    assert.notEqual(a, none);
  });
});

describe("recordReplyActivity: hàng activity trong chính sổ cái", () => {
  it("tin đã tới khách ⇒ một hàng entry_kind=activity, 0 token, 0 tiền, đủ nhãn; chuỗi băm vẫn khớp", async () => {
    const out = await identity.withUsageScope(async () => {
      identity.setUsageIdentity(custIdentity(31));
      return act.recordReplyActivity({ tenantId: 31, accountId: "acc-31", turnId: 7001, code: "reply_delivered", threadKind: "group" });
    });
    assert.equal(out, "written");
    const [r] = await rows(31);
    assert.ok(r);
    assert.equal(r.entry_kind, "activity");
    assert.equal(r.activity_code, "reply_delivered");
    assert.equal(r.thread_kind, "group");
    assert.equal(r.event_kind, "message");
    assert.equal(r.activity_class, null);
    assert.equal(Number(r.billed_tokens), 0);
    assert.equal(Number(r.real_tokens), 0);
    assert.equal(r.cost_e8, null);
    assert.equal(r.revenue_e8, null);
    assert.equal(r.actor_role, "customer");
    assert.equal(r.contact_ref, "h:abcdef0123456789");
    const v = await verify.verifyChain(31);
    assert.equal(v.ok, true, JSON.stringify(v));
  });

  it("T112-4: gửi lỗi ⇒ reply_failed, is_error = 1", async () => {
    await identity.withUsageScope(async () => {
      identity.setUsageIdentity(custIdentity(32));
      await act.recordReplyActivity({ tenantId: 32, accountId: "acc-32", turnId: 7002, code: "reply_failed" });
    });
    const [r] = await rows(32);
    assert.equal(r!.activity_code, "reply_failed");
    assert.equal(Number(r!.is_error), 1);
  });

  it("một lượt gửi nhiều đoạn chỉ ghi MỘT hàng mỗi mã (khoá act:<lượt>:<mã>)", async () => {
    const outs: string[] = [];
    await identity.withUsageScope(async () => {
      identity.setUsageIdentity(custIdentity(33));
      for (let i = 0; i < 3; i++) outs.push(await act.recordReplyActivity({ tenantId: 33, accountId: "acc-33", turnId: 7003, code: "reply_delivered" }));
    });
    assert.deepEqual(outs, ["written", "duplicate", "duplicate"]);
    assert.equal((await rows(33)).length, 1);
  });

  it("chỉ KHÁCH: chủ số, nhân viên, system và ngoài lượt đều không ghi (luật 6, chống cày)", async () => {
    const owner = identity.identityOfTurn({ platform: "zalo_personal", channelRef: "zp:acc-34", threadId: "t", role: "owner", userHash: "u1", surface: "zalo" });
    assert.equal(await act.recordReplyActivity({ tenantId: 34, accountId: "acc-34", turnId: 1, code: "reply_delivered", identity: owner }), "skipped");
    assert.equal(await act.recordReplyActivity({ tenantId: 34, accountId: "acc-34", turnId: 2, code: "reply_delivered", identity: identity.systemIdentityOf("acc-34") }), "skipped");
    assert.equal(await act.recordReplyActivity({ tenantId: 34, accountId: "acc-34", turnId: 3, code: "reply_delivered" }), "skipped", "ngoài phạm vi lượt");
    assert.equal((await rows(34)).length, 0);
  });

  it("ACTIVITY_ROWS=off ⇒ không ghi (đường lùi)", async () => {
    process.env.ACTIVITY_ROWS = "off";
    const out = await act.recordReplyActivity({ tenantId: 35, accountId: "acc-35", turnId: 9, code: "reply_delivered", identity: custIdentity(35) });
    assert.equal(out, "skipped");
    assert.equal((await rows(35)).length, 0);
  });
});

describe("recordChannelReplyActivity: kênh ngoài (Messenger…) sau khi kênh nhận câu trả lời", () => {
  it("dựng danh tính khách NGOÀI phạm vi lượt: cùng contact_ref với hàng llm (contactOut), platform messenger, thread_kind direct, một hàng mỗi trace", async () => {
    const { contactOut } = await import("../../agent/contact-ref.js");
    const args = { tenantId: 31, accountId: "acc-31", platform: "messenger", channelRef: "page-1", threadId: "ch:messenger:page-1:psid-9", contactChannelRef: "page-1", contactUid: "psid-9", turnId: "trace-aaa", code: "reply_delivered" as const };
    assert.equal(await act.recordChannelReplyActivity(args), "written");
    assert.equal(await act.recordChannelReplyActivity(args), "duplicate", "cụm tin gửi lại cùng trace ⇒ không đếm hai lần");
    const r = (await rows(31)).find((x) => x.entry_kind === "activity" && String(x.turn_id) === "trace-aaa")!;
    assert.equal(r.platform, "messenger");
    assert.equal(r.channel_ref, "page-1");
    assert.equal(r.thread_kind, "direct");
    assert.equal(r.event_kind, "message");
    assert.equal(r.actor_role, "customer");
    assert.equal(r.contact_ref, contactOut(31, "messenger", "page-1", "psid-9").platform_ref);
    assert.equal(r.activity_code, "reply_delivered");
    assert.equal(await act.recordChannelReplyActivity({ ...args, turnId: "" }), "skipped", "không có trace_id thì không ghi");
    const v = await verify.verifyChain(31);
    assert.equal(v.ok, true, JSON.stringify(v));
  });
});

describe("hàng llm / tool mang nhãn đo (suy ra, không đổi tiền)", () => {
  it("lượt nhóm: llm có thread_kind=group; tool tạo ảnh có activity_class=task, tra cứu là none", async () => {
    await identity.withUsageScope(async () => {
      identity.setUsageIdentity(custIdentity(31, "group"));
      await record.recordLlmUsage({ tenantId: 31, accountId: "acc-31", turnId: 8001, purpose: "bot_zalo", provider: "openrouter", model: "openai/gpt-4o-mini", usage: { cost_usd: 0.001, prompt_tokens: 100, completion_tokens: 10 } as never, latencyMs: 1 });
      await toolUsage.recordToolUsage({ tenantId: 31, accountId: "acc-31", threadId: "t-1", turnId: 8001, callId: "2", tool: "create_image", provider: "openrouter", model: "m", unit: "image", units: 1, providerCostUsd: 0.039, latencyMs: 10, ok: true });
      await toolUsage.recordToolUsage({ tenantId: 31, accountId: "acc-31", threadId: "t-1", turnId: 8001, callId: "3", tool: "web_search", provider: "brave", unit: "query", units: 1, providerCostUsd: null, latencyMs: 10, ok: true });
    });
    const all = await rows(31);
    const llm = all.find((r) => r.entry_kind === "llm" && String(r.turn_id) === "8001")!;
    assert.equal(llm.thread_kind, "group");
    assert.equal(llm.event_kind, "message");
    assert.equal(llm.activity_class, null);
    const img = all.find((r) => r.tool === "create_image")!;
    const web = all.find((r) => r.tool === "web_search")!;
    assert.equal(img.activity_class, "task");
    assert.equal(web.activity_class, "none");
    const v = await verify.verifyChain(31);
    assert.equal(v.ok, true, JSON.stringify(v));
  });
});

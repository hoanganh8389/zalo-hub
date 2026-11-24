/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I1/I3 — user_ref và owner_user_ref trên hàng sổ cái
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const OWNER_A = "a".repeat(64);
const OWNER_B = "b".repeat(64);

let dataDir: string;
let U: typeof import("./user-ref.js");
let math: typeof import("../ledger/ledger-math.js");
let verify: typeof import("../ledger/verify-chain.js");
let record: typeof import("../usage/record.js");
let toolUsage: typeof import("../usage/tool-usage.js");
let db: typeof import("../../db/index.js");
let registry: typeof import("../../tenant/tenant-registry.js");
let database: typeof import("../../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "test-secret" });
  U = await import("./user-ref.js");
  math = await import("../ledger/ledger-math.js");
  verify = await import("../ledger/verify-chain.js");
  record = await import("../usage/record.js");
  toolUsage = await import("../usage/tool-usage.js");
  db = await import("../../db/index.js");
  registry = await import("../../tenant/tenant-registry.js");
  database = await import("../../conversation/database.js");
  registry.setTenantOf("acc-61", 61);
  registry.setTenantOf("acc-62", 62);
  registry.setTenantOf("acc-63", 63);
});

after(async () => {
  U.setOwnerUserRefResolver(null);
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const rows = (tenantId: number) => db.getDb().all<Record<string, unknown>>("SELECT * FROM token_ledger WHERE tenant_id = ? ORDER BY seq", [tenantId]);

describe("PHASE-0.116 user_ref", () => {
  it("U1 chỉ nhận đúng 64 hex (chuẩn hoá chữ thường); khác ⇒ rỗng; khác miền với hash của khách", async () => {
    assert.equal(U.bizcityValidUserRef(OWNER_A.toUpperCase()), OWNER_A);
    assert.equal(U.bizcityValidUserRef("abc"), "");
    assert.equal(U.bizcityValidUserRef(null), "");
    assert.equal(U.bizcityValidUserRef(`${OWNER_A}0`), "");
    const { bizcityGuestHash } = await import("../mcp/guest-hash.js");
    assert.notEqual(bizcityGuestHash(61, "123"), OWNER_A);
  });

  it("U2 tra chủ số: đệm 30 giây, lỗi đọc ⇒ null (không ném), số chưa khai chủ ⇒ null", async () => {
    let calls = 0;
    U.setOwnerUserRefResolver(async (_t, a) => {
      calls++;
      if (a === "acc-boom") throw new Error("db down");
      return a === "acc-61" ? OWNER_A : null;
    });
    const t0 = 1_000_000;
    assert.equal(await U.ownerUserRefOf(61, "acc-61", t0), OWNER_A);
    assert.equal(await U.ownerUserRefOf(61, "acc-61", t0 + 10_000), OWNER_A);
    assert.equal(calls, 1, "trong 30 giây không tra lại");
    assert.equal(await U.ownerUserRefOf(61, "acc-61", t0 + 31_000), OWNER_A);
    assert.equal(calls, 2);
    assert.equal(await U.ownerUserRefOf(61, "acc-boom", t0), null);
    assert.equal(await U.ownerUserRefOf(63, "acc-63", t0), null);
    assert.equal(await U.ownerUserRefOf(63, "", t0), null);
  });

  it("U3 hàng sổ llm + tool mang owner_user_ref của chủ LÚC GHI; hàng của số chưa khai chủ để null; chuỗi băm vẫn đúng", async () => {
    U.setOwnerUserRefResolver(async (_t, a) => (a === "acc-61" ? OWNER_A : null));
    await record.recordLlmUsage({ tenantId: 61, accountId: "acc-61", turnId: 1, purpose: "bot_zalo", provider: "openrouter", model: "m", usage: { cost_usd: 0.01, prompt_tokens: 10, completion_tokens: 5 } as never, latencyMs: 1 });
    await toolUsage.recordToolUsage({ tenantId: 61, accountId: "acc-61", threadId: "t", turnId: 1, callId: "1", tool: "web_search", provider: "brave", unit: "query", units: 1, providerCostUsd: null, latencyMs: 1, ok: true });
    await record.recordLlmUsage({ tenantId: 62, accountId: "acc-62", turnId: 1, purpose: "bot_zalo", provider: "openrouter", model: "m", usage: { cost_usd: 0.01, prompt_tokens: 10, completion_tokens: 5 } as never, latencyMs: 1 });
    const a = await rows(61);
    const b = await rows(62);
    assert.ok(a.length >= 2);
    assert.ok(a.every((r) => r.owner_user_ref === OWNER_A));
    assert.ok(b.every((r) => r.owner_user_ref === null));
    assert.equal((await verify.verifyChain(61)).ok, true, "hàng có owner_user_ref băm khớp");
    assert.equal((await verify.verifyChain(62)).ok, true, "hàng không có vẫn băm như cũ");
  });

  it("U4 chủ đổi sau đó: hàng cũ giữ chủ cũ, hàng mới mang chủ mới (lưu lượng thuộc chủ lúc chạy)", async () => {
    U.setOwnerUserRefResolver(async () => OWNER_A);
    await record.recordLlmUsage({ tenantId: 63, accountId: "acc-63", turnId: 1, purpose: "bot_zalo", provider: "openrouter", model: "m", usage: { cost_usd: 0.01, prompt_tokens: 3, completion_tokens: 3 } as never, latencyMs: 1 });
    U.setOwnerUserRefResolver(async () => OWNER_B);
    await record.recordLlmUsage({ tenantId: 63, accountId: "acc-63", turnId: 2, purpose: "bot_zalo", provider: "openrouter", model: "m", usage: { cost_usd: 0.01, prompt_tokens: 3, completion_tokens: 3 } as never, latencyMs: 1 });
    const r = await rows(63);
    assert.deepEqual(r.map((x) => x.owner_user_ref), [OWNER_A, OWNER_B]);
    assert.equal((await verify.verifyChain(63)).ok, true);
  });

  it("U5 khoá owner_user_ref vào băm CHỈ khi có giá trị (hàng cũ băm y hệt)", () => {
    const base = { tenant_id: 1, seq: 1, account_id: "a", account_seq: 1, entry_kind: "llm", ref_request_id: "r", occurred_at: "2030-01-01T00:00:00.000Z", platform: "p", channel_ref: "c", thread_id: null, turn_id: null, step_no: 0, actor_role: "system", actor_user_hash: null, contact_ref: null, surface: "system", provider: "x", model: "m", tool: null, tool_kind: null, units_e4: 0, is_error: 0, prompt_tokens: 0, completion_tokens: 0, cached_tokens: 0, reasoning_tokens: 0, real_tokens: 0, policy_id: null, markup_bp: 0, usd_vnd_rate_c: null, billed_prompt_tokens: 0, billed_completion_tokens: 0, billed_tokens: 0, cost_e8: null, cost_source: "none", revenue_e8: null, prev_hash: "0".repeat(64), row_hash: "" } as never;
    const without = math.canonicalOf(base);
    assert.ok(!("owner_user_ref" in without));
    const withRef = math.canonicalOf({ ...(base as object), owner_user_ref: OWNER_A } as never);
    assert.equal((withRef as Record<string, unknown>).owner_user_ref, OWNER_A);
    assert.notEqual(math.rowHash("0".repeat(64), without), math.rowHash("0".repeat(64), withRef));
  });
});

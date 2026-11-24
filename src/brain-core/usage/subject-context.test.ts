/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23/B24 — phạm vi tệp ⇒ token_ledger.subject_ref (llm · tool), băm chỉ gồm khi khác null, lô site mang khoá
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir: string;
let subject: typeof import("./subject-context.js");
let record: typeof import("./record.js");
let toolUsage: typeof import("./tool-usage.js");
let verify: typeof import("../ledger/verify-chain.js");
let sender: typeof import("../ledger/client-ledger-sender.js");
let store: typeof import("../ledger/ledger-store.js");
let db: typeof import("../../db/index.js");
let registry: typeof import("../../tenant/tenant-registry.js");
let database: typeof import("../../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "test-secret" });
  subject = await import("./subject-context.js");
  record = await import("./record.js");
  toolUsage = await import("./tool-usage.js");
  verify = await import("../ledger/verify-chain.js");
  sender = await import("../ledger/client-ledger-sender.js");
  store = await import("../ledger/ledger-store.js");
  db = await import("../../db/index.js");
  registry = await import("../../tenant/tenant-registry.js");
  database = await import("../../conversation/database.js");
  registry.setTenantOf("acc-41", 41);
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const llm = (turnId: number, extra: Record<string, unknown> = {}) =>
  record.recordLlmUsage({ tenantId: 41, accountId: "acc-41", turnId, purpose: "bot_zalo", provider: "openrouter", model: "m", usage: { cost_usd: 0.001, prompt_tokens: 100, completion_tokens: 10 } as never, latencyMs: 1, ...extra });

describe("subject-context (AsyncLocalStorage)", () => {
  it("regex + phạm vi: ngoài ⇒ null; trong ⇒ ref; lồng ⇒ trong thắng; sai dạng ⇒ chỉ chạy fn", async () => {
    for (const ok of ["TL-1", "TL-123456789012", "file:msg_1.a-b"]) assert.match(ok, subject.USAGE_SUBJECT_RE);
    for (const bad of ["TL-", "TL-1234567890123", "tl-1", "file:", "file:a b", "x", `file:${"a".repeat(65)}`]) assert.doesNotMatch(bad, subject.USAGE_SUBJECT_RE);
    assert.equal(subject.bizcityCurrentUsageSubject(), null);
    const seen = await subject.bizcityWithUsageSubject("TL-7", async () => {
      await new Promise((r) => setTimeout(r, 1));
      const inner = await subject.bizcityWithUsageSubject("file:abc", async () => subject.bizcityCurrentUsageSubject());
      return [subject.bizcityCurrentUsageSubject(), inner];
    });
    assert.deepEqual(seen, ["TL-7", "file:abc"]);
    assert.equal(await subject.bizcityWithUsageSubject("bad ref", async () => subject.bizcityCurrentUsageSubject()), null);
    assert.equal(subject.bizcityCurrentUsageSubject(), null);
  });
});

describe("token_ledger.subject_ref", () => {
  it("llm + tool trong phạm vi mang ref; ngoài phạm vi null; tường minh thắng; chuỗi băm vẫn đúng; lô site chỉ mang khi khác null", async () => {
    await llm(1);
    await subject.bizcityWithUsageSubject("TL-4521", async () => {
      await llm(2);
      await toolUsage.recordToolUsage({ tenantId: 41, accountId: "acc-41", turnId: 2, callId: "1", tool: "ocr", provider: "cell", unit: "call", units: 3, providerCostUsd: null, latencyMs: 5, ok: true });
      await llm(3, { subjectRef: "file:m-9" });
      await llm(4, { subjectRef: null });
    });
    await record.recordSideCallUsage({ tenantId: 41, accountId: "acc-41", purpose: "summary", model: "m", usage: { prompt_tokens: 5, completion_tokens: 1 } as never, startedAt: 1_700_000_000_000, subjectRef: "TL-9" });

    const rows = await db.getDb().all<{ seq: number; entry_kind: string; subject_ref: string | null; turn_id: string }>("SELECT seq, entry_kind, subject_ref, turn_id FROM token_ledger WHERE tenant_id = 41 ORDER BY seq");
    assert.deepEqual(rows.map((r) => [r.entry_kind, r.subject_ref]), [["llm", null], ["llm", "TL-4521"], ["tool", "TL-4521"], ["llm", "file:m-9"], ["llm", null], ["llm", "TL-9"]]);
    assert.equal((await verify.verifyChain(41)).ok, true);

    const dbRows = await db.getDb().all<import("../ledger/ledger-math.js").LedgerDbRow>(`SELECT ${store.LEDGER_COLUMNS} FROM token_ledger WHERE tenant_id = 41 ORDER BY seq`);
    const batch = sender.buildUsageLedgerBatch(41, "acc-41", "acc-41", dbRows);
    assert.ok(!("subject_ref" in batch.rows[0]!));
    assert.equal(batch.rows[1]!.subject_ref, "TL-4521");
    assert.equal(batch.rows[2]!.subject_ref, "TL-4521");
    assert.equal(Object.keys(batch.rows[1]!).at(-1), "subject_ref");
  });

  it("index (tenant_id, subject_ref) tồn tại sau migration 060", async () => {
    const idx = await db.getDb().all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'token_ledger' AND name = 'idx_tl_subject'");
    assert.equal(idx.length, 1);
  });
});

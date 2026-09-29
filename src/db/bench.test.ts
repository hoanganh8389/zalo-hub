import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * Smoke test bộ đo tải: chạy in-process với số rất nhỏ trên SQLite tạm. Kiểm
 * đường đi đủ bước (turns = K), outbox lost = 0 dù Hub giả có hỏng, có số đo
 * cho mọi thao tác DB, báo cáo markdown gắn nhãn [ƯỚC LƯỢNG], và dọn sạch dữ
 * liệu bench khi xong.
 */
let dataDir: string;
let bench: typeof import("./bench.js");
let db: typeof import("./index.js");

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "bench-secret", TENANT_MAX_CONCURRENT_TURNS: "2" });
  bench = await import("./bench.js");
  db = await import("./index.js");
});

after(async () => {
  await db.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("bench (smoke)", () => {
  it("percentiles: p50/p95/p99/max trên mẫu nhỏ", () => {
    const p = bench.percentiles([5, 1, 3, 2, 4]);
    assert.equal(p.n, 5);
    assert.equal(p.p50, 3);
    assert.equal(p.p99, 5);
    assert.equal(p.max, 5);
    assert.equal(p.mean, 3);
    assert.deepEqual(bench.percentiles([]), { n: 0, p50: 0, p95: 0, p99: 0, max: 0, mean: 0 });
  });

  it("runBench: N=2, M=2, K=7, Hub giả hỏng 1/3 ⇒ turns = 7, lost = 0, retry có đi qua, dọn sạch", async () => {
    const logs: string[] = [];
    const r = await bench.runBench({
      accounts: 2,
      threadsPerAccount: 2,
      messages: 7,
      llmDelayMs: 5,
      callbackFailRate: 1 / 3,
      runId: "smoke",
      log: (l) => logs.push(l),
    });

    assert.equal(r.driver, "sqlite");
    assert.equal(r.turns, 7);
    assert.equal(r.options.accounts, 2);
    assert.equal(r.concurrency, 4, "2 tenant × TENANT_MAX_CONCURRENT_TURNS=2");
    assert.equal(r.outbox.enqueued, 7);
    assert.equal(r.outbox.sent, 7);
    assert.equal(r.outbox.dead, 0);
    assert.equal(r.outbox.pending, 0);
    assert.equal(r.outbox.lost, 0);
    // seq 0, 3, 6 hỏng lần đầu ⇒ 3 POST hỏng, tổng POST = 7 + 3
    assert.equal(r.outbox.failedPosts, 3);
    assert.equal(r.outbox.totalPosts, 10);
    assert.equal(r.pass.outboxOk, true);

    for (const op of [
      "createAccount",
      "recordContactActivity",
      "recordThreadActivity",
      "appendMessage(user)",
      "openAgentTurn",
      "finishAgentTurn",
      "saveTurnTrace(3)",
      "appendMessage(assistant)",
      "enqueueOutbox",
      "drainOutbox",
    ]) {
      const p = r.dbOpsMs[op];
      assert.ok(p && p.n > 0, `thiếu số đo cho ${op}`);
      assert.ok(Number.isFinite(p.p99) && p.p99 >= 0, op);
    }
    assert.equal(r.dbOpsMs["openAgentTurn"]!.n, 7);
    assert.equal(r.dbOpsMs["saveTurnTrace(3)"]!.n, 7);
    assert.ok(r.eventLoopLagMs.n > 0, "có mẫu lag");
    assert.ok(r.durationMs > 0 && r.throughputPerSec > 0);
    assert.ok(r.rss.startMb > 0 && r.rss.endMb > 0);
    assert.equal(r.thresholds.lagP99Ms, 100);
    assert.equal(r.thresholds.rssPerAccountMb, 15);
    assert.equal(r.suggestedK.label, "[ƯỚC LƯỢNG]");
    assert.ok(logs.some((l) => l.startsWith("seed xong")));

    const md = bench.formatBenchMarkdown(r);
    assert.match(md, /\[ƯỚC LƯỢNG\]/);
    assert.match(md, /Outbox: enqueued \/ sent \/ dead \/ pending \/ lost \| 7 \/ 7 \/ 0 \/ 0 \/ 0/);
    assert.match(md, /\| openAgentTurn \| 7 \|/);

    // Dọn sạch: không còn dòng bench trong DB
    const d = db.getDb();
    for (const t of ["messages", "threads", "contacts", "agent_turns", "agent_steps", "outbox"]) {
      const n = await d.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t} WHERE account_id LIKE 'bench-smoke-%'`);
      assert.equal(Number(n?.n), 0, `${t} còn dòng bench`);
    }
    assert.equal(Number((await d.get<{ n: number }>("SELECT COUNT(*) AS n FROM accounts WHERE id LIKE 'bench-smoke-%'"))?.n), 0);
    assert.equal(Number((await d.get<{ n: number }>("SELECT COUNT(*) AS n FROM tenants WHERE client_instance_id = 'bench-smoke-client'"))?.n), 0);
  });

  it("cleanup=false giữ dữ liệu; trace 3 step/turn nằm đúng tenant/account", async () => {
    const r = await bench.runBench({ accounts: 1, threadsPerAccount: 1, messages: 2, llmDelayMs: 0, callbackFailRate: 0, runId: "keep", cleanup: false, tenantBase: 40 });
    assert.equal(r.outbox.failedPosts, 0);
    assert.equal(r.outbox.totalPosts, 2);
    const d = db.getDb();
    const steps = await d.get<{ n: number }>("SELECT COUNT(*) AS n FROM agent_steps WHERE account_id = 'bench-keep-acc-1' AND tenant_id = 40");
    assert.equal(Number(steps?.n), 6);
    const msgs = await d.get<{ n: number }>("SELECT COUNT(*) AS n FROM messages WHERE account_id = 'bench-keep-acc-1' AND tenant_id = 40");
    assert.equal(Number(msgs?.n), 4);
  });

  it("suggestK: chọn N lớn nhất đạt cả hai ngưỡng; không có thì null", () => {
    const mk = (n: number, lagP99: number, rssPer: number) =>
      ({
        options: { accounts: n },
        eventLoopLagMs: { p99: lagP99 },
        rss: { perAccountMb: rssPer },
        pass: { lagOk: lagP99 < 100, rssOk: rssPer < 15 },
      }) as unknown as import("./bench.js").BenchResult;
    const k = bench.suggestK([mk(10, 5, 1), mk(40, 20, 2), mk(80, 150, 3)]);
    assert.equal(k.value, 40);
    assert.equal(k.label, "[ƯỚC LƯỢNG]");
    assert.match(k.basis, /ngoại suy/);
    assert.equal(bench.suggestK([mk(10, 200, 1)]).value, null);
  });
});

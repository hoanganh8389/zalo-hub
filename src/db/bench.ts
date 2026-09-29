import { performance } from "node:perf_hooks";
import { saveTurnTrace } from "../agent/agent-trace-store.js";
import type { StepTrace } from "../agent/agent-step-trace.js";
import { createAccount } from "../config/account-store.js";
import { getTuning } from "../config/runtime-tuning-settings.js";
import { recordContactActivity } from "../conversation/contact-store.js";
import { appendMessage } from "../conversation/history-store.js";
import { recordThreadActivity } from "../conversation/thread-store.js";
import { finishAgentTurn, openAgentTurn } from "../conversation/usage-store.js";
import type { BotReplyEvent } from "../hub-sink/events.js";
import { HubClientError, type postHubEvent } from "../hub-sink/hub-client.js";
import { configureHubSink, drainOutbox } from "../hub-sink/hub-sink.js";
import { enqueueOutbox } from "../hub-sink/outbox-store.js";
import { forgetAccount } from "../tenant/tenant-registry.js";
import { acquireTurnSlot, resetTenantQuota } from "../tenant/tenant-quota.js";
import { touchTenant } from "../tenant/tenant-store.js";
import { getDb, initDatabase, storeDriver } from "./index.js";

/**
 * Bộ đo tải mô phỏng (2a-5, 60 §5): KHÔNG cần Zalo, KHÔNG cần LLM. Mỗi "tin"
 * đi đúng đường ghi của một lượt thật: contact → thread → history(user) →
 * agent_turn mở → [LLM giả: setTimeout, giới hạn đồng thời theo tenant bằng
 * `acquireTurnSlot`] → finish turn → trace 3 step → history(assistant) →
 * outbox + drain với `post` giả hỏng theo tỷ lệ.
 *
 * Đo: trễ event-loop (setInterval 10 ms lệch bao nhiêu) p50/p95/p99, trễ từng
 * loại thao tác DB p99, RSS đầu/cuối, throughput, outbox lost = 0. Cùng một
 * hàm chạy cho cả hai driver (`STORE_DRIVER`) - số K/cell đề xuất là
 * [ƯỚC LƯỢNG] từ luật "N lớn nhất có lag p99 < 100 ms và RSS/account < 15 MB".
 *
 * Thư viện thuần + CLI (`scripts/bench-load.ts`) - test gọi `runBench` in-process
 * với số nhỏ. Env PHẢI được đặt trước khi import module này (nó kéo `env.ts`).
 */

export type BenchOptions = {
  accounts: number;
  threadsPerAccount: number;
  messages: number;
  llmDelayMs: number;
  /** 0..1 - tỷ lệ POST tới Hub giả trả 502 (lần đầu của mỗi event thứ k) */
  callbackFailRate: number;
  /** tenant của account i = tenantBase + i - 1 (mặc định 1..N) */
  tenantBase?: number;
  /** Tiền tố id để nhiều lần chạy trên cùng DB không đụng nhau */
  runId?: string;
  /** Xoá dữ liệu bench khỏi DB khi xong (mặc định true) */
  cleanup?: boolean;
  log?: (line: string) => void;
};

export type Percentiles = { n: number; p50: number; p95: number; p99: number; max: number; mean: number };

export type BenchResult = {
  driver: "sqlite" | "mysql";
  options: Required<Pick<BenchOptions, "accounts" | "threadsPerAccount" | "messages" | "llmDelayMs" | "callbackFailRate">>;
  concurrency: number;
  durationMs: number;
  /** tin/giây (cả pha LLM giả) */
  throughputPerSec: number;
  eventLoopLagMs: Percentiles;
  /** ms theo từng loại thao tác DB */
  dbOpsMs: Record<string, Percentiles>;
  dbAllMs: Percentiles;
  rss: { startMb: number; endMb: number; deltaMb: number; perAccountMb: number };
  outbox: { enqueued: number; sent: number; dead: number; pending: number; lost: number; failedPosts: number; totalPosts: number };
  turns: number;
  thresholds: { lagP99Ms: number; rssPerAccountMb: number };
  pass: { lagOk: boolean; rssOk: boolean; outboxOk: boolean; all: boolean };
  /** Đề xuất K account/cell - LUÔN là ước lượng */
  suggestedK: { label: "[ƯỚC LƯỢNG]"; value: number | null; basis: string };
};

export const LAG_P99_THRESHOLD_MS = 100;
export const RSS_PER_ACCOUNT_THRESHOLD_MB = 15;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const mb = (bytes: number) => Math.round((bytes / 1024 / 1024) * 100) / 100;

export function percentiles(samples: number[]): Percentiles {
  if (samples.length === 0) return { n: 0, p50: 0, p95: 0, p99: 0, max: 0, mean: 0 };
  const s = [...samples].sort((a, b) => a - b);
  const at = (p: number) => s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return {
    n: s.length,
    p50: r2(at(50)),
    p95: r2(at(95)),
    p99: r2(at(99)),
    max: r2(s[s.length - 1]!),
    mean: r2(s.reduce((a, b) => a + b, 0) / s.length),
  };
}

/** Lấy mẫu trễ event-loop: setInterval `everyMs`, ghi phần lệch so với mốc mong đợi */
export function startLagSampler(everyMs = 10): { stop(): number[] } {
  const samples: number[] = [];
  let last = performance.now();
  const t = setInterval(() => {
    const now = performance.now();
    samples.push(Math.max(0, now - last - everyMs));
    last = now;
  }, everyMs);
  return {
    stop() {
      clearInterval(t);
      return samples;
    },
  };
}

function fakeSteps(turnSeq: number): StepTrace[] {
  return [1, 2, 3].map((n) => ({
    stepNumber: n,
    attempt: 1,
    text: n === 3 ? `Trả lời cho tin ${turnSeq}` : "",
    reasoning: "",
    toolCalls: n < 3 ? [{ name: "web_search", input: JSON.stringify({ q: `bench ${turnSeq} ${n}` }) }] : [],
    toolResults: n < 3 ? [{ name: "web_search", output: "kết quả giả ".repeat(20) }] : [],
    toolErrors: [],
    finishReason: n < 3 ? "tool-calls" : "stop",
    warnings: [],
    inputTokens: 500 + n,
    outputTokens: 50 + n,
  }));
}

function botReplyEvent(accountId: string, threadId: string, turnId: number, seq: number): BotReplyEvent {
  return {
    event: "bot_reply",
    account_id: accountId,
    bridge_instance_id: "bench-cell",
    conversation_id: threadId,
    thread_kind: "user",
    message_id: `bench-msg-${seq}`,
    text: `Trả lời cho tin ${seq}`,
    part: 1,
    parts: 1,
    attachments: [],
    trace_ref: String(seq),
    idempotency_key: `zh:bench:${accountId}:${turnId}:1`,
    sent_at: new Date().toISOString(),
    reply_kind: "agent",
  };
}

const ACCOUNT_TABLES = [
  "messages",
  "threads",
  "contacts",
  "memories",
  "agent_turns",
  "agent_steps",
  "scheduled_jobs",
  "scheduled_job_runs",
  "proactive_send_counters",
  "flood_kick_log",
  "outbox",
  "outbound_idempotency",
  "account_settings",
  "batch_journal",
  "audit_log",
  "image_descriptions",
] as const;

async function cleanupBench(prefix: string, clientInstanceId: string, accountIds: string[]): Promise<void> {
  const db = getDb();
  for (const t of ACCOUNT_TABLES) await db.run(`DELETE FROM ${t} WHERE account_id LIKE ?`, [`${prefix}%`]);
  await db.run("DELETE FROM accounts WHERE id LIKE ?", [`${prefix}%`]);
  await db.run("DELETE FROM tenants WHERE client_instance_id = ?", [clientInstanceId]);
  for (const id of accountIds) forgetAccount(id);
}

async function benchOutboxStats(prefix: string): Promise<{ sent: number; dead: number; pending: number }> {
  const rows = await getDb().all<{ status: string; n: number }>("SELECT status, COUNT(*) AS n FROM outbox WHERE account_id LIKE ? GROUP BY status", [
    `${prefix}%`,
  ]);
  const out = { sent: 0, dead: 0, pending: 0 };
  for (const r of rows) {
    if (r.status === "sent") out.sent = Number(r.n);
    else if (r.status === "dead") out.dead = Number(r.n);
    else if (r.status === "pending") out.pending = Number(r.n);
  }
  return out;
}

export function suggestK(results: BenchResult[]): BenchResult["suggestedK"] {
  const dat = results.filter((r) => r.pass.lagOk && r.pass.rssOk);
  if (dat.length === 0) {
    return {
      label: "[ƯỚC LƯỢNG]",
      value: null,
      basis: `không có N nào đạt (lag p99 < ${LAG_P99_THRESHOLD_MS} ms và RSS/account < ${RSS_PER_ACCOUNT_THRESHOLD_MB} MB) - giảm N hoặc xem lại driver`,
    };
  }
  const best = dat.reduce((a, b) => (b.options.accounts > a.options.accounts ? b : a));
  const n = best.options.accounts;
  // Ngoại suy tuyến tính từ điểm đạt lớn nhất - chỉ để định hướng, không phải cam kết
  const byLag = best.eventLoopLagMs.p99 > 0 ? Math.floor((n * LAG_P99_THRESHOLD_MS) / best.eventLoopLagMs.p99) : Number.POSITIVE_INFINITY;
  const byRss = best.rss.perAccountMb > 0 ? Math.floor((n * RSS_PER_ACCOUNT_THRESHOLD_MB) / best.rss.perAccountMb) : Number.POSITIVE_INFINITY;
  const ngoaiSuy = Math.min(byLag, byRss);
  return {
    label: "[ƯỚC LƯỢNG]",
    value: n,
    basis:
      `N lớn nhất đã đo đạt cả hai ngưỡng = ${n} (lag p99 ${best.eventLoopLagMs.p99} ms, RSS/account ${best.rss.perAccountMb} MB)` +
      (Number.isFinite(ngoaiSuy) ? `; ngoại suy tuyến tính tới ~${ngoaiSuy} account - cần đo thật trước khi dùng` : ""),
  };
}

export async function runBench(opts: BenchOptions): Promise<BenchResult> {
  const N = Math.max(1, Math.floor(opts.accounts));
  const M = Math.max(1, Math.floor(opts.threadsPerAccount));
  const K = Math.max(1, Math.floor(opts.messages));
  const llmDelayMs = Math.max(0, opts.llmDelayMs);
  const failRate = Math.min(1, Math.max(0, opts.callbackFailRate));
  const tenantBase = opts.tenantBase ?? 1;
  const runId = opts.runId ?? Date.now().toString(36);
  const prefix = `bench-${runId}-`;
  const clientInstanceId = `${prefix}client`;
  const log = opts.log ?? (() => {});

  await initDatabase();
  resetTenantQuota();

  // Hub giả: event thứ `failEvery` hỏng ở LẦN ĐẦU (502, retryable), lần thử lại luôn OK ⇒
  // đường retry của outbox được đi qua mà lost vẫn phải = 0 (xác định, không phụ thuộc may rủi)
  const failEvery = failRate > 0 ? Math.max(1, Math.round(1 / failRate)) : 0;
  const daHong = new Set<string>();
  let totalPosts = 0;
  let failedPosts = 0;
  const fakePost: typeof postHubEvent = async (event) => {
    totalPosts++;
    const seq = "trace_ref" in event ? String(event.trace_ref) : "";
    if (failEvery > 0 && seq && Number(seq) % failEvery === 0 && !daHong.has(seq)) {
      daHong.add(seq);
      failedPosts++;
      throw new HubClientError("bench: Hub giả trả 502", 502, true);
    }
    return { status: 200, body: { ok: true } };
  };
  configureHubSink({ post: fakePost, clientOptions: { cellSecret: "bench-secret" } });

  const dbOps = new Map<string, number[]>();
  const measure = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const t0 = performance.now();
    try {
      return await fn();
    } finally {
      let arr = dbOps.get(name);
      if (!arr) dbOps.set(name, (arr = []));
      arr.push(performance.now() - t0);
    }
  };

  if (typeof globalThis.gc === "function") globalThis.gc();
  const rssStart = process.memoryUsage().rss;
  const lag = startLagSampler(10);
  const t0 = performance.now();

  // Seed N account (tenant tenantBase..tenantBase+N-1)
  const accounts: { id: string; tenantId: number }[] = [];
  for (let i = 1; i <= N; i++) {
    const tenantId = tenantBase + i - 1;
    const id = `${prefix}acc-${i}`;
    await touchTenant(tenantId, clientInstanceId);
    await measure("createAccount", () => createAccount({ id, label: `Bench ${i}`, tenantId }));
    accounts.push({ id, tenantId });
  }
  log(`seed xong: ${N} account, ${N * M} thread, ${K} tin, LLM giả ${llmDelayMs} ms, driver ${storeDriver()}`);

  let enqueued = 0;
  let turns = 0;
  let next = 0;
  const perTenant = getTuning("TENANT_MAX_CONCURRENT_TURNS");
  const concurrency = Math.max(1, Math.min(K, N * perTenant));

  const oneMessage = async (seq: number): Promise<void> => {
    const acc = accounts[seq % N]!;
    const threadIdx = Math.floor(seq / N) % M;
    const threadId = `${prefix}th-${seq % N}-${threadIdx}`;
    const userId = `${prefix}u-${seq % N}-${threadIdx}`;
    const release = await acquireTurnSlot(acc.tenantId);
    try {
      await measure("recordContactActivity", () => recordContactActivity(acc.id, userId, `Khách ${threadIdx}`));
      await measure("recordThreadActivity", () =>
        recordThreadActivity({ accountId: acc.id, threadId, threadType: 0, displayName: `Khách ${threadIdx}`, lastSenderName: "Khách" }),
      );
      await measure("appendMessage(user)", () =>
        appendMessage(acc.id, threadId, { role: "user", content: `Tin ${seq}: cho hỏi giá sản phẩm?`, senderName: "Khách", senderId: userId }),
      );
      const turnId = await measure("openAgentTurn", () => openAgentTurn(acc.id, threadId));
      await sleep(llmDelayMs); // LLM giả (stream 8 s ở production)
      await measure("finishAgentTurn", () =>
        finishAgentTurn(turnId, { inputTokens: 1500, outputTokens: 150, totalTokens: 1650, steps: 3, model: "bench/fake" }),
      );
      await measure("saveTurnTrace(3)", () => saveTurnTrace(turnId, fakeSteps(seq)));
      await measure("appendMessage(assistant)", () =>
        appendMessage(acc.id, threadId, { role: "assistant", content: `Trả lời cho tin ${seq}` }),
      );
      await measure("enqueueOutbox", () => enqueueOutbox(acc.tenantId, acc.id, botReplyEvent(acc.id, threadId, turnId, seq)));
      enqueued++;
      await measure("drainOutbox", () => drainOutbox());
      turns++;
    } finally {
      release();
    }
  };

  const workers: Promise<void>[] = [];
  for (let w = 0; w < concurrency; w++) {
    workers.push(
      (async () => {
        for (;;) {
          const seq = next++;
          if (seq >= K) return;
          await oneMessage(seq);
          if ((seq + 1) % Math.max(1, Math.floor(K / 10)) === 0) log(`  ${seq + 1}/${K} tin`);
        }
      })(),
    );
  }
  await Promise.all(workers);

  // Xả nốt event đang chờ retry (backoff 1-2 s): đưa "bây giờ" về tương lai để không phải đợi thật
  for (let i = 0; i < 100; i++) {
    const st = await benchOutboxStats(prefix);
    if (st.pending === 0) break;
    await measure("drainOutbox", () => drainOutbox(new Date(Date.now() + 3_600_000).toISOString()));
    await sleep(5);
  }
  const durationMs = performance.now() - t0;
  const lagSamples = lag.stop();
  if (typeof globalThis.gc === "function") globalThis.gc();
  const rssEnd = process.memoryUsage().rss;

  const ob = await benchOutboxStats(prefix);
  const outbox = {
    enqueued,
    sent: ob.sent,
    dead: ob.dead,
    pending: ob.pending,
    lost: enqueued - ob.sent - ob.dead - ob.pending,
    failedPosts,
    totalPosts,
  };

  if (opts.cleanup ?? true) {
    await cleanupBench(prefix, clientInstanceId, accounts.map((a) => a.id));
  }
  configureHubSink({ post: undefined, clientOptions: undefined });
  resetTenantQuota();

  const dbOpsMs: Record<string, Percentiles> = {};
  const all: number[] = [];
  for (const [name, arr] of dbOps) {
    dbOpsMs[name] = percentiles(arr);
    all.push(...arr);
  }
  const eventLoopLagMs = percentiles(lagSamples);
  const rss = {
    startMb: mb(rssStart),
    endMb: mb(rssEnd),
    deltaMb: mb(rssEnd - rssStart),
    perAccountMb: mb(Math.max(0, rssEnd - rssStart) / N),
  };
  const pass = {
    lagOk: eventLoopLagMs.p99 < LAG_P99_THRESHOLD_MS,
    rssOk: rss.perAccountMb < RSS_PER_ACCOUNT_THRESHOLD_MB,
    outboxOk: outbox.lost === 0 && outbox.dead === 0 && outbox.pending === 0,
    all: false,
  };
  pass.all = pass.lagOk && pass.rssOk && pass.outboxOk;

  const result: BenchResult = {
    driver: storeDriver(),
    options: { accounts: N, threadsPerAccount: M, messages: K, llmDelayMs, callbackFailRate: failRate },
    concurrency,
    durationMs: Math.round(durationMs),
    throughputPerSec: Math.round((K / (durationMs / 1000)) * 100) / 100,
    eventLoopLagMs,
    dbOpsMs,
    dbAllMs: percentiles(all),
    rss,
    outbox,
    turns,
    thresholds: { lagP99Ms: LAG_P99_THRESHOLD_MS, rssPerAccountMb: RSS_PER_ACCOUNT_THRESHOLD_MB },
    pass,
    suggestedK: { label: "[ƯỚC LƯỢNG]", value: null, basis: "" },
  };
  result.suggestedK = suggestK([result]);
  return result;
}

export function formatBenchMarkdown(r: BenchResult, suggestion = r.suggestedK): string {
  const dat = (ok: boolean) => (ok ? "đạt" : "KHÔNG đạt");
  const lines = [
    `### Bench ${r.driver} · N=${r.options.accounts} account · ${r.options.threadsPerAccount} thread/account · ${r.options.messages} tin · LLM giả ${r.options.llmDelayMs} ms · callback hỏng ${Math.round(r.options.callbackFailRate * 100)}%`,
    "",
    "| Chỉ số | Giá trị | Ngưỡng | Kết quả |",
    "|---|---:|---:|---|",
    `| Event-loop lag p50 / p95 / p99 (ms) | ${r.eventLoopLagMs.p50} / ${r.eventLoopLagMs.p95} / ${r.eventLoopLagMs.p99} | p99 < ${r.thresholds.lagP99Ms} | ${dat(r.pass.lagOk)} |`,
    `| RSS đầu → cuối (MB) | ${r.rss.startMb} → ${r.rss.endMb} (+${r.rss.deltaMb}) | | |`,
    `| RSS/account (MB) | ${r.rss.perAccountMb} | < ${r.thresholds.rssPerAccountMb} | ${dat(r.pass.rssOk)} |`,
    `| Throughput (tin/s, gồm LLM giả) | ${r.throughputPerSec} | | |`,
    `| Đồng thời tối đa | ${r.concurrency} | | |`,
    `| DB mọi thao tác p50 / p99 / max (ms) | ${r.dbAllMs.p50} / ${r.dbAllMs.p99} / ${r.dbAllMs.max} | | |`,
    `| Outbox: enqueued / sent / dead / pending / lost | ${r.outbox.enqueued} / ${r.outbox.sent} / ${r.outbox.dead} / ${r.outbox.pending} / ${r.outbox.lost} | lost = 0 | ${dat(r.pass.outboxOk)} |`,
    `| POST Hub giả: tổng / hỏng | ${r.outbox.totalPosts} / ${r.outbox.failedPosts} | | |`,
    `| Thời gian (s) | ${(r.durationMs / 1000).toFixed(1)} | | |`,
    "",
    "| Thao tác DB | n | p50 | p95 | p99 | max (ms) |",
    "|---|---:|---:|---:|---:|---:|",
  ];
  for (const [name, p] of Object.entries(r.dbOpsMs).sort(([, a], [, b]) => b.p99 - a.p99)) {
    lines.push(`| ${name} | ${p.n} | ${p.p50} | ${p.p95} | ${p.p99} | ${p.max} |`);
  }
  lines.push(
    "",
    `**K đề xuất (account/cell) ${suggestion.label}: ${suggestion.value ?? "chưa xác định"}** — ${suggestion.basis}`,
    "",
    "_Số trên là mô phỏng (không Zalo, không LLM thật) trên máy chạy bench; G-2 đòi đo lại trên cell thật sau cutover._",
  );
  return lines.join("\n");
}

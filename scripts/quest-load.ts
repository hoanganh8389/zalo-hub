/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 11:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B19 / T127-6 (doc 57 §1.3) — LOCAL load test of background-job waves. DEV ONLY (R-DIAG-LOCAL):
// a temporary data dir, no Zalo, no model, no Hub, never the production DB. Like scripts/bench-load.ts.
//
//   node --import tsx --import ./scripts/test-preload.mjs scripts/quest-load.ts [--tenants 2] [--jobs 3] [--min-ms 200] [--max-ms 800] [--rate429 0.1] [--slots 2]
//
// Runs the same jobs twice — limits.parallel = 1, then 3 — each job "3 independent look-ups, then a Word file". The fake step turn takes a REAL tenant
// slot (acquireTurnSlot, TENANT_MAX_CONCURRENT_TURNS = --slots) and waits a random min…max ms; a share of look-ups answer 429 once.
// It prints, per run: jobs verified, p50 / p95 job minutes, peak concurrent turns per tenant (must be ≤ slots), waves seen, 429 back-offs,
// and whether every job's events are 1…N with no gap. Pass when: all verified, peak ≤ slots, no gap, p95 at 3 ≤ p95 at 1.
import { bootWpTest } from "../src/wp-surface/wp-test-harness.js";

const arg = (k: string, d: number): number => {
  const i = process.argv.indexOf(`--${k}`);
  const n = i > 0 ? Number(process.argv[i + 1]) : NaN;
  return Number.isFinite(n) ? n : d;
};
const TENANTS = arg("tenants", 2);
const JOBS = arg("jobs", 3);
const MIN_MS = arg("min-ms", 200);
const MAX_MS = arg("max-ms", 800);
const RATE429 = arg("rate429", 0.1);
const SLOTS = arg("slots", 2);

const OWNER = "8f2c1a7d9b3e4f60a1b2c3d4e5f60718293a4b5c6d7e8f9012345678abcdef09";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PLAN = {
  goal: "Tra ba nguồn rồi viết báo cáo",
  steps: [
    { id: "tra_a", do: "Tìm nghiên cứu về chủ đề A", executor: "research.paper.search", out: "a" },
    { id: "tra_b", do: "Tìm nghiên cứu về chủ đề B", executor: "research.paper.search", out: "b" },
    { id: "tra_c", do: "Tìm nghiên cứu về chủ đề C", executor: "research.paper.search", out: "c" },
    { id: "viet", do: "Viết file Word tổng hợp A, B, C", executor: "document.write.create", in: ["a", "b", "c"], out: "f", depends_on: ["tra_a", "tra_b", "tra_c"] },
  ],
  assemble: { do: "Gửi file", deliver: "file" },
};
const KQ = (n: number) => `${n} nguồn\n<ket_qua>${JSON.stringify({ summary: `${n} nguồn`, data: { sources: Array.from({ length: n }, (_, k) => ({ title: `Bài ${k + 1}`, doi: `10.1/q${k}`, finding: "kq" })) } })}</ket_qua>`;
const pct = (xs: number[], p: number): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
};

async function main(): Promise<void> {
  const ctx = await bootWpTest({ LOG_LEVEL: "error", TENANT_MAX_CONCURRENT_TURNS: String(SLOTS) });
  process.env.QUEST = "on";
  const [St, R, Rv, Ex, Db, Tq] = await Promise.all([
    import("../src/jobs/quest-start.js"),
    import("../src/jobs/quest-runner.js"),
    import("../src/jobs/quest-review.js"),
    import("../src/executors/executor-registry.js"),
    import("../src/db/index.js"),
    import("../src/tenant/tenant-quota.js"),
  ]);
  const executors = Ex.loadExecutorRegistry().executors;
  const available = new Set(executors.flatMap((e) => e.cell_tools));
  let turn = 0;

  async function run(parallel: number) {
    process.env.QUEST_PARALLEL = String(parallel);
    R.resetWaveBackoff();
    const live = new Map<number, number>();
    const peak = new Map<number, number>();
    let waves = 0;
    let backoffs = 0;
    const limitedOnce = new Set<string>();
    const deps = (tenantId: number): import("../src/jobs/quest-runner.js").QuestDeps => ({
      runStep: async (i) => {
        const release = await Tq.acquireTurnSlot(tenantId);
        const n = (live.get(tenantId) ?? 0) + 1;
        live.set(tenantId, n);
        peak.set(tenantId, Math.max(peak.get(tenantId) ?? 0, n));
        try {
          await new Promise((r) => setTimeout(r, MIN_MS + Math.random() * Math.max(0, MAX_MS - MIN_MS)));
          const key = `${i.jobId}:${i.step.id}`;
          if (i.step.id !== "viet" && !limitedOnce.has(key) && Math.random() < RATE429) {
            limitedOnce.add(key);
            backoffs++;
            return { ok: false, text: "", toolsOk: [], toolsFailed: [], toolOutputs: [], files: [], usage: { tokens_in: 0, tokens_out: 0, ms: 1 }, errorCode: R.RATE_LIMITED };
          }
          if (i.step.id === "viet") {
            const k = (turn++ % 9) + 1;
            return { ok: true, text: "Bản Word.", toolsOk: ["create_word_document"], toolsFailed: [], toolOutputs: ["ok"], files: [{ outputId: `co_${String(k).repeat(24)}`, mediaId: `cm_${String(k).repeat(24)}`, name: "bao-cao.docx", mime: DOCX, family: `fv_load0000000${k}`, v: 1 }], usage: { tokens_in: 1, tokens_out: 1, ms: 1 } };
          }
          return { ok: true, text: KQ(2), toolsOk: ["search_scholar"], toolsFailed: [], toolOutputs: ["x"], files: [], usage: { tokens_in: 1, tokens_out: 1, ms: 1 } };
        } finally {
          live.set(tenantId, (live.get(tenantId) ?? 1) - 1);
          release();
        }
      },
      review: async (i) => Rv.buildReview(JSON.stringify({ checks: [{ id: "dung_viec", ask: "?", result: "pass", note: "" }], verdict: "pass", fix: null }), { ...i, modelName: "t", now: () => new Date() }),
      contentOf: async () => ({ text: "nội dung" }),
      send: async () => true,
      sendLink: async () => true,
      journalOfOutputs: async (_s, ids) => Object.fromEntries(ids.map((id, n) => [id, 9000 + n])),
      journalRecord: async () => 9999,
      findDraft: async () => null,
      getDraft: async () => null,
      recentDocs: () => [],
      deliver: async () => true,
      sleep: async () => {},
      now: () => Date.now(),
    });
    const jobs: { tenantId: number; jobId: string }[] = [];
    for (let t = 1; t <= TENANTS; t++) {
      for (let j = 0; j < JOBS; j++) {
        const tenantId = 9100 + t;
        const threadId = String(5_000_000_000 + parallel * 1000 + t * 100 + j);
        await St.startQuest({ tenantId, accountId: `10090${t}`, threadId, userRef: OWNER, turnRef: `load:${parallel}:${t}:${j}`, text: "tra ba nguồn rồi viết báo cáo", recent: [], tasks: [], executors, available, llm: async () => JSON.stringify(PLAN), modelName: "t", deps: deps(tenantId), autoRun: false });
        const row = await Db.getDb().get<{ job_id: string }>("SELECT job_id FROM assistant_jobs WHERE tenant_id = ? ORDER BY created_at DESC, job_id DESC LIMIT 1", [tenantId]);
        jobs.push({ tenantId, jobId: row!.job_id });
      }
    }
    const t0 = Date.now();
    const minutes: number[] = [];
    await Promise.all(
      jobs.map(async (j) => {
        const s = Date.now();
        await R.runQuestJob(j.tenantId, j.jobId, deps(j.tenantId));
        minutes.push((Date.now() - s) / 60_000);
      }),
    );
    let verified = 0;
    let gaps = 0;
    for (const j of jobs) {
      const st = await Db.getDb().get<{ status: string; event_seq: number }>("SELECT status, event_seq FROM assistant_jobs WHERE job_id = ?", [j.jobId]);
      if (st?.status === "completed_verified") verified++;
      const evs = await Db.getDb().all<{ payload: string }>("SELECT payload FROM outbox WHERE event = 'job_event' AND payload LIKE ?", [`%${j.jobId}%`]);
      const seqs = evs.map((e) => (JSON.parse(e.payload) as { seq: number }).seq).sort((a, b) => a - b);
      if (seqs.length && seqs.some((s, k) => s !== k + 1)) gaps++;
      const traces = await Db.getDb().all<{ trace_json: string | null }>("SELECT trace_json FROM assistant_job_attempts WHERE job_id = ?", [j.jobId]);
      waves += new Set(traces.map((x) => (x.trace_json ? (JSON.parse(x.trace_json) as { wave?: { id?: string } | null }).wave?.id : null)).filter(Boolean)).size;
    }
    return { parallel, jobs: jobs.length, verified, wall_s: Math.round((Date.now() - t0) / 100) / 10, p50_min: Math.round(pct(minutes, 50) * 1000) / 1000, p95_min: Math.round(pct(minutes, 95) * 1000) / 1000, peak_per_tenant: Math.max(...peak.values()), slots: SLOTS, waves, backoffs_429: backoffs, event_gaps: gaps };
  }

  const one = await run(1);
  const three = await run(3);
  console.table([one, three]);
  const ok = [one, three].every((r) => r.verified === r.jobs && r.peak_per_tenant <= SLOTS && r.event_gaps === 0) && three.p95_min <= one.p95_min;
  console.log(ok ? "T127-6 PASS (local): every job verified, turns ≤ slots, events continuous, p95 at parallel 3 ≤ p95 at 1" : "T127-6 FAIL — see the table");
  await ctx.close();
  process.exit(ok ? 0 : 1);
}

void main().catch((err) => {
  console.error(err);
  process.exit(2);
});

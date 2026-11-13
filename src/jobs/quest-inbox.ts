// @axis twin-agent-axis@1 surface zalo_personal
import { getCellTuning, getTuningForAccount } from "../config/runtime-tuning-settings.js";
import { getDb } from "../db/index.js";
import { createLogger } from "../shared/logger.js";
import { getSteps, setStepCheckpoint, stepCheckpointOf } from "./job-store.js";
import type { Continuation, Gate } from "./quest-contracts.js";
import { continuationOpen } from "./quest-continuation.js"; // S127-FB5
import { GATE_ACCEPT, GATE_CANCEL, GATE_FIX, GATE_GATHER_MS, GATE_REMIND_BEFORE_MS, classifyGateReply, gateReminderText } from "./quest-gate.js";
import { addQuestNote, cancelQuestJob, closeStaleQuestJob, controlOf, loadQuest, questControl, questResolveGate, supersedeQuestJob, type QuestDeps } from "./quest-runner.js";

const log = createLogger("quest-inbox");

/**
 * PHASE-0.125 Q1.7 C1 (D125-16, doc 30 §4.3) — the job INBOX of a 1-1 owner chat (stateful half of the owner gate):
 *   - `findOpenGate` / `findActiveQuestJob`: the job of THIS chat (one per chat, Q125-12);
 *   - `handleGateReply`: the owner's message while the job waits — number / "ok" / "huỷ" act at once; information is gathered for 20 s
 *     (Q125-11; "xong / làm đi" flushes) and then the step runs again with it;
 *   - `armGateTimers`: one reminder 5 minutes before the deadline, the default on timeout (Q125-9). Timers are RAM; the boot re-arms them
 *     from the checkpoint (resumeQuestJobs ⇒ onGateOpened), so a restart never loses a waiting question or the gathered words.
 * Never throws to the caller.
 */
// [2026-10-21 10:58 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 — new file.

const OPEN = ["queued", "running", "waiting_approval", "retryable_failed", "blocked_permission"];
const timers = new Map<string, ReturnType<typeof setTimeout>[]>();
const gathering = new Map<string, ReturnType<typeof setTimeout>>();

type JobRef = { tenantId: number; jobId: string; goal: string };

type ChatJobRow = { job_id: string; status: string; contract_json: string; updated_at: string; lease_until: string | null };
async function jobsOfChat(tenantId: number, accountId: string, threadId: string, statuses: readonly string[]): Promise<ChatJobRow[]> {
  const marks = statuses.map(() => "?").join(", ");
  const rows = await getDb().all<ChatJobRow>(
    `SELECT job_id, status, contract_json, updated_at, lease_until FROM assistant_jobs WHERE tenant_id = ? AND skill_id LIKE 'plan:%' AND status IN (${marks}) ORDER BY created_at DESC LIMIT 10`,
    [tenantId, ...statuses],
  );
  return rows.filter((r) => {
    const q = loadQuest(r.contract_json, tenantId);
    return !!q && q.seed.accountId === accountId && q.seed.threadId === threadId;
  });
}

// [2026-10-24 09:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-1 (owner case 2026-10-23 22:31–22:56, account 100006): job_mvl3a72o… sat in waiting_approval with NO open question
// since 21:53; the inbox called it "việc đang làm", so the owner's answer and "Ok triển đi" became notes no step would ever read (notes = 2). An open status is not enough:
// a job is LIVE only when something will move it without the owner, or it is asking the owner right now. Stale jobs never take notes and never trigger the switch question.
// [2026-10-24 09:12 AM Johnny Chu - Chu Hoàng Anh] owner 2026-10-24: a stalled job closes after 20 min by default; both knobs are tuning keys (dashboard, per number; cross-check live ≤ close)
const clampMin = (v: unknown, lo: number, hi: number, dflt: number): number => {
  const n = Number(v);
  return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n) : dflt;
};
/** minutes without a lease / activity after which an open job is not "running" any more (tuning QUEST_LIVE_MIN, 5…240, default 20) */
export function questLiveMin(accountId?: string): number {
  try {
    return clampMin(accountId ? getTuningForAccount(accountId, "QUEST_LIVE_MIN") : getCellTuning("QUEST_LIVE_MIN"), 5, 240, 20);
  } catch {
    return 20;
  }
}
/** minutes a stale job stays open before the owner's next message closes it partial (tuning QUEST_STALE_CLOSE_MIN, 5…4320, default 20) */
export function questStaleCloseMin(accountId?: string): number {
  try {
    return clampMin(accountId ? getTuningForAccount(accountId, "QUEST_STALE_CLOSE_MIN") : getCellTuning("QUEST_STALE_CLOSE_MIN"), 5, 4320, 20);
  } catch {
    return 20;
  }
}
export type JobLiveWhy = "running" | "recent" | "asks_owner" | "paused" | "waits_owner" | "idle" | "no_permission";
export type JobLiveness = { live: boolean; why: JobLiveWhy; idle_min: number };
/**
 * PURE — is an open job really being worked on? From the assistant_jobs row alone (status · updated_at · lease_until) plus two optional facts:
 * `openGate` (a step waits on an unresolved owner question — `hasOpenGate`) and `paused` (the owner paused it — `controlOf`). Without them a waiting job counts as stale.
 *   running with a lease in the future ⇒ live (running) · queued / running / retryable_failed touched within QUEST_LIVE_MIN ⇒ live (recent)
 *   waiting_approval with an open question ⇒ live (asks_owner) · paused ⇒ live (paused)
 *   waiting_approval without a question ⇒ stale (waits_owner) · blocked_permission ⇒ stale (no_permission) · anything else idle ⇒ stale (idle)
 */
export function jobLiveness(job: { status: string; updated_at: string; lease_until?: string | null }, nowMs: number, opts: { openGate?: boolean; paused?: boolean; liveMin?: number } = {}): JobLiveness {
  const touched = Date.parse(job.updated_at);
  const idle_min = Number.isFinite(touched) ? Math.max(0, Math.floor((nowMs - touched) / 60_000)) : 0;
  const lease = job.lease_until ? Date.parse(job.lease_until) : NaN;
  if (job.status === "running" && Number.isFinite(lease) && lease > nowMs) return { live: true, why: "running", idle_min };
  if (job.status === "waiting_approval" && opts.openGate) return { live: true, why: "asks_owner", idle_min };
  if (opts.paused) return { live: true, why: "paused", idle_min };
  if (job.status === "waiting_approval") return { live: false, why: "waits_owner", idle_min };
  if (job.status === "blocked_permission") return { live: false, why: "no_permission", idle_min };
  if (["queued", "running", "retryable_failed"].includes(job.status) && idle_min < (opts.liveMin ?? questLiveMin())) return { live: true, why: "recent", idle_min };
  return { live: false, why: "idle", idle_min };
}

/** a step of this job waits on an unresolved owner question */
export async function hasOpenGate(jobId: string): Promise<boolean> {
  for (const s of await getSteps(jobId).catch(() => [])) {
    const g = stepCheckpointOf(s)?.gate;
    if (s.status === "waiting_approval" && g && !g.resolved) return true;
  }
  return false;
}

export type ActiveJob = JobRef & { status: string; live: boolean; why: JobLiveWhy; idleMin: number };
/** the job of this chat that is not finished (Q125-12: at most one) + whether it is really being worked on (W6-1) */
export async function findActiveQuestJob(tenantId: number, accountId: string, threadId: string, nowMs = Date.now()): Promise<ActiveJob | null> {
  const r = (await jobsOfChat(tenantId, accountId, threadId, OPEN).catch(() => []))[0];
  const q = r ? loadQuest(r.contract_json, tenantId) : null;
  if (!r || !q) return null;
  const openGate = r.status === "waiting_approval" ? await hasOpenGate(r.job_id) : false;
  const paused = (await controlOf(tenantId, r.job_id).catch(() => null))?.paused === true;
  const lv = jobLiveness(r, nowMs, { openGate, paused, liveMin: questLiveMin(accountId) });
  return { tenantId, jobId: r.job_id, goal: q.plan.goal, status: r.status, live: lv.live, why: lv.why, idleMin: lv.idle_min };
}

/** the open owner question of this chat, if any */
export async function findOpenGate(tenantId: number, accountId: string, threadId: string): Promise<(JobRef & { gate: Gate; stepId: string; /** S127-FB3: the broken step's continuation when the gate is a `continue` one */ continuation?: Continuation }) | null> {
  for (const r of await jobsOfChat(tenantId, accountId, threadId, ["waiting_approval"]).catch(() => [])) {
    for (const s of await getSteps(r.job_id)) {
      const ck = stepCheckpointOf(s);
      const g = ck?.gate;
      if (s.status === "waiting_approval" && g && !g.resolved) return { tenantId, jobId: r.job_id, goal: loadQuest(r.contract_json, tenantId)?.plan.goal ?? "", gate: g, stepId: s.step_id, ...(ck?.continuation ? { continuation: ck.continuation } : {}) };
    }
  }
  return null;
}

async function saveGate(jobId: string, stepId: string, patch: (g: Gate) => Gate): Promise<Gate | null> {
  const row = (await getSteps(jobId)).find((s) => s.step_id === stepId);
  const ck = row ? stepCheckpointOf(row) : null;
  if (!ck?.gate || ck.gate.resolved) return null;
  const gate = patch(ck.gate);
  return (await setStepCheckpoint(jobId, stepId, { output: ck.output, reviews: ck.reviews, gate })) ? gate : null;
}

function clearTimers(jobId: string): void {
  for (const t of timers.get(jobId) ?? []) clearTimeout(t);
  timers.delete(jobId);
  const g = gathering.get(jobId);
  if (g) clearTimeout(g);
  gathering.delete(jobId);
}

async function sendFor(tenantId: number, jobId: string, deps: QuestDeps, text: string): Promise<void> {
  if (!text) return;
  const raw = await getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  const q = raw ? loadQuest(raw.contract_json, tenantId) : null;
  if (q) await deps.send(q.seed, text).catch(() => false);
}

/** resolve + stop the timers of this job; the returned sentence is for the chat */
async function resolve(tenantId: number, jobId: string, n: number | null, text: string, by: "owner" | "default" | "timeout", deps: QuestDeps): Promise<string> {
  clearTimers(jobId);
  const r = await questResolveGate(tenantId, jobId, { n, text, by }, deps).catch((err: unknown) => {
    log.warn({ jobId, err: err instanceof Error ? err.message.slice(0, 160) : String(err) }, "Không chạy tiếp được việc nền sau câu trả lời");
    return { state: "none" as const, text: "" };
  });
  return r.text;
}

/** the gathered words (Q125-11) ⇒ one fix round */
async function flush(tenantId: number, jobId: string, stepId: string, deps: QuestDeps): Promise<string> {
  const row = (await getSteps(jobId)).find((s) => s.step_id === stepId);
  const g = row ? stepCheckpointOf(row)?.gate : undefined;
  if (!g || g.resolved) return "";
  return resolve(tenantId, jobId, GATE_FIX, g.answers.map((a) => a.text).join("\n"), "owner", deps);
}

function armGather(tenantId: number, jobId: string, stepId: string, deps: QuestDeps, ms = GATE_GATHER_MS): void {
  if (gathering.has(jobId)) return; // the window runs from the FIRST message (not sliding)
  const t = setTimeout(() => {
    gathering.delete(jobId);
    void flush(tenantId, jobId, stepId, deps).then((text) => sendFor(tenantId, jobId, deps, text));
  }, ms);
  t.unref?.();
  gathering.set(jobId, t);
}

/**
 * The owner wrote while the job waits. Returns the reply of the turn (cell words, no model), or null when this chat has no open question.
 * `pick 2` with no words keeps waiting for the information (the window starts at the first words).
 */
export async function handleGateReply(tenantId: number, accountId: string, threadId: string, text: string, deps: QuestDeps): Promise<string | null> {
  const open = await findOpenGate(tenantId, accountId, threadId);
  if (!open) return null;
  const rep = classifyGateReply(text, open.gate);
  log.info({ jobId: open.jobId, askId: open.gate.ask_id, kind: rep.kind, n: rep.kind === "pick" ? rep.n : null, gathered: open.gate.answers.length }, "Tin của chủ cho câu hỏi việc nền");
  // [2026-10-24 05:23 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-14/15 (R-ONE-ASK) — the confirm card: ok / 1 / "chạy đi" ⇒ run the chain; huỷ / 0 ⇒ cancel; ANY other words
  // (the owner changes the request) ⇒ this card is dropped quietly and the words run as a normal turn (a new plan, a new card) — never runs without an explicit ok
  if (open.gate.kind === "start") {
    if (rep.kind === "ok" || rep.kind === "go" || (rep.kind === "pick" && rep.n === GATE_ACCEPT)) return resolve(tenantId, open.jobId, GATE_ACCEPT, "", "owner", deps);
    if (rep.kind === "cancel" || (rep.kind === "pick" && rep.n === GATE_CANCEL)) return resolve(tenantId, open.jobId, GATE_CANCEL, "", "owner", deps);
    clearTimers(open.jobId);
    await cancelQuestJob(tenantId, open.jobId, "owner_reworded", deps, null).catch(() => false);
    log.info({ jobId: open.jobId, askId: open.gate.ask_id }, "Chủ nhắn khác thay vì xác nhận — bỏ thẻ, tin chạy như lượt thường");
    return null;
  }
  if (rep.kind === "ok") return resolve(tenantId, open.jobId, open.gate.default ?? GATE_ACCEPT, "", "owner", deps);
  if (rep.kind === "cancel") return resolve(tenantId, open.jobId, GATE_CANCEL, "", "owner", deps);
  if (rep.kind === "go") {
    if (open.gate.answers.length) return flush(tenantId, open.jobId, open.stepId, deps);
    return resolve(tenantId, open.jobId, open.gate.default ?? GATE_ACCEPT, "", "owner", deps);
  }
  if (rep.kind === "pick" && rep.n !== GATE_FIX) return resolve(tenantId, open.jobId, rep.n, rep.text, "owner", deps);
  // information (or "2" with / without words): gather it
  const words = rep.text;
  if (!words.trim()) return `📝 Dạ, anh nhắn em điều cần thêm / cần sửa nhé — em gom trong ${GATE_GATHER_MS / 1000} giây rồi sửa ngay.`;
  const at = new Date(deps.now()).toISOString();
  const g = await saveGate(open.jobId, open.stepId, (cur) => ({ ...cur, answers: [...cur.answers, { at, text: words.slice(0, 500) }].slice(-10) }));
  if (!g) return null;
  armGather(tenantId, open.jobId, open.stepId, deps);
  return g.answers.length === 1 ? `📝 Dạ em ghi nhận. ${GATE_GATHER_MS / 1000} giây nữa em sửa tiếp — anh nhắn thêm, hoặc nhắn "xong" để em làm ngay.` : "📝 Em ghi thêm.";
}

/** reminder 5 minutes before the deadline, the default at the deadline; gathered words left from before a restart are flushed */
export function armGateTimers(tenantId: number, jobId: string, gate: Gate, deps: QuestDeps): void {
  clearTimers(jobId);
  if (gate.resolved) return;
  const now = deps.now();
  const end = Date.parse(gate.expires_at);
  const list: ReturnType<typeof setTimeout>[] = [];
  const at = (ms: number, fn: () => void) => {
    const t = setTimeout(fn, Math.max(0, ms));
    t.unref?.();
    list.push(t);
  };
  // [2026-10-24 05:23 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-16 — no "⏰ còn 5 phút nữa" reminder any more (the confirm card / the broken-step question say their rule once);
  // only an old-style gate still open from before this build keeps its reminder
  if (!gate.reminded_at && gate.kind !== "start" && gate.kind !== "continue" && gate.kind !== "info" && gate.kind !== "decide" && end - GATE_REMIND_BEFORE_MS > now) {
    at(end - GATE_REMIND_BEFORE_MS - now, () => {
      void (async () => {
        const g = await saveGate(jobId, gate.step_id, (cur) => ({ ...cur, reminded_at: new Date(deps.now()).toISOString() }));
        if (g) await sendFor(tenantId, jobId, deps, gateReminderText(g));
      })();
    });
  }
  at(end - now, () => {
    void (async () => {
      const row = (await getSteps(jobId)).find((s) => s.step_id === gate.step_id);
      const g = row ? stepCheckpointOf(row)?.gate : undefined;
      if (!g || g.resolved) return;
      // words already gathered win over the default: the owner did answer
      const text = g.answers.length ? await flush(tenantId, jobId, g.step_id, deps) : await resolve(tenantId, jobId, g.default, "", "timeout", deps);
      await sendFor(tenantId, jobId, deps, text);
    })();
  });
  timers.set(jobId, list);
  if (gate.answers.length) armGather(tenantId, jobId, gate.step_id, deps);
}

// [2026-10-24 10:06 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-14 (owner 10:0x "context gẫy", turn 13937 09:47): a marketing-plan request was planned as the CONTINUATION of yesterday's broken job
// «Đọc và tóm tắt file mới tải lên thành một file Excel» (<viec_truoc>, S127-FB5) — any reusable broken job of the chat was attached. Now only a related one: ≥ 2 shared content words,
// or the owner says "tiếp / việc trước / bản đó". PURE.
const GOAL_STOP = new Set(["file", "excel", "word", "pdf", "bang", "tong", "hop", "thanh", "mot", "cac", "nhung", "cho", "cua", "voi", "trong", "lam", "tao", "viet", "doc", "tom", "tat", "gui", "len", "moi", "tai", "anh", "chi", "boss", "viec", "theo", "skill", "duyet", "thong", "tin", "nay", "do", "dua", "vao", "ket", "qua", "cung", "duoc", "khi", "nhieu", "hang", "ra"]);
const goalWords = (s: string): Set<string> => new Set(normText(s).split(" ").filter((w) => w.length >= 3 && !GOAL_STOP.has(w)));
export function goalsRelated(newText: string, oldGoal: string): boolean {
  const t = normText(newText);
  if (/\b(lam tiep|tiep tuc|viec truoc|viec cu|ban do|ban truoc|file do|cai do|noi tiep)\b/.test(t)) return true;
  const a = goalWords(newText);
  let shared = 0;
  for (const w of goalWords(oldGoal)) if (a.has(w)) shared++;
  return shared >= 2;
}

/** W6-2: a stale job of this chat (not live) is closed partial — after QUEST_STALE_CLOSE_MIN when the owner writes, or at once when a new job replaces it */
export async function closeStaleJob(a: ActiveJob, code: "stale_closed" | "replaced_stale"): Promise<boolean> {
  if (a.live) return false;
  clearTimers(a.jobId);
  return closeStaleQuestJob(a.tenantId, a.jobId, code).catch(() => false);
}

/** Q125-12 / Q125-15 — a new multi-step request in this chat replaces the job that was open here (found BEFORE the new job was made) */
export async function replaceQuestJob(a: JobRef, deps: QuestDeps): Promise<JobRef | null> {
  const tenantId = a.tenantId;
  clearTimers(a.jobId);
  // [2026-10-23 12:31 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB5 (RF-6): a job waiting on its BROKEN step is superseded (ends partial, products kept), not cancelled
  if (await supersedeQuestJob(tenantId, a.jobId, deps).catch(() => false)) return a;
  const ok = await cancelQuestJob(tenantId, a.jobId, "replaced", deps, `⏹ Em dừng việc «${a.goal.slice(0, 80)}» để làm việc anh vừa nhờ.`).catch(() => false);
  return ok ? a : null;
}

/**
 * [2026-10-23 12:31 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB5 (RF-6, Q-FB-5) — the job of this chat a NEW job may continue: its broken step is still open, or it
 * ended by the owner's "2" / the timeout and the 24 h window has not passed. Newest first; null = nothing to continue.
 */
export async function findContinuable(tenantId: number, accountId: string, threadId: string, nowMs: number): Promise<(JobRef & { continuation: Continuation }) | null> {
  const now = new Date(nowMs);
  for (const r of await jobsOfChat(tenantId, accountId, threadId, ["waiting_approval", "completed_partial"]).catch(() => [])) {
    for (const s of await getSteps(r.job_id)) {
      const c = stepCheckpointOf(s)?.continuation;
      if (!c) continue;
      const stillOpen = !c.resolved && continuationOpen(c, now);
      const endedButReusable = !!c.resolved && (c.resolved.by === "timeout" || c.resolved.n === GATE_FIX) && now.getTime() < Date.parse(c.expires_at);
      if (stillOpen || endedButReusable) return { tenantId, jobId: r.job_id, goal: loadQuest(r.contract_json, tenantId)?.plan.goal ?? "", continuation: c };
    }
  }
  return null;
}

// ── C2: the owner writes while the job RUNS (no question open) ─────────────────────────────────────────────────────────
// [2026-10-21 11:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 C2 (doc 30 §4.3) — "tới đâu rồi" is answered from the job rows (no model); "huỷ" cancels;
// "ok / cảm ơn" gets a one-line status instead of a second voice; other words are either a note for the job (applied at the next step boundary) or
// another topic (normal chat turn, with a context line). New multi-step requests still replace the job through the background door (Q125-12/15).

export type RunningKind = "status" | "cancel" | "ack" | "pause" | "resume" | "maybe";
const STATUS_RE = /\b(toi dau|den dau|xong chua|lam toi|lam den|dang lam gi|tien do|con lau|bao lau|sao roi|the nao roi|chay toi)\b/;
const CANCEL_JOB = new Set(["huy", "huy di", "huy viec", "huy viec nay", "dung", "dung lai", "dung viec", "thoi", "thoi khoi", "stop", "cancel"]);
// [2026-10-24 09:02 AM Johnny Chu - Chu Hoàng Anh] W6-5: + the "go" words ("ok triển đi" was a note on 2026-10-23 22:38) — while a job runs they get the status line, never a note
const ACK = new Set(["ok", "oke", "okay", "u", "uh", "um", "uk", "duoc", "dc", "thanks", "thank you", "thanks em", "cam on", "cam on em", "tot", "good", "nice", "trien di", "ok trien di", "trien khai di", "ok trien khai di", "lam di", "ok lam di", "lam luon", "ok lam luon", "chot", "ok chot", "go"]);
// [2026-10-21 09:00 PM Johnny Chu - Chu Hoàng Anh] C3 (D125-19): pause / resume by words too (the Quest Map has the same buttons)
const PAUSE = new Set(["tam dung", "tam dung di", "tam dung lai", "dung tam", "tam ngung", "ngung tam", "khoan da", "cho da", "pause"]);
const RESUME = new Set(["chay tiep", "chay tiep di", "tiep tuc", "tiep tuc di", "lam tiep", "lam tiep di", "tiep di", "resume", "chay lai"]);

const normText = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** a message while the job runs (pure, no model) */
export function classifyRunningText(text: string): RunningKind {
  const t = normText(text);
  if (!t) return "maybe";
  if (CANCEL_JOB.has(t)) return "cancel";
  if (PAUSE.has(t)) return "pause";
  if (RESUME.has(t)) return "resume";
  if (ACK.has(t)) return "ack";
  if (t.split(" ").length <= 10 && STATUS_RE.test(t)) return "status";
  return "maybe";
}

/** [2026-10-21 09:12 PM Johnny Chu - Chu Hoàng Anh] C3: "làm lại bước 2: thêm nguồn Việt Nam" ⇒ { n: 2, text } (pure, one pattern; anything else ⇒ null) */
export function redoOf(text: string): { n: number; text: string } | null {
  const m = /^lam lai buoc (\d{1,2})\b/.exec(normText(text));
  if (!m) return null;
  const at = text.search(/\d/);
  return { n: Number(m[1]), text: text.slice(at).replace(/^\d{1,2}\s*[:,.\-–]?\s*/, "").trim().slice(0, 500) };
}

/** one line: where the job is (from its rows, never a model) */
export async function questStatusLine(tenantId: number, jobId: string): Promise<string> {
  const raw = await getDb().get<{ contract_json: string; status: string }>("SELECT contract_json, status FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  const q = raw ? loadQuest(raw.contract_json, tenantId) : null;
  if (!raw || !q) return "";
  const rows = await getSteps(jobId);
  const done = q.plan.steps.filter((s) => rows.find((r) => r.step_id === s.id)?.status === "completed_verified").length;
  const now = q.plan.steps.find((s) => ["running", "unknown", "pending"].includes(rows.find((r) => r.step_id === s.id)?.status ?? "pending"));
  const paused = (await controlOf(tenantId, jobId))?.paused === true;
  // W6-1: a job that is open but not moving says so (was "đang làm bước …" for a job stuck since hours)
  const job = await getDb().get<{ updated_at: string; lease_until: string | null }>("SELECT updated_at, lease_until FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]).catch(() => undefined);
  const lv = job ? jobLiveness({ status: raw.status, ...job }, Date.now(), { paused, openGate: raw.status === "waiting_approval" ? await hasOpenGate(jobId) : false }) : null;
  if (lv && !lv.live) {
    const vi = lv.why === "waits_owner" ? "chờ anh duyệt" : lv.why === "no_permission" ? "thiếu quyền" : raw.status === "retryable_failed" ? "lỗi, chưa chạy lại" : "không còn chạy";
    return `⏸ Việc «${q.plan.goal.slice(0, 80)}» đang DỪNG ở bước ${now?.n ?? "?"}/${q.plan.steps.length} (${vi}) đã ${lv.idle_min} phút, xong ${done}/${q.plan.steps.length}. Anh nhắn "huỷ" để đóng việc này, hoặc nhắn việc mới — em làm việc mới ngay.`;
  }
  const where = paused ? `đang TẠM DỪNG ở bước ${now?.n ?? "?"}/${q.plan.steps.length} — anh nhắn "chạy tiếp" khi muốn em làm tiếp` : now ? `đang làm bước ${now.n}/${q.plan.steps.length}: ${now.do.slice(0, 90)}` : "đang ghép kết quả";
  return `🔄 Việc «${q.plan.goal.slice(0, 80)}» ${where} (xong ${done}/${q.plan.steps.length}). Em báo ngay khi xong. (không cần trả lời)`;
}

/**
 * The owner wrote while the job runs. Returns the turn reply, or null = not handled here (`maybe`: the caller decides note vs other topic).
 */
export async function handleRunningReply(tenantId: number, jobId: string, text: string, deps: QuestDeps): Promise<string | null> {
  const again = redoOf(text);
  if (again) {
    const raw = await getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
    const step = raw ? loadQuest(raw.contract_json, tenantId)?.plan.steps.find((s) => s.n === again.n) : undefined;
    log.info({ jobId, kind: "redo", n: again.n }, "Tin của chủ lúc việc nền đang chạy");
    return step ? (await questControl(tenantId, jobId, "redo", deps, { stepId: step.id, text: again.text })).text : `Việc này không có bước ${again.n} ạ.`;
  }
  const k = classifyRunningText(text);
  log.info({ jobId, kind: k }, "Tin của chủ lúc việc nền đang chạy");
  if (k === "maybe") return null;
  if (k === "pause" || k === "resume") return (await questControl(tenantId, jobId, k, deps)).text;
  if (k === "cancel") {
    clearTimers(jobId);
    const raw = await getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
    const goal = raw ? (loadQuest(raw.contract_json, tenantId)?.plan.goal ?? "") : "";
    const ok = await cancelQuestJob(tenantId, jobId, "owner_cancel", deps, null).catch(() => false);
    return ok ? `⏹ Dạ, em dừng việc «${goal.slice(0, 80)}» theo ý anh.` : null;
  }
  return questStatusLine(tenantId, jobId);
}

/**
 * a note for the running job ⇒ queued (applied at the next step boundary).
 * [2026-10-24 09:02 AM Johnny Chu - Chu Hoàng Anh] W6-3: only a LIVE job with a step still ahead takes a note (null otherwise ⇒ the turn runs as usual), and the reply
 * names the job and the step the note goes to — "việc đang làm" alone let a note land on a job the owner did not mean.
 */
export async function noteForRunningJob(tenantId: number, jobId: string, text: string, deps: QuestDeps): Promise<string | null> {
  const raw = await getDb().get<{ contract_json: string; status: string; updated_at: string; lease_until: string | null }>("SELECT contract_json, status, updated_at, lease_until FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]).catch(() => undefined);
  const q = raw ? loadQuest(raw.contract_json, tenantId) : null;
  if (!raw || !q) return null;
  const paused = (await controlOf(tenantId, jobId).catch(() => null))?.paused === true;
  if (!jobLiveness(raw, deps.now(), { paused, openGate: raw.status === "waiting_approval" ? await hasOpenGate(jobId) : false }).live) return null;
  const rows = await getSteps(jobId);
  const next = q.plan.steps.find((s) => ["pending", "running", "unknown"].includes(rows.find((r) => r.step_id === s.id)?.status ?? "pending"));
  if (!next) return null;
  const ok = await addQuestNote(tenantId, jobId, text, new Date(deps.now()).toISOString()).catch(() => false);
  if (!ok) return null;
  return `📝 Dạ em ghi ý này cho việc «${q.plan.goal.slice(0, 70)}» — áp vào bước ${next.n}/${q.plan.steps.length} (${next.do.slice(0, 60)}). (không cần trả lời)`;
}

/** model question: is this message about the job that runs, or another topic? (router / fast model; any doubt ⇒ other topic) */
export async function isAboutJob(text: string, goal: string, llm: ((system: string, user: string, opts?: { maxTokens?: number; timeoutMs?: number }) => Promise<string>) | null): Promise<boolean> {
  if (!llm) return false;
  try {
    const raw = await llm(
      'Bạn là bộ phân loại tin của trợ lý trên Zalo. Trợ lý đang làm một việc nền cho chủ. Hỏi: tin mới của chủ có phải là BỔ SUNG / SỬA / YÊU CẦU THÊM cho chính việc đó không (không phải câu hỏi khác, chuyện khác)? Trả về DUY NHẤT JSON {"about_job":true} hoặc {"about_job":false}.',
      `VIỆC ĐANG LÀM: ${goal.slice(0, 200)}\n\nTIN MỚI CỦA CHỦ:\n${text.slice(0, 600)}`,
      { maxTokens: 200, timeoutMs: 10_000 },
    );
    return /"about_job"\s*:\s*true/i.test(raw);
  } catch {
    return false;
  }
}

/** job-file lock of a normal chat turn (Q125-13): the file families the open job made */
export async function questFileLock(tenantId: number, jobId: string): Promise<{ jobId: string; goal: string; families: string[] } | null> {
  const raw = await getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  const q = raw ? loadQuest(raw.contract_json, tenantId) : null;
  if (!q) return null;
  const families = new Set<string>();
  for (const r of await getSteps(jobId)) {
    const ref = stepCheckpointOf(r)?.output.artifact_ref ?? "";
    const m = /^fv:([^:]+):v\d+$/.exec(ref);
    if (m) families.add(m[1]!);
  }
  return { jobId, goal: q.plan.goal, families: [...families] };
}

// ── C2: answers from the QUEST MAP (owner panel → site → Hub → cell, Q125-17) ───────────────────────────────────────────
// [2026-10-21 11:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 C2 — the same decisions as a Zalo reply, typed on the map: an option / words for the open
// question (no 20 s gathering: the form is one message), and corrections of the "em tạm hiểu" assumptions (they become notes for the next step).

/** the open question of THIS job answered from the map; null = the job has no open question with that id */
export async function answerGateFromMap(tenantId: number, jobId: string, askId: string, n: number | null, text: string, deps: QuestDeps): Promise<string | null> {
  const rows = await getSteps(jobId);
  const open = rows.map((r) => ({ r, g: stepCheckpointOf(r)?.gate })).find((x) => x.r.status === "waiting_approval" && x.g && !x.g.resolved);
  if (!open?.g || open.g.ask_id !== askId) return null;
  const choice = n ?? (text.trim() ? GATE_FIX : open.g.default ?? GATE_ACCEPT);
  // S127-FB6: "làm tiếp trong chat" needs a chat turn — the Map cannot run one; the question stays open and the owner is told where to say "ok"
  if (open.g.kind === "continue" && choice === GATE_ACCEPT) return "Để em làm tiếp ngay, anh nhắn «ok» trong Zalo — bước này em làm như một lượt chat thường. Trên bản đồ anh chỉ chọn được 2 (việc mới) hoặc 0 (gửi phần đã xong).";
  if (!open.g.options.some((o) => o.n === choice)) return null;
  const words = [...open.g.answers.map((a) => a.text), text.trim()].filter(Boolean).join("\n");
  const said = await resolve(tenantId, jobId, choice, choice === GATE_FIX ? words : text.trim(), "owner", deps);
  await sendFor(tenantId, jobId, deps, said); // the owner may not be looking at Zalo — the chat still shows what happened
  return said;
}

/** the owner corrected some assumptions on the map ⇒ stored on the asks + one note for the next step boundary */
export async function answerQuestAsks(tenantId: number, jobId: string, answers: { id: string; text: string }[], deps: QuestDeps): Promise<string | null> {
  const raw = await getDb().get<{ contract_json: string; status: string }>("SELECT contract_json, status FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  if (!raw || !OPEN.includes(raw.status)) return null;
  let c: { inputs?: { context?: { asks?: { id: string; q: string; suggest: string; answer: string | null }[] } } & Record<string, unknown> } & Record<string, unknown>;
  try {
    c = JSON.parse(raw.contract_json);
  } catch {
    return null;
  }
  const asks = c.inputs?.context?.asks ?? [];
  const used: string[] = [];
  for (const a of answers) {
    const ask = asks.find((x) => x.id === a.id);
    const t = a.text.trim().slice(0, 300);
    if (!ask || !t) continue;
    ask.answer = t;
    used.push(`${ask.q}: ${t}`);
  }
  if (used.length === 0) return null;
  await getDb().run("UPDATE assistant_jobs SET contract_json = ? WHERE tenant_id = ? AND job_id = ?", [JSON.stringify(c), tenantId, jobId]);
  await addQuestNote(tenantId, jobId, `Chủ sửa điều em tạm hiểu — ${used.join("; ")}`, new Date(deps.now()).toISOString());
  const said = `📝 Dạ em nhận thông tin anh điền trên bản đồ việc (${used.length} mục) — em áp vào bước tới. (không cần trả lời)`;
  await sendFor(tenantId, jobId, deps, said);
  return said;
}

/** test seam */
export function resetQuestInbox(): void {
  for (const id of [...timers.keys(), ...gathering.keys()]) clearTimers(id);
}

/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 10:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B15 / B16 (AC-7, AC-13, D127-8, doc 54 §4–§5) — new file.
//
// handoff@1  — ONE hand-over record per finished background job (what was made, the proof, the limits, the cost), kept in the checkpoint of the
//              `assemble` step (`output.data.handoff`) — `assistant_jobs` has no result column and gets none (D127-3).
// feedback@1 — the person who gave the job says 👍 / 👎 / "sửa …" within 24 h of the hand-over. Read by CODE (fixed words, short replies only —
//              an unclear text is not feedback), kept next to the hand-over (`output.data.feedback.items`, ≤ 5) + one journal row `job.feedback`.
//              A down / fix is also the lesson (stored with it). The cell never edits a client skill (Q126-13): a skill draft is a later step (S127-C4).
import { z } from "zod";
import { getDb } from "../db/index.js";
import { createLogger } from "../shared/logger.js";
import { getSteps, setStepCheckpoint, stepCheckpointOf } from "./job-store.js";
import { STEP_OUTPUT_CONTRACT_V11 } from "./quest-contracts.js";
import type { QuestDeps, QuestSeed } from "./quest-runner.js";

const log = createLogger("quest-feedback");

export const HANDOFF_CONTRACT = "handoff@1.0.0";
export const FEEDBACK_CONTRACT = "feedback@1.0.0";
export const FEEDBACK_WINDOW_MS = 24 * 3_600_000;
export const FEEDBACK_MAX = 5;
const ASSEMBLE = "assemble";

export type Handoff = {
  contract: typeof HANDOFF_CONTRACT;
  job_id: string;
  outcome: string;
  at: string;
  products: string[];
  evidence: string[];
  limits: string[];
  usage: { llm_calls: number; tokens: number; minutes: number | null };
};
export type FeedbackItem = { contract: typeof FEEDBACK_CONTRACT; verdict: "up" | "down" | "fix"; text: string; at: string; source: "zalo_reply" | "map" | "web"; lesson: string | null };
export type FeedbackBox = { open_until: string; items: FeedbackItem[] };

// [2026-10-22 11:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B8 — the schemas of handoff@1 / feedback@1 (fixtures contracts/fixtures/s127/; a hand-over that does not
// match is NOT stored — the checkpoint of the final step must stay readable for the next view and the daily report)
const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/);
export const handoffSchema = z
  .object({
    contract: z.literal(HANDOFF_CONTRACT),
    job_id: z.string().regex(/^job_[0-9A-Za-z]{10,40}$/),
    outcome: z.enum(["completed_verified", "completed_partial", "failed", "cancelled"]),
    at: iso,
    products: z.array(z.string().max(200)).max(8),
    evidence: z.array(z.string().max(120)).max(10),
    limits: z.array(z.string().max(300)).max(5),
    usage: z.object({ llm_calls: z.number().int().min(0), tokens: z.number().int().min(0), minutes: z.number().min(0).nullable() }).strict(),
  })
  .strict();
export const feedbackItemSchema = z
  .object({
    contract: z.literal(FEEDBACK_CONTRACT),
    verdict: z.enum(["up", "down", "fix"]),
    text: z.string().max(300),
    at: iso,
    source: z.enum(["zalo_reply", "map", "web"]),
    lesson: z.string().min(1).max(320).nullable(),
  })
  .strict()
  .refine((f) => (f.verdict === "up" ? f.lesson === null : f.lesson !== null), { message: "lesson_mismatch" })
  .refine((f) => f.verdict !== "fix" || f.text.trim().length >= 3, { message: "fix_needs_text" });
export const feedbackBoxSchema = z.object({ open_until: iso, items: z.array(feedbackItemSchema).max(FEEDBACK_MAX) }).strict();

/** the line that asks for feedback under the hand-over (R-ASK-SUGGEST: option 1 first, short) */
export const FEEDBACK_ASK = "Anh thấy kết quả ổn không? 1 👍 · 2 👎 · 3 sửa … (gõ \"3\" + điều cần sửa)";

/** pure: the hand-over of a finished job (≤ ~4 KB) */
export function buildHandoff(i: { jobId: string; outcome: string; at: string; products: readonly string[]; evidence: readonly string[]; limits: readonly string[]; llmCalls: number; tokens: number; minutes: number | null }): Handoff {
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  return {
    contract: HANDOFF_CONTRACT,
    job_id: i.jobId,
    outcome: i.outcome,
    at: i.at,
    products: i.products.slice(0, 8).map((p) => clip(p.replace(/^•\s*/, ""), 200)),
    evidence: [...new Set(i.evidence)].slice(0, 10).map((e) => clip(e, 120)),
    limits: i.limits.filter(Boolean).slice(0, 5).map((l) => clip(l, 300)),
    usage: { llm_calls: Math.max(0, Math.trunc(i.llmCalls)), tokens: Math.max(0, Math.trunc(i.tokens)), minutes: i.minutes === null ? null : Math.round(i.minutes * 10) / 10 },
  };
}

/**
 * pure: is this short reply a feedback on the hand-over? Fixed words only (no model): an unclear or long message is NOT feedback (the turn runs as usual).
 * "1" / 👍 / tốt / ok / cảm ơn ⇒ up · "2" / 👎 / chưa được / sai ⇒ down · "3 …" / "sửa …" / "thiếu …" ⇒ fix + the words.
 */
export function classifyFeedback(raw: string): { verdict: FeedbackItem["verdict"]; text: string } | null {
  const t = raw.trim();
  if (!t) return null;
  const low = t.toLowerCase();
  const fix = /^(?:3[\s.:,-]+|sửa\s+|thiếu\s+|chưa có\s+|cần thêm\s+)(.{3,})$/iu.exec(t);
  if (fix) return { verdict: "fix", text: (/^3/.test(t) ? fix[1]! : t).trim().slice(0, 300) };
  const words = low.split(/\s+/).length;
  if (words > 6) return null;
  if (/^(?:1|👍|ok|oke|okie|tốt|tốt lắm|tuyệt|được|được rồi|ổn|ổn rồi|good|nice|cảm ơn|cám ơn|thanks?)(?:[\s.!,]*(?:em|nhé|nha|ạ|lắm|nhiều|quá))*[\s.!]*$/u.test(low)) return { verdict: "up", text: "" };
  if (/^(?:2|👎|chưa được|chưa ổn|không được|sai|sai rồi|dở|không đúng)(?:[\s.!,]*(?:em|nhé|nha|ạ|rồi|lắm))*[\s.!]*$/u.test(low)) return { verdict: "down", text: "" };
  return null;
}

/** the reply the cell gives (code, not model) */
export function feedbackReply(v: FeedbackItem["verdict"]): string {
  if (v === "up") return "Dạ em cảm ơn anh ạ.";
  if (v === "down") return "Dạ em ghi nhận. Anh cho em biết chưa được ở đâu (gõ \"3\" + điều cần sửa) để lần sau em làm tốt hơn nhé.";
  return "Dạ em ghi lại điều anh cần sửa thành bài học cho lần sau. Muốn em làm lại ngay theo ý này thì anh nhắn yêu cầu mới nhé.";
}

type JobRow = { job_id: string; status: string; finished_at: string | null; contract_json: string };

/** S127-SK8 — the client skill a job followed (contract inputs.skill.plan.name), or null */
export async function skillOfJob(tenantId: number, jobId: string): Promise<string | null> {
  const r = await getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]).catch(() => undefined);
  try {
    const name = (JSON.parse(r?.contract_json ?? "{}") as { inputs?: { skill?: { plan?: { name?: unknown } } } }).inputs?.skill?.plan?.name;
    return typeof name === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(name) ? name : null;
  } catch {
    return null;
  }
}

/** the newest finished background job of this chat whose feedback window is still open (≤ 24 h after the hand-over), or null */
export async function findOpenFeedback(tenantId: number, accountId: string, threadId: string, nowMs = Date.now()): Promise<{ jobId: string; box: FeedbackBox } | null> {
  const since = new Date(nowMs - FEEDBACK_WINDOW_MS).toISOString();
  const rows = await getDb().all<JobRow>("SELECT job_id, status, finished_at, contract_json FROM assistant_jobs WHERE tenant_id = ? AND skill_id LIKE 'plan:%' AND status IN ('completed_verified', 'completed_partial') AND finished_at > ? ORDER BY finished_at DESC LIMIT 10", [tenantId, since]);
  for (const r of rows) {
    try {
      const c = JSON.parse(r.contract_json) as { origin?: { account_id?: string }; inputs?: { thread_id?: string } };
      if (String(c.origin?.account_id ?? "") !== accountId || String(c.inputs?.thread_id ?? "") !== threadId) continue;
      const box = await feedbackBoxOf(r.job_id);
      // the newest job of the chat decides: open window and still room ⇒ it; else no window (an older job's window does not reopen)
      if (!box || Date.parse(box.open_until) <= nowMs || box.items.length >= FEEDBACK_MAX) return null;
      return { jobId: r.job_id, box };
    } catch {
      /* unreadable contract: skip */
    }
  }
  return null;
}

async function feedbackBoxOf(jobId: string): Promise<FeedbackBox | null> {
  const row = (await getSteps(jobId)).find((s) => s.step_id === ASSEMBLE);
  const box = row ? (stepCheckpointOf(row)?.output.data as { feedback?: FeedbackBox } | undefined)?.feedback : undefined;
  return box && typeof box.open_until === "string" && Array.isArray(box.items) ? box : null;
}

/**
 * [2026-10-21 11:04 PM Johnny Chu - Chu Hoàng Anh] S127-C3 — open the feedback window BEFORE the job's `completed` event, so the snapshot the site keeps (quest-view@1.5) already shows
 * the Map's 👍 / 👎 / "sửa…" (the hand-over itself is still written after the final message). Keeps a box that is already there. Never throws.
 */
export async function openFeedbackBox(jobId: string, nowMs = Date.now()): Promise<boolean> {
  try {
    const row = (await getSteps(jobId)).find((s) => s.step_id === ASSEMBLE);
    const ck = row ? stepCheckpointOf(row) : null;
    if (!ck) return false;
    if ((ck.output.data as { feedback?: unknown } | undefined)?.feedback) return true;
    const data = { ...(ck.output.data ?? {}), feedback: { open_until: new Date(nowMs + FEEDBACK_WINDOW_MS).toISOString(), items: [] } satisfies FeedbackBox };
    return await setStepCheckpoint(jobId, ASSEMBLE, { output: { ...ck.output, contract: STEP_OUTPUT_CONTRACT_V11, data }, reviews: ck.reviews });
  } catch (err) {
    log.warn({ jobId, err: err instanceof Error ? err.message.slice(0, 160) : String(err) }, "Không mở được cửa sổ phản hồi (bỏ qua)");
    return false;
  }
}

/** write the hand-over + an open feedback window into the assemble checkpoint (after the final message). Never throws. */
export async function storeHandoff(jobId: string, handoff: Handoff, nowMs = Date.now()): Promise<boolean> {
  try {
    const row = (await getSteps(jobId)).find((s) => s.step_id === ASSEMBLE);
    const ck = row ? stepCheckpointOf(row) : null;
    if (!ck) return false;
    const h = handoffSchema.safeParse(handoff); // S127-B8
    if (!h.success) {
      log.warn({ jobId, issues: h.error.issues.slice(0, 4).map((i) => `${i.path.join(".")}: ${i.code}`) }, "Bản bàn giao sai handoff@1 — không lưu");
      return false;
    }
    const had = (ck.output.data as { feedback?: FeedbackBox } | undefined)?.feedback; // S127-C3: the box opened before the completed event (an answer may already be in it)
    const data = { ...(ck.output.data ?? {}), handoff, feedback: had ?? ({ open_until: new Date(nowMs + FEEDBACK_WINDOW_MS).toISOString(), items: [] } satisfies FeedbackBox) };
    return await setStepCheckpoint(jobId, ASSEMBLE, { output: { ...ck.output, contract: STEP_OUTPUT_CONTRACT_V11, data }, reviews: ck.reviews });
  } catch (err) {
    log.warn({ jobId, err: err instanceof Error ? err.message.slice(0, 160) : String(err) }, "Không lưu được bản bàn giao (bỏ qua)");
    return false;
  }
}

/** record one feedback on the job (checkpoint + one journal row `job.feedback`); returns the reply, or null when it could not be kept */
export async function recordFeedback(seed: QuestSeed, jobId: string, f: { verdict: FeedbackItem["verdict"]; text: string }, deps: Pick<QuestDeps, "journalRecord" | "skillLesson">, source: FeedbackItem["source"] = "zalo_reply", nowMs = Date.now()): Promise<string | null> {
  const row = (await getSteps(jobId)).find((s) => s.step_id === ASSEMBLE);
  const ck = row ? stepCheckpointOf(row) : null;
  const box = (ck?.output.data as { feedback?: FeedbackBox } | undefined)?.feedback;
  if (!ck || !box) return null;
  const at = new Date(nowMs).toISOString();
  const item: FeedbackItem = { contract: FEEDBACK_CONTRACT, verdict: f.verdict, text: f.text.slice(0, 300), at, source, lesson: f.verdict === "up" ? null : f.text ? `Việc ${jobId}: chủ chê — ${f.text.slice(0, 240)}` : `Việc ${jobId}: chủ chê (chưa nói lý do)` };
  const items = [...box.items, item].slice(-FEEDBACK_MAX);
  // after a 👍 the window closes; after a 👎 without words it stays open 30 min for the "3 …" that says why
  const open_until = f.verdict === "up" || f.verdict === "fix" ? at : new Date(nowMs + 30 * 60_000).toISOString();
  const ok = await setStepCheckpoint(jobId, ASSEMBLE, { output: { ...ck.output, contract: STEP_OUTPUT_CONTRACT_V11, data: { ...(ck.output.data ?? {}), feedback: { open_until, items } } }, reviews: ck.reviews });
  if (!ok) return null;
  const n = items.length;
  await deps
    .journalRecord(seed, { key: `fb:${jobId}:${n}`, kind: "job.feedback", title: `${f.verdict === "up" ? "👍" : "👎"} phản hồi việc nền`, summary: item.lesson ?? "Chủ khen kết quả", source_ref: `job:${jobId}`, job: { job_id: jobId, role: f.verdict === "up" ? "input" : "lesson" } }) // [2026-10-21 11:04 PM Johnny Chu - Chu Hoàng Anh] S127-C3: job-link role lesson (👎 / sửa) · input (👍), journal-kinds@1.4.0 job.feedback
    .catch(() => null);
  log.info({ jobId, verdict: f.verdict, n }, "Phản hồi của chủ về việc nền");
  // [2026-10-22 04:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S127-SK8 — a 👎 / "sửa …" WITH words on a job that followed a client skill ⇒ the lesson goes to THAT skill's
  // lesson notebook on the site (skills.lesson: LESSONS.md of its folder + a skill.lesson row). The cell never edits the skill (Q-SK-1: the client owns it).
  if (f.verdict !== "up" && f.text.trim().length >= 4 && deps.skillLesson) {
    const skill = await skillOfJob(seed.tenantId, jobId);
    if (skill) {
      const ok = await deps.skillLesson(seed, { name: skill, lesson: f.text.trim().slice(0, 400), job_ref: jobId }).catch(() => false);
      log.info({ jobId, skill, ok }, "Bài học gửi về skill của client");
    }
  }
  // S127-C3: the site keeps the newest snapshot of the job ⇒ one `progressed` event (status stays final) so the Map stops asking
  await import("./quest-runner.js").then((m) => m.questRefreshView(seed.tenantId, jobId)).catch(() => undefined);
  return feedbackReply(f.verdict);
}

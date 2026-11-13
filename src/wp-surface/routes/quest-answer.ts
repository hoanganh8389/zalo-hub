// @axis twin-agent-axis@1 surface channel
import { Hono } from "hono";
import { z } from "zod";
import { getJob } from "../../jobs/job-store.js";
import { fail } from "../errors.js";
import type { WpEnv } from "../middleware.js";

/**
 * PHASE-0.125 Q1.7 C2 (Q125-16/17) — `POST /wp/composio/quest/answer`: the owner answers their background job from the QUEST MAP
 * (owner panel → site `bizcity-panel/v1/jobs/{id}/answer` → `BizCity_Connect_Composio_REST::pipe` → Hub `zalo-hub/composio/quest/answer`).
 * It rides the composio pipe because that is the site → cell write road the panel already uses (Hub-signed, `x-bizcity-user-ref` of the person).
 * Only the person who GAVE the job may answer (`x-bizcity-user-ref` = owner_user_ref, Q125-16); anyone else gets 404 (no existence leak).
 * Body: `{ job_id, ask_id?, n?, text?, asks?: [{ id, text }] }` — `ask_id` answers the open question; `asks` corrects the "em tạm hiểu" assumptions.
 */
// [2026-10-21 11:19 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 C2 — new file.

export const questAnswerRoutes = new Hono<WpEnv>();

const bodySchema = z
  .object({
    job_id: z.string().regex(/^job_[0-9A-Za-z]{10,40}$/),
    ask_id: z.string().regex(/^ask_[0-9A-Za-z_.-]{3,120}$/).optional(),
    n: z.number().int().min(0).max(9).nullable().optional(),
    text: z.string().max(1500).optional(),
    asks: z.array(z.object({ id: z.string().regex(/^m[1-9]$/), text: z.string().max(300) }).strict()).max(3).optional(),
  })
  .strict();

/**
 * [2026-10-21 09:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 C3 (D125-19) — `POST /wp/composio/quest/control`: the Quest Map's buttons and its prompt box.
 * Body `{ job_id, action: pause|resume|cancel|skip|redo|note, step_id?, text? }`. Same road and same rule as /quest/answer: only the person who gave the job.
 * [2026-10-21 09:08 PM Johnny Chu - Chu Hoàng Anh] C3 — quest-control@1.1.0: + `redo` (a finished step again; `text` = what to change).
 */
const controlSchema = z
  .object({
    job_id: z.string().regex(/^job_[0-9A-Za-z]{10,40}$/),
    action: z.enum(["pause", "resume", "cancel", "skip", "redo", "note"]),
    step_id: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/).optional(),
    text: z.string().max(500).optional(),
  })
  .strict();

questAnswerRoutes.post("/composio/quest/control", async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    raw = null;
  }
  const p = controlSchema.safeParse(raw);
  if (!p.success) return fail(c, 400, "invalid_param", "Cần job_id và action (pause|resume|cancel|skip|redo|note).", "");
  const tenantId = c.get("tenant").keyId;
  const ref = (c.req.header("x-bizcity-user-ref") ?? "").trim().toLowerCase();
  const job = await getJob(tenantId, p.data.job_id);
  if (!job || !/^[0-9a-f]{64}$/.test(ref) || job.owner_user_ref !== ref) return fail(c, 404, "job_not_found", "Không có việc này.", "");
  const [{ questControl, loadQuest }, { liveQuestDeps }, { getDb }] = await Promise.all([import("../../jobs/quest-runner.js"), import("../../jobs/quest-live.js"), import("../../db/index.js")]);
  const deps = liveQuestDeps();
  const r = await questControl(tenantId, p.data.job_id, p.data.action, deps, { stepId: p.data.step_id ?? null, text: p.data.text ?? "" });
  if (!r.ok) return fail(c, 409, r.code, r.text, "");
  // the chat shows what the owner did on the map (one fixed sentence)
  const row = await getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, p.data.job_id]);
  const seed = row ? loadQuest(row.contract_json, tenantId)?.seed : undefined;
  if (seed) await deps.send(seed, r.text).catch(() => false);
  return c.json({ ok: true, contract: "quest-control@1.1.0", job_id: p.data.job_id, code: r.code, said: [r.text] });
});

/**
 * [2026-10-21 11:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-C3 (D127-8, doc 54 §6) — `POST /wp/composio/quest/feedback`: 👍 / 👎 / "sửa…" pressed on the Quest Map of a FINISHED job.
 * Body `{ job_id, verdict: up|down|fix, text? }` (`text` only with fix, 3–500 chars). Same road and owner rule as /quest/control. One answer per job from
 * the Map: the window must be open (≤ 24 h after the hand-over) and nothing stored yet (409 `feedback_closed` otherwise). Same record as a Zalo reply
 * (assemble checkpoint + journal `job.feedback`, source `map`); the chat gets the same fixed reply so the person sees it was kept.
 */
const feedbackSchema = z
  .object({
    job_id: z.string().regex(/^job_[0-9A-Za-z]{10,40}$/),
    verdict: z.enum(["up", "down", "fix"]),
    text: z.string().max(500).optional(),
  })
  .strict();

questAnswerRoutes.post("/composio/quest/feedback", async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    raw = null;
  }
  const p = feedbackSchema.safeParse(raw);
  const text = (p.success ? (p.data.text ?? "") : "").replace(/\s+/g, " ").trim();
  if (!p.success || (p.data.verdict === "fix" ? text.length < 3 : text.length > 0)) return fail(c, 400, "invalid_param", "Cần job_id và verdict (up|down|fix); chỉ fix kèm text (3–500 ký tự).", "");
  const tenantId = c.get("tenant").keyId;
  const ref = (c.req.header("x-bizcity-user-ref") ?? "").trim().toLowerCase();
  const job = await getJob(tenantId, p.data.job_id);
  if (!job || !/^[0-9a-f]{64}$/.test(ref) || job.owner_user_ref !== ref) return fail(c, 404, "job_not_found", "Không có việc này.", "");
  const [{ loadQuest, questViewOf }, { recordFeedback }, { liveQuestDeps }, { getDb }] = await Promise.all([import("../../jobs/quest-runner.js"), import("../../jobs/quest-feedback.js"), import("../../jobs/quest-live.js"), import("../../db/index.js")]);
  const row = await getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, p.data.job_id]);
  const q = row ? loadQuest(row.contract_json, tenantId) : null;
  const view = q ? await questViewOf(tenantId, p.data.job_id, q) : null;
  if (!q || !view?.feedback?.open) return fail(c, 409, "feedback_closed", "Việc này đã có phản hồi hoặc đã quá 24 giờ.", "");
  const deps = liveQuestDeps();
  const said = await recordFeedback(q.seed, p.data.job_id, { verdict: p.data.verdict, text }, deps, "map");
  if (!said) return fail(c, 409, "feedback_closed", "Không lưu được phản hồi (việc chưa có bản bàn giao).", "");
  await deps.send(q.seed, said).catch(() => false);
  return c.json({ ok: true, contract: "feedback@1.0.0", job_id: p.data.job_id, verdict: p.data.verdict, said: [said] });
});

questAnswerRoutes.post("/composio/quest/answer", async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    raw = null;
  }
  const p = bodySchema.safeParse(raw);
  if (!p.success || (!p.data.ask_id && !p.data.asks?.length)) return fail(c, 400, "invalid_param", "Thiếu job_id và ask_id / asks.", "");
  const tenantId = c.get("tenant").keyId;
  const ref = (c.req.header("x-bizcity-user-ref") ?? "").trim().toLowerCase();
  const job = await getJob(tenantId, p.data.job_id);
  if (!job || !/^[0-9a-f]{64}$/.test(ref) || job.owner_user_ref !== ref) return fail(c, 404, "job_not_found", "Không có việc này.", "");
  const [{ answerGateFromMap, answerQuestAsks }, { liveQuestDeps }] = await Promise.all([import("../../jobs/quest-inbox.js"), import("../../jobs/quest-live.js")]);
  const deps = liveQuestDeps();
  const said: string[] = [];
  if (p.data.asks?.length) {
    const r = await answerQuestAsks(tenantId, p.data.job_id, p.data.asks, deps);
    if (r) said.push(r);
  }
  if (p.data.ask_id) {
    const r = await answerGateFromMap(tenantId, p.data.job_id, p.data.ask_id, p.data.n ?? null, p.data.text ?? "", deps);
    if (r === null) return fail(c, 409, "ask_closed", "Câu hỏi này đã được trả lời hoặc hết hạn.", "Mở lại bản đồ việc để xem trạng thái mới.");
    said.push(r);
  }
  if (said.length === 0) return fail(c, 409, "nothing_applied", "Không có gì để áp (việc đã xong hoặc thông tin trống).", "");
  return c.json({ ok: true, contract: "quest-answer@1.0.0", job_id: p.data.job_id, said });
});

/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 09:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B5 (doc 52 §7, doc 50 ①②③) — `/api/ops/*` cho trang "Điều phối" của dashboard cell
//
//   GET  day?date=&tenant=                 ops-day@1 (bản admin): mọi chỉ số của một ngày, toàn cell hoặc một tenant
//   GET  jobs?date=&tenant=&account=&outcome=&page=   việc nền của ngày (50 / trang) + số lượt theo (tenant, số)
//   GET  job/:id?tenant=                   một việc: kế hoạch, rubric, asks, từng bước + từng attempt (link-trace@1), cổng chủ
//   GET  feedback?days=&tenant=&account=   ⑤ phản hồi của chủ (👍 / 👎 / sửa) trên việc nền N ngày gần đây + bài học (S127-U5)
//   GET  case-scoreboard?days=&round=&tenant=&account=   ⑥ ca nghiệp vụ B145: phiếu case-feedback@1 ⇒ tỉ lệ thành công theo ca / vai (S145-B15)
//   GET  guru-feedback?days=&tenant=&account=&guru=&kind=&term=&tool=   ⑩ khen & chê của khách cho Guru + câu khách / câu Guru trước đó (đã che) (S144-CELL3)
//   POST guru-feedback/:id/reviewed        ⑩ "Đã xử lý" ⇒ audit guru.feedback.reviewed (S144-CELL3)
//   GET  guru-feedback/dict                ⑩ từ điển khen / chê đang dùng + nguồn (builtin | data_dir) + số lần trúng mỗi term 30 ngày (S144-CELL4)
//   PUT  guru-feedback/dict                ⑩ sửa từ điển: kiểm chặt ⇒ ghi nguyên tử <DATA_DIR>/guru-feedback-dict.json ⇒ áp dụng ngay ⇒ audit guru.dict.updated (S144-CELL4)
//   DELETE guru-feedback/dict              ⑩ "Về mặc định": xoá bản sửa ⇒ từ điển đóng gói (S144-CELL4)
//   GET  registry?tenant=&kind=            ⑥ registry-view@1: executor của cell + tool MCP đã liệt kê của tenant + skill có delegation + 2 tầng mã; cột loại việc (S128-B14)
//   GET  scoreboard                        mức trưởng thành M0–M4 của 5 năng lực (7 ngày) + khối tĩnh (AGENTIC_STATIC)
// Quyền: dashboard cell có MỘT mật khẩu quản trị (Q127-1: chỉ admin cell) — middleware `/api/*` đã chặn 401.
// Không trả câu chữ của chủ ngoài mục tiêu đã rút gọn + che số điện thoại; trace chỉ có tên thẻ, không nội dung (R-CID-11).
import { Hono } from "hono";
import { botTimeZone, getTuningForAccount } from "../../config/runtime-tuning-settings.js";
import { getDb } from "../../db/index.js";
import { prevDay } from "../../brain-core/ledger/ledger-close.js";
import { dayBoundsUtc } from "../../brain-core/activity/activity-rollup.js";
import { todayKey } from "../../shared/zone-time.js";
import { attemptTraces, getSteps, stepCheckpointOf } from "../../jobs/job-store.js";
import { buildOpsDay, buildOpsRange, windowOf, type OpsScope } from "../../ops/ops-day.js";
import { AGENTIC_STATIC, CAPABILITIES, levelsOf, publishedLevel } from "../../ops/ops-level.js";
import { clientRefs, hostOf } from "../client-ref.js";
import { explainStop } from "../../ops/ops-fix-links.js"; // [2026-10-22 11:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U5
import { getTurnTrace } from "../../agent/agent-trace-store.js";
import { feedbackList } from "../../ops/ops-feedback.js";
import { caseScoreboardForOps } from "../../ops/case-scoreboard.js"; // [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B15
import { listGuruFeedback, markGuruFeedbackReviewed } from "../../ops/guru-feedback.js"; // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL3 — "⑩ Khen & chê"
import type { GuruFeedbackKind } from "../../ops/guru-feedback-detect.js";
import { guruDictView, resetGuruDict, saveGuruDict } from "../../ops/guru-feedback-dict-store.js"; // [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL4 — bộ sửa từ điển
import { buildRegistryView, buildWorkerView, stateSourcesOf, WORK_KINDS } from "../../ops/ops-registry.js";
import { executorState } from "../../ops/registry-state.js"; // PHASE-0.130 W3-2
import { tryIntent, type TenantPlan } from "../../ops/try-intent.js";
import { forkBuiltinSkill } from "../../skills/builtin-skill-fork.js";
import { loadExecutorRegistry } from "../../executors/executor-registry.js";
import { getAccount } from "../../config/account-store.js"; // PHASE-0.130 W2-3: /tools asks by account // [2026-10-22 01:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B14

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const PAGE = 50;
const PHONE_RE = /(?:\+?84|0)(?:[\s.-]?\d){8,10}/g;
const mask = (s: string, n: number): string => {
  const t = s.replace(PHONE_RE, "***").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

function scopeOf(tenant: string | undefined, account?: string | undefined): OpsScope | { error: string } {
  if (tenant === undefined || tenant === "" || tenant === "all") return "all";
  if (!/^\d{1,12}$/.test(tenant)) return { error: "tenant phải là số (key_id) hoặc all" };
  return { tenantId: Number(tenant), ...(account && /^[A-Za-z0-9_-]{1,64}$/.test(account) ? { accountId: account } : {}) };
}

const isErr = (s: OpsScope | { error: string }): s is { error: string } => typeof s === "object" && "error" in s;

function dayOf(q: string | undefined, tz: string): string | null {
  const d = q ?? todayKey(tz);
  return DAY_RE.test(d) ? d : null;
}

const cache = new Map<string, { at: number; v: unknown }>();
async function cached<T>(key: string, ms: number, f: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.v as T;
  const v = await f();
  if (cache.size > 200) cache.clear();
  cache.set(key, { at: Date.now(), v });
  return v;
}

export const opsRoutes = new Hono()
  .get("/day", async (c) => {
    const tz = botTimeZone();
    const day = dayOf(c.req.query("date"), tz);
    const scope = scopeOf(c.req.query("tenant"));
    if (!day) return c.json({ error: "date phải là YYYY-MM-DD" }, 400);
    if (isErr(scope)) return c.json(scope, 400);
    return c.json(await cached(`day:${day}:${c.req.query("tenant") ?? "all"}`, 30_000, () => buildOpsDay(scope as OpsScope, day, tz)));
  })
  .get("/jobs", async (c) => {
    const tz = botTimeZone();
    const day = dayOf(c.req.query("date"), tz);
    const scope = scopeOf(c.req.query("tenant"), c.req.query("account"));
    if (!day) return c.json({ error: "date phải là YYYY-MM-DD" }, 400);
    if (isErr(scope)) return c.json(scope, 400);
    const d = await buildOpsDay(scope as OpsScope, day, tz);
    const outcome = c.req.query("outcome");
    const rows = d.jobs.filter((j) => !outcome || (outcome === "running" ? !["completed_verified", "completed_partial", "failed", "cancelled"].includes(j.status) : j.status === outcome));
    const page = Math.max(0, Number(c.req.query("page") ?? 0) || 0);
    // the plain turns of the day grouped by (tenant, number) — counted, never listed one by one (doc 50 ②)
    const { from, to } = dayBoundsUtc(day, tz);
    const groups = await getDb().all<{ tenant_id: number; account_id: string; n: number }>(
      `SELECT tenant_id, account_id, COUNT(*) AS n FROM agent_turns WHERE created_at >= ? AND created_at < ? AND source <> 'schedule'${scope === "all" ? "" : " AND tenant_id = ?"} GROUP BY tenant_id, account_id ORDER BY n DESC LIMIT 200`,
      scope === "all" ? [from, to] : [from, to, (scope as { tenantId: number }).tenantId],
    );
    return c.json({ date: day, total: rows.length, page, jobs: rows.slice(page * PAGE, page * PAGE + PAGE), turns_by_number: groups.map((g) => ({ tenant_id: Number(g.tenant_id), account_id: String(g.account_id), turns: Number(g.n) })), metrics: d.metrics });
  })
  // [2026-10-22 10:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U4 — the sites (domain) the cell serves, for the domain filter of every Điều phối tab
  .get("/clients", async (c) => {
    const rows = await getDb().all<{ key_id: number; callback_url: string }>("SELECT key_id, callback_url FROM tenants ORDER BY key_id", []);
    return c.json({ clients: rows.map((r) => ({ tenant_id: Number(r.key_id), domain: hostOf(r.callback_url) })) });
  })
  // [2026-10-22 10:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U4 — the requests (job-request@1) the cell RECEIVED on a day, one line per turn: kind, route chosen, reply, tokens. Never the words (the text is in `messages`).
  .get("/requests", async (c) => {
    const tz = botTimeZone();
    const day = dayOf(c.req.query("date"), tz);
    const scope = scopeOf(c.req.query("tenant"), c.req.query("account"));
    if (!day) return c.json({ error: "date phải là YYYY-MM-DD" }, 400);
    if (isErr(scope)) return c.json(scope, 400);
    const kind = c.req.query("kind") ?? "";
    const page = Math.max(0, Number(c.req.query("page") ?? 0) || 0);
    const { from, to } = dayBoundsUtc(day, tz);
    const where = ["created_at >= ?", "created_at < ?", "source <> 'schedule'"];
    const args: (string | number)[] = [from, to];
    if (scope !== "all") {
      where.push("tenant_id = ?");
      args.push(scope.tenantId);
      if (scope.accountId) {
        where.push("account_id = ?");
        args.push(scope.accountId);
      }
    }
    const rows = await getDb().all<{ id: number; tenant_id: number; account_id: string; source: string; model: string; total_tokens: number; created_at: string; meta: string | null }>(
      `SELECT id, tenant_id, account_id, source, model, total_tokens, created_at, meta FROM agent_turns WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT 5000`,
      args,
    );
    type Line = { turn_id: number; tenant_id: number; account_id: string; at: string; source: string; kind: string | null; decision: string | null; role: string | null; reply_kind: string | null; skill: string | null; skill_reason: string | null; text_chars: number | null; tokens: number; model: string };
    const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
    const all: Line[] = rows.map((r) => {
      let m: { reply_kind?: unknown; request?: { kind?: unknown; decision?: unknown; role?: unknown; text_chars?: unknown; skill?: { loaded?: unknown; reason?: unknown } } } = {};
      try {
        m = r.meta ? (JSON.parse(r.meta) as typeof m) : {};
      } catch {
        /* unreadable meta ⇒ a plain line */
      }
      const rq = m.request;
      return { turn_id: Number(r.id), tenant_id: Number(r.tenant_id), account_id: String(r.account_id), at: r.created_at, source: r.source, kind: str(rq?.kind), decision: str(rq?.decision), role: str(rq?.role), reply_kind: str(m.reply_kind), skill: str(rq?.skill?.loaded), skill_reason: str(rq?.skill?.reason), text_chars: typeof rq?.text_chars === "number" ? rq.text_chars : null, tokens: Number(r.total_tokens) || 0, model: r.model };
    });
    const by_kind: Record<string, number> = {};
    for (const l of all) by_kind[l.kind ?? "none"] = (by_kind[l.kind ?? "none"] ?? 0) + 1;
    const rowsF = kind ? all.filter((l) => (l.kind ?? "none") === kind) : all;
    const lines = rowsF.slice(page * PAGE, page * PAGE + PAGE);
    const refs = await clientRefs(lines.map((l) => l.tenant_id));
    return c.json({ date: day, total: rowsF.length, page, by_kind, requests: lines.map((l) => ({ ...l, domain: refs.get(l.tenant_id)?.domain ?? "" })) });
  })
  .get("/job/:id", async (c) => {
    const id = c.req.param("id");
    if (!/^job_[0-9A-Za-z_]{6,40}$/.test(id)) return c.json({ error: "job id không hợp lệ" }, 400);
    const t = c.req.query("tenant");
    const row = await getDb().get<{ job_id: string; tenant_id: number; status: string; skill_id: string; contract_json: string; created_at: string; updated_at: string; finished_at: string | null; failure_code: string }>(
      `SELECT job_id, tenant_id, status, skill_id, contract_json, created_at, updated_at, finished_at, failure_code FROM assistant_jobs WHERE job_id = ?${t && /^\d+$/.test(t) ? " AND tenant_id = ?" : ""}`,
      t && /^\d+$/.test(t) ? [id, Number(t)] : [id],
    );
    if (!row) return c.json({ error: "Không tìm thấy việc" }, 404);
    let c11: { origin?: { account_id?: string; surface?: string }; inputs?: Record<string, unknown>; steps?: { step_id: string; executor: string | null; group: string; depends_on: string[]; review: boolean }[]; acceptance?: { step: string; need: string }[]; plan_ref?: unknown } = {};
    try {
      c11 = JSON.parse(row.contract_json) as typeof c11;
    } catch {
      /* unreadable contract: the steps still show */
    }
    const inputs = (c11.inputs ?? {}) as { plan?: { goal?: string; steps?: { id: string; do: string; depends_on?: string[]; mode?: string; tool?: string; dispatch?: { why?: string | null } }[]; assemble?: { do?: string } }; rubric?: Record<string, { id: string; ask: string }[]>; context?: { request?: string; asks?: { q: string; suggest: string; answer: string | null }[]; requester?: string }; skill?: { name?: string; version?: number } | null; request?: unknown };
    const steps = await getSteps(id);
    const atts = await attemptTraces(id);
    // [2026-10-22 11:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U5 — budget (limit / spent per step), retry links, and the stop explained with the page that fixes it
    const accountId = String(c11.origin?.account_id ?? "");
    const ctl = (inputs as { control?: { budget?: unknown; retry_of?: unknown } }).control ?? {};
    const limit = typeof ctl.budget === "number" ? ctl.budget : accountId ? Number(getTuningForAccount(accountId, "QUEST_TOKEN_BUDGET")) : null;
    const used = (a: (typeof atts)[number]) => (a.trace ? a.trace.usage.in + a.trace.usage.out + (a.trace.review ? a.trace.review.usage.in + a.trace.review.usage.out : 0) : 0);
    const byStep: Record<string, number> = {};
    for (const a of atts) byStep[a.step_id] = (byStep[a.step_id] ?? 0) + used(a);
    const spent = Object.values(byStep).reduce((n, x) => n + x, 0);
    const stopCode = row.failure_code || steps.find((s) => s.status === "failed")?.error_code || "";
    const retries = await getDb().all<{ job_id: string; status: string; created_at: string }>("SELECT job_id, status, created_at FROM assistant_jobs WHERE tenant_id = ? AND contract_json LIKE ? ORDER BY created_at", [Number(row.tenant_id), `%"retry_of":"${id}"%`]);
    // [2026-10-23 10:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U5 (mockup §B "Xem lượt chat gốc") — the chat turn that gave the job: same number + chat, the
    // latest turn from 3 min before to 1 min after the job was created (the turn row is written when the turn ends) (the contract keeps a trace id, not the turn row id). Only the id — the trace page shows the rest.
    const threadId = String((inputs as { thread_id?: unknown }).thread_id ?? "");
    const originTurn = accountId && threadId
      ? await getDb().get<{ id: number }>(
          "SELECT id FROM agent_turns WHERE account_id = ? AND thread_id = ? AND created_at >= ? AND created_at <= ? ORDER BY id DESC LIMIT 1",
          [accountId, threadId, new Date(Date.parse(row.created_at) - 180_000).toISOString(), new Date(Date.parse(row.created_at) + 60_000).toISOString()],
        )
      : undefined;
    return c.json({
      origin_turn_id: originTurn ? Number(originTurn.id) : null,
      budget: { limit, spent, by_step: byStep },
      retry_of: typeof ctl.retry_of === "string" ? ctl.retry_of : null,
      retries,
      stop: stopCode ? explainStop(stopCode, { tenantId: Number(row.tenant_id), spent, ...(limit !== null ? { budget: limit } : {}) }) : null,
      job_id: row.job_id,
      tenant_id: Number(row.tenant_id),
      account_id: String(c11.origin?.account_id ?? ""),
      status: row.status,
      failure_code: row.failure_code,
      created_at: row.created_at,
      finished_at: row.finished_at,
      request: inputs.request ?? null, // job-request@1 (W2) — null until W2 lands
      // [2026-10-22 01:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U2 — final-output@1 of the job (assemble checkpoint), the XML masked + cut for ③
      final_output: (() => {
        const a = steps.find((s) => s.step_id === "assemble");
        const f = a ? (stepCheckpointOf(a)?.output.data as { final_output?: { schema_id?: unknown; xml?: unknown; at?: unknown } } | undefined)?.final_output : undefined;
        return f && typeof f.schema_id === "string" && typeof f.xml === "string" ? { schema_id: f.schema_id, at: typeof f.at === "string" ? f.at : null, xml: f.xml.replace(PHONE_RE, "***").slice(0, 4000) } : null;
      })(),
      intake: { text: mask(String(inputs.context?.request ?? ""), 300), requester: inputs.context?.requester ? "N***" : "", skill: inputs.skill?.name ? { name: inputs.skill.name, version: inputs.skill.version ?? 0 } : null },
      plan: {
        goal: mask(String(inputs.plan?.goal ?? ""), 200),
        assemble: mask(String(inputs.plan?.assemble?.do ?? ""), 200),
        // [2026-10-24 12:51 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W4 (R-DISPATCH D-8) — + the step's road (mode · tool · why), only on plans made with dispatch
        steps: (inputs.plan?.steps ?? []).map((s) => ({ id: s.id, do: mask(s.do, 240), depends_on: s.depends_on ?? [], rubric: (inputs.rubric?.[s.id] ?? []).map((r) => ({ id: r.id, ask: mask(r.ask, 160) })), ...(s.mode ? { mode: s.mode, tool: s.tool ?? null, why: s.dispatch?.why ?? null } : {}) })),
        asks: (inputs.context?.asks ?? []).map((a) => ({ q: mask(a.q, 160), suggest: mask(a.suggest, 160), answer: a.answer ? mask(a.answer, 160) : null })),
        plan_ref: c11.plan_ref ?? null,
      },
      steps: steps.map((s) => {
        const ck = stepCheckpointOf(s);
        return {
          step_id: s.step_id,
          status: s.status,
          attempts: s.attempts,
          error_code: s.error_code,
          summary: ck ? mask(ck.output.summary, 400) : null,
          artifact: ck?.output.artifact ? { kind: ck.output.artifact.kind, title: mask(ck.output.artifact.title, 120), version: ck.output.artifact.version ?? null } : null,
          reviews: (ck?.reviews ?? []).map((r) => ({ round: r.round, verdict: r.verdict, failed: r.checks.filter((x) => x.result === "fail").map((x) => x.id) })),
          gate: ck?.gate ? { question: mask(ck.gate.question, 300), options: ck.gate.options, default: ck.gate.default, asked_at: ck.gate.asked_at, resolved: ck.gate.resolved ? { n: ck.gate.resolved.n, by: ck.gate.resolved.by, at: ck.gate.resolved.at } : null } : null,
          trace: atts.filter((a) => a.step_id === s.step_id).map((a) => ({ attempt: a.attempt_no, status: a.status, error_code: a.error_code, started_at: a.started_at, finished_at: a.finished_at, turn_id: a.turn_id, trace: a.trace })),
          // S128-U5: a step stopped BEFORE any attempt (budget / deadline / context) says so, instead of "no attempt trace"
          stopped_before_run: s.attempts === 0 && s.status === "failed" && !!s.error_code,
          stop: s.status === "failed" && s.error_code ? explainStop(s.error_code, { tenantId: Number(row.tenant_id), spent, ...(limit !== null ? { budget: limit } : {}) }) : null,
        };
      }),
    });
  })
  // [2026-10-22 11:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U5 — every model call of one step turn (from agent_steps): tools called, tokens in / out, size of the tool results. No text.
  .get("/job/:id/calls", async (c) => {
    const id = c.req.param("id");
    const turn = Number(c.req.query("turn"));
    if (!/^job_[0-9A-Za-z_]{6,40}$/.test(id) || !Number.isInteger(turn) || turn <= 0) return c.json({ error: "Cần job id và turn" }, 400);
    if (!(await attemptTraces(id)).some((a) => a.turn_id === turn)) return c.json({ error: "Lượt này không thuộc việc" }, 404);
    const calls = (await getTurnTrace(turn)).map((s) => ({
      n: s.stepNumber,
      attempt: s.attempt,
      tools: s.toolCalls.map((t) => t.name).slice(0, 12),
      tokens_in: s.inputTokens,
      tokens_out: s.outputTokens,
      result_chars: JSON.stringify(s.toolResults ?? []).length,
      finish: s.finishReason,
    }));
    return c.json({ turn, calls });
  })
  // [2026-10-22 11:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U5 — "Chạy lại từ bước…": a NEW job that keeps the accepted steps before `from_step` and runs the rest (quest-retry.ts)
  // [2026-10-23 10:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U5 (mockup §B "Huỷ việc") — stop a job that is still running; the owner gets the same one sentence
  // as a Zalo "huỷ" (questControl cancel). A finished job answers 409 job_finished.
  .post("/job/:id/cancel", async (c) => {
    const id = c.req.param("id");
    const bad = (status: 400 | 404 | 409, code: string, message: string, hint: string) => c.json({ error: message, code, message, hint, help_code: "ops_job_cancel" }, status);
    if (!/^job_[0-9A-Za-z_]{6,40}$/.test(id)) return bad(400, "invalid_param", "job id không hợp lệ", "Mở lại trang việc từ Điều phối.");
    const row = await getDb().get<{ tenant_id: number; contract_json: string }>("SELECT tenant_id, contract_json FROM assistant_jobs WHERE job_id = ?", [id]);
    if (!row) return bad(404, "job_not_found", "Không tìm thấy việc.", "Mở lại danh sách Việc hôm nay.");
    const [{ questControl, loadQuest }, { liveQuestDeps }] = await Promise.all([import("../../jobs/quest-runner.js"), import("../../jobs/quest-live.js")]);
    const deps = liveQuestDeps();
    const r = await questControl(Number(row.tenant_id), id, "cancel", deps);
    if (!r.ok) return bad(409, r.code, r.text, "Việc đã kết thúc thì không cần huỷ.");
    const seed = loadQuest(row.contract_json, Number(row.tenant_id))?.seed;
    if (seed) await deps.send(seed, r.text).catch(() => false);
    return c.json({ ok: true, code: r.code });
  })
  .post("/job/:id/retry", async (c) => {
    const id = c.req.param("id");
    if (!/^job_[0-9A-Za-z_]{6,40}$/.test(id)) return c.json({ error: "job id không hợp lệ", code: "invalid_param", message: "job id không hợp lệ", hint: "Mở lại trang việc từ Điều phối.", help_code: "ops_job_retry" }, 400);
    let body: { from_step?: unknown; budget?: unknown; notify?: unknown } = {};
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      /* empty body = defaults */
    }
    const fromStep = typeof body.from_step === "string" && /^[a-z][a-z0-9_]{0,39}$/.test(body.from_step) ? body.from_step : null;
    const budget = typeof body.budget === "number" && Number.isFinite(body.budget) ? body.budget : null;
    if (budget !== null && (budget < 50_000 || budget > 5_000_000)) return c.json({ error: "Ngân sách phải từ 50.000 đến 5.000.000 token.", code: "invalid_param", message: "Ngân sách phải từ 50.000 đến 5.000.000 token.", hint: "Nhập lại ngân sách trong khoảng cho phép.", help_code: "ops_job_retry" }, 400);
    const row = await getDb().get<{ tenant_id: number }>("SELECT tenant_id FROM assistant_jobs WHERE job_id = ?", [id]);
    if (!row) return c.json({ error: "Không tìm thấy việc.", code: "job_not_found", message: "Không tìm thấy việc.", hint: "Mở lại danh sách Việc hôm nay.", help_code: "ops_job_retry" }, 404);
    const [{ retryQuestJob }, { liveQuestDeps }] = await Promise.all([import("../../jobs/quest-retry.js"), import("../../jobs/quest-live.js")]);
    const r = await retryQuestJob(Number(row.tenant_id), id, { fromStep, budget, notify: body.notify !== false }, liveQuestDeps());
    if (!r.ok) return c.json({ error: r.message, code: r.code, message: r.message, hint: "Đọc lý do dừng của việc rồi chọn bước khác.", help_code: "ops_job_retry" }, 409);
    return c.json(r);
  })
  // [2026-10-21 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-U5 (doc 50 ⑤) — the owners' feedback + lessons, newest first
  .get("/feedback", async (c) => {
    const scope = scopeOf(c.req.query("tenant"), c.req.query("account"));
    if (isErr(scope)) return c.json(scope, 400);
    const days = Number(c.req.query("days") ?? 7);
    return c.json(await cached(`fb:${days}:${c.req.query("tenant") ?? "all"}:${c.req.query("account") ?? ""}`, 30_000, () => feedbackList(scope as OpsScope, days)));
  })
  // [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B15 (lane CU S145-C2 "⑥ Ca nghiệp vụ") — case-feedback@1 votes ⇒ user success per case, by role,
  // optional survey round; + the votes themselves (codes only, principal = short hash). Same OpsScope / window cap as /feedback.
  .get("/case-scoreboard", async (c) => {
    const scope = scopeOf(c.req.query("tenant"), c.req.query("account"));
    if (isErr(scope)) return c.json(scope, 400);
    const round = c.req.query("round") ?? "";
    if (round !== "" && !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(round)) return c.json({ error: "round không hợp lệ" }, 400);
    const days = Number(c.req.query("days") ?? 30);
    return c.json(await cached(`case:${days}:${round}:${c.req.query("tenant") ?? "all"}:${c.req.query("account") ?? ""}`, 30_000, () => caseScoreboardForOps(scope as OpsScope, days, round || null)));
  })
  // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL3 (doc 30 BM-9, D144-17) — "⑩ Khen & chê": sự kiện guru.feedback (audit_log, chỉ mã) + câu khách và câu Guru
  // ngay trước, đọc LÚC XEM từ `messages` theo turn_ref, đã che (mask của ops-feedback.ts). Lọc guru / kind / term / tool (yes|no). Chỉ admin cell (middleware /api/*). Không cache:
  // nút "Đã xử lý" phải thấy ngay.
  .get("/guru-feedback", async (c) => {
    const scope = scopeOf(c.req.query("tenant"), c.req.query("account"));
    if (isErr(scope)) return c.json(scope, 400);
    const guru = c.req.query("guru") ?? "";
    if (guru !== "" && !/^\d{1,15}$/.test(guru)) return c.json({ error: "guru phải là số" }, 400);
    const kind = c.req.query("kind") ?? "";
    if (kind !== "" && kind !== "praise" && kind !== "complaint" && kind !== "redo") return c.json({ error: "kind phải là praise | complaint | redo" }, 400);
    const term = c.req.query("term") ?? "";
    if (term !== "" && !/^[a-z][a-z0-9_]{1,39}$/.test(term)) return c.json({ error: "term không hợp lệ" }, 400);
    const tool = c.req.query("tool") ?? "";
    if (tool !== "" && tool !== "yes" && tool !== "no") return c.json({ error: "tool phải là yes | no" }, 400);
    const days = Number(c.req.query("days") ?? 7);
    return c.json(await listGuruFeedback(scope as OpsScope, { days, guru: guru === "" ? null : Number(guru), kind: (kind || null) as GuruFeedbackKind | null, term: term || null, tool: (tool || null) as "yes" | "no" | null }));
  })
  // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL3 — nút "Đã xử lý": MỘT dòng audit `guru.feedback.reviewed` {v, ref, by} (C-BM3); bấm lại không ghi thêm
  .post("/guru-feedback/:id/reviewed", async (c) => {
    const id = c.req.param("id");
    if (!/^\d{1,15}$/.test(id)) return c.json({ error: "id không hợp lệ" }, 400);
    const r = await markGuruFeedbackReviewed(Number(id), "cell_admin");
    return r.ok ? c.json(r) : c.json({ error: "Không có phản hồi này" }, 404);
  })
  // [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL4 (doc 30 BM-9 "từ khoá nào hay bắt nhầm thì sửa từ điển ngay từ màn này", doc 35 C-BM3) — bộ sửa từ điển
  // khen / chê. Cùng cổng admin cell (middleware /api/*). Không cache: sửa xong phải thấy ngay. PUT nhận từ điển ở thân (hoặc {dict:{…}}); {reset:true} = về mặc định.
  .get("/guru-feedback/dict", async (c) => c.json(await guruDictView()))
  .put("/guru-feedback/dict", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "body JSON không hợp lệ", code: "bad_json" }, 400);
    }
    const o = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    if (o.reset === true) {
      const r = await resetGuruDict("cell_admin");
      return c.json({ ...(await guruDictView()), added: r.added, removed: r.removed });
    }
    const r = await saveGuruDict(o.dict !== undefined ? o.dict : body, "cell_admin");
    if (!r.ok) return c.json({ error: r.error, code: r.code, ...(r.at ? { at: r.at } : {}) }, 400);
    return c.json({ ...(await guruDictView()), added: r.added, removed: r.removed });
  })
  .delete("/guru-feedback/dict", async (c) => {
    const r = await resetGuruDict("cell_admin");
    return c.json({ ...(await guruDictView()), added: r.added, removed: r.removed });
  })
  // [2026-10-22 01:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B14 (D128-3) — who can do work for a tenant, by work kind
  .get("/registry", async (c) => {
    const t = c.req.query("tenant");
    if (t !== undefined && t !== "" && t !== "all" && !/^\d{1,12}$/.test(t)) return c.json({ error: "tenant phải là số (key_id) hoặc bỏ trống" }, 400);
    const kind = c.req.query("kind");
    if (kind && !(WORK_KINDS as readonly string[]).includes(kind)) return c.json({ error: "kind không hợp lệ" }, 400);
    // [2026-10-23 11:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W2-3 — the dashboard view carries row states (one account) + the 50 built-in skills; /tools knows the
    // account only ⇒ its tenant is read from the account
    const acc = c.req.query("account");
    if (acc !== undefined && acc !== "" && !/^[A-Za-z0-9_-]{1,64}$/.test(acc)) return c.json({ error: "account không hợp lệ" }, 400);
    const tenantId = t && t !== "all" ? Number(t) : acc ? ((await getAccount(acc).catch(() => null))?.tenantId ?? null) : null;
    const v = await cached(`reg:${tenantId ?? "cell"}:${acc ?? ""}`, 30_000, () => buildRegistryView(tenantId, { states: true, builtinSkills: true, accountId: acc || null }));
    return c.json(kind ? { ...v, rows: v.rows.filter((r) => r.work_kind === kind) } : v);
  })
  // [2026-10-24 12:19 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W3-2 — "Thử ý định": what the cell would pick for a sentence (same ranking, no model), states for one number
  .post("/try-intent", async (c) => {
    let body: { text?: unknown; account?: unknown } = {};
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: "body JSON không hợp lệ" }, 400);
    }
    const text = typeof body.text === "string" ? body.text.slice(0, 600) : "";
    if (!text.trim()) return c.json({ error: "thiếu câu để thử" }, 400);
    const acc = typeof body.account === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(body.account) ? body.account : null;
    const executors = loadExecutorRegistry().executors;
    const tenantId = acc ? ((await getAccount(acc).catch(() => null))?.tenantId ?? null) : null;
    let stateOf: ((id: string) => ReturnType<typeof executorState> | undefined) | undefined;
    if (tenantId && tenantId > 0) {
      const s = await stateSourcesOf(tenantId, acc);
      const byId = new Map(executors.map((e) => [e.id, e] as const));
      stateOf = (id) => { const e = byId.get(id); return e ? executorState(e, s.src) : undefined; };
    }
    // [2026-10-24 01:52 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W5 — the number's own skills (site skills compiled on the cell, skill_plans, usable status) rank with the built-ins
    const tenantPlans: TenantPlan[] = [];
    if (tenantId && tenantId > 0) {
      const rows = await getDb().all<{ name: string; status: string; plan_json: string | null }>("SELECT name, status, plan_json FROM skill_plans WHERE tenant_id = ? AND status IN ('ready', 'rules_only') ORDER BY name LIMIT 100", [tenantId]).catch(() => []);
      for (const r of rows) {
        try {
          const p = JSON.parse(r.plan_json ?? "null") as { triggers?: unknown; steps?: unknown } | null;
          const steps = Array.isArray(p?.steps) ? (p!.steps as { say?: unknown; tool?: unknown }[]).map((x) => ({ say: String(x.say ?? "").slice(0, 120), tool: String(x.tool ?? "") })).slice(0, 8) : [];
          if (steps.length) tenantPlans.push({ name: r.name, triggers: Array.isArray(p?.triggers) ? (p!.triggers as unknown[]).map(String).slice(0, 12) : [], steps });
        } catch {
          /* an unreadable plan is skipped */
        }
      }
    }
    return c.json(tryIntent(text, executors, stateOf, tenantPlans));
  })
  // [2026-10-24 12:24 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W3-3 — fork a built-in skill (steps reordered by drag-drop) into a DRAFT skill of the number (skills.propose on the site)
  .post("/builtin-skills/:name/fork", async (c) => {
    let body: { account?: unknown; order?: unknown } = {};
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: "body JSON không hợp lệ" }, 400);
    }
    const acc = typeof body.account === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(body.account) ? body.account : null;
    if (!acc) return c.json({ error: "thiếu account" }, 400);
    const order = Array.isArray(body.order) ? body.order.slice(0, 8).map(Number) : null;
    const r = await forkBuiltinSkill({ name: c.req.param("name"), accountId: acc, order });
    return c.json(r, r.ok ? 200 : r.code === "site_refused" ? 502 : 400);
  })
  // [2026-10-22 04:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U3 — the eight worker roles + steps per role in the last N days (≤ 30)
  .get("/workers", async (c) => {
    const scope = scopeOf(c.req.query("tenant"));
    if (isErr(scope)) return c.json(scope, 400);
    const days = Math.min(Math.max(1, Number(c.req.query("days") ?? 1) || 1), 30);
    const from = new Date(Date.now() - days * 86_400_000).toISOString();
    return c.json(await cached(`wk:${days}:${c.req.query("tenant") ?? "all"}`, 30_000, () => buildWorkerView(from, scope === "all" ? null : (scope as { tenantId: number }).tenantId)));
  })
  .get("/scoreboard", async (c) => {
    const tz = botTimeZone();
    const today = todayKey(tz);
    let from = today;
    for (let i = 0; i < 6; i++) from = prevDay(from);
    const r = await cached(`sb:${today}`, 60_000, () => buildOpsRange("all", from, today, tz));
    const levels = levelsOf(AGENTIC_STATIC, windowOf(r.metrics, r.days_measured));
    return c.json({ contract: "agentic-scoreboard@1.0.0", window: { from, to: today, days_measured: r.days_measured }, capabilities: CAPABILITIES, levels, published_level: publishedLevel(levels), static: AGENTIC_STATIC, metrics: r.metrics });
  });

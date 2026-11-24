// @axis twin-agent-axis@1 tool request_deep_analysis
import { createHash } from "node:crypto";
import { tool } from "ai";
import { z } from "zod";
import { enqueueOutboxOnce } from "../../../hub-sink/outbox-store.js";
import { drainOutbox, hubSinkEnabled } from "../../../hub-sink/hub-sink.js";
import type { DeepAnalysisJobEvent } from "../../../hub-sink/events.js";
import { callSiteTool, mcpEligible, siteScopeOf } from "../../../brain-core/mcp/site-tools.js";
import { recordMcpCall, type TurnAxis } from "../../turn-axis.js";
import { interpretMcpResult, isMcpPolicyCode, policyRefusalText } from "../mcp-result.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi, type KetQuaLoiTool } from "../tool-failure-result.js";
import { getTuning } from "../../../config/runtime-tuning-settings.js"; // [2026-10-21 12:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 F-7)
// [2026-10-12 12:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P27/P28/P29 — sổ việc, luật bác sĩ chọn công cụ + phạm vi sổ, phạm vi sổ tới MPR
import { getRecentMessages } from "../../../conversation/history-store.js";
import { cancelLatestDeepJob, recordDeepJobQueued } from "../../deep-job-store.js";
import {
  asksToCancelDeep, clearDeepFact, decideDeepRoute, deepPickLabel, deepRouteOn, parseDeepPick, readDeepFact, scoreDeepTools, writeDeepFact, type DeepRoute,
} from "../../deep-route.js";
import { decideFocus, focusFactKey, focusThreshold, readFocusFact, scoreNotebooks, writeFocusFact, type FocusDecision } from "../../notebook-focus.js";
import { mineCandidates } from "../../notebook-candidates.js";
import { notebookFocusOn } from "../../notebook-freshness.js";
import { coreToolsetOn } from "../core-toolset.js"; // [2026-11-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7

/**
 * PHASE-0.87 BC-10 - owner tool `request_deep_analysis` (mode `deep_analysis`, R-TAA-9): the ONLY way an axis turn reaches
 * MPR. Queues `deep-analysis-job@1.1.0` and returns at once - the site runs TwinBrain in a background job and sends ONE
 * result back (`POST /wp/deep-analysis/result`), delivered to the owner's 1-1 chat and to TwinChat / Twin GPT from the
 * same event (D-TAA-4). Group `action`: "Thử bot" only simulates it.
 *
 * [2026-10-07 10:05 Johnny Chu - Chu Hoàng Anh] TWINBRAIN-SPLIT-CORE-ADDON Q-4 (owner: "cell gọi vertical đường MCP") — the job is
 * queued over MCP first (`analysis.request`, a CELL_SYSTEM tool, 8 s write ceiling): the site validates the owner and the
 * vertical and answers queued/duplicate. Only when the site could not answer (not listed, Hub/network/timeout) does the
 * pre-0.92 outbox path run, with the SAME job_id - so a slow MCP call that did queue makes the outbox post a duplicate the
 * site ignores. A policy refusal of the site is the answer (no outbox). Verticals: every TwinBrain vertical; without
 * bizcity-twin-brain-addon the site runs them as plain deep MPR.
 *
 * job_id is derived from (key, account, trace, call index): a retried turn re-derives the same id.
 */
export const REQUEST_DEEP_ANALYSIS_GATE = { mode: "deep_analysis", group: "action" } as const;
export const DEEP_ANALYSIS_CONTRACT = "deep-analysis-job@1.1.0";
export const ANALYSIS_REQUEST_TOOL = "analysis.request";
export const DEEP_VERTICALS = [
  "woo_bizops", "astro", "crm_customer", "notebooks",
  "products", "quick", "deep", "social", "company", "med", "scholar", "nutri", "law", "tax", "gov",
] as const;

export function deepJobId(keyId: number, accountId: string, traceId: string, index: number): string {
  return `da_${createHash("sha256").update(`${keyId}|${accountId}|${traceId}|${index}`).digest("hex").slice(0, 24)}`;
}

/** Typical wait the UI shows for a deep job (twin-stream@1 `deep_job_queued.eta_s`) */
export const DEEP_JOB_ETA_S = 180;

/** PHASE-0.89 S89-Q5: the job id inside this tool's "queued" result text, or null (refusal / duplicate wording / anything else) */
export function deepJobRefOf(output: unknown): string | null {
  const m = /\(mã (da_[0-9a-f]{24})\)/.exec(typeof output === "string" ? output : "");
  return m ? m[1]! : null;
}

export type DeepAnalysisOutcome =
  | { status: "queued" | "duplicate"; jobId: string; via: "mcp" | "outbox" }
  | { status: "refused"; refusal: KetQuaLoiTool }
  | { status: "unavailable" };

type DeepInput = { vertical: DeepAnalysisJobEvent["vertical"]; question: string; index: number; notebookIds?: readonly number[] };

/** MCP door (Q-4). null ⇒ the site could not answer (or does not advertise the tool) ⇒ caller falls back to the outbox. */
export async function requestDeepAnalysisViaMcp(axis: TurnAxis, input: DeepInput, jobId: string, call: typeof callSiteTool = callSiteTool): Promise<DeepAnalysisOutcome | null> {
  if (!mcpEligible(axis)) return null;
  if (!axis.siteTools?.some((d) => d.name === ANALYSIS_REQUEST_TOOL)) return null;
  const t0 = Date.now();
  const r = await call(
    siteScopeOf(axis),
    ANALYSIS_REQUEST_TOOL,
    { question: input.question.slice(0, 2000), vertical: input.vertical, job_id: jobId, trace_id: axis.traceId, ...(input.notebookIds?.length ? { notebook_ids: input.notebookIds.slice(0, 5) } : {}) },
    { readOnly: false, seq: (axis.mcpCalls?.length ?? 0) + 1 },
  );
  const ms = Date.now() - t0;
  const out = interpretMcpResult(r);
  if (out.kind === "ok") {
    recordMcpCall(axis, { tool: ANALYSIS_REQUEST_TOOL, ms, ok: true, degraded: false });
    const id = typeof out.data.job_id === "string" && out.data.job_id ? out.data.job_id : jobId;
    return { status: out.data.status === "duplicate" ? "duplicate" : "queued", jobId: id, via: "mcp" };
  }
  if ((out.kind === "tool_error" || out.kind === "fail") && isMcpPolicyCode(out.code)) {
    recordMcpCall(axis, { tool: ANALYSIS_REQUEST_TOOL, ms, ok: false, degraded: false });
    return { status: "refused", refusal: policyRefusalText(out) };
  }
  recordMcpCall(axis, { tool: ANALYSIS_REQUEST_TOOL, ms, ok: false, degraded: true });
  return null;
}

/** pre-0.92 path: deep-analysis-job@1.1.0 in the hub-sink outbox (cell → Hub → site) */
async function requestDeepAnalysisViaOutbox(axis: TurnAxis, input: DeepInput, jobId: string, now: Date): Promise<DeepAnalysisOutcome> {
  if (!hubSinkEnabled() || axis.tenantId <= 0) return { status: "unavailable" };
  const ev: DeepAnalysisJobEvent = {
    event: "deep_analysis_job",
    contract: DEEP_ANALYSIS_CONTRACT,
    idempotency_key: `da:${axis.tenantId}:${axis.accountId}:${jobId}`,
    job_id: jobId,
    trace_id: axis.traceId,
    started_on: axis.surface,
    account_id: axis.accountId,
    user_hash: axis.userHash,
    vertical: input.vertical,
    question: input.question.slice(0, 2000),
    sent_at: now.toISOString(),
    ...(input.notebookIds?.length ? { notebook_ids: input.notebookIds.slice(0, 5) } : {}),
  };
  const id = await enqueueOutboxOnce(axis.tenantId, axis.accountId, ev);
  if (id !== null) void drainOutbox();
  return { status: id === null ? "duplicate" : "queued", jobId, via: "outbox" };
}

export async function requestDeepAnalysis(axis: TurnAxis, input: DeepInput, now = new Date()): Promise<DeepAnalysisOutcome> {
  if (axis.tenantId <= 0) return { status: "unavailable" };
  const jobId = deepJobId(axis.tenantId, axis.accountId, axis.traceId, input.index);
  const viaMcp = await requestDeepAnalysisViaMcp(axis, input, jobId);
  if (viaMcp) return viaMcp;
  return requestDeepAnalysisViaOutbox(axis, input, jobId, now);
}

const DEEP_VERTICAL_SET: ReadonlySet<string> = new Set(DEEP_VERTICALS);
const NOTEBOOK_AWARE_PICKS: ReadonlySet<string> = new Set(["notebooks", "nutri", "med", "astro", "law", "tax", "gov", "scholar"]);

type RouteCtx = Pick<ToolContext, "axis"> & Partial<Pick<ToolContext, "message">>;

/** Recent conversation of this thread (≤ 6 messages before the current one, ≤ 1500 chars) — topic signal for the tool axis */
async function recentContext(ctx: RouteCtx): Promise<string> {
  const ax = ctx.axis;
  const thread = ctx.message?.threadId;
  if (!ax || !thread) return "";
  try {
    const rows = await getRecentMessages(ax.accountId, thread, 7);
    return rows.slice(-7, -1).map((m) => m.content).join("\n").slice(-1500);
  } catch {
    return "";
  }
}

/**
 * PHASE-0.99 S99-P28 (doc 70 §3.2) — the doctor rule before queueing: tool axis (scoreDeepTools) + notebook axis (doc 60
 * focus on the same candidates), then R1–R6. Facts `deep_route` / `notebook_focus` only remember options and rounds.
 */
export async function routeDeep(ctx: RouteCtx, modelVertical: string, question: string): Promise<{ route: DeepRoute; titles: Map<number, string> }> {
  const ax = ctx.axis!;
  const thread = ctx.message?.threadId ?? "web";
  const text = ctx.message?.text ?? "";
  const nbKey = focusFactKey(ax.tenantId, ax.accountId, thread, ax.userHash);
  const deepKey = `${nbKey}|deep`;
  const deepFact = readDeepFact(deepKey);
  const nbFact = readFocusFact(nbKey);
  const short = text.trim().length <= 60;
  const picked = deepFact && deepFact.round > 0 && short ? parseDeepPick(text, deepFact.offered) : null;
  const tools = scoreDeepTools({ question, ownerText: text, context: await recentContext(ctx), modelVertical });
  const pick = picked ?? tools.scores[0]?.pick ?? modelVertical;
  const titles = new Map<number, string>();
  let focus: FocusDecision | null = null;
  if ((tools.notebookSignal || NOTEBOOK_AWARE_PICKS.has(pick)) && pick !== "harness" && pick !== "quick") {
    const mined = await mineCandidates(ax, question).catch(() => null);
    const cands = mined?.cands ?? [];
    for (const c of cands) titles.set(c.id, c.topic ? `${c.title} (${c.topic})` : c.title);
    if (cands.length) {
      const replyingNb = !!nbFact && nbFact.round > 0 && short && !picked;
      const scored = scoreNotebooks(question, cands, { now: Date.now(), focus: nbFact?.chosen ?? [], dayKey: null });
      focus = notebookFocusOn()
        ? decideFocus(scored, {
            threshold: focusThreshold(ax.consult?.minScore),
            round: replyingNb ? nbFact!.round : 0,
            pick: replyingNb ? text : undefined,
            role: "owner",
            offered: replyingNb && nbFact!.offered.length ? nbFact!.offered : undefined,
          })
        : { kind: "results", rule: "F8", ids: scored.slice(0, 5).map((x) => x.id) };
    }
  }
  const route = decideDeepRoute({
    ...tools,
    focus,
    threshold: focusThreshold(ax.consult?.minScore),
    round: deepFact && short ? deepFact.round : 0,
    picked,
    titles,
  });
  if (route.kind === "ask") {
    writeDeepFact(deepKey, { offered: route.options, round: route.round, at: Date.now() });
    if (route.rule === "R2" && focus?.kind === "need_choice") writeFocusFact(nbKey, { offered: focus.options, round: route.round, chosen: nbFact?.chosen ?? [], at: Date.now() });
  } else {
    clearDeepFact(deepKey);
    if (route.kind === "run" && route.notebookIds.length) writeFocusFact(nbKey, { offered: nbFact?.offered ?? [], round: 0, chosen: route.notebookIds, at: Date.now() });
  }
  return { route, titles };
}

/**
 * [2026-10-21 12:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 F-7) — the tool for BUSINESS NUMBERS the model is sent to must exist in this turn: `request_harness` is hidden
 * unless HARNESS_ENABLED (tool-catalog-owner.ts), so the boundary sentence names the tools that are really there.
 */
export function businessNumbersHint(harnessOn: boolean = getTuning("HARNESS_ENABLED") === true): string {
  // [2026-11-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7 — CORE_TOOLSET=on: một tool biz_query(kind)
  return harnessOn ? "gọi request_harness" : coreToolsetOn() ? "tra nhanh bằng biz_query (kind sales / orders / customers / stock)" : "tra nhanh bằng biz_sales / biz_orders / biz_customer_find / biz_stock";
}

export function createRequestDeepAnalysisTool(ctx: Pick<ToolContext, "axis"> & Partial<Pick<ToolContext, "message">>) {
  let calls = 0;
  return tool({
    description:
      "MPR DEEP RESEARCH: nhờ bộ phân tích đa nguồn TwinBrain MPR chạy trên website nghiên cứu một câu hỏi lớn của CHỦ tài khoản về TRI THỨC THEO LĨNH VỰC (sổ ghi chú, lá số chiêm tinh, y khoa, pháp luật, thuế, dinh dưỡng, học thuật, chính sách nhà nước, nghiên cứu web theo lĩnh vực). Chạy nền vài phút; kết quả gửi lại sau vào chat này và TwinChat. Tool TỰ KIỂM luật bác sĩ (đã rõ mảng nào, sổ nào chưa): làm đúng chỉ dẫn nó trả về. KHÔNG dùng để phân tích SỐ LIỆU KINH DOANH (doanh số, đơn hàng, khách hàng, tồn kho — " +
      businessNumbersHint() +
      ") và không dùng cho câu hỏi tra nhanh. Chủ nói \"dừng phân tích\" ⇒ gọi với action=cancel.",
    inputSchema: z.object({
      vertical: z
        .enum(DEEP_VERTICALS)
        .describe(
          "Mảng dữ liệu chính: woo_bizops (bán hàng), crm_customer (khách hàng), astro (lá số), notebooks (sổ ghi chú), products (sản phẩm/vật tư), quick/deep (nghiên cứu web nhanh/sâu), social (mạng xã hội), company (doanh nghiệp), med (y khoa), scholar (học thuật), nutri (dinh dưỡng), law (pháp luật), tax (thuế), gov (chính sách nhà nước)",
        ),
      question: z.string().min(5).max(2000).describe("Câu hỏi phân tích, viết đủ ý như chủ hỏi (kể cả chủ đề đang nói ở các tin trước)"),
      action: z.enum(["run", "cancel"]).optional().describe("cancel = chủ bảo dừng/huỷ việc phân tích sâu đang chờ"),
    }),
    execute: async ({ vertical, question, action }) => {
      const axis = ctx.axis;
      if (!axis || axis.role !== "owner") return ketQuaLoi("not_owner_turn: chỉ chủ tài khoản mới yêu cầu phân tích sâu được.");
      if (!axis.modes.includes("deep_analysis")) return ketQuaLoi("mode_not_allowed: chủ số chưa được cấp quyền phân tích sâu.");
      try {
        // Q99-10: "dừng phân tích" — the site keeps running, the cell will not deliver
        if (action === "cancel" || asksToCancelDeep(ctx.message?.text)) {
          const c = await cancelLatestDeepJob(axis.tenantId, axis.accountId, axis.userHash);
          return c
            ? `Đã huỷ việc phân tích sâu (mã ${c.jobId}, mảng ${deepPickLabel(c.vertical)}). Kết quả sẽ không được gửi vào chat - báo ngắn cho chủ.`
            : "Không có việc phân tích sâu nào đang chờ để huỷ - báo ngắn cho chủ.";
        }
        let useVertical: DeepAnalysisJobEvent["vertical"] = vertical;
        let notebookIds: number[] = [];
        let understood = "";
        let rule = "";
        if (deepRouteOn()) {
          const { route } = await routeDeep(ctx, vertical, question);
          if (route.kind === "ask") {
            return `need_choice (${route.rule}, vòng ${route.round}/2): chưa đủ rõ để phân tích sâu. Gửi NGUYÊN câu hỏi dưới đây cho chủ (chỉ đổi xưng hô), KHÔNG tự trả lời thay, KHÔNG gọi lại tool này trong lượt này. Lượt sau chủ trả lời thì gọi lại request_deep_analysis:\n${route.question}`;
          }
          if (route.kind === "harness") return getTuning("HARNESS_ENABLED") === true ? `${route.understood} Gọi request_harness với câu hỏi này (hỏi chủ trước theo luật của nó), KHÔNG xếp MPR.` : `Đây là số liệu kinh doanh: ${businessNumbersHint(false)} rồi trả lời trong lượt này, KHÔNG xếp MPR.`; // the route's own sentence names the harness: dropped while it is hidden
          if (route.kind === "quick") return "Chủ chọn trả lời nhanh: gọi notebook_search với câu hỏi rồi trả lời ngay trong lượt này, KHÔNG xếp MPR.";
          if (DEEP_VERTICAL_SET.has(route.pick)) useVertical = route.pick as DeepAnalysisJobEvent["vertical"];
          notebookIds = route.notebookIds;
          understood = route.understood;
          rule = route.rule;
        }
        const r = await requestDeepAnalysis(axis, { vertical: useVertical, question, index: calls++, notebookIds });
        if (r.status === "unavailable") return ketQuaLoi("Số này chưa nối với máy chủ phân tích - chưa bắt đầu được, nói thật với chủ.");
        if (r.status === "refused") return r.refusal;
        await recordDeepJobQueued({ jobId: r.jobId, tenantId: axis.tenantId, accountId: axis.accountId, userHash: axis.userHash, vertical: useVertical, question, notebookIds, routeRule: rule, via: axis.via === "cell_chat" ? `${r.via}:cc` : r.via, traceId: axis.traceId });
        const say = understood ? ` Nói với chủ đúng ý câu này (đổi xưng hô cho hợp): «${understood}»` : " Báo ngắn cho chủ như vậy.";
        return `Đã gửi yêu cầu phân tích sâu (mã ${r.jobId}). Kết quả sẽ được gửi vào cuộc trò chuyện này khi xong (thường vài phút).${say} KHÔNG tự trả lời thay kết quả phân tích.`;
      } catch (err) {
        return ketQuaLoi(`Gửi yêu cầu phân tích sâu lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

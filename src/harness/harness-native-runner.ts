/**
 * Bizcity Central Brain - runner NATIVE của harness: việc nghiên cứu sâu chạy trong tiến trình cell (PHASE-0.101 S101-B13, D101-17/18,
 * R-BCB-12 (a) v1.6.3). Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md / LICENSE.
 *
 * Một việc = một vòng `streamText` (stream để tránh 524 như vòng agent của lượt), không lịch sử hội thoại, không persona:
 *  - model: `resolveLanguageModel({ tenantId, purpose: "harness_job" })` — số tenant qua brain-core → Hub (R-PROVIDER-FLOW; purpose chưa khai
 *    ở platform config thì rơi về `bot_zalo`), tenant 0 theo Providers của cell;
 *  - tool: ĐÚNG lát cắt đọc của việc (`harness-tool-slice.ts`, cùng mã với proxy MCP) + `web_fetch` (đếm vào `max_web_fetch`) + `web_search`
 *    khi gói tenant cho phép. Không tool ghi, không tool của chủ, không `request_harness` (không đệ quy). Text từ tool bọc `wrapUntrustedContent`;
 *  - trần: `stepCountIs(max_steps)`, abort theo `timeout_s` hoặc khi lát cắt cắt việc (`stop`), `maxOutputTokens` theo `max_output_kb`;
 *  - tenant: khe lượt tenant lấy THEO TỪNG BƯỚC rồi nhả (G3, không lấn sức trả lời khách); `peekCircuit` (chỉ đọc, S101-B16) trước mỗi bước và KHÔNG ghi
 *    lỗi harness vào mạch LLM của tenant (G4 — harness có cầu dao riêng, harness-breaker.ts);
 *  - kết quả: `parseHarnessResult` → `scanHarnessOutput` (harness-scope@1) → `finishHarnessJob` kèm `cost_usd`; usage về sổ Hub với purpose
 *    `harness_job` (G2). Không bao giờ ném ra ngoài runner (runner bọc catch).
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B13 — new file.

import { jsonSchema, stepCountIs, streamText, tool, type LanguageModel, type ToolSet } from "ai";
import { decideCapability } from "../brain-core/entitlement/capability.js";
import { peekSnapshot } from "../brain-core/entitlement/store.js";
import type { SkillItem } from "../brain-core/packs/pack-items.js";
import { readPack } from "../brain-core/packs/store.js";
import { sumUsage, usageFromMetadata } from "../brain-core/usage/read-usage.js";
import { recordSideCallUsage } from "../brain-core/usage/record.js";
import { modelHieuLuc, resolveLanguageModel, resolveReasoningOptions, type ModelOverride } from "../agent/llm-provider.js";
import { createWebFetchTool } from "../agent/tools/web-fetch-tool.js";
import { createWebSearchTool } from "../agent/tools/web-search-tool.js";
import { wrapUntrustedContent } from "../agent/tools/wrap-untrusted-content.js";
import { getAccount, type AccountConfig } from "../config/account-store.js";
import { createLogger } from "../shared/logger.js";
// [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B16 — harness CHỈ ĐỌC mạch (peekCircuit): assertCircuitClosed nhận lượt thăm dò half-open mà harness
// không ghi kết quả (G4) ⇒ mạch kẹt, tenant mất chat tới khi khởi động lại (doc 95 §2 G0). Giống lượt "Thử bot" (tenant-quota.ts peekCircuit).
import { acquireTurnSlot, peekCircuit } from "../tenant/tenant-quota.js";
import { buildHarnessPrompt } from "./harness-client.js";
import { addHarnessEvent, finishHarnessJob, getHarnessJob, harnessLogFields, markHarnessJobStarted, type HarnessJob, type HarnessJobFinish } from "./harness-job-store.js";
import { HARNESS_SCOPE_SAY, scanHarnessOutput } from "./harness-policy.js";
import { parseHarnessResult } from "./harness-result.js";
import type { HarnessJobInput, HarnessRunner } from "./harness-runner.js";
import { callHarnessTool, harnessToolSlice, type HarnessSliceTool } from "./harness-tool-slice.js";

const log = createLogger("harness-native");

export const HARNESS_PURPOSE = "harness_job";
const TOOL_TEXT_MAX = 12_000;

export type NativeRunnerDeps = {
  /** model giả cho test; mặc định resolveLanguageModel theo tenant */
  model?: (job: HarnessJob) => LanguageModel;
  slice?: typeof harnessToolSlice;
  callTool?: typeof callHarnessTool;
  getAccount?: typeof getAccount;
  /** tắt web tool (test); mặc định có web_fetch, web_search theo gói */
  web?: boolean;
  skills?: (job: HarnessJob, account: AccountConfig | null) => Promise<{ name: string; description: string }[]>;
  recordUsage?: typeof recordSideCallUsage;
  now?: () => number;
  /** test: đọc mạch LLM tenant (mặc định peekCircuit, chỉ đọc) */
  peekCircuit?: typeof peekCircuit;
};

function clip(s: string): string {
  return s.length > TOOL_TEXT_MAX ? `${s.slice(0, TOOL_TEXT_MAX)}…(cắt)` : s;
}

/** Nhãn skill đã duyệt (gói `skills`) cho tin yêu cầu — đọc bằng principal của chủ số; thiếu/không quyền ⇒ []. */
async function skillsOf(job: HarnessJob, account: AccountConfig | null): Promise<{ name: string; description: string }[]> {
  const principal = account?.ownerAgent?.principal;
  // [2026-10-11 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B29 (Q-H3) — tenant 0 (chủ cell) cũng dùng skill: bỏ điều kiện tenantId > 0; gói vắng ⇒ readPack trả pack_missing ⇒ []
  if (!account || !principal) return [];
  const r = await readPack<SkillItem>(job.tenantId, account.id, "skills", { role: "owner", modes: principal.modes ?? [], userHash: principal.userHash }).catch(() => null);
  return r?.ok ? r.items.slice(0, 10).map((s) => ({ name: s.name, description: s.description })) : [];
}

/** Tool AI SDK cho một mục của lát cắt: gọi cửa chung, text bọc "không tin cậy"; `stop` ⇒ huỷ vòng. */
function sliceTool(job: HarnessJob, input: HarnessJobInput, t: HarnessSliceTool, slice: readonly HarnessSliceTool[], call: typeof callHarnessTool, abort: AbortController) {
  return tool({
    description: clip(t.description || t.name),
    inputSchema: jsonSchema<Record<string, unknown>>((t.inputSchema && typeof t.inputSchema === "object" ? t.inputSchema : { type: "object", properties: {} }) as Parameters<typeof jsonSchema>[0]),
    execute: async (args) => {
      const r = await call(job, input, t.name, (args ?? {}) as Record<string, unknown>, { slice });
      if (!r.ok) {
        if (r.stop) abort.abort(new Error(`harness_stop:${r.err.code}`));
        return JSON.stringify({ error: r.err });
      }
      const sc = (r.result as { structuredContent?: unknown }).structuredContent ?? r.result;
      return wrapUntrustedContent(clip(JSON.stringify(sc)), `tool ${t.name}`);
    },
  });
}

/** `web_fetch` của cell, đếm vào `max_web_fetch` và ghi sự kiện TRƯỚC khi ra mạng (L1). */
function countedWebFetch(job: HarnessJob, input?: HarnessJobInput): ToolSet[string] {
  const base = createWebFetchTool(input?.skill ? { axis: { skillPinned: input.skill.guard } } : undefined); // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B6 — cổng nguồn của skill
  return tool({
    description: base.description ?? "Đọc một trang web công khai theo URL.",
    inputSchema: base.inputSchema,
    execute: async (args, opts) => {
      const fresh = (await getHarnessJob(job.jobId)) ?? job;
      if (fresh.webFetch >= fresh.caps.max_web_fetch) {
        await addHarnessEvent(job.jobId, { kind: "cap_hit", tool: "web_fetch", status: "denied", errorCode: "web_fetch" });
        return JSON.stringify({ error: { code: "budget_exhausted", message: `Đã đọc đủ ${fresh.caps.max_web_fetch} trang web.`, retryable: false } });
      }
      await addHarnessEvent(job.jobId, { kind: "web_fetch", tool: "web_fetch", args });
      return (base.execute as NonNullable<typeof base.execute>)(args as never, opts as never);
    },
  }) as ToolSet[string];
}

/** Runner native. Không ném: mọi lỗi kết thúc việc bằng failed/capped. */
export function makeNativeHarnessRunner(deps: NativeRunnerDeps = {}): HarnessRunner {
  const now = deps.now ?? (() => Date.now());
  return async (job, input) => {
    const fresh = await getHarnessJob(job.jobId);
    if (!fresh || fresh.status !== "queued") return;
    if (fresh.stopRequested) {
      await finishHarnessJob(job.jobId, { status: "capped", capReason: "stopped" });
      return;
    }
    await markHarnessJobStarted(job.jobId);
    const started = now();
    const account = await (deps.getAccount ?? getAccount)(job.accountId).catch(() => null);
    const override: ModelOverride = { tenantId: job.tenantId > 0 ? job.tenantId : null, purpose: HARNESS_PURPOSE };
    const abort = new AbortController();
    const timeout = AbortSignal.timeout(Math.max(10_000, job.caps.timeout_s * 1000));
    const signal = AbortSignal.any([abort.signal, timeout]);
    const slot: { release: (() => void) | null } = { release: null };
    const steps: { providerMetadata?: unknown }[] = [];
    let stepStarted = now();
    let text = "";
    let finishReason = "";
    let stepCount = 0;
    let lastStepCalledTools = false;
    let modelName = "";
    let circuitOpen = false;
    // [2026-10-11 05:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B24/B28 — token theo việc cho MỌI tenant (kể cả 0): cộng từ từng bước, ghi khi kết thúc
    let tokIn = 0;
    let tokOut = 0;
    const fin = (f: HarnessJobFinish) => finishHarnessJob(job.jobId, { inputTokens: tokIn, outputTokens: tokOut, ...f });
    try {
      const slice = await (deps.slice ?? harnessToolSlice)(job, input);
      const call = deps.callTool ?? callHarnessTool;
      const tools: ToolSet = {};
      for (const t of slice) tools[t.name.replace(/\./g, "_")] = sliceTool(job, input, t, slice, call, abort);
      if (deps.web !== false && input.fixtures === null) {
        tools.web_fetch = countedWebFetch(job, input);
        if (account && decideCapability(peekSnapshot(job.tenantId), "web_search", new Date(now())).ok) {
          tools.web_search = createWebSearchTool({ account, message: { threadId: `harness:${job.jobId}` }, turnId: started, axis: input.skill ? { skillPinned: input.skill.guard } : undefined } as never) as ToolSet[string]; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B6
        }
      }
      const skills = await (deps.skills ?? skillsOf)(job, account);
      const model = deps.model ? deps.model(job) : resolveLanguageModel(override);
      modelName = deps.model ? "test" : modelHieuLuc(override).model;
      const tenantId = job.tenantId;
      const r = streamText({
        model,
        messages: [{ role: "user", content: buildHarnessPrompt(job, input, skills) }],
        tools,
        stopWhen: stepCountIs(Math.max(1, job.caps.max_steps)),
        maxOutputTokens: Math.max(4000, job.caps.max_output_kb * 512),
        abortSignal: signal,
        ...(deps.model ? {} : { providerOptions: resolveReasoningOptions(override) as never }),
        // G3: khe lượt tenant theo TỪNG bước; G4: tôn trọng mạch đang mở, không ghi lỗi harness vào mạch
        prepareStep: async () => {
          if (!slot.release) slot.release = await acquireTurnSlot(tenantId);
          if ((deps.peekCircuit ?? peekCircuit)(tenantId).open) {
            circuitOpen = true;
            throw new Error("tenant_circuit_open");
          }
          stepStarted = now();
          return undefined;
        },
        onStepFinish: async (s) => {
          slot.release?.();
          slot.release = null;
          stepCount++;
          lastStepCalledTools = ((s as { toolCalls?: unknown[] }).toolCalls?.length ?? 0) > 0;
          steps.push({ providerMetadata: (s as { providerMetadata?: unknown }).providerMetadata });
          // S101-B24: token + chi phí của bước — providerMetadata (OpenRouter) trước, không có thì usage chuẩn của AI SDK
          const meta = usageFromMetadata((s as { providerMetadata?: unknown }).providerMetadata);
          const su = (s as { usage?: { inputTokens?: unknown; outputTokens?: unknown } }).usage;
          const num = (v: unknown): number => (typeof v === "number" ? v : typeof (v as { total?: unknown } | undefined)?.total === "number" ? (v as { total: number }).total : 0);
          const sIn = meta?.prompt_tokens || num(su?.inputTokens);
          const sOut = meta?.completion_tokens || num(su?.outputTokens);
          tokIn += sIn;
          tokOut += sOut;
          await addHarnessEvent(job.jobId, { kind: "llm_step", tool: modelName, durationMs: now() - stepStarted, status: "ok", tokensIn: sIn, tokensOut: sOut, costUsd: meta?.cost_usd ?? 0 }).catch(() => 0);
        },
      });
      text = await r.text;
      finishReason = String(await r.finishReason);
    } catch (err) {
      slot.release?.();
      slot.release = null;
      const after = await getHarnessJob(job.jobId);
      if (after && after.status === "capped") return; // lát cắt đã cắt (trần tool / budget) — đã ghi
      const timedOut = timeout.aborted;
      const stopped = String((abort.signal.reason as Error | undefined)?.message ?? "").startsWith("harness_stop:");
      log.warn({ ...harnessLogFields(job), runner: "native", err: String((err as Error)?.message ?? err).slice(0, 120), timedOut, circuitOpen }, "harness native lỗi");
      if (circuitOpen) {
        // mạch LLM của tenant đang mở (lượt chat thật lỗi liên tiếp): kết thúc việc, KHÔNG chạm halfOpen, không ghi vào mạch
        const cu = await recordUsage(job, steps, modelName, started, deps, true);
        await fin({ status: "failed", errorCode: "tenant_circuit_open", costUsd: cu, result: { reason: "Mạch LLM của doanh nghiệp đang mở do lỗi nhà cung cấp; thử lại sau ít phút." } });
        return;
      }
      const eu = await recordUsage(job, steps, modelName, started, deps, true);
      await fin(timedOut ? { status: "capped", capReason: "timeout", errorCode: "upstream_timeout", costUsd: eu } : stopped ? { status: "capped", capReason: "budget_exhausted", errorCode: "budget_exhausted", costUsd: eu } : { status: "failed", errorCode: "upstream_error", costUsd: eu });
      return;
    } finally {
      slot.release?.();
      slot.release = null;
    }
    const usage = await recordUsage(job, steps, modelName, started, deps, false);
    const after = await getHarnessJob(job.jobId);
    if (after?.stopRequested) {
      await fin({ status: "capped", capReason: "stopped", costUsd: usage });
      return;
    }
    if (after && after.status === "capped") return;
    // chạm trần bước khi model còn đang gọi tool (finishReason khác nhau theo provider ⇒ dựa vào bước cuối)
    if (stepCount >= job.caps.max_steps && (lastStepCalledTools || finishReason === "tool-calls")) {
      await addHarnessEvent(job.jobId, { kind: "cap_hit", tool: "llm", status: "denied", errorCode: "max_steps" });
      await fin({ status: "capped", capReason: "max_steps", errorCode: "max_steps", costUsd: usage });
      return;
    }
    const parsed = parseHarnessResult(text, input.kind);
    if (!parsed.ok) {
      await fin({ status: parsed.status, errorCode: parsed.status === "partial" ? "schema_invalid" : parsed.status, costUsd: usage, result: { reason: parsed.reason, ...(parsed.envelope ? { result: parsed.envelope.result, evidence: parsed.envelope.evidence, proposal: parsed.envelope.proposal } : {}) } });
      return;
    }
    const e = parsed.envelope;
    const scan = scanHarnessOutput({ result: e.result, proposal: e.proposal, candidate_skill: e.candidate_skill ?? null });
    if (!scan.ok) {
      log.warn({ ...harnessLogFields(job), runner: "native", violation: scan.violation, where: scan.where }, "harness native: kết quả ngoài phạm vi - không bàn giao");
      await addHarnessEvent(job.jobId, { kind: "note", tool: "scope_violation", status: "denied", errorCode: scan.violation });
      await fin({ status: "refused", errorCode: "scope_violation", costUsd: usage, result: { reason: HARNESS_SCOPE_SAY[scan.violation], violation: scan.violation, where: scan.where } });
      return;
    }
    await fin({
      status: e.status === "partial" ? "partial" : "done",
      kind: parsed.kind,
      costUsd: usage,
      result: { result: e.result, evidence: e.evidence, proposal: e.proposal, candidate_skill: e.candidate_skill ?? null, usage: e.usage ?? null },
    });
  };
}

/** G2: usage về sổ Hub (purpose harness_job) + trả cost_usd cho sổ việc. Không ném. */
async function recordUsage(job: HarnessJob, steps: { providerMetadata?: unknown }[], model: string, started: number, deps: NativeRunnerDeps, isError: boolean): Promise<number> {
  const u = sumUsage(steps);
  if (job.tenantId >= 0 && steps.length > 0) { // [2026-10-13 07:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B34 (G4) — tenant 0 (chủ cell) cũng vào sổ cái
    await (deps.recordUsage ?? recordSideCallUsage)({ tenantId: job.tenantId, accountId: job.accountId, purpose: "harness_job", model, usage: u, startedAt: started, isError }).catch(() => {});
  }
  return u.cost_usd ?? 0;
}

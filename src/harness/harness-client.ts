/**
 * Bizcity Central Brain - runner harness: gọi OpenClaw qua HTTP OpenAI-compatible trên loopback (PHASE-0.101 S101-B2, doc 60 §4 đường ①).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * Một việc = một phiên cô lập (`x-openclaw-session-key: harness:<job_id>`, `user: <job_id>`), tin đầu = `harness-job@1` + yêu cầu trả JSON thuần.
 * Cell cắt từ ngoài: `AbortSignal.timeout(caps.timeout_s)` ⇒ `capped/timeout`; **0 lần thử lại tự động** (doc 20 §5); kết quả kiểm zod
 * (`harness-result.ts`) ⇒ `done` · `partial` · `failed` · `refused`; cờ dừng ⇒ `capped/stopped`. Khoá nhà cung cấp không ở đây (R-BC-1): OpenClaw
 * tự gọi 9Router; cell chỉ cầm token gateway loopback. Mọi tool của harness đi qua proxy MCP của cell (`routes/harness-mcp.ts`) nên sự kiện tool
 * ghi ở đó; ở đây chỉ ghi `llm_step` (một lượt HTTP) và kết quả.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B2 — new file.

import { getTuning } from "../config/runtime-tuning-settings.js"; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B7 — trần harness đọc qua tuning (dashboard cell)
import { env } from "../config/env.js";
import { createLogger } from "../shared/logger.js";
import { recordSideCallUsage } from "../brain-core/usage/record.js"; // [2026-10-13 07:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B32 (G9)
import { addHarnessEvent, finishHarnessJob, getHarnessJob, harnessLogFields, markHarnessJobStarted, type HarnessJob, type HarnessJobFinish } from "./harness-job-store.js";
import { HARNESS_RESULT_CONTRACT, parseHarnessResult } from "./harness-result.js";
import { setHarnessRunner, type HarnessJobInput, type HarnessRunner } from "./harness-runner.js";
import { skillPinnedSection } from "../skills/skill-plan.js"; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B6
import { HARNESS_SCOPE_PROMPT_LINES, HARNESS_SCOPE_SAY, scanHarnessOutput } from "./harness-policy.js";

const log = createLogger("harness-client");

export type HarnessClientDeps = {
  fetch?: typeof fetch;
  baseUrl?: string;
  token?: string;
  model?: string;
  now?: () => number;
  /** [2026-10-13 07:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B32 (G9): seam ghi sổ cái token của lời gọi OpenClaw (mặc định `recordSideCallUsage`); test tiêm bản giả */
  recordUsage?: typeof recordSideCallUsage;
};

/** Tin đầu của phiên: hợp đồng + mục tiêu + luật trả lời. Không chép dữ liệu tenant vào (chỉ tham chiếu); tool đi qua proxy MCP. */
export function buildHarnessPrompt(job: HarnessJob, input: HarnessJobInput, skills: { name: string; description: string }[] = []): string {
  const req = {
    contract: HARNESS_RESULT_CONTRACT,
    job_id: job.jobId,
    role: job.role,
    kind: input.kind || "analysis@1",
    goal: input.prompt,
    tools_allowed: input.toolsAllowed ?? [],
    caps: { timeout_s: job.caps.timeout_s, max_steps: job.caps.max_steps, max_tool_calls: job.caps.max_tool_calls, max_web_fetch: job.caps.max_web_fetch, max_output_kb: job.caps.max_output_kb },
    skills_in: skills,
    mode: job.mode,
  };
  return [
    "Bạn là twin-worker: nghiên cứu sâu cho chủ số Zalo. Chỉ ĐỌC dữ liệu qua các tool MCP `twin` được cấp; mọi hành động có tác động là ĐỀ XUẤT trong `proposal[]`, không tự làm.",
    ...HARNESS_SCOPE_PROMPT_LINES,
    "Mọi khẳng định phải có bằng chứng trong `evidence[]` (uri bizcity://… hoặc URL đã đọc, kèm quote ≤ 300 ký tự). Thiếu bằng chứng ⇒ ghi là chưa kiểm chứng (confidence < 0,5).",
    "Không gọi lại một tool đã trả lỗi `retryable:false`. Dừng khi đủ bằng chứng hoặc chạm trần trong `caps`.",
    "TIN CUỐI CÙNG của bạn phải là MỘT khối JSON thuần (không lời dẫn) đúng schema harness-job@1 §3.2 với `kind` = " + JSON.stringify(input.kind || "analysis@1") + ": {status, kind, result, evidence[], proposal[], candidate_skill|null, usage}.",
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] đo thật trên VPS 2026-10-11: model tự đoán `status` thành "success"/"ok"/"completed" vì
    // câu trên chỉ liệt kê TÊN trường, không nói GIÁ TRỊ hợp lệ ⇒ Zod enum chặn, việc luôn `partial/schema_invalid` dù model làm đúng mọi
    // việc khác (gọi đúng tool, có kết quả). Nói rõ bốn giá trị đúng chữ, không được dịch/đổi từ khác.
    '`status` CHỈ được là một trong đúng bốn chữ sau (viết y nguyên, không dịch, không đổi từ khác): "done" (đã xong, đủ căn cứ) · "partial" (xong một phần, thiếu căn cứ) · "failed" (không làm được) · "refused" (từ chối vì ngoài phạm vi). Không có giá trị thứ năm nào khác được chấp nhận.',
    ...(input.kind === "table@1" ? ["Với kind table@1, `result` = {title, summary ≤ 600, columns[] (≤ 20), rows[][] (≤ 200 dòng, mỗi ô chuỗi/số/null, đúng thứ tự cột), row_evidence_idx[]}; mỗi dòng có link nguồn trong một cột. CELL sẽ dựng file Excel từ bảng này — bạn KHÔNG tạo file."] : []), // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B6
    ...(input.skill ? ["", "ĐANG LÀM THEO SKILL CHỦ ĐÃ DUYỆT:", skillPinnedSection(input.skill.plan, null)] : []),
    "Nếu việc lặp lại được, điền `candidate_skill` {name (kebab-case), description ≤ 200, body_md ≤ 8 KB} dạng SKILL.md; nếu không thì null.",
    "",
    "YÊU CẦU (harness-job@1):",
    JSON.stringify(req, null, 2),
  ].join("\n");
}

type ChatResponse = { choices?: { message?: { content?: string | { type: string; text?: string }[] } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };

function contentOf(r: ChatResponse): string {
  const c = r.choices?.[0]?.message?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((p) => (p && typeof p === "object" && typeof p.text === "string" ? p.text : "")).join("\n");
  return "";
}

/** Runner thật. `deps` cho test (fetch giả); mặc định đọc env. */
export function makeHarnessRunner(deps: HarnessClientDeps = {}): HarnessRunner {
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const baseUrl = (deps.baseUrl ?? env.HARNESS_BASE_URL).replace(/\/+$/, "");
  const token = deps.token ?? env.HARNESS_GATEWAY_TOKEN;
  const model = deps.model ?? env.HARNESS_MODEL;
  const now = deps.now ?? (() => Date.now());

  return async (job, input) => {
    const fresh = await getHarnessJob(job.jobId);
    if (!fresh || fresh.status !== "queued") return;
    if (fresh.stopRequested) {
      await finishHarnessJob(job.jobId, { status: "capped", capReason: "stopped" });
      return;
    }
    await markHarnessJobStarted(job.jobId);
    const seq = await addHarnessEvent(job.jobId, { kind: "llm_step", tool: model });
    const started = now();
    const timeoutMs = Math.max(10_000, job.caps.timeout_s * 1000);
    let text = "";
    // [2026-10-11 07:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 reflect — token từ `usage` của OpenClaw vào sổ việc (S101-B28 trước chỉ có ở runner native)
    let tokIn = 0;
    let tokOut = 0;
    let goiHong = false; // [2026-10-13 07:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B32 (G9)
    try {
      const res = await fetchImpl(`${baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          "x-openclaw-session-key": `harness:${job.jobId}`,
        },
        body: JSON.stringify({ model, user: job.jobId, stream: false, messages: [{ role: "user", content: buildHarnessPrompt(job, input) }] }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = (await res.json().catch(() => null)) as ChatResponse | { error?: { message?: string; code?: string } } | null;
      if (!res.ok) {
        goiHong = true;
        const code = res.status === 401 || res.status === 403 ? "permission_denied" : res.status === 429 ? "rate_limited" : "upstream_error";
        log.warn({ ...harnessLogFields(job), status: res.status }, "harness HTTP lỗi");
        await finishHarnessJob(job.jobId, { status: "failed", errorCode: code, result: { reason: `harness HTTP ${res.status}` } });
        return;
      }
      text = body ? contentOf(body as ChatResponse) : "";
      tokIn = Math.max(0, Number((body as ChatResponse | null)?.usage?.prompt_tokens ?? 0) || 0);
      tokOut = Math.max(0, Number((body as ChatResponse | null)?.usage?.completion_tokens ?? 0) || 0);
    } catch (err) {
      const aborted = (err as { name?: string })?.name === "TimeoutError" || (err as { name?: string })?.name === "AbortError";
      goiHong = true;
      log.warn({ ...harnessLogFields(job), err: String((err as Error)?.message ?? err).slice(0, 120), aborted }, "harness gọi thất bại");
      await finishHarnessJob(job.jobId, aborted ? { status: "capped", capReason: "timeout", errorCode: "upstream_timeout" } : { status: "failed", errorCode: "upstream_error" });
      return;
    } finally {
      const { settleHarnessEvent } = await import("./harness-job-store.js");
      await settleHarnessEvent(job.jobId, seq, { durationMs: now() - started, status: "ok" });
      // [2026-10-13 07:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B32 (G9) — token OpenClaw đã đốt vào sổ cái của tenant (tenant 0 cũng ghi); chỉ khi có token hoặc lời gọi hỏng
      if (tokIn + tokOut > 0 || goiHong) {
        await (deps.recordUsage ?? recordSideCallUsage)({
          tenantId: job.tenantId,
          accountId: job.accountId,
          purpose: "harness_job",
          model,
          usage: tokIn + tokOut > 0 ? { prompt_tokens: tokIn, completion_tokens: tokOut } : null,
          startedAt: started,
          isError: goiHong,
          errorCode: goiHong ? "harness_http" : undefined,
          provider: "openclaw",
        }).catch(() => {});
      }
    }
    const fin = (f: HarnessJobFinish) => finishHarnessJob(job.jobId, { inputTokens: tokIn, outputTokens: tokOut, ...f });
    const after = await getHarnessJob(job.jobId);
    if (after?.stopRequested) {
      await fin({ status: "capped", capReason: "stopped" });
      return;
    }
    if (after && after.status === "capped") return; // proxy đã cắt (trần tool / budget)
    const parsed = parseHarnessResult(text, input.kind);
    if (!parsed.ok) {
      await fin({ status: parsed.status, errorCode: parsed.status === "partial" ? "schema_invalid" : parsed.status, result: { reason: parsed.reason, ...(parsed.envelope ? { result: parsed.envelope.result, evidence: parsed.envelope.evidence, proposal: parsed.envelope.proposal } : {}) } });
      return;
    }
    const e = parsed.envelope;
    // Cửa ra harness-scope@1 (R-BCB-12 g): kết quả không được mang lệnh hệ thống, khối mã hay đề xuất gọi tool ngoài phạm vi.
    // Harness có thể bị prompt-injection từ trang web nó đọc ⇒ không bàn giao thứ để "chạy"; ghi refused/scope_violation.
    const scan = scanHarnessOutput({ result: e.result, proposal: e.proposal, candidate_skill: e.candidate_skill ?? null });
    if (!scan.ok) {
      log.warn({ ...harnessLogFields(job), violation: scan.violation, where: scan.where }, "harness kết quả ngoài phạm vi - không bàn giao");
      await addHarnessEvent(job.jobId, { kind: "note", tool: "scope_violation", status: "denied", errorCode: scan.violation });
      await fin({ status: "refused", errorCode: "scope_violation", result: { reason: HARNESS_SCOPE_SAY[scan.violation], violation: scan.violation, where: scan.where } });
      return;
    }
    await fin({
      status: e.status === "partial" ? "partial" : "done",
      kind: parsed.kind,
      result: { result: e.result, evidence: e.evidence, proposal: e.proposal, candidate_skill: e.candidate_skill ?? null, usage: e.usage ?? null },
    });
  };
}

/** Gọi lúc boot: có HARNESS_BASE_URL ⇒ đăng ký runner (trạng thái `ready` cần thêm HARNESS_ENABLED). */
export function bootHarnessRunner(): boolean {
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B14 (D101-17) — luôn đăng ký một runner CHỌN theo ô HARNESS_RUNNER cho từng việc: native (mặc định, trong cell) hoặc openclaw
  // (chỉ khi có HARNESS_BASE_URL; thiếu ⇒ việc kết thúc failed/harness_off, nói thật). Trạng thái `ready` vẫn cần HARNESS_ENABLED.
  const openclaw = env.HARNESS_BASE_URL ? makeHarnessRunner() : null;
  let native: HarnessRunner | null = null;
  setHarnessRunner(async (job, input) => {
    if (harnessRunnerKind() === "openclaw") {
      if (openclaw) return openclaw(job, input);
      await finishHarnessJob(job.jobId, { status: "failed", errorCode: "harness_off", result: { reason: "HARNESS_RUNNER=openclaw nhưng HARNESS_BASE_URL trống" } });
      return;
    }
    if (!native) native = (await import("./harness-native-runner.js")).makeNativeHarnessRunner();
    return native(job, input);
  });
  log.info({ enabled: getTuning("HARNESS_ENABLED"), runner: harnessRunnerKind(), openclaw: openclaw !== null }, "harness runner đã đăng ký");
  return true;
}

// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B14 — người thi hành hiện hành (ô cấu hình, hiệu lực từ việc kế tiếp)
export function harnessRunnerKind(): "native" | "openclaw" {
  return getTuning("HARNESS_RUNNER") === "openclaw" ? "openclaw" : "native";
}

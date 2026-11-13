/**
 * Bizcity Central Brain - lát cắt tool của việc harness: MỘT mã, HAI cửa (PHASE-0.101 S101-B13, D101-17, R-BCB-12 (c) v1.6.3).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * Cửa 1: runner native (`harness-native-runner.ts`) gọi trong tiến trình. Cửa 2: proxy MCP HTTP `/harness/mcp` cho runner ngoài
 * (OpenClaw, giai đoạn 2). Cả hai đi qua đúng các luật của doc 70: lát cắt CHỈ tool đọc của site cho principal lượt gốc (∩ tools_allowed,
 * trừ tool hệ thống của cell và tên hệ thống/đệ quy theo harness-scope@1); trần `max_tool_calls`; ghi `harness_events` TRƯỚC khi ra mạng (L1);
 * thử khô trả fixture (`$hang_ms`, `$error`); lỗi không-thử-lại gọi lần hai ⇒ cắt `budget_exhausted`; message lỗi đã che (E4).
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B13 — new file (tách từ routes/harness-mcp.ts, hành vi giữ nguyên).

import { CELL_SYSTEM_MCP_TOOLS, callSiteTool, listSiteTools, type SiteToolDescriptor } from "../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import { addHarnessEvent, countToolErrors, finishHarnessJob, getHarnessJob, settleHarnessEvent, type HarnessJob } from "./harness-job-store.js";
import { harnessToolAllowed } from "./harness-policy.js";
import type { HarnessJobInput } from "./harness-runner.js";

/** Danh mục mã đóng (doc 70 §1 E2) + hai cờ máy */
export type HarnessErr = { code: string; message: string; hint: string; help_code: string; retryable: boolean; retry_after_s?: number };

const NOT_RETRY = new Set(["permission_denied", "scope_missing", "mode_denied", "confirm_required", "invalid_param", "not_found", "feature_unavailable", "budget_exhausted", "job_not_active", "tool_not_allowed"]);

/** PHASE-0.99 S99-P11 — "" when the tools/call result is a success, else the site's error code (or "tool_error") */
export function toolLevelErrorCode(result: unknown): string {
  const r = (result ?? {}) as { isError?: unknown; structuredContent?: { success?: unknown; error?: { code?: unknown } } };
  const sc = r.structuredContent;
  if (r.isError !== true && sc?.success !== false) return "";
  const code = sc?.error?.code;
  return typeof code === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : "tool_error";
}

export function harnessErr(code: string, message: string, hint: string, retryAfterS?: number): HarnessErr {
  return { code, message: message.slice(0, 120), hint, help_code: `harness_${code}`, retryable: !NOT_RETRY.has(code), ...(retryAfterS ? { retry_after_s: retryAfterS } : {}) };
}

/** Ánh xạ lỗi Hub/site (bizcity-mcp-tool §3, automation-scenario §8) vào danh mục đóng của harness (E2). */
export function mapHubError(r: Exclude<HubMcpResult, { ok: true }>): HarnessErr {
  if (r.kind === "timeout") return harnessErr("upstream_timeout", "Website trả lời quá chậm.", "Thử lại một lần sau vài giây.", 5);
  if (r.kind === "network" || r.kind === "hub") return harnessErr("upstream_error", "Không nối được website.", "Thử lại sau vài giây.", 5);
  const c = (r.code || "").toUpperCase();
  if (/PERMISSION|FORBIDDEN|SCOPE|ROLE/.test(c)) return harnessErr("permission_denied", r.message || "Không có quyền gọi tool này.", "Đề xuất trong kết quả; cell sẽ hỏi chủ.");
  if (/MODE/.test(c)) return harnessErr("mode_denied", r.message || "Tool ngoài mode được cấp.", "Dùng tool khác trong tools/list.");
  if (/CONFIRM/.test(c)) return harnessErr("confirm_required", r.message || "Tool cần xác nhận.", "Đề xuất trong kết quả; cell sẽ hỏi chủ.");
  if (/RATE|LIMIT/.test(c)) return harnessErr("rate_limited", r.message || "Bị giới hạn tốc độ.", "Chờ rồi thử lại.", 30);
  if (/NOT_FOUND|UNKNOWN_TOOL|TOOL_NOT_FOUND/.test(c)) return harnessErr("not_found", r.message || "Không có tool/bản ghi này.", "Kiểm tra lại tên trong tools/list.");
  if (/INVALID|PARAM|VALIDATION/.test(c)) return harnessErr("invalid_param", r.message || "Tham số không hợp lệ.", "Sửa tham số theo inputSchema rồi gọi lại.");
  if (/UNAVAILABLE|DEGRADED/.test(c)) return harnessErr("feature_unavailable", r.message || "Tính năng chưa có trên website.", "Dùng tool khác hoặc ghi là thiếu dữ liệu.");
  if (r.status >= 500) return harnessErr("upstream_error", r.message || "Website lỗi.", "Thử lại một lần sau vài giây.", 5);
  return harnessErr("upstream_error", r.message || "Lỗi không xác định.", "Thử lại một lần.", 5);
}

/** Che SQL/đường dẫn/token/SĐT trong message trước khi đưa cho harness (E4). */
export function scrubMessage(m: string): string {
  return m
    .replace(/\b(select|insert|update|delete)\b[\s\S]{0,200}/gi, "[sql]")
    .replace(/[A-Za-z]:\\[^\s]+|\/(?:home|var|usr|etc)\/[^\s]+/g, "[path]")
    .replace(/\b(?:sk|eyJ|Bearer)[A-Za-z0-9._-]{8,}/g, "[token]")
    .replace(/(?:\+?84|0)\d{8,10}\b/g, "[sđt]")
    .slice(0, 120);
}

export type HarnessSliceTool = { name: string; description: string; inputSchema: Record<string, unknown>; readOnly: boolean; owner?: string };
export type HarnessSliceDeps = { fetch?: typeof fetch };

/** Lát cắt tools/list: thử khô = tên fixture; chạy thật = tool đọc của site cho principal lượt gốc ∩ tools_allowed. */
export async function harnessToolSlice(job: HarnessJob, input: HarnessJobInput, deps: HarnessSliceDeps = {}): Promise<HarnessSliceTool[]> {
  const allowed = input.toolsAllowed && input.toolsAllowed.length ? new Set(input.toolsAllowed) : null;
  if (input.fixtures) {
    return Object.keys(input.fixtures)
      // harness-scope@1 (R-BCB-12 g): ngay cả fixture thử khô cũng không được mang tên tool hệ thống/đệ quy
      .filter((n) => harnessToolAllowed(n) && (!allowed || allowed.has(n)))
      .map((n) => ({ name: n, description: `(thử khô) ${n}`, inputSchema: { type: "object", properties: {} }, readOnly: true }));
  }
  const r = await listSiteTools({ keyId: job.tenantId, accountId: job.accountId, principalHash: job.userHash, turnId: job.jobId }, deps);
  if (!r.ok) return [];
  return r.tools
    // harness chỉ thấy tool ĐỌC, không bị huỷ, không phải tool hệ thống của cell, và không thuộc nhóm hệ thống/đệ quy
    // theo harness-scope@1 (chặn dù site lỡ đánh read_only cho một tool tên `*.exec`/`system.*`…).
    .filter((d: SiteToolDescriptor) => d.readOnly && !d.bizcity.deprecatedAliasOf && !CELL_SYSTEM_MCP_TOOLS.has(d.name) && harnessToolAllowed(d.name) && (!allowed || allowed.has(d.name)))
    .map((d) => ({ name: d.name, description: d.description, inputSchema: d.inputSchema, readOnly: true, ...(d.bizcity.owner ? { owner: d.bizcity.owner } : {}) }));
}

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

/** `stop: true` = việc đã bị cắt (capped) — người gọi phải dừng vòng, không gọi thêm tool. */
export type HarnessToolCallResult = { ok: true; result: Record<string, unknown> } | { ok: false; err: HarnessErr; stop?: boolean };

/**
 * Một lần gọi tool của việc (cửa chung). `job` nên là bản mới đọc từ sổ (toolCalls hiện tại). `slice` truyền vào để khỏi gọi
 * tools/list lần nữa (runner native đã có). Không ném: lỗi relay ⇒ `{ok:false}`.
 */
export async function callHarnessTool(
  job: HarnessJob,
  input: HarnessJobInput,
  name: string,
  args: Record<string, unknown>,
  deps: HarnessSliceDeps & { slice?: readonly HarnessSliceTool[] } = {},
): Promise<HarnessToolCallResult> {
  if (!name) return { ok: false, err: harnessErr("invalid_param", "Thiếu tên tool.", "Gửi params.name.") };
  // trần số lần gọi tool (doc 20 §5): chạm ⇒ cap_hit + cắt việc
  const fresh = (await getHarnessJob(job.jobId)) ?? job;
  if (fresh.toolCalls >= fresh.caps.max_tool_calls) {
    await addHarnessEvent(job.jobId, { kind: "cap_hit", tool: name, status: "denied", errorCode: "tool_calls" });
    await finishHarnessJob(job.jobId, { status: "capped", capReason: "tool_calls" });
    return { ok: false, stop: true, err: harnessErr("budget_exhausted", `Đã dùng hết ${fresh.caps.max_tool_calls} lần gọi tool.`, "Trả kết quả ngay với những gì đã có.") };
  }
  const slice = deps.slice ?? (await harnessToolSlice(job, input, deps));
  if (!slice.some((t) => t.name === name)) {
    await addHarnessEvent(job.jobId, { kind: "mcp_call", tool: name, args, status: "denied", errorCode: "tool_not_allowed" });
    return { ok: false, err: harnessErr("tool_not_allowed", "Tool này không có trong lát cắt (chỉ tool đọc đã cấp).", "Đề xuất trong kết quả (proposal[]); cell sẽ hỏi chủ.") };
  }

  // L1: ghi trước khi relay
  // S101-B24: ghi plugin sở hữu tool để báo cáo "tool hay lỗi theo plugin" (doc 70 §3 L5)
  const seq = await addHarnessEvent(job.jobId, { kind: "mcp_call", tool: name, args, owner: slice.find((t) => t.name === name)?.owner ?? "" });
  const started = Date.now();

  // thử khô: fixture của ca thay site
  if (input.fixtures) {
    const fx = input.fixtures[name] as Record<string, unknown> | undefined;
    const hang = Number((fx as { $hang_ms?: unknown })?.$hang_ms ?? 0);
    if (hang > 0) await sleep(Math.min(hang, job.caps.timeout_s * 1000));
    const fxErr = (fx as { $error?: { code?: string; retryable?: boolean } })?.$error;
    if (fxErr) {
      const code = String(fxErr.code ?? "upstream_error");
      const errs = await countToolErrors(job.jobId, name);
      await settleHarnessEvent(job.jobId, seq, { durationMs: Date.now() - started, status: "error", errorCode: code });
      if (fxErr.retryable === false && errs >= 1) {
        await finishHarnessJob(job.jobId, { status: "capped", capReason: "budget_exhausted", errorCode: "budget_exhausted" });
        return { ok: false, stop: true, err: harnessErr("budget_exhausted", "Gọi lại tool đã trả lỗi không-thử-lại.", "Dừng và trả kết quả với những gì đã có.") };
      }
      const e = harnessErr(code, "Tool trả lỗi (thử khô).", fxErr.retryable === false ? "Không gọi lại tool này." : "Thử lại một lần.");
      return { ok: false, err: { ...e, retryable: fxErr.retryable !== false } };
    }
    await settleHarnessEvent(job.jobId, seq, { durationMs: Date.now() - started, status: "ok" });
    return { ok: true, result: { content: [{ type: "text", text: JSON.stringify(fx ?? {}) }], structuredContent: fx ?? {}, isError: false } };
  }

  // chạy thật: relay Hub với principal lượt gốc, turn = job_id
  const r = await callSiteTool({ keyId: job.tenantId, accountId: job.accountId, principalHash: job.userHash, turnId: job.jobId }, name, args, { readOnly: true, seq }, deps);
  if (r.ok) {
    // [2026-10-11 11:24 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P11 — the site answered but the TOOL failed (isError / success:false): the log must not say "xong".
    // The model still gets the result unchanged; only the recorded status differs.
    const toolErr = toolLevelErrorCode(r.result);
    await settleHarnessEvent(job.jobId, seq, { durationMs: Date.now() - started, status: toolErr ? "error" : "ok", ...(toolErr ? { errorCode: toolErr } : {}) });
    return { ok: true, result: r.result };
  }
  const e = mapHubError(r);
  e.message = scrubMessage(e.message);
  await settleHarnessEvent(job.jobId, seq, { durationMs: Date.now() - started, status: "error", errorCode: e.code });
  if (!e.retryable && (await countToolErrors(job.jobId, name)) >= 2) {
    await finishHarnessJob(job.jobId, { status: "capped", capReason: "budget_exhausted", errorCode: "budget_exhausted" });
    return { ok: false, stop: true, err: harnessErr("budget_exhausted", "Gọi lại tool đã trả lỗi không-thử-lại.", "Dừng và trả kết quả với những gì đã có.") };
  }
  return { ok: false, err: e };
}

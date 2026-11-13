// @mcp bizcity-mcp-standard@1 cell-client
import type { HubMcpResult } from "../../brain-core/mcp/hub-mcp-client.js";
import { asOfLocalSuffix } from "./as-of-local.js"; // [2026-10-11 10:05 PM Johnny Chu - Chu Hoàng Anh] giờ địa phương cạnh as_of (UTC)
import { ketQuaLoi, type KetQuaLoiTool } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";
import { journalResultText } from "./journal-result-text.js"; // [2026-10-21 12:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 F-4)

/**
 * PHASE-0.88 L1-1 / L1-10 - what the model reads back from a site MCP tool (fixtures `mcp/bridge.tools_call.*`,
 * `mcp/confirm.flow.json`, `mcp/bridge.denied.json`). Pure.
 *   transport/Hub/site refusal  → `fail` (caller: ketQuaLoi, or the pack fallback for a canonical read tool - never
 *     for a policy code of `MCP_POLICY_CODES`, see policyRefusalText)
 *   result.isError              → `tool_error` {code, message, hint} (R-ERROR-UX) → ketQuaLoi in Vietnamese
 *   success                     → `ok` with structuredContent.data (wrapped as untrusted, bounded 12 KB)
 *   data.status needs_confirmation → preview + expires_at + confirm_token + the "ask first" instruction (Q88-1). The
 *     token lives only in this tool result inside the conversation - the cell keeps no state (no FSM).
 */

export const MCP_RESULT_MAX_CHARS = 12_000;

/** Message of an isError result that carried none */
const GENERIC_TOOL_ERROR = "Website báo lỗi khi chạy công cụ.";

export type McpOutcome =
  | { kind: "ok"; data: Record<string, unknown> }
  /** `group` = structuredContent.error.details.group of MCP_ROLE_GROUP_DENIED ('knowledge'|'action'), "" otherwise */
  | { kind: "tool_error"; code: string; message: string; hint: string; group?: string; /** structuredContent.error.retryable */ retryable?: boolean }
  | { kind: "fail"; reason: string; code: string; timeout: boolean; hint?: string };

/**
 * R-MCP-OAUTH-ID §0b.5 / R-TAA-5 v1.4 - codes by which the SITE refuses this person on policy (role group, mode, scope,
 * unbound principal, disabled tool, bad callback token). The site answered: a canonical read tool must NOT fall back to
 * the cell pack (that would hand a denied role the same data from the cache). Only "site could not answer" falls back.
 */
export const MCP_POLICY_CODES: ReadonlySet<string> = new Set([
  "MCP_ROLE_GROUP_DENIED",
  "MCP_MODE_NOT_ALLOWED",
  "MCP_SCOPE_DENIED",
  "MCP_DELEGATION_PRINCIPAL_UNBOUND",
  "MCP_TOOL_DISABLED",
  "MCP_AUTH_INVALID",
]);

export const isMcpPolicyCode = (code: string | undefined): boolean => !!code && MCP_POLICY_CODES.has(code);

const ROLE_GROUP_HINT = "nhờ quản trị bật ở Channel Gateway → MCP Access → Quyền MCP theo vai trò.";
const GROUP_VI: Record<string, string> = { action: "hành động", knowledge: "tri thức" };
const POLICY_VI: Record<string, string> = {
  MCP_ROLE_GROUP_DENIED: "Tài khoản của bạn chưa được bật nhóm quyền này cho trợ lý.",
  MCP_MODE_NOT_ALLOWED: "Người này chưa được cấp mục này cho trợ lý.",
  MCP_SCOPE_DENIED: "Người này không có quyền xem dữ liệu này trên website.",
  MCP_DELEGATION_PRINCIPAL_UNBOUND: "Website chưa nhận người này là chủ/nhân sự đang hoạt động của số.",
  MCP_TOOL_DISABLED: "Công cụ này đang bị tắt trên website.",
  MCP_AUTH_INVALID: "Website từ chối kết nối của số này (mã kết nối không khớp).",
};

/**
 * Model-facing text of a policy refusal (Vietnamese, the site's hint when present). Says plainly it is a permission,
 * not a connection problem, and forbids answering from another source.
 */
export function policyRefusalText(o: { code: string; message?: string; hint?: string; group?: string }): KetQuaLoiTool {
  let what: string;
  let hint = o.hint ?? "";
  if (o.code === "MCP_ROLE_GROUP_DENIED") {
    const g = GROUP_VI[o.group ?? ""];
    what = g ? `Tài khoản của bạn chưa được bật nhóm quyền ${g} cho trợ lý.` : POLICY_VI.MCP_ROLE_GROUP_DENIED!;
    if (!hint) hint = ROLE_GROUP_HINT;
  } else {
    const msg = o.message?.trim() ?? "";
    what = (msg && msg !== GENERIC_TOOL_ERROR ? msg : "") || POLICY_VI[o.code] || "Website từ chối yêu cầu này.";
  }
  return ketQuaLoi(
    `${o.code}: ${what}${hint ? ` Gợi ý: ${hint}` : ""} Đây là quyền bị website từ chối, không phải lỗi kết nối: nói thật với người dùng${hint ? " kèm gợi ý trên" : ""}; KHÔNG lấy số liệu từ nguồn khác, không đoán.`,
  );
}

/** Text for a canonical tool the site's listing (which succeeded) does not give this person */
export function toolUnavailableText(toolName: string): KetQuaLoiTool {
  return ketQuaLoi(
    `MCP_TOOL_UNAVAILABLE: website không cấp công cụ ${toolName} cho tài khoản này. Gợi ý: ${ROLE_GROUP_HINT} Nói thật với người dùng; KHÔNG lấy số liệu từ nguồn khác, không đoán.`,
  );
}

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** structuredContent of a result, or the JSON of its first text content (older servers) */
function structuredOf(result: Record<string, unknown>): Record<string, unknown> | null {
  const sc = obj(result.structuredContent);
  if (sc) return sc;
  const first = Array.isArray(result.content) ? obj(result.content[0]) : null;
  const text = str(first?.text);
  if (!text) return null;
  try {
    return obj(JSON.parse(text));
  } catch {
    return { text };
  }
}

export function interpretMcpResult(r: HubMcpResult): McpOutcome {
  if (!r.ok) return { kind: "fail", reason: r.kind, code: r.code, timeout: r.kind === "timeout", ...(r.hint ? { hint: r.hint } : {}) };
  const sc = structuredOf(r.result) ?? {};
  if (r.result.isError === true || sc.success === false) {
    const firstText = Array.isArray(r.result.content) ? str(obj(r.result.content[0])?.text) : "";
    const err = obj(sc.error);
    const group = str(obj(err?.details)?.group);
    return {
      kind: "tool_error",
      code: str(sc.code) || str(err?.code) || "MCP_TOOL_ERROR",
      message: str(sc.message) || firstText.slice(0, 300) || GENERIC_TOOL_ERROR,
      hint: str(sc.hint) || str(err?.hint),
      ...(group ? { group } : {}),
      ...(err?.retryable === true ? { retryable: true } : {}),
    };
  }
  const data = obj(sc.data) ?? sc;
  return { kind: "ok", data };
}

/**
 * [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-A5 — mã lý do chi tiết của một lỗi tool (site gửi `MCP_QUERY_INVALID` với
 * `data.reason`, vd scenario_contact_missing / scenario_contact_unresolved). Không có ⇒ "".
 */
export function mcpErrorReason(r: HubMcpResult): string {
  if (!r.ok) return "";
  const sc = structuredOf(r.result) ?? {};
  const err = obj(sc.error);
  return (str(obj(sc.data)?.reason) || str(obj(err?.details)?.reason) || str(obj(err?.data)?.reason) || str(sc.reason)).replace(/[^a-z0-9_]/gi, "").slice(0, 60);
}

/** Only token-safe characters reach the model (the token is site-made, but never trust a body shape) */
const safeToken = (t: string): string => t.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 200);

function bounded(json: string): string {
  return json.length > MCP_RESULT_MAX_CHARS ? `${json.slice(0, MCP_RESULT_MAX_CHARS - 40)}… (đã cắt bớt, dữ liệu quá dài)` : json;
}

export function needsConfirmationText(toolKey: string, data: Record<string, unknown>): string {
  const preview = obj(data.preview) ?? {};
  const summary = str(preview.summary);
  const token = safeToken(str(data.confirm_token));
  const expires = str(data.expires_at);
  const detail = wrapUntrustedContent(bounded(JSON.stringify(preview)), "Bản xem trước từ website của chủ");
  return [
    `CẦN XÁC NHẬN - website CHƯA ghi gì. Bản xem trước: ${summary || "(xem chi tiết bên dưới)"}`,
    detail,
    `confirm_token: ${token} · hết hạn lúc ${expires || "không rõ"}`,
    `Việc tiếp theo: đọc lại bản xem trước này cho người dùng bằng lời và hỏi họ có đồng ý không. CHỈ khi người dùng đồng ý mới gọi lại ĐÚNG tool ${toolKey} với ĐÚNG các tham số cũ, thêm confirm_token ở trên. Không tự xác nhận thay người dùng. Người dùng đổi bất kỳ tham số nào thì gọi lại KHÔNG kèm confirm_token để xem trước lại.`,
  ].join("\n");
}

/** Success text of a site tool (not the confirmation case) */
export function mcpDataText(title: string, data: Record<string, unknown>): string {
  // [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-D2 — site báo `_degraded` (nguồn tạm thiếu, các số là 0 giữ chỗ) ⇒ một dòng
  // "chưa có dữ liệu", KHÔNG đưa số nào cho model (0 giữ chỗ đọc như "doanh thu 0đ" là bịa)
  if (data._degraded === true) {
    const reason = str(data.reason).replace(/[^a-z0-9_]/gi, "").slice(0, 60);
    return `${title}: chưa có dữ liệu (website báo nguồn dữ liệu tạm thiếu${reason ? `: ${reason}` : ""}). Nói thật là phần này chưa có dữ liệu; KHÔNG nêu con số nào cho phần này.`;
  }
  const asOf = str(data.as_of);
  // [2026-10-21 12:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 F-4) — journal rows reach the model as one short line each (codes first), not escaped JSON
  const body = journalResultText(data) ?? JSON.stringify(data);
  return `${title} (nguồn: website trực tiếp${asOf ? `, as_of ${asOf}${asOfLocalSuffix(asOf)}` : ""}):\n${wrapUntrustedContent(bounded(body), `Dữ liệu từ website của chủ (${title})`)}`;
}

export function toolErrorText(o: { code: string; message: string; hint: string }): KetQuaLoiTool {
  return ketQuaLoi(`${o.code}: ${o.message}${o.hint ? ` Gợi ý: ${o.hint}` : ""}`);
}

/** Refusal/transport failure of a tool with no pack behind it (write tools, dynamic reads) */
export function failText(o: { reason: string; code: string; timeout: boolean }, readOnly: boolean): KetQuaLoiTool {
  if (o.timeout && !readOnly) {
    return ketQuaLoi(
      `${o.code}: website chưa trả lời kịp nên KHÔNG chắc việc ghi đã xong hay chưa. Đừng gọi lại ngay; nói thật với người dùng là đang chờ website xác nhận và kiểm tra lại sau ít phút.`,
    );
  }
  return ketQuaLoi(`${o.code}: chưa kết nối được website để chạy công cụ này (${o.reason}). Nói thật với người dùng là tạm thời chưa làm được, thử lại sau ít phút; không đoán kết quả.`);
}

/** Model-facing text of one site call (dynamic tools) */
export function mcpResultText(toolKey: string, title: string, readOnly: boolean, r: HubMcpResult): string | KetQuaLoiTool {
  const o = interpretMcpResult(r);
  // A role-group refusal reads in Vietnamese with the admin path; other policy codes keep the site's own message
  if (o.kind === "tool_error" && o.code === "MCP_ROLE_GROUP_DENIED") return policyRefusalText(o);
  if (o.kind === "fail" && isMcpPolicyCode(o.code)) return policyRefusalText(o);
  if (o.kind === "fail") return failText(o, readOnly);
  if (o.kind === "tool_error") return toolErrorText(o);
  if (o.data.status === "needs_confirmation") return needsConfirmationText(toolKey, o.data);
  return mcpDataText(title, o.data);
}

/**
 * PHASE-0.88 write.idempotency (fixture `mcp/write.idempotency.json`): a write timed out on a Zalo owner/staff 1-1 turn
 * and the cell will retry the SAME call in the background - the model tells the user it is pending, nothing else.
 */
export function pendingWriteText(toolKey: string): string {
  return `Website đang xử lý ${toolKey} nhưng chưa trả lời kịp, nên CHƯA biết đã xong hay chưa. Cell sẽ tự hỏi lại website và sẽ báo lại kết quả vào cuộc trò chuyện này (khoảng 1 phút). Nói ngắn gọn với người dùng như vậy; KHÔNG gọi lại tool này, không đoán kết quả.`;
}

/** Statuses the site answers while the first attempt of the same idempotency key is still running */
export const WRITE_IN_PROGRESS_CODE = "MCP_WRITE_IN_PROGRESS";

const LATE_MAX_FIELDS = 8;
const LATE_MAX_CHARS = 900;
const oneLine = (v: string, n = 160): string => {
  const s = v.replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

/** Short "key: value" lines of the scalar fields of a site result (user-facing, no LLM) */
function scalarLines(data: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (out.length >= LATE_MAX_FIELDS) break;
    if (k === "confirm_token") continue;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out.push(`- ${oneLine(k, 40)}: ${oneLine(String(v))}`);
    else if (Array.isArray(v)) out.push(`- ${oneLine(k, 40)}: ${v.length} mục`);
  }
  return out;
}

/**
 * Proactive text of a late write (deliverProactively, same 1-1 thread). Built from the MCP outcome only - no LLM call.
 * `outcome` null ⇒ the last retry still did not settle (give-up text).
 */
export function lateWriteText(toolName: string, title: string, outcome: McpOutcome | null): string {
  const what = title && title !== toolName ? `${oneLine(title, 80)} (${toolName})` : toolName;
  let text: string;
  if (!outcome || outcome.kind === "fail" || (outcome.kind === "tool_error" && outcome.code === WRITE_IN_PROGRESS_CODE)) {
    text = `Việc ${what} bạn nhờ lúc nãy: website vẫn chưa xác nhận được kết quả. Bạn kiểm tra lại trên website giúp mình nhé, đừng gửi lại yêu cầu kẻo bị làm trùng.`;
  } else if (outcome.kind === "tool_error") {
    text = `Việc ${what} bạn nhờ lúc nãy chưa thành: ${oneLine(outcome.message, 300)} (${outcome.code}).${outcome.hint ? ` Gợi ý: ${oneLine(outcome.hint, 200)}` : ""}`;
  } else if (outcome.data.status === "needs_confirmation") {
    text = `Việc ${what} bạn nhờ lúc nãy cần bạn xác nhận lại. Bạn nhắn lại yêu cầu để mình lấy bản xem trước mới nhé.`;
  } else {
    const lines = scalarLines(outcome.data);
    text = [`Việc ${what} bạn nhờ lúc nãy đã xong trên website.`, ...lines].join("\n");
  }
  return text.length > LATE_MAX_CHARS ? `${text.slice(0, LATE_MAX_CHARS - 1)}…` : text;
}

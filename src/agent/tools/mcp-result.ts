// @mcp bizcity-mcp-standard@1 cell-client
import type { HubMcpResult } from "../../brain-core/mcp/hub-mcp-client.js";
import { ketQuaLoi, type KetQuaLoiTool } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";

/**
 * PHASE-0.88 L1-1 / L1-10 - what the model reads back from a site MCP tool (fixtures `mcp/bridge.tools_call.*`,
 * `mcp/confirm.flow.json`, `mcp/bridge.denied.json`). Pure.
 *   transport/Hub/site refusal  → `fail` (caller: ketQuaLoi, or the pack fallback for a canonical read tool)
 *   result.isError              → `tool_error` {code, message, hint} (R-ERROR-UX) → ketQuaLoi in Vietnamese
 *   success                     → `ok` with structuredContent.data (wrapped as untrusted, bounded 12 KB)
 *   data.status needs_confirmation → preview + expires_at + confirm_token + the "ask first" instruction (Q88-1). The
 *     token lives only in this tool result inside the conversation - the cell keeps no state (no FSM).
 */

export const MCP_RESULT_MAX_CHARS = 12_000;

export type McpOutcome =
  | { kind: "ok"; data: Record<string, unknown> }
  | { kind: "tool_error"; code: string; message: string; hint: string }
  | { kind: "fail"; reason: string; code: string; timeout: boolean };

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
  if (!r.ok) return { kind: "fail", reason: r.kind, code: r.code, timeout: r.kind === "timeout" };
  const sc = structuredOf(r.result) ?? {};
  if (r.result.isError === true || sc.success === false) {
    const firstText = Array.isArray(r.result.content) ? str(obj(r.result.content[0])?.text) : "";
    return { kind: "tool_error", code: str(sc.code) || "MCP_TOOL_ERROR", message: str(sc.message) || firstText.slice(0, 300) || "Website báo lỗi khi chạy công cụ.", hint: str(sc.hint) };
  }
  const data = obj(sc.data) ?? sc;
  return { kind: "ok", data };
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
  const asOf = str(data.as_of);
  return `${title} (nguồn: website trực tiếp${asOf ? `, as_of ${asOf}` : ""}):\n${wrapUntrustedContent(bounded(JSON.stringify(data)), `Dữ liệu từ website của chủ (${title})`)}`;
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
  if (o.kind === "fail") return failText(o, readOnly);
  if (o.kind === "tool_error") return toolErrorText(o);
  if (o.data.status === "needs_confirmation") return needsConfirmationText(toolKey, o.data);
  return mcpDataText(title, o.data);
}

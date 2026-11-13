/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 12:39 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B1 — the one `tools/call` of the module: every journal.* call goes through here, so there is ONE
// error mapping (R-ERROR-UX codes of doc 20 §1), ONE door check and ONE trace line. Trap (b) of LANE-BC: MCP_TOOL_NOT_FOUND means the tool is not in the site's
// registry (door missing) — never confused with a permission refusal (access_denied).
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import { callSiteTool, peekSiteBrainMeta, type SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { interpretMcpResult, isMcpPolicyCode } from "../agent/tools/mcp-result.js";
import { doorErrorCode, doorErrorFields, doorOf, peekDoor } from "./door.js";
import { noteBrainApi } from "./trace.js";
import type { BrainApiTraceEntry, BrainError, BrainOpts, DataOk, Door, JournalToolName } from "./types.js";

export const HELP = { find: "journal_find", get: "journal_get", record: "journal_record", derive: "journal_record", void: "journal_void", file: "journal_file", mirror: "journal_record", purge: "journal_purge", summarize: "journal_find", deliver: "journal_record" } as const;

const transportFail = (err: unknown): HubMcpResult => ({ ok: false, kind: "network", status: 0, code: "transport_error", message: err instanceof Error ? err.message : String(err) });

/** the door before a call: the turn's listed tools when the caller has them (plus the site's flag from the cache of the number), else the cache alone */
export function doorFor(scope: SiteToolScope, tool: JournalToolName, o: BrainOpts): Door {
  if (o.axis?.siteTools === undefined) return peekDoor(scope, tool);
  return doorOf(o.axis.siteTools, peekSiteBrainMeta(scope.keyId, scope.accountId)?.brain ?? null, tool);
}

export function closedDoorError(d: Door, fn: BrainApiTraceEntry["fn"], ms = 0): BrainError {
  const f = doorErrorFields(d);
  return { ok: false, code: doorErrorCode(d) ?? "journal_not_loaded", message: f.message, hint: f.hint, help_code: HELP[fn], door: d.state, answered: false, ms };
}

/** site / transport outcome ⇒ BrainError (never throws) */
export function errorOf(r: HubMcpResult, fn: BrainApiTraceEntry["fn"], ms: number, door: Door): BrainError {
  const o = interpretMcpResult(r);
  const base = { ok: false as const, help_code: HELP[fn], raw: r, ms };
  if (o.kind === "ok") return { ...base, code: "journal_refused", message: "Website trả kết quả không đọc được.", hint: "Thử lại; còn lỗi thì xem log mcp của website.", door: door.state, answered: true };
  if (o.kind === "fail") {
    if (isMcpPolicyCode(o.code)) return { ...base, code: "access_denied", message: "Website không cho tài khoản này chạm sổ.", hint: "Nhờ quản trị bật quyền MCP cho vai của bạn ở Channel Gateway.", door: door.state, site_code: o.code, answered: true };
    return { ...base, code: "journal_unreachable", message: o.timeout ? "Website chưa trả lời kịp." : "Không tới được sổ của website.", hint: "Thử lại sau ít phút; chỉ mục (gói) vẫn tra được.", door: door.state, site_code: o.code, answered: false, retryable: true };
  }
  const code = o.code;
  if (code === "MCP_TOOL_NOT_FOUND") {
    const d: Door = { state: "missing", reason: "journal_not_loaded", as_of: null, from_site: false };
    const f = doorErrorFields(d);
    return { ...base, code: "journal_not_loaded", message: f.message, hint: f.hint, door: "missing", site_code: code, answered: true };
  }
  if (isMcpPolicyCode(code)) return { ...base, code: "access_denied", message: o.message.slice(0, 120) || "Website từ chối quyền.", hint: o.hint || "Nhờ quản trị bật quyền MCP cho vai của bạn.", door: door.state, site_code: code, answered: true };
  if (/not_found|NOT_FOUND|no_such/i.test(code)) return { ...base, code: "journal_not_found", message: o.message.slice(0, 120) || "Không có dòng sổ này.", hint: o.hint || "Kiểm lại mã (TL-/JE-/JB-…) rồi gọi lại.", door: door.state, site_code: code, answered: true };
  if (/invalid|param|validation|schema/i.test(code)) return { ...base, code: "query_invalid", message: o.message.slice(0, 120) || "Tham số không hợp lệ.", hint: o.hint || "Sửa tham số theo mô tả tool rồi gọi lại.", door: door.state, site_code: code, answered: true };
  return { ...base, code: "journal_refused", message: o.message.slice(0, 120) || "Website từ chối ghi/đọc sổ.", hint: o.hint || "Nói đúng lý do với người hỏi; không tạo file thay thế.", door: door.state, site_code: code, answered: true, ...(o.retryable ? { retryable: true } : {}) };
}

/**
 * One journal.* call: door check (closed ⇒ fail-closed, no bytes to the site) → tools/call → outcome → trace. `o.call` lets a caller keep its injected fake.
 * Door policy: a WRITE refuses any door that is not ready (unread included — the 2026-10-23 hotfix behaviour); a READ refuses only a door known closed
 * (missing / old) and still tries the site when the list is unread (the site may answer; find falls back to the pack otherwise).
 */
export async function callJournal(scope: SiteToolScope, fn: BrainApiTraceEntry["fn"], tool: JournalToolName, args: Record<string, unknown>, o: BrainOpts & { readOnly: boolean; q?: string }): Promise<DataOk | BrainError> {
  const t0 = Date.now();
  const door = doorFor(scope, tool, o);
  const closed = o.readOnly ? door.state === "missing" || door.state === "old" : door.state !== "ready";
  if (closed) {
    const e = closedDoorError(door, fn);
    noteBrainApi(scope.turnId, { fn, tool, ms: 0, door: door.state, gate: "refuse" }, { code: e.code, q: o.q });
    return e;
  }
  const call = o.call ?? callSiteTool;
  // [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.136 S136-S3b — one place for find / get / list: in "xem như khách" the site only narrows (public folders), never widens
  if (o.readOnly && o.axis?.view === "as_customer") { // reads only: a write has no context_scope
    const prev = args.context_scope && typeof args.context_scope === "object" ? (args.context_scope as Record<string, unknown>) : {};
    args = { ...args, context_scope: { ...prev, view: "as_customer" } };
  }
  const r = await call(scope, tool, args, { readOnly: o.readOnly, ...(o.seq !== undefined ? { seq: o.seq } : {}), ...(o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}) }).catch(transportFail);
  const ms = Date.now() - t0;
  const out = interpretMcpResult(r);
  if (out.kind === "ok") {
    const rows = Array.isArray(out.data.items) ? out.data.items.length : Array.isArray(out.data.entries) ? out.data.entries.length : undefined;
    noteBrainApi(scope.turnId, { fn, tool, ms, ...(rows !== undefined ? { rows } : {}), source: "site", door: "ready", gate: "pass" }, { q: o.q });
    return { ok: true, data: out.data, ms, raw: r };
  }
  const e = errorOf(r, fn, ms, door);
  noteBrainApi(scope.turnId, { fn, tool, ms, source: "site", door: e.door, gate: "refuse" }, { code: e.site_code ?? e.code, q: o.q });
  return e;
}

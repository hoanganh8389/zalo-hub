/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-12 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26 (doc 70 §3.1, Q99-8) — nhật ký 20 lần gọi tool MCP gần nhất của mỗi số, CHỈ trong RAM:
// tham số đã parse (đã che), tóm tắt kết quả (số mục, bytes, mã lỗi, as_of), mẫu kết quả ≤ 2 KB đã che cho lượt chủ/nhân sự (tắt được theo số, không bao giờ cho khách).
// Dòng trace bền (agent_turns.meta.mcp_calls) chỉ nhận tham số đã che + tóm tắt — không mẫu.

export type MaskedArgs = Record<string, string | number | boolean | number[] | string[] | null>;
export type McpResultSummary = { ok: boolean; code?: string; items?: number; bytes: number; as_of?: string };
export type McpCallEntry = {
  at: string;
  tool: string;
  turnId: string;
  guest: boolean;
  ms: number;
  args: MaskedArgs;
  result: McpResultSummary;
  /** masked JSON ≤ SAMPLE_MAX_BYTES; absent for guests, when disabled, or on failure */
  sample?: string;
  consumed?: boolean;
};

export const CALL_LOG_PER_ACCOUNT = 20;
export const SAMPLE_MAX_BYTES = 2048;
const FREE_TEXT_MAX = 80;
const ACCOUNTS_MAX = 2_000;

const PHONE = /(?<!\d)(?:\+?84|0)\d{8,10}(?!\d)/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const LONG_DIGITS = /\d{9,}/g;
const SECRET_KEY = /(token|secret|password|passwd|api[_-]?key|authorization|cookie|hash)/i;

/** Phones / emails / long digit runs → masked (pure, idempotent) */
export function maskText(s: string): string {
  return s
    .replace(EMAIL, "[email]")
    .replace(PHONE, (m) => `…${m.slice(-3)}`)
    .replace(LONG_DIGITS, (m) => `…${m.slice(-3)}`);
}

/**
 * Parsed arguments as the dashboard may show them (pure): numbers/booleans/null kept, number arrays ≤ 10, short string arrays ≤ 10
 * (each ≤ 40), free text cut to 80 chars and masked; secrets dropped; nested objects shown as their keys only.
 */
export function maskArgs(args: Record<string, unknown> | undefined): MaskedArgs {
  const out: MaskedArgs = {};
  for (const [k, v] of Object.entries(args ?? {}).slice(0, 20)) {
    if (SECRET_KEY.test(k)) {
      out[k] = "[ẩn]";
      continue;
    }
    if (v === null || typeof v === "number" || typeof v === "boolean") out[k] = v;
    else if (typeof v === "string") out[k] = maskText(v.length > FREE_TEXT_MAX ? `${v.slice(0, FREE_TEXT_MAX)}…` : v);
    else if (Array.isArray(v)) {
      if (v.every((x) => typeof x === "number")) out[k] = (v as number[]).slice(0, 10);
      else out[k] = v.slice(0, 10).map((x) => maskText(String(typeof x === "object" ? "{…}" : x).slice(0, 40)));
    } else if (typeof v === "object") out[k] = `{${Object.keys(v as object).slice(0, 6).join(", ")}}`;
  }
  return out;
}

function countItems(r: Record<string, unknown>): number | undefined {
  for (const k of ["items", "results", "notebooks", "passages", "products", "orders", "customers", "rows", "scenarios", "events", "data"]) {
    const v = r[k];
    if (Array.isArray(v)) return v.length;
  }
  return undefined;
}

/** Result summary (pure): ok/code, item count of the first list field, size, as_of */
export function summarizeMcpResult(res: { ok: true; result: Record<string, unknown> } | { ok: false; code: string }): McpResultSummary {
  if (!res.ok) return { ok: false, code: res.code, bytes: 0 };
  const r = res.result ?? {};
  const inner = (r.structuredContent && typeof r.structuredContent === "object" ? (r.structuredContent as Record<string, unknown>) : r) as Record<string, unknown>;
  const data = inner.data && typeof inner.data === "object" && !Array.isArray(inner.data) ? (inner.data as Record<string, unknown>) : inner;
  const bytes = Buffer.byteLength(JSON.stringify(r), "utf8");
  const items = countItems(data) ?? countItems(inner);
  const asOf = typeof data.as_of === "string" ? data.as_of : typeof inner.as_of === "string" ? inner.as_of : undefined;
  const isError = inner.isError === true || r.isError === true;
  return { ok: !isError, ...(isError ? { code: typeof data.code === "string" ? data.code : "tool_error" } : {}), ...(items !== undefined ? { items } : {}), bytes, ...(asOf ? { as_of: asOf } : {}) };
}

/** Masked, clipped JSON sample of a result (pure) */
export function sampleOf(result: Record<string, unknown>): string {
  const s = maskText(JSON.stringify(result));
  return Buffer.byteLength(s, "utf8") <= SAMPLE_MAX_BYTES ? s : `${Buffer.from(s, "utf8").subarray(0, SAMPLE_MAX_BYTES - 3).toString("utf8")}…`;
}

const logs = new Map<string, McpCallEntry[]>();
const keyOf = (keyId: number, accountId: string) => `${keyId}|${accountId}`;

export function logMcpCall(keyId: number, accountId: string, e: McpCallEntry): void {
  const k = keyOf(keyId, accountId);
  let list = logs.get(k);
  if (!list) {
    if (logs.size >= ACCOUNTS_MAX) logs.delete(logs.keys().next().value as string);
    list = [];
    logs.set(k, list);
  }
  list.unshift(e);
  if (list.length > CALL_LOG_PER_ACCOUNT) list.length = CALL_LOG_PER_ACCOUNT;
}

/** Newest first; `tool` narrows to one tool */
export function recentMcpCalls(keyId: number, accountId: string, tool?: string): McpCallEntry[] {
  const list = logs.get(keyOf(keyId, accountId)) ?? [];
  return tool ? list.filter((e) => e.tool === tool) : [...list];
}

/** The newest entry of this turn + tool not yet merged into a trace row (marks it consumed) */
export function takeTurnCall(keyId: number, accountId: string, turnId: string, tool: string): McpCallEntry | null {
  const list = logs.get(keyOf(keyId, accountId)) ?? [];
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i]!;
    if (!e.consumed && e.turnId === turnId && e.tool === tool) {
      e.consumed = true;
      return e;
    }
  }
  return null;
}

export function resetMcpCallLog(): void {
  logs.clear();
}

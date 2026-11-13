/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 12:08 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 (doc 50 §9, mockup PHASE-0.134-scope-trace-mockup.html) — PURE helpers of the "Tra phạm vi" tab: labels,
// the five-part bars, the funnel widths, the token segments, the source ⇒ worker robot (R-AGENT-ICON), the day filter. No React, no fetch ⇒ unit-tested in turn-context-scope-model.test.ts.
import type { TcBlockTokens, TcScopeDayItem, TcScopeResult, TcScopeSource } from "../turn-context-api";

/** the owner's five signals, in the order of diag.scope.top[].parts, with their weights (sum 100) */
export const SCOPE_PARTS: { id: string; label: string; weight: number }[] = [
  { id: "ref", label: "mã", weight: 30 },
  { id: "job", label: "việc", weight: 25 },
  { id: "intent", label: "ý định", weight: 20 },
  { id: "entity", label: "đối tượng", weight: 15 },
  { id: "time", label: "thời", weight: 10 },
];

/** fill height (px) of each mini bar: a part 0..100 of a `max` px column; anything odd ⇒ 0, never above max */
export const partHeights = (parts: readonly number[] | null, max = 22): number[] =>
  SCOPE_PARTS.map((_, i) => {
    const v = Number(parts?.[i]);
    return Number.isFinite(v) ? Math.round((Math.min(100, Math.max(0, v)) / 100) * max) : 0;
  });

export const RESULT_LABEL: Record<TcScopeResult, string> = {
  selected_read: "nạp · đã đọc",
  selected: "nạp · chưa đọc",
  above_no_slot: "đạt ngưỡng, ngoài chỗ",
  below: "dưới ngưỡng",
};
/** chip look: red = loaded and read by pass B · ink = loaded, not read · white = not loaded (brandbook tokens only) */
export const chipTone = (r: TcScopeResult | "outside" | "plain"): "hit" | "on" | "plain" | "bad" => (r === "selected_read" ? "hit" : r === "selected" ? "on" : r === "outside" ? "bad" : "plain");

/** which worker robot reads a source (R-AGENT-ICON; owner mapping 2026-10-25) */
const SOURCE_WORKER: Record<TcScopeSource, string> = { vault: "researcher", sheet: "ledger-writer", journal: "executor", kg: "researcher", other: "executor" };
export const sourceWorker = (s: string): string => SOURCE_WORKER[s as TcScopeSource] ?? "executor";
export const SOURCE_LABEL: Record<TcScopeSource, string> = { vault: "Vault", sheet: "Sheet", journal: "Journal", kg: "KG", other: "khác" };

/** 5 100 ⇒ "5,1 k", 840 ⇒ "840", null ⇒ "—" */
export const fmtK = (n: number | null | undefined): string => {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (Math.abs(n) < 1000) return String(Math.round(n));
  return `${(n / 1000).toLocaleString("vi-VN", { maximumFractionDigits: n >= 100_000 ? 0 : 1 })} k`;
};
/** 0..1 ⇒ "1,00"; null ⇒ "—" */
export const fmtScore = (s: number | null | undefined): string => (s === null || s === undefined || !Number.isFinite(s) ? "—" : s.toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
export const fmtRate = (r: number | null | undefined): string => (r === null || r === undefined || !Number.isFinite(r) ? "—" : `${Math.round(r * 100)} %`);

/** funnel rows 2–4 (row 1 has no cell source): widths in % of the candidates; at least 2 % when the count is > 0 so a bar is visible */
export function funnelWidths(s: { candidates: number; above: number; selected: number } | null): { candidates: number; above: number; selected: number } {
  if (!s || s.candidates <= 0) return { candidates: 0, above: 0, selected: 0 };
  const w = (n: number): number => (n <= 0 ? 0 : Math.max(2, Math.round((Math.min(n, s.candidates) / s.candidates) * 100)));
  return { candidates: 100, above: w(s.above), selected: w(s.selected) };
}

export type TokenSeg = { id: keyof Omit<TcBlockTokens, "total">; label: string; value: number; pct: number; cls: string };
const SEG: { id: TokenSeg["id"]; label: string; cls: string }[] = [
  { id: "recent", label: "Tin gần đây", cls: "bg-ink" },
  { id: "scope", label: "Scope", cls: "bg-brand-500" },
  { id: "jobs", label: "Việc mở", cls: "bg-ink-soft" },
  { id: "references", label: "Mã (References)", cls: "bg-ink-soft/50" },
  { id: "pending", label: "File chờ", cls: "bg-ink/20" },
  { id: "session", label: "Phiên", cls: "bg-line" },
];
/** the token bar by block; % of the sum of the blocks (rounded, zero blocks dropped) */
export function tokenSegments(t: TcBlockTokens | null): TokenSeg[] {
  if (!t) return [];
  const sum = SEG.reduce((a, s) => a + Math.max(0, Number(t[s.id]) || 0), 0);
  if (sum <= 0) return [];
  return SEG.map((s) => {
    const value = Math.max(0, Number(t[s.id]) || 0);
    return { ...s, value, pct: Math.round((value / sum) * 1000) / 10 };
  }).filter((s) => s.value > 0);
}

/** "chỉ lượt lệch" = turns whose pass B read a code outside the picks */
export const dayRows = (items: readonly TcScopeDayItem[], onlyOutside: boolean): TcScopeDayItem[] => (onlyOutside ? items.filter((x) => x.outside > 0) : [...items]);

/** the <Scope> element of a (masked) XML, "" when absent — same cut as the cell's scopeXmlOf */
export const scopeXmlOf = (xml: string | null | undefined): string => {
  if (!xml) return "";
  const a = xml.indexOf("<Scope");
  const b = xml.indexOf("</Scope>", a);
  return a >= 0 && b > a ? xml.slice(a, b + 8) : "";
};

/** today in the browser's local calendar as YYYY-MM-DD (the date input's default) */
export const todayLocal = (now = new Date()): string => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

// [2026-10-25 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C8 — same rule as the server: trim, lower-case, drop a leading "turn_hash=" / "turn-hash:", remove whitespace; must be exactly 12 hex chars
export function normalizeTurnHash(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase().replace(/^turn[_-]hash\s*[=:]/, "").replace(/\s+/g, "");
  return /^[0-9a-f]{12}$/.test(s) ? s : null;
}

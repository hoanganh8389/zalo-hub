/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 11:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-U4 — the rows of the ④ matrix and how one cell shows (pure: tested without React).
import type { AgentConfigView } from "../ops-api-client";

export type Col = { id: string; label: string; sub: string; cfg: AgentConfigView };
export type Row = { key: string; label: string; group: string; get: (c: AgentConfigView) => string; origin?: (c: AgentConfigView) => string; edit?: { api: string; kind: "number" | "bool"; min?: number; max?: number; raw: (c: AgentConfigView) => number }; lockedWhy?: (c: AgentConfigView) => string | null; editAt?: string };

export const PURPOSE_ROWS = ["plan", "review", "router", "fast", "chat"] as const;
export const ROWS: Row[] = [
  ...PURPOSE_ROWS.map((p): Row => ({ key: `purposes.${p}`, group: "Model theo mục đích", label: `purpose.${p}`, get: (c) => c.purposes[p]?.model || "— (như chat)", origin: (c) => c.purposes[p]?.origin ?? "default", lockedWhy: (c) => c.purposes[p]?.locked ?? null, editAt: "/tuning/llm-purposes" })),
  { key: "limits.parallel", group: "Giới hạn việc nền", label: "limits.parallel", get: (c) => String(c.limits.parallel), origin: (c) => c.origin["limits.parallel"] ?? "default", edit: { api: "QUEST_PARALLEL", kind: "number", min: 1, max: 5, raw: (c) => c.limits.parallel } },
  { key: "limits.deadline_s", group: "Giới hạn việc nền", label: "limits.deadline_s", get: (c) => `${c.limits.deadline_s} s`, origin: (c) => c.origin["limits.deadline_s"] ?? "default", edit: { api: "QUEST_DEADLINE_S", kind: "number", min: 300, max: 1800, raw: (c) => c.limits.deadline_s } },
  { key: "limits.owner_wait_min", group: "Giới hạn việc nền", label: "limits.owner_wait_min", get: (c) => `${c.limits.owner_wait_min} phút`, origin: (c) => c.origin["limits.owner_wait_min"] ?? "default", edit: { api: "QUEST_OWNER_WAIT_MIN", kind: "number", min: 5, max: 60, raw: (c) => c.limits.owner_wait_min } },
  { key: "limits.staff_quest", group: "Giới hạn việc nền", label: "limits.staff_quest", get: (c) => (c.limits.staff_quest ? "bật" : "tắt"), origin: (c) => c.origin["limits.staff_quest"] ?? "default", edit: { api: "QUEST_STAFF", kind: "bool", raw: (c) => (c.limits.staff_quest ? 1 : 0) } },
  { key: "limits.review_rounds", group: "Giới hạn việc nền", label: "limits.review_rounds", get: (c) => String(c.limits.review_rounds), lockedWhy: (c) => c.locks["limits.review_rounds"] ?? null },
  { key: "limits.plan_max_steps", group: "Giới hạn việc nền", label: "limits.plan_max_steps", get: (c) => String(c.limits.plan_max_steps), lockedWhy: (c) => c.locks["limits.plan_max_steps"] ?? null },
  { key: "memory.session_idle_hours", group: "Bộ nhớ", label: "memory.session_idle_hours", get: (c) => `${c.memory.session_idle_hours} giờ`, origin: (c) => c.origin["memory.session_idle_hours"] ?? "default", edit: { api: "SESSION_IDLE_HOURS", kind: "number", min: 1, max: 48, raw: (c) => c.memory.session_idle_hours } },
  { key: "memory.history", group: "Bộ nhớ", label: "memory.history", get: (c) => `${c.memory.history} tin`, editAt: "/context" },
  { key: "memory.compact_after_messages", group: "Bộ nhớ", label: "memory.compact_after", get: (c) => `${c.memory.compact_after_messages} tin`, editAt: "/context" },
  { key: "tools.off", group: "Công cụ", label: "tools.off", get: (c) => (c.tools.off.length ? `${c.tools.off.length} tool tắt` : "—"), editAt: "/accounts" },
];
export const ORIGIN_SAY: Record<string, string> = { default: "mặc định", env: ".env", cell: "cell", tenant: "gói tenant", identity: "ghi đè ở số", alias: "đọc ô planner cũ" };

/** pure: the value a cell shows + how (inherited / overridden / locked) */
export function cellOf(row: Row, col: Col, isCell: boolean): { text: string; tone: "inherit" | "own" | "locked"; title: string } {
  const why = row.lockedWhy?.(col.cfg) ?? null;
  const text = row.get(col.cfg);
  if (why) return { text, tone: "locked", title: why };
  const o = row.origin?.(col.cfg) ?? "default";
  const own = isCell ? o === "cell" || o === "alias" : o === "identity";
  return { text, tone: own ? "own" : "inherit", title: ORIGIN_SAY[o] ?? o };
}

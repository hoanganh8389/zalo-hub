/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-19 03:19 PM Johnny Chu - Chu Hoàng Anh] doc 122 §4.3 (W2) — bộ tool theo VÒNG cho model chính. Thuần hàm.

/**
 * Model chính không nhận cả danh mục (~60–80 tool ≈ 20–30k token). Nó nhận:
 *   A — cần thiết trong ngữ cảnh : tool của các nhóm trong `intent.tasks` (+ ứng viên bộ chọn), xếp theo điểm câu hiện tại   ≤ 8
 *   B — thường xuyên dùng        : tool số này hay gọi nhất (bộ đếm `tool-frequency`)                                         ≤ 5
 *   C — có khả năng dùng tới     : tool anh em cùng executor với tool vòng A                                                  ≤ 3
 *   + ALWAYS: get_datetime, more_tools (lối ra: xin thêm một nhóm giữa lượt)
 * Tool chưa thuộc nhóm nào (không có executor, hoặc tool MCP của site) nằm trong nhóm giả "other": chỉ vào qua vòng B / more_tools.
 * Chỉ THU HẸP khi intent đủ tin cậy; không thu hẹp ⇒ `null` (lượt dùng bộ tool đầy đủ như trước W2).
 */
import { rankTools, type ToolEntry } from "./tool-index.js";
import type { Intent } from "./intent.js";

export const RING_CAP = { A: 8, B: 5, C: 3 } as const;
export const MORE_TOOLS = "more_tools";
export const ALWAYS_TOOLS = ["get_datetime", MORE_TOOLS] as const;
/** nhóm giả cho tool không có executor */
export const OTHER_GROUP = "other";

export type Toolset = { active: Set<string>; A: string[]; B: string[]; C: string[]; groups: string[] };

export type ToolsetInput = {
  intent: Intent | null;
  text: string;
  /** mọi tool đã qua tầng quyền của lượt */
  available: readonly string[];
  index: readonly ToolEntry[];
  /** ứng viên của bộ chọn tool (đã xếp) */
  routerCandidates?: readonly string[];
  /** tool hay dùng của số này, nhiều → ít */
  frequent?: readonly string[];
  /** điều kiện tiên quyết đã thoả (xem executor `requires`) */
  satisfied?: ReadonlySet<string>;
};

const groupOf = (e: ToolEntry | undefined): string => e?.group ?? OTHER_GROUP;

export function computeToolset(i: ToolsetInput): Toolset | null {
  const it = i.intent;
  if (!it) return null;
  // chat / status đủ tin cậy ⇒ chỉ vòng B (không việc nào cần tool theo nhóm); mơ hồ ("unclear") ⇒ không thu hẹp
  if (it.kind === "unclear") return null;
  const avail = new Set(i.available);
  const byKey = new Map(i.index.map((e) => [e.key, e] as const));
  const ok = (k: string): boolean => avail.has(k) && (byKey.get(k)?.requires ?? []).every((r) => i.satisfied?.has(r));
  const groups = [...new Set(it.tasks.map((t) => t.group as string))];
  const score = new Map(rankTools(i.text, i.index, 200, 0.5).map((r) => [r.key, r.score] as const));

  const A: string[] = [];
  const pushA = (k: string): void => {
    if (A.length < RING_CAP.A && ok(k) && !A.includes(k)) A.push(k);
  };
  if (it.kind === "do" || it.kind === "multi") {
    for (const k of i.routerCandidates ?? []) if (groups.includes(groupOf(byKey.get(k))) || groups.length === 0) pushA(k);
    const inGroups = i.index.filter((e) => groups.includes(groupOf(e)) && ok(e.key)).sort((a, b) => (score.get(b.key) ?? 0) - (score.get(a.key) ?? 0) || a.key.localeCompare(b.key));
    for (const e of inGroups) pushA(e.key);
  }
  const taken = new Set<string>([...A, ...ALWAYS_TOOLS]);
  const B: string[] = [];
  for (const k of i.frequent ?? []) if (B.length < RING_CAP.B && ok(k) && !taken.has(k)) (B.push(k), taken.add(k));
  const C: string[] = [];
  for (const k of A) for (const s of byKey.get(k)?.siblings ?? []) if (C.length < RING_CAP.C && ok(s) && !taken.has(s)) (C.push(s), taken.add(s));

  const active = new Set<string>([...A, ...B, ...C, ...ALWAYS_TOOLS.filter((k) => avail.has(k) || k === MORE_TOOLS)]);
  return { active, A, B, C, groups };
}

/** tool của một nhóm (cho `more_tools`), đã qua quyền + điều kiện tiên quyết; trần 12 để không phình lại */
export function toolsOfGroup(group: string, available: readonly string[], index: readonly ToolEntry[], satisfied?: ReadonlySet<string>, text = ""): string[] {
  const avail = new Set(available);
  const known = new Set(index.map((e) => e.key));
  const score = new Map(rankTools(text, index, 200, 0.5).map((r) => [r.key, r.score] as const));
  const inGroup =
    group === OTHER_GROUP
      ? available.filter((k) => !known.has(k) || !index.find((e) => e.key === k)?.group)
      : index.filter((e) => e.group === group && avail.has(e.key) && e.requires.every((r) => satisfied?.has(r))).map((e) => e.key);
  return [...new Set(inGroup)].filter((k) => k !== MORE_TOOLS).sort((a, b) => (score.get(b) ?? 0) - (score.get(a) ?? 0) || a.localeCompare(b)).slice(0, 12);
}

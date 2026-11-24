// [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 A1–A7 — mô hình thuần của trang Tools theo phạm vi: tab kênh × cột ngữ cảnh,
// nhóm Quản lý nhóm / Trợ lý nhóm tách riêng, trạng thái ô, và cách ghi lại `disabledTools` (mục trần = tắt mọi nơi; `<ctx>:<key>` = tắt riêng một ngữ cảnh).
import { groupByDomain, type ScopeFrame, type ToolScopeView } from "./tools-scope-model";

export type CtxId = "zalo.owner" | "zalo.customer" | "zalo.group" | "channel.customer";
export type CtxCell = "ok" | "na" | "owner_only";
export type MatrixTool = { key: string; label: string; available: boolean; scope?: ToolScopeView | null; contexts?: Partial<Record<CtxId, CtxCell>>; risk?: string | null };
export type TabId = "zalo" | "other";

export const ALL_CTX: readonly CtxId[] = ["zalo.owner", "zalo.customer", "zalo.group", "channel.customer"];
export const TABS: { id: TabId; label: string; note: string; cols: { id: CtxId; label: string; note: string }[] }[] = [
  {
    id: "zalo",
    label: "Zalo",
    note: "chủ · khách · nhóm",
    cols: [
      { id: "zalo.owner", label: "Chủ / nhân sự", note: "chat 1-1 với số" },
      { id: "zalo.customer", label: "Khách", note: "chat 1-1" },
      { id: "zalo.group", label: "Nhóm", note: "trong nhóm Zalo" },
    ],
  },
  { id: "other", label: "Kênh khác", note: "Facebook / Messenger", cols: [{ id: "channel.customer", label: "Khách", note: "Messenger · bình luận Fanpage" }] },
];

export const GROUP_ADMIN = new Set(["kick_member", "transfer_group_owner", "set_group_deputy", "list_pending_group_members", "review_pending_member", "set_group_member_blocked", "set_group_invite_link", "rename_group", "change_group_avatar", "pin_group_note"]);
export const GROUP_ASSIST = new Set(["group_brief", "group_save", "group_compile", "group_track", "group_secretary", "get_group_info", "tag_member", "create_poll", "lock_poll"]);

export function normalizeTab(raw: string | null | undefined): TabId {
  return raw === "other" ? "other" : "zalo";
}

export function cellOf(t: MatrixTool, ctx: CtxId): CtxCell {
  return t.contexts?.[ctx] ?? "ok";
}

/** tool tắt ở ngữ cảnh này theo danh sách của số */
export function isOff(list: readonly string[], key: string, ctx: CtxId): boolean {
  return list.includes(key) || list.includes(`${ctx}:${key}`);
}

export type Section = { id: string; label: string; note?: string; special?: boolean; items: MatrixTool[] };

/** Hàng của một tab: chỉ tool có ít nhất một ô không phải "—"; Quản lý nhóm + Trợ lý nhóm đứng riêng, còn lại theo lĩnh vực */
export function sectionsOf<T extends MatrixTool>(tools: T[], tab: TabId, frame: ScopeFrame | null): Section[] {
  const cols = TABS.find((x) => x.id === tab)!.cols;
  const vis = tools.filter((t) => cols.some((c) => cellOf(t, c.id) !== "na"));
  const admin = vis.filter((t) => GROUP_ADMIN.has(t.key));
  const assist = vis.filter((t) => GROUP_ASSIST.has(t.key));
  const rest = vis.filter((t) => !GROUP_ADMIN.has(t.key) && !GROUP_ASSIST.has(t.key));
  const out: Section[] = groupByDomain(rest, frame).map((g) => ({ id: g.id, label: g.label, items: g.items }));
  if (admin.length) out.push({ id: "__group_admin", label: "Quản lý nhóm", note: "chỉ chủ số ra lệnh; khách trong nhóm không bao giờ thấy", special: true, items: admin });
  if (assist.length) out.push({ id: "__group_assist", label: "Trợ lý nhóm", note: "chủ và người được giao của nhóm", special: true, items: assist });
  return out;
}

export type Filter = "on" | "off" | "locked";

/** dòng có khớp tìm kiếm + bộ lọc không (bộ lọc: có ít nhất một ô ở trạng thái đó) */
export function rowMatches(t: MatrixTool, tab: TabId, list: readonly string[], q: string, filters: ReadonlySet<Filter>, fold: (s: string) => string): boolean {
  if (q && !fold(`${t.label} ${t.key}`).includes(fold(q))) return false;
  if (!filters.size) return true;
  const cols = TABS.find((x) => x.id === tab)!.cols;
  const st = new Set<Filter>();
  for (const c of cols) {
    const cell = cellOf(t, c.id);
    if (cell === "na") continue;
    if (cell === "owner_only" || !t.available) st.add("locked");
    else st.add(isOff(list, t.key, c.id) ? "off" : "on");
  }
  return [...filters].some((f) => st.has(f));
}

/**
 * Áp các ô đã đánh dấu lên danh sách tắt của số. `changes`: "<key>|<ctx>" ⇒ bật (true) / tắt (false).
 * - Bật một ô của tool đang tắt TRẦN (tắt mọi nơi) ⇒ bỏ mục trần, tắt riêng các ngữ cảnh "ok" khác (Q001-14b).
 * - Sau khi áp: mọi ngữ cảnh "ok" của tool đều tắt ⇒ gom về một mục trần (giữ nghĩa cũ "tắt mọi nơi").
 * Mục lạ (không thuộc tool nào trong catalog) bị bỏ — cùng lý do trang cũ (key sót trong DB làm mọi lần lưu trả 400).
 */
export function applyChanges(list: readonly string[], changes: ReadonlyMap<string, boolean>, tools: readonly MatrixTool[]): string[] {
  const known = new Map(tools.map((t) => [t.key, t]));
  const next = new Set(list.filter((e) => {
    const i = e.indexOf(":");
    return known.has(i > 0 ? e.slice(i + 1) : e) && (i < 0 || (ALL_CTX as readonly string[]).includes(e.slice(0, i)));
  }));
  const touched = new Set<string>();
  for (const [id, on] of changes) {
    const [key, ctx] = id.split("|") as [string, CtxId];
    const t = known.get(key);
    if (!t) continue;
    touched.add(key);
    if (next.has(key)) {
      next.delete(key);
      for (const c of ALL_CTX) if (cellOf(t, c) === "ok") next.add(`${c}:${key}`);
    }
    if (on) next.delete(`${ctx}:${key}`);
    else next.add(`${ctx}:${key}`);
  }
  for (const key of touched) {
    const t = known.get(key)!;
    const ok = ALL_CTX.filter((c) => cellOf(t, c) === "ok");
    if (ok.length && ok.every((c) => next.has(`${c}:${key}`))) {
      for (const c of ALL_CTX) next.delete(`${c}:${key}`);
      next.add(key);
    }
  }
  return [...next].sort();
}

/** R2 / R3 sắp được BẬT ⇒ sheet cảnh báo */
export function riskyTurnOn(changes: ReadonlyMap<string, boolean>, tools: readonly MatrixTool[]): boolean {
  const risk = new Map(tools.map((t) => [t.key, t.risk ?? null]));
  return [...changes].some(([id, on]) => on && /^R[23]$/.test(risk.get(id.split("|")[0]!) ?? ""));
}

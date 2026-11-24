/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U1 — pure model of the /tools page: group by scope.domain, flow filter, skill/surface chips.
export type ToolScopeView = { domain: string; domainLabel: string; flows: string[]; surfaces: string[]; skills: string[] };
export type ScopeFrame = {
  domains: { id: string; label: string }[];
  flows: { id: string; cap: number; domains: string[] | "*"; role_cut?: unknown }[];
  roles: { id: string; domains: string[] | null }[];
};
type ScopedTool = { key: string; scope?: ToolScopeView | null };

export const FLOW_CHIPS: { id: string; label: string }[] = [
  { id: "", label: "Tất cả" },
  { id: "owner_chat", label: "Chủ/nhân sự" },
  { id: "care", label: "Khách" },
  { id: "group", label: "Nhóm" },
];
export const OTHER_DOMAIN = "__other";

const SURFACE_LABEL: Record<string, string> = { zalo_personal: "Zalo", twinchat: "TwinChat", gpt: "Twin GPT", channel: "kênh chăm sóc" };

/** Only flows we know how to filter on; anything else in the URL means "all". */
export function normalizeFlow(raw: string | null | undefined): string {
  return FLOW_CHIPS.some((c) => c.id && c.id === raw) ? (raw as string) : "";
}

export function filterByFlow<T extends ScopedTool>(tools: T[], flow: string): T[] {
  if (!flow) return tools;
  return tools.filter((t) => !!t.scope && t.scope.flows.includes(flow));
}

/** Groups in /api/tools/scope-frame domain order; scope=null (or unknown domain) goes to the last group "Khác". Empty groups are dropped. */
export function groupByDomain<T extends ScopedTool>(tools: T[], frame: ScopeFrame | null): { id: string; label: string; items: T[] }[] {
  const out = (frame?.domains ?? []).map((d) => ({ id: d.id, label: d.label, items: [] as T[] }));
  const other: T[] = [];
  for (const t of tools) {
    const slot = t.scope ? out.find((g) => g.id === t.scope!.domain) : undefined;
    if (slot) slot.items.push(t);
    else if (t.scope && !frame) {
      // no frame loaded: fall back to the label the tool itself carries
      let g = out.find((x) => x.id === t.scope!.domain);
      if (!g) {
        g = { id: t.scope.domain, label: t.scope.domainLabel, items: [] };
        out.push(g);
      }
      g.items.push(t);
    } else other.push(t);
  }
  const res = out.filter((g) => g.items.length > 0);
  if (other.length) res.push({ id: OTHER_DOMAIN, label: "Khác", items: other });
  return res;
}

/** At most 3 skill chips and a "+n" remainder. */
export function skillChips(skills: string[] | undefined, max = 3): { shown: string[]; more: number } {
  const all = skills ?? [];
  return { shown: all.slice(0, max), more: Math.max(0, all.length - max) };
}

/** Labels for surfaces only when the tool does NOT cover all four: "Chỉ Zalo" / "Chỉ Zalo, TwinChat". */
export function surfaceNote(surfaces: string[] | undefined): string | null {
  if (!surfaces || surfaces.length === 0 || surfaces.length >= Object.keys(SURFACE_LABEL).length) return null;
  return `Chỉ ${surfaces.map((s) => SURFACE_LABEL[s] ?? s).join(", ")}`;
}

export function flowCapNote(frame: ScopeFrame | null, flow: string): string | null {
  if (!frame || !flow) return null;
  const f = frame.flows.find((x) => x.id === flow);
  if (!f) return null;
  const who = flow === "care" ? "Luồng khách" : flow === "group" ? "Luồng nhóm" : "Luồng chủ/nhân sự";
  return `${who}: tối đa ${f.cap} công cụ mỗi lượt`;
}

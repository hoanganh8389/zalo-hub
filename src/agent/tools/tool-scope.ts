// [2026-10-26 11:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B6/B8 (D141-1/2/6, doc 20 §1–4) — `tool-scope@1`: cổng `scope` thuần + trần theo luồng. Không DB, không env (trừ công tắc `TOOL_SCOPE`).
import { TOOL_SCOPE } from "./tool-scope.data.js";
import { DOMAINS, FLOW_FRAME, ROLE_DOMAINS, type Domain, type Flow } from "./tool-scope-rules.js";

export type ToolScope = { domain: Domain; flows: readonly Flow[]; surfaces: readonly string[] };
export { TOOL_SCOPE, DOMAINS, FLOW_FRAME, ROLE_DOMAINS };
export type { Domain, Flow };

/** công tắc lùi: `TOOL_SCOPE=off` ⇒ cổng scope và trần tắt (hành vi trước 0.141). Mặc định bật. */
export function toolScopeOn(): boolean {
  return (process.env.TOOL_SCOPE ?? "on").trim().toLowerCase() !== "off";
}

export const scopeOf = (key: string): ToolScope | undefined => TOOL_SCOPE[key];

export type FlowInput = { role?: string; surface?: string; isGroup?: boolean; jobDue?: boolean; quest?: boolean };

/** PURE — luồng của lượt (do adapter/trục quyết, không do model): quest ⇒ background · jobDue ⇒ scheduled · nhóm ⇒ group · khách / kênh chăm sóc ⇒ care · chủ / nhân sự ⇒ owner_chat */
export function flowOfTurn(i: FlowInput): Flow {
  if (i.quest) return "background";
  if (i.jobDue) return "scheduled";
  if (i.isGroup) return "group";
  if (i.surface === "channel" || i.role === "customer") return "care";
  return "owner_chat";
}

/** lĩnh vực cho phép theo vai Guru; null = không cắt */
export function roleDomains(domains: readonly string[] | undefined | null, role?: string | null): ReadonlySet<string> | null {
  const list = domains && domains.length ? domains : role && role in ROLE_DOMAINS ? ROLE_DOMAINS[role] : null;
  if (!list) return null;
  return new Set<string>([...list, "brain"]);
}

// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B11 (D141-13) — the tools of a skill that are OUTSIDE the frame of this turn (flow × surface × Guru domains). RECORD ONLY (meta.skill_frame): the skill still runs; the owner sees it before any pin is refused
export function skillOutOfFrame(tools: readonly string[], t: { flow: Flow; surface?: string; allowedDomains?: ReadonlySet<string> | null }): string[] {
  return [...new Set(tools.filter((k) => k && scopeVerdict(k, t) !== null))];
}

export type ScopeVerdict = null | "flow" | "surface" | "role_domain";

/** PURE — tool native có trong khung của lượt không? (tool không có dòng scope, vd MCP site ⇒ qua) */
export function scopeVerdict(key: string, t: { flow: Flow; surface?: string; allowedDomains?: ReadonlySet<string> | null }): ScopeVerdict {
  const s = TOOL_SCOPE[key];
  if (!s) return null;
  if (t.flow === "background" || t.flow === "scheduled") return null; // hai luồng này đã có cổng riêng (quest_allow / job_due)
  if (!s.flows.includes(t.flow)) return "flow";
  if (t.surface && !s.surfaces.includes(t.surface)) return "surface";
  if (t.flow === "owner_chat" && t.allowedDomains && !t.allowedDomains.has(s.domain)) return "role_domain";
  return null;
}

/** PURE — cắt theo trần của luồng: giữ `priority` trước, rồi tool không phải native (site MCP), rồi phần còn lại theo thứ tự cũ. `owner_chat` không cắt ở đây (vòng A/B/C). */
// [2026-11-17 08:39 PM Johnny Chu - Chu Hoàng Anh] `asked`: tools the message itself asks for ("tạo ảnh …" ⇒ create_image) — never cut by the cap, they rank first
export function capKeys(keys: readonly string[], flow: Flow, isNative: (k: string) => boolean, asked: ReadonlySet<string> = new Set()): { keep: string[]; dropped: string[] } {
  const frame = FLOW_FRAME[flow];
  if (flow === "owner_chat" || !frame.cap || keys.length <= frame.cap) return { keep: [...keys], dropped: [] };
  const pri = frame.priority ?? [];
  const rank = (k: string): number => {
    if (asked.has(k)) return -1;
    const i = pri.indexOf(k);
    if (i >= 0) return i;
    return isNative(k) ? 1000 : 500;
  };
  const order = keys.map((k, i) => ({ k, i })).sort((a, b) => rank(a.k) - rank(b.k) || a.i - b.i);
  const keepSet = new Set(order.slice(0, frame.cap).map((x) => x.k));
  return { keep: keys.filter((k) => keepSet.has(k)), dropped: keys.filter((k) => !keepSet.has(k)) };
}

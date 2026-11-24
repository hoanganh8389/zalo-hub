// [2026-10-26 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U1/L2 (D141-9/10, doc 30 §1/§3) — the read-only VIEW of tool-scope@1 for the dashboard and the site matrix: domain · flows · surfaces · which built-in skills use the tool.
// Pure + one table; no DB. The matrix writes through the existing stores, never here.
import { BUILTIN_SKILLS } from "../../skills/builtin-skills.js";
import { DOMAIN_LABEL, DOMAINS, FLOWS, FLOW_FRAME, ROLE_DOMAINS } from "./tool-scope-rules.js";
import { TOOL_SCOPE } from "./tool-scope.data.js";

let skillsByTool: Map<string, string[]> | null = null;
/** tool key ⇒ names of the built-in skills (Capability Registry) whose flow calls it */
export function skillsOfTool(key: string): string[] {
  if (!skillsByTool) {
    skillsByTool = new Map();
    for (const s of BUILTIN_SKILLS) {
      for (const st of s.steps as readonly { tool: string }[]) {
        if (!st.tool) continue;
        const a = skillsByTool.get(st.tool) ?? [];
        if (!a.includes(s.name)) a.push(s.name);
        skillsByTool.set(st.tool, a);
      }
    }
  }
  return skillsByTool.get(key) ?? [];
}

export function scopeViewOf(key: string): { domain: string; domainLabel: string; flows: string[]; surfaces: string[]; skills: string[] } | null {
  const s = TOOL_SCOPE[key];
  if (!s) return null;
  return { domain: s.domain, domainLabel: DOMAIN_LABEL[s.domain], flows: [...s.flows], surfaces: [...s.surfaces], skills: skillsOfTool(key).slice(0, 6) };
}

/** the fixed frame of the page: domains in second-brain order, flows with their cap and domain list, guru roles with their domains */
export function scopeFrameView(): {
  domains: { id: string; label: string }[];
  flows: { id: string; cap: number | null; domains: string[] | "*"; role_cut: boolean }[];
  roles: { id: string; domains: string[] | null }[];
} {
  return {
    domains: Object.keys(DOMAIN_LABEL).map((id) => ({ id, label: DOMAIN_LABEL[id as keyof typeof DOMAIN_LABEL] })),
    flows: FLOWS.map((id) => ({ id, cap: FLOW_FRAME[id].cap, domains: FLOW_FRAME[id].domains === "*" ? "*" : [...(FLOW_FRAME[id].domains as readonly string[])], role_cut: FLOW_FRAME[id].role_cut })),
    roles: Object.entries(ROLE_DOMAINS).map(([id, d]) => ({ id, domains: d ? [...d] : null })),
  };
}
void DOMAINS;

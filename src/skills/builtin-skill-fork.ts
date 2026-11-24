/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-24 12:22 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W3-3 (D130-12/13, R-AGENTIC-CELL AC-20 "ghi ba chủ") — new file.
//
// Fork a built-in skill into the number's OWN skill: the cell sends a DRAFT to the site (`skills.propose`, the same door the harness uses, PHASE-0.101 S101-B11) under the
// number owner's principal. The site owns skills (client own skills, 2026-10-22): it writes a draft only, never overwrites an approved skill (`skill_exists`), and the owner
// approves it on the 📘 Skill page like any draft. The built-in itself never changes. Steps may be reordered first (the drag-drop of /tools — reorder only).
import { getAccount } from "../config/account-store.js";
import { callSiteTool } from "../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import { interpretMcpResult } from "../agent/tools/mcp-result.js";
import { BUILTIN_SKILLS, forkNameOf, reorderedSkill, skillMdBody } from "./builtin-skills.js";

export type ForkResult = { ok: true; name: string; steps: number } | { ok: false; code: "unknown_skill" | "bad_order" | "no_account" | "no_owner" | "site_refused"; detail?: string };
export type ForkDeps = {
  account?: typeof getAccount;
  call?: (scope: Parameters<typeof callSiteTool>[0], name: string, args: Record<string, unknown>) => Promise<HubMcpResult>;
};

export async function forkBuiltinSkill(i: { name: string; accountId: string; order?: readonly number[] | null }, deps: ForkDeps = {}): Promise<ForkResult> {
  const base = BUILTIN_SKILLS.find((s) => s.name === i.name);
  if (!base) return { ok: false, code: "unknown_skill" };
  const s = reorderedSkill(base, i.order ?? null);
  if (!s) return { ok: false, code: "bad_order" };
  const acc = await (deps.account ?? getAccount)(i.accountId).catch(() => null);
  if (!acc || !acc.tenantId) return { ok: false, code: "no_account" };
  const owner = acc.ownerAgent?.principal?.userHash ?? "";
  if (!/^[a-f0-9]{64}$/i.test(owner)) return { ok: false, code: "no_owner" };
  const name = forkNameOf(s);
  const tools = [...new Set(s.steps.map((x) => x.tool).filter(Boolean))].slice(0, 12);
  const r = await (deps.call ?? ((sc, n, a) => callSiteTool(sc, n, a, { readOnly: false })))(
    { keyId: acc.tenantId, accountId: acc.id, principalHash: owner.toLowerCase(), turnId: `fork-${name}`.slice(0, 64) },
    "skills.propose",
    { name, description: `${s.label} (bản riêng từ skill built-in ${s.name})`.slice(0, 300), body_md: skillMdBody(s), tools, scope: "number", from_job: `builtin:${s.name}`.slice(0, 40) },
  ).catch((e: unknown): HubMcpResult => ({ ok: false, kind: "network", status: 0, code: "transport", message: String((e as Error)?.message ?? e).slice(0, 160) }));
  // a transport refusal AND a tool-level error (skill_exists, scope_denied …) both mean "no draft was made"
  const o = interpretMcpResult(r);
  if (o.kind !== "ok") return { ok: false, code: "site_refused", detail: o.code };
  return { ok: true, name, steps: s.steps.length };
}

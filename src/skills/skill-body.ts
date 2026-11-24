// @axis twin-agent-axis@1 surface channel
import { z } from "zod";
import type { McpOutcome } from "../agent/tools/mcp-result.js";
import { skillBodyHash, stripFrontmatter } from "./skill-plan.js";
import { SKILL_BODY_MISS_CODES } from "./skill-probe.js";

/**
 * [2026-10-22 11:43 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W4 S127-SK2 (G-SK-4, doc 58 §6 ③ Activation, R-PROMPT-CHAIN PC-3) — new file.
 * The approved SKILL.md BODY the owner wrote (read with the site's `skills.get`, exactly the pinned version `KN-…@v<n>`) is what a background step reads,
 * inside the code-made `<skill name="…" ban="…">` tag of its envelope. The translated plan (`skill-plan@1`) stays a CACHE for code only (steps, sources guard,
 * columns) — it no longer speaks for the skill (a conditional step "khi tôi nhờ xuất file" turned mandatory was the G-SK-4 case).
 * Never another version: the body is refused when its version (or its hash, when the plan knows one) differs from the pinned one; any refusal / read failure
 * ⇒ the plan cache, and the probe says so (`loaded.source = "plan_cache"` + `loaded.body_miss`).
 */

/** character budget of the body inside one step envelope (the site caps a body at 8 KB; the step also carries the owner's words, prior data, rubric) */
export const QUEST_SKILL_BODY_MAX = 6000;
export const SKILL_BODY_CUT_NOTE = "…(phần sau của skill đã cắt cho vừa ngân sách)";
export type SkillBodyMiss = (typeof SKILL_BODY_MISS_CODES)[number]; // one list, in skill-probe (the probe records the miss)

/** what a job keeps (contract `inputs.skill.body`) — the clipped text, raw (escaped only when rendered into the tag) */
export const skillBodySchema = z
  .object({
    version: z.number().int().min(0),
    ref: z.string().regex(/^KN-[1-9]\d{0,11}@v\d{1,6}$/).nullable(),
    text: z.string().max(QUEST_SKILL_BODY_MAX + SKILL_BODY_CUT_NOTE.length + 2),
    chars: z.number().int().min(0),
    truncated: z.boolean(),
  })
  .strict();
export type SkillBody = z.infer<typeof skillBodySchema>;

/** pure: the body without frontmatter, clipped to the budget at a line end when one is near (≥ 60 % of the budget) */
export function clipSkillBody(raw: string, budget = QUEST_SKILL_BODY_MAX): { text: string; chars: number; truncated: boolean } {
  const s = stripFrontmatter(String(raw ?? "")).replace(/\r\n/g, "\n").trim();
  const max = Math.max(200, Math.trunc(budget));
  if (s.length <= max) return { text: s, chars: s.length, truncated: false };
  const cut = s.slice(0, max);
  const nl = cut.lastIndexOf("\n");
  const text = `${(nl >= max * 0.6 ? cut.slice(0, nl) : cut).trimEnd()}\n${SKILL_BODY_CUT_NOTE}`;
  return { text, chars: s.length, truncated: true };
}

/**
 * Read the pinned body. `get(name)` = the site's `skills.get` (read only, the person of the turn). Pure with that dep.
 * `version` = the pinned plan's version; `bodyHash` = the plan's body hash (16 hex) when known; `kn` = the pack's `KN-<id>`.
 */
export async function loadSkillBody(
  i: { name: string; version: number; bodyHash?: string; kn?: string; budget?: number },
  get: (name: string) => Promise<McpOutcome>,
): Promise<{ ok: true; body: SkillBody } | { ok: false; miss: SkillBodyMiss }> {
  let r: McpOutcome;
  try {
    r = await get(i.name);
  } catch {
    return { ok: false, miss: "get_failed" };
  }
  if (r.kind !== "ok") return { ok: false, miss: "get_failed" };
  const d = r.data as { body_md?: unknown; version?: unknown; status?: unknown };
  const body = typeof d.body_md === "string" ? d.body_md : "";
  if (!body.trim()) return { ok: false, miss: "empty" };
  if (typeof d.status === "string" && d.status !== "approved") return { ok: false, miss: "not_approved" };
  if (Number(d.version) !== i.version) return { ok: false, miss: "version_mismatch" };
  if (i.bodyHash && /^[a-f0-9]{16}$/.test(i.bodyHash) && skillBodyHash(body) !== i.bodyHash) return { ok: false, miss: "hash_mismatch" };
  const c = clipSkillBody(body, i.budget);
  const ref = i.kn && /^KN-[1-9]\d{0,11}$/.test(i.kn) ? `${i.kn}@v${i.version}` : null;
  return { ok: true, body: { version: i.version, ref, text: c.text, chars: c.chars, truncated: c.truncated } };
}

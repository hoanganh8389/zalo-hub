// @axis twin-agent-axis@1 surface channel
import { z } from "zod";

/**
 * [2026-10-21 10:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 (owner ask 22:05) — `skill-probe@1`: what the cell did with the client's skills for ONE prompt,
 * in the three steps of progressive disclosure (Agent Skills standard):
 *   discovery  — `catalog`: how many approved skills this person's pack listed (names + descriptions only)
 *   matching   — `matched`: the best trigger match (phrase / words / scheduled) + its score; `confirm` = the small-model check of a "words" match
 *   activation — `loaded`: the skill whose plan was pinned into the turn / the job; else `dropped` says why not
 * Names, numbers and reason codes only — never the skill body or the user's words. Written into turn meta and the job contract (`inputs.skill_probe`);
 * the Quest Map shows it on top ("Tìm thấy … · Đã nạp …").
 */
export const SKILL_PROBE_CONTRACT = "skill-probe@1.0.0";
/**
 * [2026-10-22 05:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S127-SK3 / SK4 — 1.1.0 adds only: `loaded.ref` = the client's `KN-<id>@v<n>` (G-SK-7) and, for a
 * skill whose plan is being rebuilt and whose trigger phrase matched this sentence, `dropped {name, reason: plan_stale}` (G-SK-3). Neither ⇒ the 1.0.0 bytes stay.
 */
export const SKILL_PROBE_CONTRACT_V11 = "skill-probe@1.1.0";
export const SKILL_VERSION_REF_RE = /^KN-[1-9]\d{0,11}@v\d{1,6}$/;
/**
 * [2026-10-22 11:44 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W4 S127-SK1 / SK2 — 1.2.0 adds only: `candidates[]` = the matcher's top-3 (name, strength, score),
 * written when the router model had a choice to make (≥ 2 candidates, or one "words" hit); and `loaded.source` = what the background job's steps read:
 * `skill_md` (the approved SKILL.md body, `body_chars` long) or `plan_cache` (the translated plan, `body_miss` = why the body was not used). Neither ⇒ the
 * 1.1.0 / 1.0.0 bytes stay. (The checklist row says "1.1 + candidates[]"; 1.1.0 was already taken by SK3's `loaded.ref`, so this is the next minor.)
 */
export const SKILL_PROBE_CONTRACT_V12 = "skill-probe@1.2.0";
export const SKILL_BODY_SOURCES = ["skill_md", "plan_cache"] as const;
export const SKILL_BODY_MISS_CODES = ["version_mismatch", "hash_mismatch", "not_approved", "get_failed", "empty"] as const;

const skillName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/);
// [2026-10-23 07:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-OR8 — + `single_tool`: the sentence is only a ledger entry (one tool call), the matched skill does not run as a background job
export const SKILL_PROBE_REASONS = ["no_skills", "no_match", "denied", "no_router_model", "llm_error", "unreadable", "plan_stale", "pack_unread", "single_tool", "chooser_off"] as const; // [2026-11-23 06:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K8 — + chooser_off

export const skillProbeSchema = z
  .object({
    contract: z.enum([SKILL_PROBE_CONTRACT, SKILL_PROBE_CONTRACT_V11, SKILL_PROBE_CONTRACT_V12]),
    /** discovery: approved skills in this person's `skills` pack (0 = none / the pack could not be read) */
    catalog: z.number().int().min(0).max(500),
    /** matching: the best trigger match of the sentence (one — the matcher keeps the best only) */
    matched: z.object({ name: skillName, strength: z.enum(["phrase", "words", "scheduled"]), score: z.number().int().min(0) }).strict().nullable(),
    /** a "words" match is confirmed by the router model before it is pinned (B1); phrase / scheduled need no check */
    confirm: z.enum(["confirmed", "denied", "no_router_model", "llm_error", "unreadable", "not_needed", "chooser_off"]).nullable(),
    /** activation: the skill plan that was pinned (its version) */
    loaded: z
      .object({
        name: skillName,
        version: z.number().int().min(0),
        strength: z.enum(["phrase", "words", "scheduled"]),
        /** 1.1.0 */ ref: z.string().regex(SKILL_VERSION_REF_RE).optional(),
        /** 1.2.0 (S127-SK2): what the job's steps read — the approved body or the plan cache */ source: z.enum(SKILL_BODY_SOURCES).optional(),
        /** 1.2.0: length of the approved body (before the budget cut) */ body_chars: z.number().int().min(0).optional(),
        /** 1.2.0: the body was cut to the step budget */ body_truncated: z.boolean().optional(),
        /** 1.2.0: why the body was not used (source = plan_cache) */ body_miss: z.enum(SKILL_BODY_MISS_CODES).optional(),
      })
      .strict()
      .nullable(),
    /** 1.2.0 (S127-SK1): the matcher's top-3, best first — present when the router model chose among them */
    candidates: z.array(z.object({ name: skillName, strength: z.enum(["phrase", "words", "scheduled"]), score: z.number().int().min(0) }).strict()).max(3).optional(),
    /** not loaded: why (one code) */
    dropped: z.object({ name: skillName.nullable(), reason: z.enum(SKILL_PROBE_REASONS) }).strict().nullable(),
    /** skills whose compiled plan is missing / older than the approved skill (rebuilt in the background; this turn ran without them) */
    stale: z.array(skillName).max(5),
  })
  .strict();
export type SkillProbe = z.infer<typeof skillProbeSchema>;

type Strength = "phrase" | "words" | "scheduled";
type Confirm = "confirmed" | "denied" | "no_router_model" | "llm_error" | "unreadable" | "chooser_off";

/** pure: the probe of one turn from what the skill block already knows */
export function skillProbeOf(i: {
  packRead: boolean;
  catalog: number;
  matched: { name: string; strength: Strength; score: number } | null;
  confirm: Confirm | null;
  loaded: { name: string; version: number; strength: Strength } | null;
  stale: readonly string[];
  /** 1.1.0: the pack items (only `name` + `ref` are read) ⇒ `loaded.ref` */
  refs?: readonly { name: string; ref?: string }[];
  /** 1.1.0: a stale skill whose trigger phrase matched (skill-turn `staleHit`) */
  staleHit?: string | null;
  /** 1.2.0 (S127-SK1): the top-3 the router model chose among (skill-turn `chooseSkill` ran) — absent / unasked ⇒ no field */
  candidates?: readonly { name: string; strength: Strength; score: number }[];
  /** S127-SK1: the chooser was asked (then `confirm` is its answer even for a phrase #1) */
  chooser?: boolean;
  /** S127-OR8: matched but not run — the sentence is only a ledger entry (one tool call) */
  dropReason?: "single_tool";
}): SkillProbe {
  // [2026-10-22 11:44 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W4 S127-SK1 — when the chooser ran, `confirm` is ITS answer (a phrase #1 may now be refused or replaced)
  const confirm = i.matched ? (i.chooser && i.confirm ? i.confirm : i.matched.strength === "words" ? (i.confirm ?? "unreadable") : "not_needed") : null;
  const cands = i.chooser && i.candidates?.length ? i.candidates.slice(0, 3).filter((c) => skillName.safeParse(c.name).success).map((c) => ({ name: c.name, strength: c.strength, score: Math.max(0, Math.trunc(c.score)) })) : [];
  const why = !i.packRead ? "pack_unread" : i.catalog === 0 ? "no_skills" : !i.matched ? (i.stale.length ? "plan_stale" : "no_match") : confirm !== "not_needed" && confirm !== "confirmed" ? confirm! : null;
  const version = i.loaded ? Math.max(0, Math.trunc(i.loaded.version)) : 0;
  const kn = i.loaded ? i.refs?.find((r) => r.name === i.loaded!.name)?.ref : undefined;
  const ref = kn ? `${kn}@v${version}` : "";
  const staleHit = !i.loaded && !i.matched && why === "plan_stale" && i.staleHit && skillName.safeParse(i.staleHit).success ? i.staleHit : null;
  return {
    contract: cands.length ? SKILL_PROBE_CONTRACT_V12 : SKILL_VERSION_REF_RE.test(ref) || staleHit ? SKILL_PROBE_CONTRACT_V11 : SKILL_PROBE_CONTRACT,
    ...(cands.length ? { candidates: cands } : {}),
    catalog: Math.max(0, Math.min(500, Math.trunc(i.catalog))),
    matched: i.matched ? { name: i.matched.name, strength: i.matched.strength, score: Math.max(0, Math.trunc(i.matched.score)) } : null,
    confirm,
    loaded: i.loaded ? { name: i.loaded.name, version, strength: i.loaded.strength, ...(SKILL_VERSION_REF_RE.test(ref) ? { ref } : {}) } : null,
    dropped: i.loaded || !(why ?? (i.matched ? i.dropReason : undefined)) ? null : { name: i.matched?.name ?? staleHit, reason: (why ?? i.dropReason)! },
    stale: i.stale.slice(0, 5),
  };
}

/** the rules a probe must keep besides the schema: 1.1.0 ⇔ a KN ref or a named stale drop; the ref's version = the loaded version */
export function skillProbeProblems(p: SkillProbe): string[] {
  const out: string[] = [];
  const v11 = !!p.loaded?.ref || (p.dropped?.reason === "plan_stale" && p.dropped.name !== null);
  // [2026-10-22 11:44 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W4 S127-SK1/SK2 — 1.2.0 ⇔ candidates[] or loaded.source; else the 1.1.0 rule as before
  const v12 = !!p.candidates?.length || !!p.loaded?.source;
  const want = v12 ? SKILL_PROBE_CONTRACT_V12 : v11 ? SKILL_PROBE_CONTRACT_V11 : SKILL_PROBE_CONTRACT;
  if (p.contract !== want) out.push("probe_contract_mismatch");
  if (p.loaded?.ref && !p.loaded.ref.endsWith(`@v${p.loaded.version}`)) out.push("probe_ref_version_mismatch");
  if (p.loaded?.source === "skill_md" && p.loaded.body_miss) out.push("probe_body_miss_on_body");
  if (p.loaded?.source === "plan_cache" && !p.loaded.body_miss) out.push("probe_plan_cache_without_miss");
  if (p.loaded && p.candidates?.length && !p.candidates.some((c) => c.name === p.loaded!.name)) out.push("probe_loaded_not_a_candidate");
  return out;
}

/**
 * [2026-10-22 11:44 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W4 S127-SK2 — the turn's probe once the background job has read (or failed to read) the approved body:
 * `loaded.source` + `body_chars` | `body_miss` ⇒ 1.2.0. No loaded skill ⇒ the probe unchanged. Pure.
 */
export function skillProbeWithBody(p: SkillProbe, r: { ok: true; chars: number; truncated: boolean } | { ok: false; miss: (typeof SKILL_BODY_MISS_CODES)[number] }): SkillProbe {
  if (!p.loaded) return p;
  const loaded = { ...p.loaded, ...(r.ok ? { source: "skill_md" as const, body_chars: Math.max(0, Math.trunc(r.chars)), ...(r.truncated ? { body_truncated: true } : {}) } : { source: "plan_cache" as const, body_miss: r.miss }) };
  return { ...p, contract: SKILL_PROBE_CONTRACT_V12, loaded };
}

/**
 * [2026-10-22 05:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S127-SK4 / SK5 (G-SK-3, G-SK-6, Q-SK-5) — the one small line the cell adds under its reply (code, not the model):
 * a loaded skill ⇒ "Em làm theo skill X v3"; a skill whose trigger matched but whose plan is being rebuilt ⇒ say so instead of dropping it silently.
 * Anything else (no skill, no match, the checker said no) ⇒ "" — normal turns get no extra line.
 */
export function skillReplyNote(p: SkillProbe | null): string {
  if (!p) return "";
  if (p.loaded) return `— Em làm theo skill «${p.loaded.name}» v${p.loaded.version}${p.loaded.ref ? ` (${p.loaded.ref.split("@")[0]})` : ""}.`;
  if (p.dropped?.reason === "plan_stale" && p.dropped.name) return `— Skill «${p.dropped.name}» vừa được sửa, em đang cập nhật bản mới; lượt này em làm theo câu của anh, lượt sau em dùng bản mới.`;
  return "";
}

/** one Vietnamese line for the Map / Cell Chat trace */
export function skillProbeLine(p: SkillProbe): string {
  const found = p.catalog === 0 ? "Chưa có skill nào được duyệt cho người này" : `Danh mục: ${p.catalog} skill`;
  const match = p.matched ? ` · khớp «${p.matched.name}» (${p.matched.strength === "phrase" ? "đúng câu kích hoạt" : p.matched.strength === "scheduled" ? "theo lịch" : "trùng từ"})` : p.catalog ? " · không skill nào khớp câu này" : "";
  const load = p.loaded ? ` · đã nạp «${p.loaded.name}» v${p.loaded.version}` : p.dropped && p.dropped.reason !== "no_skills" && p.dropped.reason !== "no_match" ? ` · không nạp${p.dropped.name && p.dropped.reason === "plan_stale" ? ` «${p.dropped.name}»` : ""} (${DROP_SAY[p.dropped.reason]})` : "";
  return `${found}${match}${load}`;
}

const DROP_SAY: Record<(typeof SKILL_PROBE_REASONS)[number], string> = {
  no_skills: "chưa có skill",
  no_match: "không khớp",
  denied: "bộ kiểm thấy không cùng loại việc",
  no_router_model: "chưa cấu hình model kiểm",
  llm_error: "model kiểm lỗi",
  unreadable: "model kiểm trả không đọc được",
  plan_stale: "kế hoạch skill đang dựng lại",
  pack_unread: "không đọc được danh mục skill",
  single_tool: "việc chỉ là một lần ghi sổ — em làm thẳng, không mở việc nền",
  chooser_off: "chỉ trùng từ, không trùng nguyên câu kích hoạt (không gọi model chọn trước lượt — AF-12)", // [2026-11-23 06:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K8
};

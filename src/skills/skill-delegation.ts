// @axis twin-agent-axis@1 surface channel
import { z } from "zod";
import { EXECUTOR_GROUPS } from "../executors/executor-registry.js";

/**
 * [2026-10-22 12:08 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B20 (D127-12, AC-14, doc 57 §2) — `delegation` of a client skill: the skill teaches the
 * Orchestrator HOW to split the job into pieces (goal · group · output · tools · sources · bounds · rubric · depends_on). Pure module.
 *
 * Where it lives (Agent Skills standard: the Markdown body is free-form): ONE fenced block in SKILL.md whose info string is `delegation`, holding a JSON
 * array — written by the site Skill Editor (S127-C6), read here when the skill is compiled into its plan. No YAML parser, no frontmatter change.
 *
 *   ```delegation
 *   [{"piece":"tim_nguon","goal":"Tìm ≤ 6 nghiên cứu 2023–2026 về …","group":"research","output":"sources","tools":["web_search"],
 *     "sources":["pubmed.ncbi.nlm.nih.gov"],"bounds":"≤ 6 nguồn, ≤ 3 năm","rubric":["có DOI hoặc URL","năm ≥ 2023"],"depends_on":[]}]
 *   ```
 */
export const DELEGATION_MAX_PIECES = 8;
export const DELEGATION_RUBRIC_MAX = 4;

const pieceId = z.string().regex(/^[a-z][a-z_]{1,29}$/);
export const delegationPieceSchema = z
  .object({
    piece: pieceId,
    goal: z.string().min(3).max(240),
    group: z.enum(EXECUTOR_GROUPS),
    output: z.string().max(60).default(""),
    tools: z.array(z.string().regex(/^[a-z][a-z0-9_.]{1,60}$/)).max(8).default([]),
    sources: z.array(z.string().min(2).max(120)).max(8).default([]),
    bounds: z.string().max(200).default(""),
    rubric: z.array(z.string().min(3).max(160)).max(DELEGATION_RUBRIC_MAX).default([]),
    depends_on: z.array(pieceId).max(DELEGATION_MAX_PIECES - 1).default([]),
  })
  .strict();
export type DelegationPiece = z.infer<typeof delegationPieceSchema>;

const BLOCK_RE = /```delegation[^\n]*\n([\s\S]*?)```/;

/** the body WITHOUT the delegation block — what the rules reader and the compile model read (its JSON brackets are not "[placeholders]", its lines are not steps) */
export const stripDelegation = (body: string): string => String(body ?? "").replace(new RegExp(BLOCK_RE.source, "g"), "");

/** the delegation of a skill body: pieces (validated) + problems (codes). No block ⇒ { pieces: [], problems: [] } (a 1.0 skill, old road). */
export function parseDelegation(body: string): { pieces: DelegationPiece[]; problems: string[] } {
  const m = BLOCK_RE.exec(String(body ?? ""));
  if (!m) return { pieces: [], problems: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(m[1]!.trim());
  } catch {
    return { pieces: [], problems: ["delegation_not_json"] };
  }
  const p = z.array(delegationPieceSchema).min(1).max(DELEGATION_MAX_PIECES).safeParse(raw);
  if (!p.success) return { pieces: [], problems: [`delegation_invalid:${p.error.issues.slice(0, 3).map((i) => i.path.join(".") || i.code).join(",")}`] };
  const problems = delegationProblems(p.data);
  return { pieces: problems.length ? [] : p.data, problems };
}

/** unique ids, known dependencies, no cycle (pure) */
export function delegationProblems(pieces: readonly DelegationPiece[]): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  for (const x of pieces) {
    if (ids.has(x.piece)) out.push(`delegation_duplicate:${x.piece}`);
    ids.add(x.piece);
  }
  for (const x of pieces) for (const d of x.depends_on) if (!ids.has(d) || d === x.piece) out.push(`delegation_dep_unknown:${x.piece}>${d}`);
  // cycle: repeatedly remove pieces whose deps are all removed
  const left = new Map(pieces.map((x) => [x.piece, new Set(x.depends_on.filter((d) => ids.has(d) && d !== x.piece))]));
  for (let changed = true; changed; ) {
    changed = false;
    for (const [id, deps] of left) if ([...deps].every((d) => !left.has(d))) (left.delete(id), (changed = true));
  }
  if (left.size) out.push(`delegation_cycle:${[...left.keys()].join(",")}`);
  return out;
}

/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 12:38 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B1 — `link`: PURE builder of the job-link@1 keys (doc 20 §1 row 4, doc 10 §1): it never calls a tool.
// The keys ride INSIDE journal.record{job, derived_from, source_ref, tags} / journal.derive{job_id, derived_from}; the site builds the JB- row itself.
import type { BrainAxisFacts } from "./types.js";

export const JOB_ID_RE = /^job_[a-z0-9]{6,40}$/;
const STEP_RE = /^[a-z][a-z0-9_]{0,39}$/;
const TAG_RE = /^[a-z0-9-]{1,40}$/;
export const JOB_LINK_ROLES = ["input", "output", "lesson", "evidence"] as const;
export type JobLinkRole = (typeof JOB_LINK_ROLES)[number];

export type JobLink = { job_id: string; role: JobLinkRole; step_ref?: string; version_ref?: string };
export type LinkKeys = { job?: JobLink; derived_from: number[]; source_ref?: string; tags: string[] };

export type LinkParams = {
  /** the row's role in the job (default output) */
  role?: JobLinkRole;
  /** an explicit job (web routes have no axis) — wins over axis.quest */
  job?: { job_id: string; step_ref?: string; role?: JobLinkRole };
  version_ref?: string;
  derived_from?: readonly (number | string | null | undefined)[];
  source_ref?: string;
  tags?: readonly string[];
};

/** entry ids out of mixed input (numbers, "journal:45", "45"); invalid ⇒ dropped; ≤ 30, unique */
export function entryIdsOf(v: readonly (number | string | null | undefined)[] | undefined): number[] {
  const out: number[] = [];
  for (const x of v ?? []) {
    const n = typeof x === "number" ? x : typeof x === "string" ? Number(x.replace(/^journal:/, "")) : NaN;
    if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n);
    if (out.length >= 30) break;
  }
  return out;
}

/** the job-link keys for a `record` / `derive` call; absent job (chat turn, no quest) ⇒ no `job` key */
export function link(axis: Pick<BrainAxisFacts, "quest"> | undefined, p: LinkParams = {}): LinkKeys {
  const jobId = p.job?.job_id ?? axis?.quest?.jobId ?? "";
  const stepRef = p.job?.step_ref ?? axis?.quest?.stepId ?? "";
  const role: JobLinkRole = p.job?.role ?? p.role ?? "output";
  const job: JobLink | undefined = JOB_ID_RE.test(jobId)
    ? { job_id: jobId, role, ...(STEP_RE.test(stepRef) ? { step_ref: stepRef } : {}), ...(p.version_ref && /^[A-Za-z0-9:_.@-]{1,80}$/.test(p.version_ref) ? { version_ref: p.version_ref } : {}) }
    : undefined;
  const tags = (p.tags ?? []).map((t) => t.toLowerCase()).filter((t) => TAG_RE.test(t)).filter((t, i, a) => a.indexOf(t) === i).slice(0, 12);
  return {
    ...(job ? { job } : {}),
    derived_from: entryIdsOf(p.derived_from),
    ...(p.source_ref && p.source_ref.trim() ? { source_ref: p.source_ref.trim().slice(0, 120) } : {}),
    tags,
  };
}

/** does an entry carry the job keys a background-job step must send (S131-B6: job_id + step_ref + role)? */
export function hasJobLink(entry: Record<string, unknown>): boolean {
  const j = entry.job;
  if (!j || typeof j !== "object" || Array.isArray(j)) return false;
  const o = j as Record<string, unknown>;
  return typeof o.job_id === "string" && JOB_ID_RE.test(o.job_id) && typeof o.step_ref === "string" && STEP_RE.test(o.step_ref) && typeof o.role === "string" && o.role.length > 0;
}

/** spread the keys onto an entry (an explicit key on the entry wins) */
export function withLink(entry: Record<string, unknown>, keys: LinkKeys): Record<string, unknown> {
  const out: Record<string, unknown> = { ...entry };
  if (keys.job && out.job === undefined) out.job = keys.job;
  if (keys.derived_from.length && out.derived_from === undefined) out.derived_from = keys.derived_from;
  if (keys.source_ref && out.source_ref === undefined) out.source_ref = keys.source_ref;
  if (keys.tags.length && out.tags === undefined) out.tags = keys.tags;
  return out;
}

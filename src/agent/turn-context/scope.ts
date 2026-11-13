/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 11:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C1 (scope-resolver@1, doc 50; chủ 10:5x PM: "context là tài nguyên hữu hạn, có giá trị nhất — Scope resolver
// làm việc trước lúc pre turn, hai lượt A/B, thang điểm liên quan, trace từng lượt") — PASS A, PURE: scores every candidate the Turn Context already found
// (attachments · codes in the window · open jobs) with five weighted signals and picks the few that THIS turn should read first. No DB, no model, no env:
// the inputs are the Turn Context parts, the output is a ranked list the XML carries (<Scope>) and the diagnostic keeps (diag.scope). Pass B (reading the
// chosen refs through brain-api get / knowledge.search) is the existing route + tool loop — this module never fetches content (TC-3).
import type { TcAttachment, TcJob, TcReference } from "./types.js";
import { nfc, STATUS_RE, REVIVE_RE, DOC_TALK_RE, SEND_RE, REMIND_RE, createAsk } from "./route.js";

export const SCOPE_RESOLVER_CONTRACT = "scope-resolver@1";

/** the five signals and their weights (sum 100) — the owner's table: mã nguồn 30 · việc đang chạy 25 · ý định 20 · cùng đối tượng 15 · thời điểm / bản 10 */
export type ScopeWeights = { ref: number; job: number; intent: number; entity: number; time: number };
export const SCOPE_WEIGHTS: ScopeWeights = { ref: 30, job: 25, intent: 20, entity: 15, time: 10 };
/** picks per turn (owner's example: 3 "nguồn chính"), hard cap, and the score under which nothing is picked */
export const SCOPE_LIMIT = 3;
export const SCOPE_LIMIT_MAX = 5;
export const SCOPE_THRESHOLD = 40;

export type ScopeKind = TcReference["kind"];
export type ScopeCandidate = {
  ref: string;
  kind: ScopeKind;
  /** 0..100, Σ weight × part / 100, rounded */
  score: number;
  /** each signal 0..100 before weighting */
  parts: ScopeWeights;
  /** short codes, never user text (TC-11) */
  why: string[];
  selected: boolean;
};
export type ScopeResult = {
  contract: typeof SCOPE_RESOLVER_CONTRACT;
  pass: "A";
  weights: ScopeWeights;
  threshold: number;
  limit: number;
  candidates: ScopeCandidate[];
  /** refs picked, best first */
  selected: string[];
  /** the intent family the resolver read from the text (one of the route regexes), or "none" */
  intent: "document" | "status" | "revive" | "send" | "remind" | "create" | "none";
};

export type ScopeInput = {
  /** the current message text (owner / staff); "" for a customer turn */
  text: string;
  /** id of the current message (attachments on it are "cùng đối tượng") */
  currentMessageId: string;
  /** ids of the window, oldest → newest (recency) */
  messageIds: readonly string[];
  attachments: readonly TcAttachment[];
  references: readonly TcReference[];
  jobs: readonly TcJob[];
  /** the document "đang nói tới" (docCodeOf), when any */
  docRef: string | null;
  /** [2026-10-25 09:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-21 (doc 30 §8.2, tier T6) — codes the turn's need@1 lookup found that are NOT on screen; their `ref` part is ≤ RETRIEVED_REF_MAX so they never outrank a conversation ref */
  retrieved?: readonly { ref: string; kind: ScopeKind; score: number; why: readonly string[] }[];
};

/** T6 ceiling of the `ref` signal (conversation refs start at 50) */
export const RETRIEVED_REF_MAX = 45;

export type ScopeOptions = { weights?: Partial<ScopeWeights>; limit?: number; threshold?: number };

/** the intent family of the text, read with the same regexes the route uses (no second vocabulary) */
export function scopeIntent(text: string): ScopeResult["intent"] {
  const t = nfc(text ?? "");
  if (!t.trim()) return "none";
  if (REVIVE_RE.test(t)) return "revive";
  if (STATUS_RE.test(t)) return "status";
  if (SEND_RE.test(t)) return "send";
  if (REMIND_RE.test(t)) return "remind";
  if (DOC_TALK_RE.test(t)) return "document";
  if (createAsk(t)) return "create";
  return "none";
}

/** how well a candidate kind fits the intent family (0..100) */
function intentPart(kind: ScopeKind, intent: ScopeResult["intent"]): number {
  switch (intent) {
    case "status":
    case "revive":
      return kind === "job" ? 100 : 20;
    case "document":
    case "send":
      return kind === "document" ? 100 : kind === "job" ? 20 : 40;
    case "create":
      return kind === "document" ? 80 : kind === "skill" ? 90 : kind === "notebook" || kind === "sheet" ? 60 : 30;
    case "remind":
      return kind === "document" ? 60 : kind === "job" ? 50 : 30;
    default:
      return 50;
  }
}

function codeMentioned(text: string, ref: string): boolean {
  const code = ref.replace(/@v\d+$/, "");
  return nfc(text).toUpperCase().includes(code.toUpperCase());
}

/**
 * Pass A. Deterministic: same inputs ⇒ same picks. Rules (doc 50 §3):
 *  ref    — code written in the current message 100 · the document "đang nói tới" 90 · attachment in the window 60 · code written earlier in the window 50 · open job never mentioned 30
 *  job    — a live open job 100 · a stale open job 40 · a document while a live job exists 30 · else 0
 *  intent — intentPart()
 *  entity — attachment on the current message 100 · same thread 50 (everything here is the same chat; group / contact edges come with pass B)
 *  time   — has a version 100 · on one of the last 3 messages 80 · else 40
 */
export function resolveScope(input: ScopeInput, opts: ScopeOptions = {}): ScopeResult {
  const weights: ScopeWeights = { ...SCOPE_WEIGHTS, ...opts.weights };
  const limit = Math.max(1, Math.min(SCOPE_LIMIT_MAX, Math.round(opts.limit ?? SCOPE_LIMIT)));
  const threshold = Math.max(0, Math.min(100, opts.threshold ?? SCOPE_THRESHOLD));
  const intent = scopeIntent(input.text);
  const liveJob = input.jobs.some((j) => j.live !== false);
  const recent = new Set(input.messageIds.slice(-3));
  const byMsgAttachment = new Map<string, TcAttachment>();
  for (const a of input.attachments) if (a.journal_ref) byMsgAttachment.set(a.journal_ref, a);
  const jobByRef = new Map<string, TcJob>();
  for (const j of input.jobs) if (j.journal_ref) jobByRef.set(j.journal_ref, j);

  const candidates: ScopeCandidate[] = input.references.map((r) => {
    const why: string[] = [];
    const att = byMsgAttachment.get(r.journal_ref);
    const job = jobByRef.get(r.journal_ref);
    let ref = 0;
    if (codeMentioned(input.text, r.journal_ref)) (ref = 100), why.push("ref:mentioned");
    else if (input.docRef && input.docRef === r.journal_ref) (ref = 90), why.push("ref:focus_doc");
    else if (att) (ref = 60), why.push("ref:attachment");
    else if (r.source_message_ref) (ref = 50), why.push("ref:in_window");
    else if (job) (ref = 30), why.push("ref:open_job");
    let jobPart = 0;
    if (job) (jobPart = job.live === false ? 40 : 100), why.push(job.live === false ? "job:stale" : "job:live");
    else if (r.kind === "document" && liveJob) (jobPart = 30), why.push("job:doc_while_live");
    const intentP = intentPart(r.kind, intent);
    if (intentP >= 80) why.push(`intent:${intent}`);
    let entity = 50;
    if (att && att.source_message_ref === input.currentMessageId) (entity = 100), why.push("entity:current_message");
    let time = 40;
    if (r.version_ref) (time = 100), why.push("time:versioned");
    else if (r.source_message_ref && recent.has(r.source_message_ref)) (time = 80), why.push("time:recent");
    const parts: ScopeWeights = { ref, job: jobPart, intent: intentP, entity, time };
    const score = Math.round((weights.ref * ref + weights.job * jobPart + weights.intent * intentP + weights.entity * entity + weights.time * time) / 100);
    return { ref: r.version_ref ?? r.journal_ref, kind: r.kind, score, parts, why, selected: false };
  });

  // T6 — retrieved for need@1: same five slots, ref ≤ 45, no job / entity bonus, the usual intent fit; a code already a candidate is never added twice
  const seen = new Set(candidates.map((c) => c.ref.replace(/@v\d+$/, "")));
  for (const r of input.retrieved ?? []) {
    if (seen.has(r.ref)) continue;
    seen.add(r.ref);
    const ref = Math.round(RETRIEVED_REF_MAX * Math.max(0, Math.min(1, r.score)));
    const intentP = intentPart(r.kind, intent);
    const why = ["ref:retrieved", ...r.why.filter((w) => /^[a-z_]+:[a-z_]+$/.test(w))].slice(0, 5);
    if (intentP >= 80) why.push(`intent:${intent}`);
    const parts: ScopeWeights = { ref, job: 0, intent: intentP, entity: 50, time: 40 };
    const score = Math.round((weights.ref * ref + weights.job * 0 + weights.intent * intentP + weights.entity * 50 + weights.time * 40) / 100);
    candidates.push({ ref: r.ref, kind: r.kind, score, parts, why: why.slice(0, 5), selected: false });
  }
  candidates.sort((a, b) => b.score - a.score || a.ref.localeCompare(b.ref));
  const selected: string[] = [];
  for (const c of candidates) {
    if (selected.length >= limit) break;
    const focus = !!input.docRef && c.ref.replace(/@v\d+$/, "") === input.docRef;
    if (c.score >= threshold || focus) (c.selected = true), selected.push(c.ref);
  }
  return { contract: SCOPE_RESOLVER_CONTRACT, pass: "A", weights, threshold, limit, candidates, selected, intent };
}

/** the compact form kept in agent_turns.meta.turn_context.scope (codes and numbers only, ≤ 10 rows) */
export type TcScopeDiag = {
  contract: typeof SCOPE_RESOLVER_CONTRACT;
  intent: ScopeResult["intent"];
  candidates: number;
  selected: string[];
  threshold: number;
  limit: number;
  /** [2026-10-24 11:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 B1 — `parts` = the five signals 0..100 (ref · job · intent · entity · time) for the "Tra phạm vi" columns; `above` = how many reached the threshold */
  above: number;
  top: { ref: string; kind: ScopeKind; score: number; parts: [number, number, number, number, number]; why: string[] }[];
};
export function scopeDiagOf(r: ScopeResult): TcScopeDiag {
  return {
    contract: r.contract,
    intent: r.intent,
    candidates: r.candidates.length,
    selected: r.selected,
    threshold: r.threshold,
    limit: r.limit,
    above: r.candidates.filter((c) => c.score >= r.threshold).length,
    top: r.candidates.slice(0, 10).map((c) => ({ ref: c.ref, kind: c.kind, score: c.score, parts: [c.parts.ref, c.parts.job, c.parts.intent, c.parts.entity, c.parts.time], why: c.why.slice(0, 5) })),
  };
}

/** [2026-10-24 11:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 B2 — PURE: which source a tool reads (by its name, never guessed from output) */
export type ScopeSource = "vault" | "sheet" | "journal" | "kg" | "other";
export function sourceOfTool(name: string): ScopeSource {
  const n = String(name ?? "").toLowerCase();
  if (/^vault\.|read_document|document\.text|document\.file|file_read/.test(n)) return "vault";
  if (/^twinsheet\.|sheet_|ledger|book_record|journal_summarize/.test(n)) return "sheet";
  if (/^journal[._]|brain_api|journal_get|journal_find/.test(n)) return "journal";
  if (/^knowledge\.|^kg[._]|notebook_search|knowledge_search/.test(n)) return "kg";
  return "other";
}
const REF_IN_INPUT = /\b(TL|JE|JB|KN|SO|EV|NB|CS|TC|CN|KH|TD|VC)-(\d{1,12})(@v\d+)?\b/gi;
/** PURE: the brain codes a tool input names (codes only, ≤ 8, upper-cased, version kept) */
export function refsOfToolInput(input: unknown): string[] {
  const s = typeof input === "string" ? input : JSON.stringify(input ?? "");
  const out = new Set<string>();
  for (const m of s.matchAll(REF_IN_INPUT)) {
    out.add(`${m[1]!.toUpperCase()}-${m[2]}${m[3] ? m[3].toLowerCase() : ""}`);
    if (out.size >= 8) break;
  }
  return [...out];
}
const bare = (r: string): string => r.replace(/@v\d+$/i, "").toUpperCase();
/** PURE: compare what pass B read with what pass A picked (codes compared without version) */
export function readsVsScope(selected: readonly string[], reads: readonly { refs: readonly string[] }[]): { read_selected: number; outside: string[]; unread: string[] } {
  const sel = new Set(selected.map(bare));
  const read = new Set(reads.flatMap((r) => r.refs.map(bare)));
  return { read_selected: [...sel].filter((x) => read.has(x)).length, outside: [...read].filter((x) => !sel.has(x)), unread: [...sel].filter((x) => !read.has(x)) };
}

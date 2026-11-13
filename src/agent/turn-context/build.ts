/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 02:58 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B1/B2/B3 (R-TURN-CONTEXT TC-1…9, doc 20 §1–2, D132-3) — ONE TurnContext@1 per chat turn, built by CODE from
// four real sources (conversation store · Job Ledger · Journal / doc_index · session-compact@1), each behind an injectable dep so a test needs no DB. No LLM, no store,
// no file content (TC-2/TC-3). A failing source ⇒ its element stays with complete="false" — the builder never throws and never invents (TC-7).
import { createHash } from "node:crypto";
import { codesInText } from "../doc-registry.js";
import type { AttachmentAsk, FocusDoc, ResolvedAttachment } from "../../brain-api/focus-doc.js";
import { clipText, estimateTokens, fitBudget, MESSAGE_TEXT_MAX, MESSAGE_TEXT_MIN } from "./budget.js";
import type { ActiveJobsQuery, ActiveJobsRead } from "./jobs.js";
import { validateTurnContextXml, validateXmlFragment } from "./validate.js";
import { docCodeOf } from "./route.js";
import { resolveScope, scopeDiagOf } from "./scope.js"; // [2026-10-24 11:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C1
import { pendingFilesOf } from "../pending-files.js";
import { renderJobs, renderPendingFiles, renderReferences, renderRetrieved, renderScope, renderSession, renderTurnContextXml, type RenderFragment, type RenderParts } from "./xml.js"; // S134-C6 B3: + block renderers
// [2026-10-25 09:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-18/C-20/C-21 (doc 30 §6–§8) — need@1 + the one doc_index lookup (tier T6) + <Retrieved>
import { needMatchesTitle, needOf, rankRetrieved, type Need, type RetrievedRow } from "./need.js";
import {
  TURN_CONTEXT_CONTRACT,
  TURN_CONTEXT_POLICY_VERSION,
  type TcAttachment,
  type TcExpiredAsk, type TcPendingFile, TcJob,
  type TcMessage,
  type TcReference,
  type TcSourceCheck,
  type TurnContextDiag,
  type TurnContextInput,
  type TurnContextResult,
} from "./types.js";

/** one row of the conversation store as getRecentMessages answers it (ascending) */
export type HistoryRow = { id: number; role: "user" | "assistant"; content: string; createdAt?: string; images?: readonly string[]; senderId?: string; externalId?: string };
/** a file kept for the thread by the media store (msgId "gen…" = made by the assistant) */
export type StoredDocRef = { fileName: string; msgId: string; savedAt: number };

export type TurnContextDeps = {
  history?: (accountId: string, threadId: string, limit: number) => Promise<readonly HistoryRow[]>;
  storedDocs?: (accountId: string, threadId: string) => readonly StoredDocRef[];
  /** file name ⇒ register code + version; `allowSite` false (dry run / preview) ⇒ pack only */
  resolveAttachments?: (asks: readonly AttachmentAsk[], o: { allowSite: boolean }) => Promise<readonly ResolvedAttachment[]>;
  activeJobs?: (q: ActiveJobsQuery) => Promise<ActiveJobsRead>;
  /** the person's doc_index@3 job rows (JB- + goal) — to give each open job its JB- code */
  packJobs?: () => Promise<readonly { ref: string; goal: string }[]>;
  sessionCompact?: (accountId: string, threadId: string) => Promise<string | null>;
  /** PHASE-0.135 C-18 — rows the person's register holds for need@1 (doc_index pack: local, no site call); absent ⇒ no <Retrieved> */
  retrieve?: (need: Need) => Promise<readonly Record<string, unknown>[]>;
  /** time zone of the timestamps shown (the bot's) */
  tz?: string;
  /** per-source timeout (ms) */
  timeouts?: Partial<Record<TcSourceCheck["source"], number>>;
};

/** the timeouts of the four sources: total target ≤ 300 ms on the local reads; the site lookup of unresolved files ≤ 1.5 s (D131-8) */
export const TURN_CONTEXT_TIMEOUTS: Record<TcSourceCheck["source"], number> = { history: 800, job_ledger: 800, journal: 1600, session_compact: 500, retrieve: 600 };
/** a customer sees at most this many of their own messages (doc 20 §6) */
export const CUSTOMER_RECENT_MAX = 6;
export const REFERENCES_MAX = 20;

const FILE_MARK = /\[gửi kèm file ([^\]\n]{0,240})\]/g;
const IMG_MARK = /\[gửi kèm (\d{1,3}) ảnh\]/;
const OTHER_CODES = /\b(JB|NB|SO|KN|CS|TC|CN|TD|VC|KH)-(\d{1,12})\b/g;

const hash8 = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 8);
const pad = (n: number): string => String(n).padStart(2, "0");

/** ISO with the zone's offset ("2026-10-23T20:20:00+07:00"); a bad zone ⇒ UTC ISO */
export function localIso(ms: number, tz: string): string {
  if (!Number.isFinite(ms)) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms));
    const g = (t: string): number => Number(parts.find((p) => p.type === t)?.value);
    const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second"));
    const off = Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
    const a = Math.abs(off);
    return `${g("year")}-${pad(g("month"))}-${pad(g("day"))}T${pad(g("hour"))}:${pad(g("minute"))}:${pad(g("second"))}${off >= 0 ? "+" : "-"}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
  } catch {
    return new Date(ms).toISOString();
  }
}

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv: "text/csv",
  txt: "text/plain",
  md: "text/markdown",
  html: "text/html",
  json: "application/json",
  zip: "application/zip",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};
export function mimeOf(fileName: string): string {
  const ext = /\.([a-z0-9]{1,5})$/i.exec(fileName.trim())?.[1]?.toLowerCase() ?? "";
  return MIME[ext] ?? "application/octet-stream";
}

/** THUẦN: the file names written into a history row + the text without the markers */
export function parseHistoryContent(content: string): { text: string; files: string[]; images: number } {
  const files: string[] = [];
  for (const m of content.matchAll(FILE_MARK)) if (m[1]?.trim()) files.push(m[1].trim());
  const img = IMG_MARK.exec(content);
  const text = content.replace(FILE_MARK, "").replace(IMG_MARK, "").replace(/[ \t]{2,}/g, " ").trim();
  return { text, files, images: img ? Number(img[1]) : 0 };
}

/** a nested contract block (job-request@1 / session-compact@1): a lone "&" is escaped; well formed ⇒ embedded verbatim, else as escaped text */
export function nestedFragment(x: string | null | undefined): RenderFragment {
  const s = (x ?? "").trim();
  if (!s) return null;
  const fixed = s.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-fA-F]{1,6});)/g, "&amp;");
  return fixed.startsWith("<") && validateXmlFragment(fixed).valid ? { raw: fixed } : { text: s };
}

const refKind = (code: string): TcReference["kind"] => {
  const p = code.split("-")[0]!.toUpperCase();
  if (p === "TL" || p === "JE" || p === "OUT") return "document";
  if (p === "JB") return "job";
  if (p === "NB") return "notebook";
  if (["SO", "CS", "TC", "CN", "TD", "VC", "KH"].includes(p)) return "sheet";
  if (p === "KN") return "skill";
  return "other";
};
const RETRIEVAL: Record<TcReference["kind"], (c: string) => string> = {
  document: () => "journal_get then read_document",
  job: (c) => `journal_get(${c}) then ledger`,
  notebook: () => "journal_get then notebook_search",
  sheet: () => "journal_get then twinsheet rows",
  skill: () => "journal_get",
  other: () => "journal_get",
};

type Internal = { parts: RenderParts; kept: TcMessage[]; focus: FocusDoc | null; budget: number; preserve: number };
const INTERNAL = new WeakMap<TurnContextResult, Internal>();

async function timed<T>(source: TcSourceCheck["source"], ms: number, run: () => Promise<T>, checks: TcSourceCheck[]): Promise<{ ok: true; v: T } | { ok: false }> {
  const t0 = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const v = await Promise.race([
      run(),
      new Promise<never>((_r, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), ms);
        timer.unref?.();
      }),
    ]);
    checks.push({ source, status: "ok", ms: Date.now() - t0 });
    return { ok: true, v };
  } catch (err) {
    checks.push({ source, status: "unavailable", ms: Date.now() - t0, detail: (err instanceof Error ? err.message : "error").replace(/[^\w .:-]/g, "").slice(0, 40) });
    return { ok: false };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** the default deps — real stores, imported lazily so a test that injects everything loads no DB module */
async function liveDeps(input: TurnContextInput): Promise<Required<Omit<TurnContextDeps, "tz" | "timeouts">>> {
  const [hs, ms, fd, jb, sc, ps] = await Promise.all([
    import("../../conversation/history-store.js"),
    import("../../conversation/media-store.js"),
    import("../../brain-api/focus-doc.js"),
    import("./jobs.js"),
    import("../../conversation/session-compact.js"),
    import("../../brain-core/packs/store.js"),
  ]);
  const axis = { tenantId: input.tenantId, accountId: input.accountId, traceId: input.traceId, role: input.role, modes: input.modes ?? [], userHash: input.userRef };
  return {
    history: async (a, t, limit) => (await hs.getRecentMessages(a, t, limit)).map((m) => ({ id: Number(m.id ?? 0), role: m.role, content: m.content, ...(m.createdAt ? { createdAt: m.createdAt } : {}), ...(m.images ? { images: m.images } : {}), ...(m.senderId ? { senderId: m.senderId } : {}), ...(m.externalId ? { externalId: m.externalId } : {}) })),
    storedDocs: (a, t) => ms.listStoredDocuments(a, t).map((d) => ({ fileName: d.fileName, msgId: d.msgId, savedAt: d.savedAt })),
    resolveAttachments: (asks) => fd.resolveAttachments(asks, axis, null),
    activeJobs: (q) => jb.listActiveJobs(q),
    packJobs: async () => {
      if (input.role === "customer" || !input.userRef) return [];
      const r = await ps.readPack<import("../../brain-core/packs/store.js").DocIndexItem>(input.tenantId, input.accountId, "doc_index", { role: input.role, modes: [...(input.modes ?? [])] as never, userHash: input.userRef });
      return r.ok ? r.items.flatMap((it) => (it.row === "job" ? [{ ref: it.ref, goal: it.goal }] : [])) : [];
    },
    sessionCompact: (a, t) => sc.readSessionCompact(a, t),
    // PHASE-0.135 C-18 — the person's doc_index pack only (find with no site scope = pack), same access filter as every pack read; ≤ 20 rows to rank
    retrieve: async (need) => {
      if (input.role === "customer" || !input.userRef) return [];
      const { find } = await import("../../brain-api/find.js");
      const r = await find(null, { terms: need.terms, match: "any", ...(need.person ? { person: { name: need.person } } : {}), limit: 20 }, { axis });
      return r.ok ? r.items : [];
    },
  };
}

type WindowMsg = TcMessage & { ms: number; order: number; files: string[]; senderId?: string };

/** [2026-10-24 11:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 B3 — estimated tokens per XML block as built (same chars/4 estimate as token_estimate); recent = what is left, never negative */
function blockTokensOf(p: RenderParts, total: number): NonNullable<TurnContextDiag["block_tokens"]> {
  const t = (s: string): number => (s ? estimateTokens(s) : 0);
  const jobs = p.jobs ? t(renderJobs(p.jobs)) : 0;
  const pending = p.pending?.length ? t(renderPendingFiles(p.pending)) : 0;
  const references = t(renderReferences(p.references));
  const scope = t(renderScope(p.scopePicks ?? null));
  const session = t(renderSession(p.session));
  const retrieved = p.retrieved?.rows.length ? t(renderRetrieved(p.retrieved)) : 0; // PHASE-0.135 — key present only when there is a block (old diagnostics unchanged)
  return { recent: Math.max(0, total - jobs - pending - references - scope - session - retrieved), jobs, pending, references, scope, session, total, ...(retrieved ? { retrieved } : {}) };
}

/** the in-memory pending-file list of this chat; never throws (a broken list = none) */
function safePending(accountId: string, threadId: string, nowMs: number): TcPendingFile[] {
  try {
    return pendingFilesOf(accountId, threadId, nowMs).map((f) => ({ format: f.format, since_s: f.since_s }));
  } catch {
    return [];
  }
}

/**
 * Build the TurnContext@1 of one turn. Never throws: every source failure is a `source_checks` row and an element with complete="false".
 * `deps` absent ⇒ the live stores (history-store, media-store, Job Ledger, doc_index pack, session-compact).
 */
export async function buildTurnContext(input: TurnContextInput, deps: TurnContextDeps = {}): Promise<TurnContextResult> {
  const t0 = Date.now();
  const s = input.settings;
  const tz = deps.tz ?? "Asia/Ho_Chi_Minh";
  const customer = input.role === "customer";
  const live = deps.history && deps.storedDocs && deps.resolveAttachments && deps.activeJobs && deps.sessionCompact ? null : await liveDeps(input).catch(() => null);
  const d = {
    history: deps.history ?? live?.history,
    storedDocs: deps.storedDocs ?? live?.storedDocs,
    resolveAttachments: deps.resolveAttachments ?? live?.resolveAttachments,
    activeJobs: deps.activeJobs ?? live?.activeJobs,
    packJobs: deps.packJobs ?? live?.packJobs,
    sessionCompact: deps.sessionCompact ?? live?.sessionCompact,
    retrieve: deps.retrieve ?? live?.retrieve,
  };
  const to = { ...TURN_CONTEXT_TIMEOUTS, ...(deps.timeouts ?? {}) };
  const checks: TcSourceCheck[] = [];
  const limit = customer ? Math.min(CUSTOMER_RECENT_MAX, s.maxRecent) : s.maxRecent;
  const jobsWanted = !customer && s.includeJobs && input.tenantId > 0 && !!input.userRef;

  // ── phase 1: the three local sources in parallel ──
  const [hist, jobsRead, sess] = await Promise.all([
    d.history ? timed("history", to.history, () => d.history!(input.accountId, input.threadId, Math.min(200, limit + input.current.length + 4)), checks) : Promise.resolve({ ok: false as const }),
    jobsWanted && d.activeJobs
      ? timed("job_ledger", to.job_ledger, async () => {
          const packJobs = d.packJobs ? await d.packJobs().catch(() => []) : [];
          const r = await d.activeJobs!({ tenantId: input.tenantId, userRef: input.userRef, accountId: input.accountId, limit: s.jobLimit, packJobs, now: input.now, reviveWindowH: s.reviveWindowH });
          if (!r.complete) throw new Error(r.error ? `ledger ${r.error}` : "ledger_incomplete");
          return r;
        }, checks)
      : Promise.resolve(null),
    !customer && d.sessionCompact ? timed("session_compact", to.session_compact, () => d.sessionCompact!(input.accountId, input.threadId), checks) : Promise.resolve(null),
  ]);
  if (!d.history) checks.push({ source: "history", status: "unavailable", ms: 0, detail: "no_store" });
  if (!jobsWanted) checks.push({ source: "job_ledger", status: "skipped", ms: 0, detail: customer ? "customer" : !s.includeJobs ? "off" : "no_principal" });
  if (customer) checks.push({ source: "session_compact", status: "skipped", ms: 0, detail: "customer" });

  // ── RecentMessages: the window of THIS number + thread, the current batch once (TC-5/TC-6) ──
  const currentIds = new Set(input.current.map((c) => c.id));
  const curTexts = input.current.map((c) => ({ text: c.text.trim(), ms: Date.parse(c.at) }));
  let rows = hist.ok ? [...hist.v] : [];
  rows = rows.filter((r) => {
    if (r.externalId && currentIds.has(r.externalId)) return false; // the current message is already stored ⇒ never twice
    if (r.role !== "user") return true;
    const at = Date.parse(r.createdAt ?? "");
    return !curTexts.some((c) => c.text !== "" && c.text === r.content.trim() && Number.isFinite(at) && Number.isFinite(c.ms) && Math.abs(at - c.ms) <= 120_000);
  });
  if (customer) rows = rows.filter((r) => r.role === "user" && (!input.isGroup || !input.senderId || r.senderId === input.senderId));
  const histSlots = Math.max(0, limit - input.current.length);
  rows = rows.slice(Math.max(0, rows.length - histSlots));
  let clipped = false;
  const clip = (t: string): string => {
    const c = clipText(t, MESSAGE_TEXT_MAX);
    if (c.clipped) clipped = true;
    return c.text;
  };
  const win: WindowMsg[] = [];
  rows.forEach((r, i) => {
    const p = parseHistoryContent(r.content);
    const ms = Date.parse(r.createdAt ?? "");
    win.push({ id: `msg_${r.id}`, role: r.role, at: localIso(ms, tz), text: clip(p.text), attachments: [], ...(p.images || r.images?.length ? { images: p.images || r.images!.length } : {}), ms: Number.isFinite(ms) ? ms : 0, order: i, files: p.files, ...(r.senderId ? { senderId: r.senderId } : {}) });
  });
  input.current.forEach((c, i) => {
    const ms = Date.parse(c.at);
    win.push({ id: `cur_${hash8(`${input.accountId}:${c.id}`)}`, role: "user", at: localIso(ms, tz), text: clip(c.text), attachments: [], current: true, ...(c.images ? { images: c.images } : {}), ms: Number.isFinite(ms) ? ms : input.now.getTime(), order: 1_000_000 + i, files: c.fileName ? [c.fileName] : [] });
  });
  win.sort((a, b) => a.ms - b.ms || a.order - b.order);
  // a preview / rebuild has no current batch: the newest message stands for it
  if (!input.current.length && win.length) win[win.length - 1]!.current = true;
  const currentId = [...win].reverse().find((m) => m.current)?.id ?? "";

  // ── PHASE-0.135 C-18/C-20 — need@1 of the current message (code, no model); one doc_index lookup started NOW so it runs beside the attachment
  // resolution below (never after it: TC-1 time budget). Customer / deixis / codes / status / chit-chat ⇒ no lookup (doc 30 §6 L1/L2/L4) ──
  const need: Need | null = customer ? null : needOf(win.find((m) => m.id === currentId)?.text ?? "", input.now);
  // a lookup that fails / times out ⇒ one source_checks row "unavailable" and no <Retrieved>; a turn with no need adds no row (diagnostics of old turns unchanged)
  const retrieveP = need?.search && d.retrieve ? timed("retrieve", to.retrieve, () => d.retrieve!(need), checks) : null;

  // ── attachments: every file inside the window ⇒ register code + version (owner / staff only; TC-3, D132-11) ──
  const allAttachments: TcAttachment[] = [];
  const meta = new Map<TcAttachment, { savedAt: number; title: string | null; generated: boolean; source: "pack" | "site" | null }>();
  if (!customer && win.length) {
    const stored = d.storedDocs ? (() => { try { return d.storedDocs!(input.accountId, input.threadId); } catch { return []; } })() : [];
    const oldest = win[0]!.ms;
    type Slot = { msg: WindowMsg; fileName: string; savedAt: number; generated: boolean };
    const slots: Slot[] = [];
    for (const m of win) {
      for (const f of m.files) {
        const cands = stored.filter((x) => !x.msgId.startsWith("gen") && x.fileName === f);
        const near = cands.sort((a, b) => Math.abs(a.savedAt - m.ms) - Math.abs(b.savedAt - m.ms))[0];
        slots.push({ msg: m, fileName: f, savedAt: near?.savedAt ?? m.ms, generated: false });
      }
    }
    // files the assistant delivered inside the window ⇒ on the first assistant message after them
    for (const g of stored.filter((x) => x.msgId.startsWith("gen") && x.savedAt >= oldest - 60_000)) {
      const host = win.find((m) => m.role === "assistant" && m.ms >= g.savedAt - 5_000);
      if (host) slots.push({ msg: host, fileName: g.fileName, savedAt: g.savedAt, generated: true });
    }
    if (slots.length) {
      const asks: AttachmentAsk[] = [];
      const askIdx = new Map<string, number>();
      for (const sl of slots) {
        const k = `${sl.generated ? "g" : "u"}:${sl.fileName}`;
        if (!askIdx.has(k)) {
          askIdx.set(k, asks.length);
          asks.push({ fileName: sl.fileName, savedAt: sl.savedAt, generated: sl.generated });
        }
      }
      const res = d.resolveAttachments ? await timed("journal", to.journal, () => d.resolveAttachments!(asks, { allowSite: !input.dryRun }), checks) : ({ ok: false } as const);
      if (!d.resolveAttachments) checks.push({ source: "journal", status: "unavailable", ms: 0, detail: "no_resolver" });
      for (const sl of slots) {
        const r = res.ok ? res.v[askIdx.get(`${sl.generated ? "g" : "u"}:${sl.fileName}`)!] : undefined;
        const code = r?.code ?? null;
        const ver = code && r?.version ? r.version : null;
        const a: TcAttachment = {
          journal_ref: code,
          version_ref: code && ver ? `${code}@v${ver}` : null,
          root_ref: r?.root_ref ?? null,
          mime: mimeOf(sl.fileName),
          filename: sl.fileName,
          source_message_ref: sl.msg.id,
          lookup_hint: code ? `journal_get(ref=${code}); read_document(ref=${code}${ver ? `,version=v${ver}` : ""})` : "journal_find(layer=document)",
          ...(r?.ambiguous ? { ambiguous: true } : {}),
        };
        sl.msg.attachments.push(a);
        allAttachments.push(a);
        meta.set(a, { savedAt: sl.savedAt, title: r?.title ?? null, generated: sl.generated, source: r?.source ?? null });
      }
    } else checks.push({ source: "journal", status: "skipped", ms: 0, detail: "no_file" });
  } else checks.push({ source: "journal", status: "skipped", ms: 0, detail: customer ? "customer" : "no_message" });

  // ── ActiveJobs (Job Ledger, TC-7) ──
  const jobs: TcJob[] = jobsRead && jobsRead.ok ? jobsRead.v.jobs : [];
  const jobsComplete = jobsWanted ? !!(jobsRead && jobsRead.ok) : false;
  // [2026-10-24 04:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B14 (R-ONE-ASK cùng C3: thẻ xác nhận "start" 15 phút; thẻ hết hạn mở lại được)
  const expiredAsks: TcExpiredAsk[] = jobsRead && jobsRead.ok ? (jobsRead.v.expired ?? []) : [];

  // ── References: attachments ∪ codes written in the window ∪ the open jobs' JB- codes (owner / staff only) ──
  const refs = new Map<string, TcReference>();
  const addRef = (r: TcReference): void => {
    const prev = refs.get(r.journal_ref);
    if (!prev) refs.set(r.journal_ref, r);
    else if (!prev.version_ref && r.version_ref) refs.set(r.journal_ref, { ...prev, version_ref: r.version_ref, source_message_ref: r.source_message_ref ?? prev.source_message_ref ?? null });
  };
  if (!customer) {
    for (const a of [...allAttachments].reverse()) if (a.journal_ref) addRef({ kind: "document", journal_ref: a.journal_ref, version_ref: a.version_ref, source_message_ref: a.source_message_ref, retrieval: RETRIEVAL.document(a.journal_ref) });
    for (const m of [...win].reverse()) {
      const codes = [...codesInText(m.text), ...[...m.text.matchAll(OTHER_CODES)].map((x) => `${x[1]!.toUpperCase()}-${x[2]}`)];
      for (const c of codes) addRef({ kind: refKind(c), journal_ref: c, version_ref: null, source_message_ref: m.id, retrieval: RETRIEVAL[refKind(c)](c) });
    }
    for (const j of jobs) if (j.journal_ref) addRef({ kind: "job", journal_ref: j.journal_ref, version_ref: null, source_message_ref: null, retrieval: RETRIEVAL.job(j.journal_ref) });
  }
  const references = [...refs.values()].slice(0, REFERENCES_MAX);

  // ── Scope resolver, pass A (scope-resolver@1, PHASE-0.134 doc 50): rank the candidates above, pick the few to read first ──
  // [2026-10-24 11:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C1 — pure, after the candidates exist and before the XML renders; never for a customer turn (no refs there)
  const scopeDocRef = docCodeOf({ attachments: allAttachments, references, jobs, jobsComplete });
  // PHASE-0.135 C-18/C-21 — T6: the lookup's rows that are NOT on screen, only when nothing on screen already answers the need (an attachment whose title holds a term)
  let retrieved: RetrievedRow[] = [];
  if (retrieveP && need) {
    const got = await retrieveP;
    const onScreen = new Set(references.map((r) => r.journal_ref.replace(/@v\d+$/, "")));
    const answered = allAttachments.some((a) => needMatchesTitle(need, meta.get(a)?.title ?? a.filename));
    if (got.ok && !answered) retrieved = rankRetrieved(need, got.v as never, onScreen);
  }
  const scopeRes = !customer && (references.length || retrieved.length) ? resolveScope({ text: win.find((m) => m.id === currentId)?.text ?? "", currentMessageId: currentId, messageIds: win.map((m) => m.id), attachments: allAttachments, references, jobs, docRef: scopeDocRef, retrieved }) : null;

  // ── Session (session-compact@1, Q132-4) + Request (job-request@1) ──
  let session: RenderParts["session"] = null;
  if (!customer) {
    if (sess && sess.ok) {
      const f = nestedFragment(sess.v);
      session = f ? { status: "ok", fragment: f } : { status: "empty", fragment: null };
    } else session = { status: "unavailable", fragment: null };
  }
  const anyUnavailable = checks.some((c) => c.status === "unavailable");
  const histOk = hist.ok;

  // [2026-10-24 09:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B15 (ca 14114→14115: "ok em" mở lượt mới khi file của lượt trước còn đang dựng; pending-files.ts của 0.130)
  const pendingFiles: TcPendingFile[] = input.dryRun ? [] : safePending(input.accountId, input.threadId, input.now.getTime());
  const parts: RenderParts = {
    pending: pendingFiles,
    openAsk: input.dryRun ? null : (input.openAsk ?? null), // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B4 (D141-7, doc 20 §5.1)
    turn_id: input.traceId,
    built_at: localIso(input.now.getTime(), tz),
    policy_version: TURN_CONTEXT_POLICY_VERSION,
    complete: !anyUnavailable,
    identity: {
      tenant_ref: `t-${hash8(`t:${input.tenantId}`)}`,
      principal_ref: input.userRef ? `p-${hash8(`p:${input.userRef}`)}` : "p-guest",
      role: input.role,
      channel: input.channel,
      channel_account_ref: `za-${hash8(`a:${input.accountId}`)}`,
      thread_ref: `th-${hash8(`${input.accountId}:${input.threadId}`)}`,
      is_group: input.isGroup,
    },
    request: nestedFragment(input.requestXml),
    recent: { limit, count: win.length, truncated: false, current_message_id: currentId, source_status: histOk ? "ok" : "unavailable", messages: [] },
    jobs: customer ? null : { complete: jobsComplete, has_more: jobsRead && jobsRead.ok ? jobsRead.v.hasMore : false, last_checked_at: jobsRead && jobsRead.ok ? localIso(Date.parse(jobsRead.v.lastCheckedAt), tz) : localIso(input.now.getTime(), tz), limit: s.jobLimit, source_status: jobsWanted ? (jobsComplete ? "ok" : "unavailable") : "skipped", jobs, expired: expiredAsks, revive_window_h: s.reviveWindowH ?? 24 },
    references,
    // PHASE-0.135 C-21 — the T6 candidates in their own block (codes · kind · score · why · how to read); "for" = the need's first terms (escaped by attrs, TC-4)
    retrieved: retrieved.length && need ? { for: need.terms.slice(0, 3).join(", ").slice(0, 120), coverage: retrieved.some((r) => r.score >= 0.6) ? "full" : "partial", rows: retrieved.map((r) => ({ ...r, lookup_hint: RETRIEVAL[r.kind](r.ref) })) } : null,
    scopePicks: scopeRes ? { intent: scopeRes.intent, candidates: scopeRes.candidates.length, threshold: scopeRes.threshold, limit: scopeRes.limit, picks: scopeRes.candidates.filter((c) => c.selected).map((c) => ({ ref: c.ref, kind: c.kind, score: c.score, why: c.why })) } : null, // S134-C1
    session,
    scope: "own",
  };
  const messages: TcMessage[] = win.map(({ ms: _ms, order: _o, files: _f, senderId: _s, ...m }) => m);
  const render = (kept: readonly TcMessage[], truncated: boolean): string => renderTurnContextXml({ ...parts, recent: { ...parts.recent, truncated, messages: kept } });
  const fit = fitBudget(messages, { budget: s.tokenBudget, preserveLatest: s.preserveLatest, render, isPinned: (m) => !!m.current, shrink: (m) => ({ ...m, text: clipText(m.text, MESSAGE_TEXT_MIN).text }) }, clipped);
  parts.recent = { ...parts.recent, truncated: fit.truncated, messages: fit.kept };
  const xml = fit.xml;
  const v = validateTurnContextXml(xml);

  // the document "đang nói tới": the newest file the PERSON sent with a code, not ambiguous (generated files never)
  let focus: FocusDoc | null = null;
  for (const a of [...allAttachments].reverse()) {
    const mm = meta.get(a);
    if (!a.journal_ref || a.ambiguous || !mm || mm.generated) continue;
    focus = { code: a.journal_ref, title: mm.title ?? a.filename, fileName: a.filename, savedAt: mm.savedAt, source: mm.source ?? "pack" };
    break;
  }

  const diag: TurnContextDiag = {
    contract: TURN_CONTEXT_CONTRACT,
    turn_id: input.traceId,
    built_at: input.now.toISOString(),
    message_count: fit.kept.length,
    truncated: fit.truncated,
    job_count: jobs.length,
    jobs_complete: jobsComplete,
    ref_count: references.length,
    refs: references.map((r) => r.version_ref ?? r.journal_ref),
    source_checks: checks,
    token_estimate: estimateTokens(xml),
    build_ms: Date.now() - t0,
    policy_version: TURN_CONTEXT_POLICY_VERSION,
    route: null,
    valid: v.valid,
    ...(v.valid ? {} : { errors: v.errors.slice(0, 5) }),
    // [2026-10-24 05:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 (doc 55 §2) — codes and counts for the tc-adherence scorer
    doc_ref: scopeDocRef,
    ...(scopeRes ? { scope: scopeDiagOf(scopeRes) } : {}), // S134-C1 scope-resolver@1
    block_tokens: blockTokensOf(parts, estimateTokens(xml)), // [2026-10-24 11:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 B3
    ambiguous: allAttachments.some((x) => !!x.ambiguous),
    open_job_refs: jobs.map((j) => j.journal_ref ?? j.id).slice(0, 10),
    stale_count: jobs.filter((j) => j.live === false).length,
    expired_count: customer ? 0 : expiredAsks.length,
    pending_files: pendingFiles.length,
    ...(retrieved.length ? { retrieved_refs: retrieved.map((r) => r.ref).slice(0, 10) } : {}), // PHASE-0.135 C-21 — for the scorer's TCA-5 "seen" set (never in refs)
  };
  const result: TurnContextResult = { xml, diag, messages: fit.kept, attachments: allAttachments, jobs, jobsComplete, references, expiredAsks: customer ? [] : expiredAsks, pendingFiles };
  INTERNAL.set(result, { parts, kept: fit.kept, focus, budget: s.tokenBudget, preserve: s.preserveLatest });
  return result;
}

/** The document the person is talking about (newest file they sent, resolved, not ambiguous) — replaces 0.131's separate focusDocument call */
export function focusOfTurnContext(r: TurnContextResult | null | undefined): FocusDoc | null {
  return r ? (INTERNAL.get(r)?.focus ?? null) : null;
}

/**
 * The same TurnContext with its <Request> filled (job-request@1 of the turn) — the planner's requestXml (AC-4 kept: <yeu_cau> nested verbatim).
 * When the request already carries <ngu_canh_phien> (AC-5), <Session> says "in_request" instead of repeating it. Re-fitted to `maxChars`.
 */
export function turnContextWithRequest(r: TurnContextResult, requestXml: string, maxChars = 6000): string {
  const it = INTERNAL.get(r);
  if (!it) return requestXml;
  const inReq = requestXml.includes("<ngu_canh_phien>");
  const parts: RenderParts = { ...it.parts, request: nestedFragment(requestXml), ...(inReq && it.parts.session ? { session: { status: "in_request", fragment: null } } : {}) };
  const render = (kept: readonly TcMessage[], truncated: boolean): string => renderTurnContextXml({ ...parts, recent: { ...parts.recent, truncated, messages: kept } });
  const budget = Math.min(it.budget, Math.floor(maxChars / 4));
  return fitBudget(it.kept, { budget, preserveLatest: it.preserve, render, isPinned: (m) => !!m.current, shrink: (m) => ({ ...m, text: clipText(m.text, MESSAGE_TEXT_MIN).text }) }, it.parts.recent.truncated).xml;
}

/**
 * The compact form for the chat prompt (where 0.131 put the focus-doc line): the messages themselves are already in the prompt's history,
 * so only the open jobs and the references ride here (TC-10 inputs), ≤ maxChars. Data, never instructions (PC-3).
 */
export function compactTurnContextXml(r: TurnContextResult, maxChars = 1600): string {
  const it = INTERNAL.get(r);
  if (!it) return "";
  let jobs = it.parts.jobs;
  let refs = it.parts.references;
  const render = (): string => renderTurnContextXml({ ...it.parts, request: null, session: null, jobs, references: refs, recent: { ...it.parts.recent, messages: [] } }).replace(/<Request source_status="pending" \/>\n/, "");
  let x = render();
  while (x.length > maxChars && (refs.length > 4 || (jobs?.jobs.length ?? 0) > 3)) {
    if (refs.length > 4) refs = refs.slice(0, Math.max(4, refs.length - 4));
    if (jobs && jobs.jobs.length > 3) jobs = { ...jobs, has_more: true, jobs: jobs.jobs.slice(0, 3) };
    x = render();
  }
  return x;
}

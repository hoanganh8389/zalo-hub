/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 12:44 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B1/B6 — `record` (+ derive · void · file · mirror · purge · summarize · deliver): the same
// journal.record schema as today, the same idempotency keys (job:… / chat:<hash> — the caller owns them, so the site never makes a second row). S131-B6 (doc 20 §5):
// inside a background-job step (axis.quest) every entry MUST carry job{job_id, step_ref, role}; missing ⇒ query_invalid "thiếu job" BEFORE any byte goes to the site.
import type { SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { callJournal } from "./call.js";
import { hasJobLink } from "./link.js";
import { JOURNAL_TOOL, type BrainError, type BrainOpts, type DataResult, type RecordedEntry, type RecordResult } from "./types.js";

export type RecordArgs = { entries: readonly Record<string, unknown>[] };

/** entries the site echoed back ⇒ the compact receipt rows (created | exists) */
export function recordedEntriesOf(data: Record<string, unknown>): RecordedEntry[] {
  const list = Array.isArray(data.entries) ? (data.entries as { idempotency_key?: unknown; entry_id?: unknown; ref_code?: unknown; status?: unknown }[]) : [];
  return list.map((e) => ({ idempotency_key: String(e.idempotency_key ?? ""), entry_id: Number(e.entry_id ?? 0), ref_code: String(e.ref_code ?? ""), status: e.status === "exists" ? "exists" : "created" }));
}

const invalid = (message: string, hint: string, help: string): BrainError => ({ ok: false, code: "query_invalid", message, hint, help_code: help, door: "ready", answered: false, ms: 0 });

/** S131-B6 (pure): the check a background-job step's entries must pass before the site is called */
export function recordPrecheck(a: RecordArgs, o: Pick<BrainOpts, "axis">): BrainError | null {
  if (!Array.isArray(a.entries) || a.entries.length === 0) return invalid("Không có dòng nào để ghi.", "Gửi ít nhất một entry theo schema journal.record.", "journal_record");
  if (a.entries.length > 50) return invalid("Quá 50 dòng một lần ghi.", "Chia nhỏ các dòng rồi ghi lại.", "journal_record");
  for (const e of a.entries) {
    if (!e || typeof e !== "object") return invalid("Một dòng không phải object.", "Sửa entry theo schema journal.record.", "journal_record");
    if (typeof e.idempotency_key !== "string" || !e.idempotency_key) return invalid("Dòng thiếu idempotency_key.", "Gắn khoá job:… hoặc chat:<hash> cho từng dòng.", "journal_record");
  }
  if (o.axis?.quest) {
    const bad = a.entries.find((e) => !hasJobLink(e));
    if (bad) return invalid("Dòng ghi trong bước việc nền thiếu job{job_id, step_ref, role}.", "Gắn job qua brainApi.link(axis, …) rồi ghi lại (thiếu job).", "journal_record");
  }
  return null;
}

export async function record(scope: SiteToolScope, a: RecordArgs, o: BrainOpts = {}): Promise<RecordResult> {
  const pre = recordPrecheck(a, o);
  if (pre) return pre;
  const r = await callJournal(scope, "record", JOURNAL_TOOL.record, { entries: a.entries.map((e) => ({ ...e })) }, { ...o, readOnly: false });
  if (!r.ok) return r;
  return { ok: true, entries: recordedEntriesOf(r.data), data: r.data, ms: r.ms, raw: r.raw };
}

/** journal.derive — a product from source rows (two calls on the site side); `job_id` + `derived_from[]` are the link keys */
export const derive = (scope: SiteToolScope, args: Record<string, unknown>, o: BrainOpts = {}): Promise<DataResult> => callJournal(scope, "derive", JOURNAL_TOOL.derive, args, { ...o, readOnly: false });

/** journal.void — the row stays, out of the figures */
export const voidEntry = (scope: SiteToolScope, args: { ref_code: string; reason?: string }, o: BrainOpts = {}): Promise<DataResult> =>
  callJournal(scope, "void", JOURNAL_TOOL.void, { ref_code: args.ref_code, ...(args.reason ? { reason: args.reason } : {}) }, { ...o, readOnly: false, q: args.ref_code });

/** journal.file — re-file a row (kind / tags / date / contact) */
export const file = (scope: SiteToolScope, args: Record<string, unknown>, o: BrainOpts = {}): Promise<DataResult> => callJournal(scope, "file", JOURNAL_TOOL.file, args, { ...o, readOnly: false });

/** journal.mirror — tell the site how the Sheet mirror went (best effort by the callers) */
export const mirror = (scope: SiteToolScope, args: Record<string, unknown>, o: BrainOpts = {}): Promise<DataResult> => callJournal(scope, "mirror", JOURNAL_TOOL.mirror, args, { ...o, readOnly: false });

/** journal.purge — preview (no confirm_code) then the real purge; the owner's typed code is checked by the caller */
export const purge = (scope: SiteToolScope, args: Record<string, unknown>, o: BrainOpts = {}): Promise<DataResult> => callJournal(scope, "purge", JOURNAL_TOOL.purge, args, { ...o, readOnly: false });

/** journal.summarize — the site adds up (never the model) */
export const summarize = (scope: SiteToolScope, args: Record<string, unknown>, o: BrainOpts = {}): Promise<DataResult> => callJournal(scope, "summarize", JOURNAL_TOOL.summarize, args, { ...o, readOnly: true });

/** journal.deliver — record who received a file */
export const deliver = (scope: SiteToolScope, args: Record<string, unknown>, o: BrainOpts = {}): Promise<DataResult> => callJournal(scope, "deliver", JOURNAL_TOOL.deliver, args, { ...o, readOnly: false });

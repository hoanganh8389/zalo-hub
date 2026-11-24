/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 06:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 / S133-E2 / S133-E3 — new file: the five 0.133 doors of the site through the ONE `callJournal`
// (same door check, same error mapping, same trace line as find / get / record). Writes refuse a door that is not ready; reads try an unread door.
// The trace `fn` reuses the brain-api@1 names (writes = "record", reads = "get"); the `tool` field of the line names the real tool.
import type { SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { callJournal } from "./call.js";
import { JOURNAL_TOOL, type BrainError, type BrainOpts, type DataResult } from "./types.js";

/** `metaSet` args: exactly what journal.meta.set accepts (entry-meta@1 is clipped by the caller — see entry-meta.ts `clipEntryMeta`) */
export type MetaSetArgs = { ref?: string; entry_id?: number; meta: Record<string, unknown>; candidates?: readonly Record<string, unknown>[]; merge?: boolean; expected_rev?: number; source?: "cell_auto" | "cell_tool" };
export type EvidenceArgs = { evidence: Record<string, unknown>; job?: { job_id: string; step_ref?: string; actor?: Record<string, unknown> } };
export type VaultMaterializeArgs = {
  ref: string;
  body_md: string;
  ai_notes?: string;
  extraction?: { kind?: string; engine?: string; status?: "pending" | "completed" | "failed" | "skipped"; reviewed?: boolean; run_id?: string };
  sidecar?: Record<string, unknown>;
};

const REF_RE = /^[A-Za-z]{2}-\d{1,12}$/;
const ANY_REF_RE = /^([A-Za-z]{2}-\d{1,12}(@v\d{1,6})?|vault:\/\/[A-Za-z]{2}-\d{1,12}\/v\d{1,6}\/r\d{1,6})$/;
const bad = (message: string, hint: string, help: string): BrainError => ({ ok: false, code: "query_invalid", message, hint, help_code: help, door: "ready", answered: false, ms: 0 });

/** journal.meta.set args (pure): the target (ref wins over entry_id), meta as given, the optional knobs; null ⇒ no target */
export function metaSetArgs(a: MetaSetArgs): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  if (a.ref && REF_RE.test(a.ref.trim())) out.ref = a.ref.trim().toUpperCase();
  else if (a.entry_id && Number.isInteger(a.entry_id) && a.entry_id > 0) out.entry_id = a.entry_id;
  else return null;
  out.meta = { ...a.meta };
  if (a.candidates?.length) out.candidates = a.candidates.slice(0, 30).map((c) => ({ ...c }));
  if (a.merge === false) out.merge = false;
  if (a.expected_rev && a.expected_rev > 0) out.expected_rev = Math.trunc(a.expected_rev);
  out.source = a.source === "cell_tool" ? "cell_tool" : "cell_auto";
  return out;
}

export async function metaSet(scope: SiteToolScope, a: MetaSetArgs, o: BrainOpts = {}): Promise<DataResult> {
  const args = metaSetArgs(a);
  if (!args) return bad("Thiếu mã dòng sổ (ref) để ghi thông tin đọc được.", "Truyền ref dạng TL-47.", "journal_record");
  return callJournal(scope, "record", JOURNAL_TOOL.metaSet, args, { ...o, readOnly: false, q: String(args.ref ?? args.entry_id) });
}

export async function evidenceRecord(scope: SiteToolScope, a: EvidenceArgs, o: BrainOpts = {}): Promise<DataResult> {
  if (!a.evidence || typeof a.evidence !== "object") return bad("Thiếu phong bì bằng chứng.", "Dựng phong bì bằng evidence-normalize.ts rồi ghi lại.", "journal_record");
  const args: Record<string, unknown> = { evidence: { ...a.evidence } };
  if (a.job && /^job_[0-9A-Za-z]{10,40}$/.test(a.job.job_id)) args.job = { job_id: a.job.job_id, ...(a.job.step_ref ? { step_ref: a.job.step_ref.slice(0, 40) } : {}), ...(a.job.actor ? { actor: a.job.actor } : {}) };
  return callJournal(scope, "record", JOURNAL_TOOL.evidenceRecord, args, { ...o, readOnly: false, q: String(a.evidence.event_type ?? "") });
}

export async function vaultGet(scope: SiteToolScope, a: { ref: string; rev?: number; offset?: number; limit?: number }, o: BrainOpts = {}): Promise<DataResult> {
  const ref = a.ref.trim();
  if (!ANY_REF_RE.test(ref)) return bad("Mã bản đọc không hợp lệ.", 'Dùng "TL-47", "TL-47@v2" hoặc "vault://TL-47/v2/r1".', "journal_get");
  const args: Record<string, unknown> = { ref };
  if (a.rev !== undefined && a.rev >= 0) args.rev = Math.trunc(a.rev);
  if (a.offset && a.offset > 0) args.offset = Math.trunc(a.offset);
  if (a.limit) args.limit = Math.min(6000, Math.max(500, Math.trunc(a.limit)));
  return callJournal(scope, "get", JOURNAL_TOOL.vaultGet, args, { ...o, readOnly: true, q: ref });
}

/** vault.materialize args (pure): body ≤ 400 000 chars (site cap), notes ≤ 8 000; null ⇒ no ref or empty body (the site refuses an empty body) */
export function vaultMaterializeArgs(a: VaultMaterializeArgs): Record<string, unknown> | null {
  const ref = a.ref.trim();
  const body = String(a.body_md ?? "").slice(0, 400_000);
  if (!ANY_REF_RE.test(ref) || !body.trim()) return null;
  const out: Record<string, unknown> = { ref, body_md: body };
  if (a.ai_notes?.trim()) out.ai_notes = a.ai_notes.slice(0, 8000);
  if (a.extraction) {
    const e = a.extraction;
    out.extraction = {
      ...(e.kind ? { kind: e.kind.slice(0, 32) } : {}),
      ...(e.engine ? { engine: e.engine.slice(0, 32) } : {}),
      ...(e.status ? { status: e.status } : {}),
      ...(e.reviewed !== undefined ? { reviewed: e.reviewed } : {}),
      ...(e.run_id ? { run_id: e.run_id.slice(0, 64) } : {}),
    };
  }
  if (a.sidecar && typeof a.sidecar === "object") out.sidecar = { ...a.sidecar };
  return out;
}

export async function vaultMaterialize(scope: SiteToolScope, a: VaultMaterializeArgs, o: BrainOpts = {}): Promise<DataResult> {
  const args = vaultMaterializeArgs(a);
  if (!args) return bad("Bản đọc trống hoặc thiếu mã nguồn.", "Chỉ lưu bản đọc khi có chữ của chính nguồn.", "journal_record");
  return callJournal(scope, "record", JOURNAL_TOOL.vaultMaterialize, args, { ...o, readOnly: false, q: a.ref });
}

export async function vaultRevision(scope: SiteToolScope, a: { ref: string }, o: BrainOpts = {}): Promise<DataResult> {
  const ref = a.ref.trim();
  if (!ANY_REF_RE.test(ref)) return bad("Mã nguồn không hợp lệ.", 'Dùng "TL-47" hoặc "TL-47@v2".', "journal_get");
  return callJournal(scope, "get", JOURNAL_TOOL.vaultRevision, { ref }, { ...o, readOnly: true, q: ref });
}

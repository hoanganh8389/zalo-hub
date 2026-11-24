// @axis twin-agent-axis@1 surface channel
import { createHash } from "node:crypto";
import { FAMILIES, TEMPLATES } from "../sheets/book-templates.js";
import { journalDraftsOfRows, linkDraftsToJob, type JournalDraft } from "../sheets/journal-map.js";
import { vnDay } from "../sheets/sheet-ledger.js";
import { JOB_CONTRACT, type Evidence } from "./job-contracts.js";
import { emitJobEvent } from "./job-events.js";
import { bizcityJobResult } from "./ledger-job.js";
import { beginAttempt, claimLease, createJob, finishAttempt, getSteps, jobIdempotencyKey, moveJob, newJobId, nextSeq, setStep } from "./job-store.js";

/**
 * PHASE-0.117 S117-K2a (R-JOURNAL v1.4 R-JN-22/25, doc 67) — "thu khách A 3 triệu" ⇒ ONE journal row, now. No Google, no draft, no approval (the person's own book —
 * owner 2026-10-18, Q117-K2-1). Still a Job (the machine ledger keeps the steps; R-JN-19): skill `<book>.record`, ONE step `journal_row`, executor
 * `journal.entry.record`, evidence `journal_row` = the ref codes the site gave back (references only). Words are checked BEFORE the Job: an unsure amount
 * / date ⇒ the assistant asks again and nothing is written. The same words again ⇒ the same Job and the same codes, never a second row.
 */
// [2026-10-18 04:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2a

export const BOOK_RECORD_FAMILIES = ["cashbook", "debts", "progress", "checklist", "plan"] as const;
export type BookRecordFamily = (typeof BOOK_RECORD_FAMILIES)[number];
export const EXEC_JOURNAL_RECORD = "journal.entry.record";
const STEP = "journal_row";

export type JournalWriteResult =
  | { ok: true; entries: { idempotency_key: string; entry_id: number; ref_code: string; status: "created" | "exists" }[] }
  | { ok: false; code: string; message: string };

export type RecordOutcome =
  | { ok: true; job_id: string; ref_codes: string[]; titles: string[]; already: boolean; label: string }
  | { ok: false; code: "invalid_entries"; message: string; issues: string[] }
  | { ok: false; code: string; message: string; job_id?: string };

const sha = (v: unknown): string => "sha256:" + createHash("sha256").update(JSON.stringify(v)).digest("hex");

async function tell(tenantId: number, jobId: string, kind: "requested" | "completed", stepId?: string): Promise<void> {
  const seq = await nextSeq(tenantId, jobId);
  const result = kind === "completed" ? await bizcityJobResult(tenantId, jobId) : null;
  await emitJobEvent(tenantId, jobId, seq, kind, { ...(stepId ? { step_id: stepId } : {}), ...(result ? { result } : {}) });
}

export async function bizcityRecordBook(c: {
  tenantId: number;
  userRef: string;
  accountId: string;
  turnId: string;
  family: BookRecordFamily;
  entries: unknown[];
  sourceRef: string;
  write: (drafts: JournalDraft[]) => Promise<JournalWriteResult>;
  now?: Date;
}): Promise<RecordOutcome> {
  const fam = FAMILIES[c.family];
  const tpl = TEMPLATES[fam.newTemplate];
  const now = c.now ?? new Date();
  const ctx = { ownerUserRef: c.userRef, sourceRef: c.sourceRef, source: "chat", nowIso: now.toISOString(), today: vnDay(now) };
  // 1 — the words, checked by code BEFORE anything is created (an unsure amount is asked again, never guessed)
  const check = tpl.prepare(c.entries, ctx);
  if (!check.ok) return { ok: false, code: "invalid_entries", message: "Chưa ghi: còn chỗ chưa rõ — hỏi lại người dùng.", issues: check.issues.map((i) => `${i.path.join(".")}: ${i.message}`).slice(0, 8) };

  // 2 — the Job (the same words ⇒ the same Job: idempotent on the source)
  const skill = { id: `${fam.skill}.record`, version: 1, hash: "builtin" };
  let made: Awaited<ReturnType<typeof createJob>> | null = null;
  for (let n = 0; n < 6; n++) {
    // a Job that stopped (failed) lets the same words run again under a fresh key; the journal key stays the RECORD id, so a row that did land is never written twice
    const keyRef = n === 0 ? c.sourceRef : `${c.sourceRef}#r${n}`;
    const contract = {
      contract: JOB_CONTRACT,
      job_id: newJobId(),
      idempotency_key: jobIdempotencyKey(c.tenantId, c.userRef, skill.id, skill.version, keyRef),
      tenant_ref: `t_${c.tenantId}`,
      owner_user_ref: c.userRef,
      actor: { type: "user" as const, ref: c.userRef },
      origin: { surface: "zalo_1_1" as const, account_id: c.accountId, turn_id: c.turnId.slice(0, 120) },
      skill,
      inputs: { source_ref: c.sourceRef },
      execution_policy: { allowed_executors: [EXEC_JOURNAL_RECORD], approvals: [], deadline_s: 120 },
      acceptance: [{ step: STEP, need: "journal_row" }],
    };
    const m = await createJob(c.tenantId, contract, [{ step_id: STEP, executor_id: EXEC_JOURNAL_RECORD, side_effect: "write" }]);
    if (!m.ok) return { ok: false, code: m.code, message: m.message };
    if (m.created || !["failed", "cancelled", "blocked_permission", "retryable_failed"].includes(m.job.status)) {
      made = m;
      break;
    }
  }
  if (!made || !made.ok) return { ok: false, code: "too_many_retries", message: "Việc này đã thử nhiều lần mà chưa được." };
  const jobId = made.job.job_id;
  if (!made.created && made.job.status === "completed_verified") {
    const ev = (await getSteps(jobId)).flatMap((s) => JSON.parse(s.evidence_json || "[]") as Evidence[]).find((e) => e.kind === "journal_row");
    const codes = ev ? ev.ref.replace(/^journal:/, "").split(",").filter(Boolean) : [];
    return { ok: true, job_id: jobId, ref_codes: codes, titles: [], already: true, label: fam.label };
  }
  if (made.created) await tell(c.tenantId, jobId, "requested");
  await claimLease(c.tenantId, jobId, "cell");

  // 3 — the rows (job id stamped), then ONE journal row each
  const prep = tpl.prepare(c.entries, { ...ctx, jobId });
  // [2026-10-20 11:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 S126-J4 — every row carries its Job (job-link@1): the site links it under the JB- header (BS-5: a write ⇒ a Job)
  const drafts = linkDraftsToJob(prep.ok ? journalDraftsOfRows(prep.rows) : [], jobId, STEP);
  const att = await beginAttempt(jobId, STEP, 1);
  const res: JournalWriteResult = drafts.length ? await c.write(drafts).catch((err: unknown) => ({ ok: false as const, code: "transport_error", message: err instanceof Error ? err.message : String(err) })) : { ok: false, code: "nothing_to_record", message: "Không có dòng nào hợp lệ để ghi." };
  if (!res.ok || res.entries.length !== drafts.length) {
    const code = res.ok ? "journal_partial" : /^[a-z0-9_]{1,40}$/.test(res.code) ? res.code : "journal_failed";
    await finishAttempt(att.idempotency_key, { status: "failed", error_code: code });
    await setStep(jobId, STEP, "failed", [], { error_code: code });
    if (await moveJob(c.tenantId, jobId, "running")) await moveJob(c.tenantId, jobId, "failed", code);
    else await moveJob(c.tenantId, jobId, "failed", code);
    await tell(c.tenantId, jobId, "completed", STEP);
    return { ok: false, code, message: res.ok ? "Sổ chỉ ghi được một phần — thử lại (không ghi trùng)." : res.message, job_id: jobId };
  }
  const codes = res.entries.map((e) => e.ref_code).filter((x) => /^[A-Z]{2}-\d+$/.test(x));
  const evidence: Evidence = {
    id: "evi_1",
    kind: "journal_row",
    ref: `journal:${codes.join(",")}`.slice(0, 300),
    record_ids: drafts.map((d) => d.idempotency_key.replace(/^job:/, "")),
    hash: sha(drafts.map((d) => [d.idempotency_key, d.kind, d.card])),
    method: "provider_ack",
    verified_at: new Date().toISOString(),
  };
  await finishAttempt(att.idempotency_key, { status: "ok", result_ref: evidence.ref });
  const set = await setStep(jobId, STEP, "completed_verified", [evidence]);
  if (!set.ok) await setStep(jobId, STEP, "submitted_unverified", [], { error_code: "evidence_rejected" });
  if (await moveJob(c.tenantId, jobId, "running")) await moveJob(c.tenantId, jobId, set.ok ? "completed_verified" : "completed_partial", set.ok ? "" : "evidence_rejected");
  else await moveJob(c.tenantId, jobId, set.ok ? "completed_verified" : "completed_partial", set.ok ? "" : "evidence_rejected");
  await tell(c.tenantId, jobId, "completed", STEP);
  return { ok: true, job_id: jobId, ref_codes: codes, titles: drafts.map((d) => d.title), already: res.entries.every((e) => e.status === "exists"), label: fam.label };
}

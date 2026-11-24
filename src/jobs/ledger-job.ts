// @axis twin-agent-axis@1 surface channel
import { createHash } from "node:crypto";
import { getDb } from "../db/index.js";
import { bizcityGetComposioAction } from "../composio/composio-store.js";
import { bizcityActionView, bizcityComposioPropose, bizcitySheetBinding, type ActionView } from "../composio/composio-service.js";
import type { Who } from "../composio/composio-user-scope.js";
import { getCellBinding } from "../sheets/book-setup.js";
import { FAMILIES, TEMPLATES, familyFromInput } from "../sheets/book-templates.js";
import { isTemplateId } from "../sheets/book-templates.js";
import type { BookFamily } from "../sheets/template-ids.js";
import { evaluateJob } from "./job-acceptance.js";
import { JOB_CONTRACT, JOB_RESULT_CONTRACT, jobResultSchema, type Evidence, type JobResult } from "./job-contracts.js";
import { emitJobEvent } from "./job-events.js";
import { beginAttempt, claimLease, createJob, finishAttempt, getJob, getSteps, jobIdempotencyKey, moveJob, newJobId, nextSeq, setStep, stepViews, type JobRow } from "./job-store.js";

/**
 * PHASE-0.117 S117-J2 / S117-S7 — the cash-book Jobs (doc 65 chain A). Four roles in one flow:
 *   Sheets keeps the numbers · the cell orchestrates (this file) · the Job ledger proves (evidence = range + record ids + hash) · notebook later.
 *
 *   start   create the Job BEFORE any network call (R-JOB-1), then ONE draft for approval:
 *           · the person HAS a book  → skill `ledger.record`: step write_row (sheets.values.append)
 *           · the person has NONE    → skill `ledger.setup`: step create_sheet (+ write_row when there are first entries) — ONE approval covers
 *                                      "create my book in Drive, write the header, bind it, write the first rows" (doc 65 §9)
 *           the same words again ⇒ the same Job, never a second draft; a Job that stopped (failed / cancelled / blocked) lets the person try again
 *   settle  on the decision (hooked into bizcityComposioDecide): evidence from the read-backs; unproven writes = submitted_unverified ⇒ completed_partial
 *   result  job-result@1 (references + hash only) for the site / the chat answer
 */
// [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J2 / S117-S7
// [2026-10-17 03:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W1 — every book family runs the same two skills: `<skill>.record` / `<skill>.setup` (ledger = cash book, debts = công nợ)

export const LEDGER_SKILL = { id: "ledger.record", version: 1, hash: "builtin" } as const;
export const SETUP_SKILL = { id: "ledger.setup", version: 1, hash: "builtin" } as const;
/** the skill a book family's Job runs under */
export const skillOf = (family: BookFamily, setup: boolean) => ({ id: `${FAMILIES[family].skill}.${setup ? "setup" : "record"}`, version: 1, hash: "builtin" }) as const;
const WRITE = "write_row";
const CREATE = "create_sheet";
const EXEC_APPEND = "sheets.values.append";
const EXEC_CREATE = "sheets.spreadsheet.create";
/** a Job in one of these states let the person run the same words again (nothing is half-done that needs reconciling) */
const RETRIABLE = new Set(["failed", "cancelled", "blocked_permission", "retryable_failed"]);

export type StartOutcome =
  | { ok: true; job_id: string; status: string; action: ActionView | null; reused: boolean; setup: boolean; book: BookFamily }
  | { ok: false; job_id: string | null; status: number; code: string; message: string; hint: string };

const hasEntries = (input: Record<string, unknown>): boolean => Array.isArray(input.entries) && input.entries.length > 0;

/** owner's words this turn = the source; the same words from the same person always map to the same record ids */
export async function bizcityStartLedgerJob(tenantId: number, who: Who, input: Record<string, unknown>, origin: { surface: "zalo_1_1" | "web_editor" | "chat"; account_id?: string; turn_id?: string }, requestedBy: string): Promise<StartOutcome> {
  if (who.userRef === "") return { ok: false, job_id: null, status: 400, code: "user_ref_required", message: "Chưa biết bạn là ai nên chưa ghi sổ được.", hint: "" };
  const sourceRef = typeof input.source_ref === "string" && input.source_ref !== "" ? input.source_ref : `chat:${createHash("sha256").update(JSON.stringify(input.entries ?? [])).digest("hex").slice(0, 16)}`;
  const book = familyFromInput(input);
  if (book === null) return { ok: false, job_id: null, status: 400, code: "invalid_param", message: "book phải là cashbook (sổ thu chi), debts (công nợ), progress (tiến độ), checklist (việc cần làm) hoặc plan (kế hoạch).", hint: "" };
  const setup = (await bizcitySheetBinding(tenantId, who, book)) === null;
  const skill = skillOf(book, setup);
  const withRows = hasEntries(input);
  const plan = setup
    ? [{ step_id: CREATE, executor_id: EXEC_CREATE, side_effect: "draft" }, ...(withRows ? [{ step_id: WRITE, executor_id: EXEC_APPEND, side_effect: "draft" }] : [])]
    : [{ step_id: WRITE, executor_id: EXEC_APPEND, side_effect: "draft" }];
  const acceptance = setup ? [{ step: CREATE, need: "sheet_created" }, ...(withRows ? [{ step: WRITE, need: "sheet_row_readback" }] : [])] : [{ step: WRITE, need: "sheet_row_readback" }];
  const first = plan[0]!.step_id;

  let job: JobRow | null = null;
  for (let n = 0; n < 6 && !job; n++) {
    // the Job key moves on a retry; the RECORD ids keep the original source, so a row that did land is still found and never written twice
    const keyRef = n === 0 ? sourceRef : `${sourceRef}#r${n}`;
    const contract = {
      contract: JOB_CONTRACT,
      job_id: newJobId(),
      idempotency_key: jobIdempotencyKey(tenantId, who.userRef, skill.id, skill.version, keyRef),
      tenant_ref: `t_${tenantId}`,
      owner_user_ref: who.userRef,
      actor: { type: "user" as const, ref: who.userRef },
      origin: { surface: origin.surface, account_id: origin.account_id ?? "", turn_id: (origin.turn_id ?? "").slice(0, 120) },
      skill: { ...skill },
      inputs: { source_ref: sourceRef },
      execution_policy: { allowed_executors: plan.map((p) => p.executor_id), approvals: [first], deadline_s: 900 },
      acceptance,
    };
    const made = await createJob(tenantId, contract, plan);
    if (!made.ok) return { ok: false, job_id: null, status: 400, code: made.code, message: made.message, hint: "" };
    if (made.created) {
      job = made.job;
      break;
    }
    if (!RETRIABLE.has(made.job.status)) {
      // the same words again while the Job is waiting / done: never a second Job and never a second draft — answer with the existing one
      const att = await getDb().get<{ provider_request_ref: string }>("SELECT provider_request_ref FROM assistant_job_attempts WHERE job_id = ? ORDER BY attempt_no DESC LIMIT 1", [made.job.job_id]);
      const a = att?.provider_request_ref ? await bizcityGetComposioAction(tenantId, att.provider_request_ref) : null;
      return { ok: true, job_id: made.job.job_id, status: made.job.status, action: a ? bizcityActionView(a) : null, reused: true, setup, book };
    }
  }
  if (!job) return { ok: false, job_id: null, status: 429, code: "too_many_retries", message: "Việc này đã thử nhiều lần mà chưa được.", hint: "Kiểm tra kết nối Google Sheets rồi nhờ trợ lý làm lại sau." };

  const jobId = job.job_id;
  await tell(tenantId, jobId, "requested");
  await claimLease(tenantId, jobId, "cell");
  const att = await beginAttempt(jobId, first, 1);
  const draft = setup
    ? await bizcityComposioPropose(tenantId, "sheets.create_book", { book, entries: input.entries ?? [], source_ref: sourceRef, ...(typeof input.title === "string" ? { title: input.title } : {}) }, requestedBy, "", "", who)
    : await bizcityComposioPropose(tenantId, "sheets.append", { ...input, book, source_ref: sourceRef }, requestedBy, "", "", who);
  if (!draft.ok) {
    const blocked = ["no_sheet_binding", "not_connected", "connection_unassigned", "user_ref_required", "needs_choice"].includes(draft.code);
    await finishAttempt(att.idempotency_key, { status: "failed", error_code: draft.code });
    for (const p of plan) await setStep(jobId, p.step_id, p.step_id === first ? (blocked ? "blocked_permission" : "failed") : "skipped", [], { error_code: draft.code });
    await moveJob(tenantId, jobId, blocked ? "blocked_permission" : "failed", draft.code);
    await tell(tenantId, jobId, blocked ? "progressed" : "completed", first);
    return { ok: false, job_id: jobId, status: draft.status, code: draft.code, message: draft.message, hint: draft.hint };
  }
  await getDb().run("UPDATE assistant_job_attempts SET provider_request_ref = ? WHERE idempotency_key = ?", [draft.data.id, att.idempotency_key]);
  for (const p of plan) await setStep(jobId, p.step_id, "waiting_approval");
  await moveJob(tenantId, jobId, "waiting_approval");
  await tell(tenantId, jobId, "approval_requested", first, draft.data.id);
  return { ok: true, job_id: jobId, status: "waiting_approval", action: draft.data, reused: false, setup, book };
}

// [2026-10-17 03:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-C1 — editing checklist rows in place is a Job too (skill checklist.update, ONE step, ONE approval)
const UPDATE_SKILL = { id: "checklist.update", version: 1, hash: "builtin" } as const;
const UPDATE = "update_row";
const EXEC_UPDATE = "sheets.checklist.revise";

export async function bizcityStartUpdateJob(tenantId: number, who: Who, input: Record<string, unknown>, origin: { surface: "zalo_1_1" | "web_editor" | "chat"; account_id?: string; turn_id?: string }, requestedBy: string): Promise<StartOutcome> {
  if (who.userRef === "") return { ok: false, job_id: null, status: 400, code: "user_ref_required", message: "Chưa biết bạn là ai nên chưa sửa sổ được.", hint: "" };
  if ((await bizcitySheetBinding(tenantId, who, "checklist")) === null) return { ok: false, job_id: null, status: 424, code: "no_sheet_binding", message: "Bạn chưa có sổ việc cần làm để sửa.", hint: "Nhờ trợ lý thêm một việc trước (máy sẽ tạo sổ việc giúp)." };
  const sourceRef = typeof input.source_ref === "string" && input.source_ref !== "" ? input.source_ref : `chat:${createHash("sha256").update(JSON.stringify(input.items ?? [])).digest("hex").slice(0, 16)}`;
  const plan = [{ step_id: UPDATE, executor_id: EXEC_UPDATE, side_effect: "draft" }];
  let job: JobRow | null = null;
  for (let n = 0; n < 6 && !job; n++) {
    const keyRef = n === 0 ? sourceRef : `${sourceRef}#r${n}`;
    const contract = {
      contract: JOB_CONTRACT,
      job_id: newJobId(),
      idempotency_key: jobIdempotencyKey(tenantId, who.userRef, UPDATE_SKILL.id, UPDATE_SKILL.version, keyRef),
      tenant_ref: `t_${tenantId}`,
      owner_user_ref: who.userRef,
      actor: { type: "user" as const, ref: who.userRef },
      origin: { surface: origin.surface, account_id: origin.account_id ?? "", turn_id: (origin.turn_id ?? "").slice(0, 120) },
      skill: { ...UPDATE_SKILL },
      inputs: { source_ref: sourceRef },
      execution_policy: { allowed_executors: [EXEC_UPDATE], approvals: [UPDATE], deadline_s: 900 },
      acceptance: [{ step: UPDATE, need: "sheet_row_readback" }],
    };
    const made = await createJob(tenantId, contract, plan);
    if (!made.ok) return { ok: false, job_id: null, status: 400, code: made.code, message: made.message, hint: "" };
    if (made.created) { job = made.job; break; }
    if (!RETRIABLE.has(made.job.status)) {
      const att = await getDb().get<{ provider_request_ref: string }>("SELECT provider_request_ref FROM assistant_job_attempts WHERE job_id = ? ORDER BY attempt_no DESC LIMIT 1", [made.job.job_id]);
      const a = att?.provider_request_ref ? await bizcityGetComposioAction(tenantId, att.provider_request_ref) : null;
      return { ok: true, job_id: made.job.job_id, status: made.job.status, action: a ? bizcityActionView(a) : null, reused: true, setup: false, book: "checklist" };
    }
  }
  if (!job) return { ok: false, job_id: null, status: 429, code: "too_many_retries", message: "Việc này đã thử nhiều lần mà chưa được.", hint: "Kiểm tra kết nối Google Sheets rồi nhờ trợ lý làm lại sau." };
  const jobId = job.job_id;
  await tell(tenantId, jobId, "requested");
  await claimLease(tenantId, jobId, "cell");
  const att = await beginAttempt(jobId, UPDATE, 1);
  const draft = await bizcityComposioPropose(tenantId, "sheets.update_items", { ...input, source_ref: sourceRef }, requestedBy, "", "", who);
  if (!draft.ok) {
    const blocked = ["no_sheet_binding", "not_connected", "connection_unassigned", "user_ref_required", "needs_choice"].includes(draft.code);
    await finishAttempt(att.idempotency_key, { status: "failed", error_code: draft.code });
    await setStep(jobId, UPDATE, blocked ? "blocked_permission" : "failed", [], { error_code: draft.code });
    await moveJob(tenantId, jobId, blocked ? "blocked_permission" : "failed", draft.code);
    await tell(tenantId, jobId, blocked ? "progressed" : "completed", UPDATE);
    return { ok: false, job_id: jobId, status: draft.status, code: draft.code, message: draft.message, hint: draft.hint };
  }
  await getDb().run("UPDATE assistant_job_attempts SET provider_request_ref = ? WHERE idempotency_key = ?", [draft.data.id, att.idempotency_key]);
  await setStep(jobId, UPDATE, "waiting_approval");
  await moveJob(tenantId, jobId, "waiting_approval");
  await tell(tenantId, jobId, "approval_requested", UPDATE, draft.data.id);
  return { ok: true, job_id: jobId, status: "waiting_approval", action: draft.data, reused: false, setup: false, book: "checklist" };
}

/** [2026-10-17 02:23 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J3 — one seq per state change; the final one carries the full job-result@1 (never content) */
// [2026-10-18 06:16 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2h: approval_requested carries the draft id (act_…) — the Job page approves / rejects it through the existing door
async function tell(tenantId: number, jobId: string, kind: "requested" | "approval_requested" | "progressed" | "completed", stepId?: string, draftId?: string): Promise<void> {
  const seq = await nextSeq(tenantId, jobId);
  const result = kind === "completed" ? await bizcityJobResult(tenantId, jobId) : null;
  await emitJobEvent(tenantId, jobId, seq, kind, { ...(stepId ? { step_id: stepId } : {}), ...(result ? { result } : {}), ...(draftId ? { draft_id: draftId } : {}) });
}

const sha = (v: unknown) => "sha256:" + createHash("sha256").update(JSON.stringify(v)).digest("hex");

type ActionRow = NonNullable<Awaited<ReturnType<typeof bizcityGetComposioAction>>>;

/** evidence of the rows written by a ledger action (record mode, or the rows of a setup) */
function rowsEvidence(a: ActionRow, fullId: string): Evidence {
  if (a.kind === "sheets.update_items") {
    const items = Array.isArray((a.args as { items?: unknown }).items) ? ((a.args as { items: { record_id?: string; expected_version?: number; changes?: unknown }[] }).items) : [];
    const already = a.resultRef === "already_recorded";
    const target = (fullId || String((a.args as { spreadsheet_id?: string }).spreadsheet_id ?? "")).slice(0, 12);
    return { id: "evi_1", kind: "sheet_row_readback", ref: already ? `sheet:${target}…!source` : `sheet:${target}…!${a.resultRef}`.slice(0, 300), record_ids: items.map((u) => String(u.record_id ?? "")).filter(Boolean), hash: sha(items), method: already ? "provider_lookup" : "read_back", verified_at: new Date().toISOString() };
  }
  const rows = Array.isArray((a.args as { values?: unknown }).values) ? ((a.args as { values: string[][] }).values) : [];
  const ids = rows.map((r) => String(r[0] ?? "")).filter(Boolean);
  const already = a.resultRef === "already_recorded";
  const target = (fullId || String((a.args as { spreadsheet_id?: string }).spreadsheet_id ?? "")).slice(0, 12);
  return { id: "evi_1", kind: "sheet_row_readback", ref: already ? `sheet:${target}…!source` : `sheet:${target}…!${a.resultRef}`.slice(0, 300), record_ids: ids, hash: sha(rows.map((r) => [r[0], r[1], r[2], r[3]])), method: already ? "provider_lookup" : "read_back", verified_at: new Date().toISOString() };
}

/** called after every decision on a draft: if a Job owns this draft, settle its steps and the Job */
export async function bizcityJobOnActionSettled(tenantId: number, actionId: string): Promise<void> {
  const att = await getDb().get<{ idempotency_key: string; job_id: string; step_id: string }>("SELECT idempotency_key, job_id, step_id FROM assistant_job_attempts WHERE provider_request_ref = ?", [actionId]);
  if (!att) return;
  const job = await getJob(tenantId, att.job_id);
  if (!job || job.status !== "waiting_approval") return;
  const a = await bizcityGetComposioAction(tenantId, actionId);
  if (!a || a.status === "pending" || a.status === "sending") return;
  const approvedBy = a.decidedByRef ?? "";
  const stepIds = (await getSteps(att.job_id)).map((s) => s.step_id);
  const setup = a.kind === "sheets.create_book";

  if (setup) {
    const tpl = String((a.args as { template?: string }).template ?? "cashbook_v2");
    const template = isTemplateId(tpl) ? tpl : "cashbook_v2";
    const book = await getCellBinding(tenantId, a.ownerUserRef, template);
    const hasRows = stepIds.includes(WRITE);
    if (a.status === "sent" && book && book.state === "ready") {
      await finishAttempt(att.idempotency_key, { status: "ok", result_ref: a.resultRef });
      const made: Evidence = { id: "evi_1", kind: "sheet_created", ref: `sheet:${book.spreadsheet_id}!${book.tab}`.slice(0, 300), hash: sha([...TEMPLATES[template].columns]), method: "read_back", verified_at: new Date().toISOString() };
      await setStep(att.job_id, CREATE, "completed_verified", [made], { approved_by: approvedBy });
      if (hasRows) {
        const ev = rowsEvidence(a, book.spreadsheet_id);
        const set = await setStep(att.job_id, WRITE, "completed_verified", [ev], { approved_by: approvedBy });
        if (!set.ok) await setStep(att.job_id, WRITE, "submitted_unverified", [], { error_code: "evidence_rejected" });
      }
    } else if (a.status === "failed" || a.status === "sent") {
      await finishAttempt(att.idempotency_key, { status: a.errorCode === "read_back_mismatch" ? "unknown" : "failed", error_code: a.errorCode });
      if (book && book.state === "ready") {
        // the book exists and its header is proven; only the first rows are in doubt (never retried blindly)
        const made: Evidence = { id: "evi_1", kind: "sheet_created", ref: `sheet:${book.spreadsheet_id}!${book.tab}`.slice(0, 300), hash: sha([...TEMPLATES[template].columns]), method: "read_back", verified_at: new Date().toISOString() };
        await setStep(att.job_id, CREATE, "completed_verified", [made], { approved_by: approvedBy });
        if (hasRows) await setStep(att.job_id, WRITE, a.errorCode === "read_back_mismatch" ? "submitted_unverified" : "failed", [], { error_code: a.errorCode });
      } else {
        // header not proven: the file id is saved, so trying again REUSES the file — a safe retry, not a blind one
        await setStep(att.job_id, CREATE, a.errorCode === "read_back_mismatch" ? "retryable_failed" : "failed", [], { error_code: a.errorCode });
        if (hasRows) await setStep(att.job_id, WRITE, "skipped", [], { error_code: a.errorCode });
      }
    } else {
      await finishAttempt(att.idempotency_key, { status: "failed", error_code: a.status });
      for (const id of stepIds) await setStep(att.job_id, id, "skipped", [], { error_code: a.status });
      await moveJob(tenantId, att.job_id, "cancelled", a.status);
      await tell(tenantId, att.job_id, "completed", att.step_id);
      return;
    }
  } else if (a.status === "sent") {
    await finishAttempt(att.idempotency_key, { status: "ok", result_ref: a.resultRef === "already_recorded" ? "already_recorded" : a.resultRef });
    const set = await setStep(att.job_id, att.step_id, "completed_verified", [rowsEvidence(a, "")], { approved_by: approvedBy });
    if (!set.ok) await setStep(att.job_id, att.step_id, "submitted_unverified", [], { error_code: "evidence_rejected" });
  } else if (a.status === "failed") {
    // read-back mismatch = the write may have landed: never a blind retry (R-JOB-4); proof missing ⇒ partial
    const maybeWritten = a.errorCode === "read_back_mismatch";
    await finishAttempt(att.idempotency_key, { status: maybeWritten ? "unknown" : "failed", error_code: a.errorCode });
    await setStep(att.job_id, att.step_id, maybeWritten ? "submitted_unverified" : "failed", [], { error_code: a.errorCode });
  } else {
    // rejected / expired: the owner said no, or nobody answered in time
    await finishAttempt(att.idempotency_key, { status: "failed", error_code: a.status });
    await setStep(att.job_id, att.step_id, "skipped", [], { error_code: a.status });
    await moveJob(tenantId, att.job_id, "cancelled", a.status);
    await tell(tenantId, att.job_id, "completed", att.step_id);
    return;
  }
  const contract = JSON.parse((await getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE job_id = ?", [att.job_id]))?.contract_json ?? "{}") as { acceptance?: { step: string; need: string }[] };
  const verdict = evaluateJob(contract.acceptance ?? [], await stepViews(att.job_id));
  const why = a.status === "failed" ? a.errorCode || (verdict.unmet[0]?.why ?? "") : verdict.unmet[0]?.why ?? "";
  if (await moveJob(tenantId, att.job_id, "running")) await moveJob(tenantId, att.job_id, verdict.status, why);
  await tell(tenantId, att.job_id, "completed", att.step_id);
}

/** job-result@1 of a Job (references + hash only), or null */
export async function bizcityJobResult(tenantId: number, jobId: string): Promise<JobResult | null> {
  const row = await getDb().get<{ job_id: string; status: string; skill_id: string; skill_version: number; created_at: string; finished_at: string | null }>("SELECT job_id, status, skill_id, skill_version, created_at, finished_at FROM assistant_jobs WHERE tenant_id = ? AND job_id = ?", [tenantId, jobId]);
  if (!row) return null;
  const steps = await getSteps(jobId);
  const evidence: Evidence[] = [];
  const out: JobResult = {
    contract: JOB_RESULT_CONTRACT,
    job_id: row.job_id,
    status: row.status as JobResult["status"],
    skill: { id: row.skill_id, version: row.skill_version },
    steps: steps.map((s) => {
      const ev = JSON.parse(s.evidence_json || "[]") as Evidence[];
      const ids = ev.map((e, i) => { const id = `evi_${s.step_id}_${i + 1}`; evidence.push({ ...e, id }); return id; });
      return { step_id: s.step_id, executor: s.executor_id, status: s.status, attempts: s.attempts, evidence: ids, ...(/^[0-9a-f]{64}$/.test(s.approved_by) ? { approved_by: s.approved_by } : {}) };
    }),
    evidence,
    artifacts: [],
    ledger: { rows: 0, llm_rows: 0 }, // job_id on token_ledger comes with S117-J1 part 2
    outcome: null, // points label for the cash book is the owner's call (S117-R4)
    started_at: row.created_at,
    completed_at: row.finished_at,
  };
  const p = jobResultSchema.safeParse(out);
  return p.success ? p.data : null;
}

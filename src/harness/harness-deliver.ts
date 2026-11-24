/**
 * Bizcity Central Brain - bàn giao kết quả harness về chat 1-1 của chủ số (PHASE-0.101 S101-B4, doc 20 §6 R4/R5, harness-job@1 §3.2).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * Việc `deliver: "zalo"` (chỉ do tool `request_harness` đặt — lượt chủ thật) khi xong được gửi về đúng UID chủ tài khoản, như
 * `deep-analysis/result` nhưng kết quả đã nằm sẵn ở `harness_jobs` của cell (không có vòng Hub→site). Mọi khẳng định kèm bằng
 * chứng; đề xuất (`proposal[]`) KHÔNG tự chạy — nói để chủ bấm. Idempotent theo `job_id` (outbound store): runner chỉ gọi một lần
 * nhưng phòng gọi lại. Không PII vào log. Không bao giờ ném ra ngoài (lỗi gửi chỉ ghi log).
 */
// [2026-10-11 11:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B4 — new file (bàn giao kết quả nghiên cứu sâu về chat chủ).

import { createHash } from "node:crypto";
import { ThreadType } from "zca-js";
import { getAccount } from "../config/account-store.js";
import { appendMessage } from "../conversation/history-store.js";
import { deliverProactively } from "../scheduler/proactive-send-queue.js";
import { createLogger } from "../shared/logger.js";
import { wpRuntime } from "../wp-surface/runtime.js";
import { claimOutbound, completeOutbound, failOutbound } from "../wp-surface/outbound-idempotency-store.js";
import { dinhDangNeuBat } from "../zalo/prepare-outgoing-text.js";
import { sendScheduledReplyInParts } from "../zalo/send-reply-in-parts.js";
import { getHarnessJob, harnessLogFields, listHarnessEvents, listRunningZaloHarnessJobs, type HarnessEvent, type HarnessJob } from "./harness-job-store.js";
// [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P11 — nhịp tim (≤ 2 tin) khi nghiên cứu sâu chạy lâu + "Log các bước:" ở tin kết quả (cùng hàm render T5)
import { bizcityJobStepLog } from "../scheduler/job-result-delivery.js";
import { progressLabel } from "../zalo/turn-progress.js";
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B6 — table@1 ⇒ CELL dựng Excel và gửi kèm (harness không tạo file, D102-4)
import { sheetSchema, type Sheet } from "../documents/document-content-schema.js";
import { checkSpreadsheetLimits, safeFileName } from "../documents/document-limits.js";
import { renderXlsx } from "../documents/render-xlsx.js";
import { withDocumentSemaphore } from "../documents/document-semaphore.js";
import { withNamedTempFile } from "../shared/temp-file-store.js";
import { guiFileKemCaption } from "../agent/tools/send-attachment-with-caption.js";

const log = createLogger("harness-deliver");
const MAX_TEXT = 6_000;
const KIND_LABEL: Record<string, string> = { "analysis@1": "Phân tích", "equivalence@1": "Mã/sản phẩm tương đương", "draft@1": "Bản nháp", "table@1": "Bảng tổng hợp" };

type Envelope = {
  result?: unknown;
  evidence?: { uri?: string; quote?: string }[];
  proposal?: { kind?: string; ref?: string; why?: string }[];
  candidate_skill?: { name?: string; description?: string } | null;
};

/** Chữ gửi chủ (thuần). Tóm tắt theo `kind` + tối đa 3 nguồn + lời mời duyệt đề xuất/skill; không có bằng chứng ⇒ gắn "chưa kiểm chứng". */
export function harnessDeliverText(job: HarnessJob): string {
  const e = (job.result ?? {}) as Envelope;
  const head = KIND_LABEL[job.kind] ?? "Kết quả nghiên cứu sâu";
  if (job.status === "refused") {
    return `${head}: mình chưa thực hiện được vì yêu cầu nằm ngoài phạm vi nghiên cứu sâu. ${String((e.result as { reason?: string })?.reason ?? "").trim()}`.trim();
  }
  if (job.status === "failed" || job.status === "capped" || !e.result) {
    const why = job.status === "capped" ? "đã chạm giới hạn thời gian/bước cho một lần nghiên cứu" : "chưa hoàn thành được";
    return `${head}: mình ${why}. Bạn có thể nhờ lại với câu hỏi gọn hơn nhé.`;
  }
  const parts: string[] = [];
  const r = e.result as Record<string, unknown>;
  if (job.kind === "analysis@1") {
    parts.push(`${head}:\n${String(r.summary ?? "").trim()}`);
    const causes = Array.isArray(r.causes) ? (r.causes as { cause?: string; confidence?: number }[]) : [];
    if (causes.length) parts.push("Nguyên nhân:\n" + causes.slice(0, 5).map((c) => `- ${c.cause}${typeof c.confidence === "number" ? ` (tin cậy ${Math.round(c.confidence * 100)}%)` : ""}`).join("\n"));
    const recs = Array.isArray(r.recommendations) ? (r.recommendations as { action?: string }[]) : [];
    if (recs.length) parts.push("Đề xuất:\n" + recs.slice(0, 5).map((x) => `- ${x.action}`).join("\n"));
  } else if (job.kind === "equivalence@1") {
    parts.push(`${head} cho "${String(r.query_item ?? "")}":`);
    const cands = Array.isArray(r.candidates) ? (r.candidates as { sku?: string; name?: string; confidence?: number }[]) : [];
    if (cands.length) parts.push(cands.slice(0, 5).map((x) => `- ${x.sku} ${x.name ?? ""}${typeof x.confidence === "number" ? ` (khớp ${Math.round(x.confidence * 100)}%)` : ""}`).join("\n"));
    if (r.handling) parts.push(`Cách xử lý: ${String(r.handling)}`);
  } else if (job.kind === "table@1") {
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B6 — chữ ngắn; bảng đi bằng file Excel cell dựng
    const rows = Array.isArray(r.rows) ? r.rows.length : 0;
    parts.push(`${head}: ${String(r.title ?? "")}`.trim());
    if (r.summary) parts.push(String(r.summary).trim());
    parts.push(rows > 0 ? `(${rows} dòng — gửi kèm file Excel.)` : "(Không tìm thấy dòng nào phù hợp.)");
  } else {
    parts.push(`${head}: ${String(r.title ?? "")}`.trim());
    if (r.body_md) parts.push(String(r.body_md));
  }
  const ev = (e.evidence ?? []).filter((x) => x?.uri).slice(0, 3);
  if (ev.length) parts.push("Nguồn:\n" + ev.map((x) => `- ${x.uri}`).join("\n"));
  else parts.push("(Chưa kiểm chứng đầy đủ — mình chưa thu được bằng chứng rõ ràng.)");
  // [2026-10-11 11:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-H2: một phần nguồn không dùng được ⇒ kết quả vẫn đến tay chủ nhưng nói rõ mức tin cậy
  if (job.status === "partial" && ev.length > 0) parts.push("(Một phần nguồn không dùng được nên kết quả chưa kiểm chứng đầy đủ.)");
  const props = (e.proposal ?? []).filter((p) => p?.ref || p?.why);
  if (props.length) parts.push(`Có ${props.length} đề xuất cần bạn duyệt trước khi mình thực hiện — nhắn "duyệt" nếu đồng ý.`);
  if (e.candidate_skill?.name) parts.push(`Mình học được một kỹ năng mới ("${e.candidate_skill.name}"). Duyệt để lần sau trả lời nhanh hơn?`);
  const text = parts.join("\n\n");
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

// ── PHASE-0.99 S99-P11 ────────────────────────────────────────────────────────────────────────────────────────────

/** Heartbeat marks (seconds since the job started): one message each, at most 2 */
export const HARNESS_HEARTBEAT_AT_S = [90, 300] as const;

/** The steps a person cares about: tool / web calls (llm_step, notes, caps are internal) */
export function harnessVisibleSteps(events: readonly HarnessEvent[]): HarnessEvent[] {
  return events.filter((e) => e.kind === "mcp_call" || e.kind === "web_fetch" || e.kind === "web_search");
}

/** "Log các bước:" of a harness job — same renderer as R-AF-13 T5 (`bizcityJobStepLog`), at most 6 lines. Pure. */
export function harnessStepLog(events: readonly HarnessEvent[]): string {
  const steps = harnessVisibleSteps(events)
    .slice(0, 6)
    .map((e, i) => ({
      step: i + 1,
      label: e.kind === "web_fetch" ? "Đọc trang web" : e.kind === "web_search" ? "Tìm trên web" : progressLabel(e.tool),
      block: e.tool,
      status: e.status === "ok" ? ("done" as const) : e.status === "denied" ? ("skipped" as const) : ("failed" as const),
      ms: e.durationMs,
      ...(e.status === "denied" ? { code: "block_cap_denied" } : {}),
    }));
  return bizcityJobStepLog({ progress: { steps } } as unknown as Parameters<typeof bizcityJobStepLog>[0]);
}

/** Heartbeat text (pure): what is running, for how long, how many steps are done */
export function harnessHeartbeatText(job: HarnessJob, elapsedS: number, doneSteps: number): string {
  const head = KIND_LABEL[job.kind] ?? "Nghiên cứu sâu";
  const mins = Math.max(1, Math.round(elapsedS / 60));
  return `Mình vẫn đang làm «${head}» — đã chạy khoảng ${mins} phút, xong ${doneSteps} bước. Có kết quả mình gửi ngay vào đây.`;
}

/** Which heartbeat is due (1-based), 0 = none yet. Pure. */
export function harnessHeartbeatDue(elapsedS: number): number {
  return HARNESS_HEARTBEAT_AT_S.filter((s) => elapsedS >= s).length;
}

/**
 * One scheduler tick: every running `deliver: "zalo"` job that crossed a mark gets ONE message for the LATEST mark
 * (claim key `hb:<job>:<n>` ⇒ never twice, even after a restart; an earlier missed mark is not replayed). Never throws.
 */
export async function harnessHeartbeatTick(now = Date.now()): Promise<number> {
  let sentCount = 0;
  try {
    for (const job of await listRunningZaloHarnessJobs()) {
      const t0 = Date.parse(job.startedAt ?? job.createdAt);
      if (!Number.isFinite(t0)) continue;
      const elapsedS = Math.floor((now - t0) / 1000);
      const n = harnessHeartbeatDue(elapsedS);
      if (n === 0) continue;
      const acc = await getAccount(job.accountId);
      const ownerUid = (acc?.ownerUserId ?? "").trim();
      const api = acc && ownerUid ? wpRuntime().getRunningAccountApi(acc.id) : null;
      if (!acc || !ownerUid || !api) continue;
      const claim = await claimOutbound(job.tenantId, acc.id, `hb:${job.jobId}:${n}`, createHash("sha256").update(`hb${n}`).digest("hex"));
      if (claim.status !== "claimed") continue;
      const done = harnessVisibleSteps(await listHarnessEvents(job.jobId)).filter((e) => e.status === "ok").length;
      const threadKey = `${acc.id}:${ownerUid}`;
      try {
        const s = await deliverProactively(threadKey, () =>
          sendScheduledReplyInParts({ api, threadKey, threadId: ownerUid, threadType: ThreadType.User }, harnessHeartbeatText(job, elapsedS, done), []),
        );
        if (s.deliveredText) {
          await completeOutbound(claim.id, { ok: true, job_id: job.jobId, heartbeat: n });
          sentCount++;
        } else await failOutbound(claim.id);
      } catch (err) {
        await failOutbound(claim.id);
        log.warn({ ...harnessLogFields(job), err: String((err as Error)?.message ?? err).slice(0, 120) }, "nhịp tim harness gửi lỗi");
      }
    }
  } catch (err) {
    log.warn({ err: String((err as Error)?.message ?? err).slice(0, 120) }, "nhịp tim harness lỗi");
  }
  return sentCount;
}

/**
 * [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B6 — bảng `table@1` của việc ⇒ sheet Excel (THUẦN). Không có / rỗng / vượt trần Excel chung ⇒ null (chỉ gửi chữ).
 */
export function harnessTableSheets(job: Pick<HarnessJob, "kind" | "status" | "result">): Sheet[] | null {
  if (job.kind !== "table@1" || !["done", "partial"].includes(job.status)) return null;
  const r = ((job.result ?? {}) as { result?: { title?: string; columns?: unknown[]; rows?: unknown[][] } }).result;
  if (!r || !Array.isArray(r.columns) || !Array.isArray(r.rows) || r.rows.length === 0) return null;
  const headers = r.columns.map((c) => String(c ?? "").slice(0, 60)).filter((c) => c.length > 0);
  const rows = r.rows.map((row) => headers.map((_h, i) => { const v = row[i]; return typeof v === "number" ? v : v == null ? "" : String(v); }));
  const parsed = sheetSchema.safeParse({ name: "Kết quả", title: String(r.title ?? "Bảng tổng hợp").slice(0, 200), headers, rows });
  if (!parsed.success) return null;
  const sheets = [parsed.data];
  return checkSpreadsheetLimits(sheets).ok ? sheets : null;
}

/** Gửi kết quả của MỘT việc về chat chủ. Chỉ cho việc `deliver: "zalo"` đã kết thúc. An toàn khi gọi lại (idempotent theo job_id). */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B5 — `notice` = câu báo cầu dao (số vừa vào tạm dừng 24 h) gửi kèm kết quả
export async function deliverHarnessResult(jobId: string, notice = ""): Promise<void> {
  try {
    const job = await getHarnessJob(jobId);
    if (!job || (job.deliver !== "zalo" && job.deliver !== "web")) return;
    if (!["done", "partial", "failed", "refused", "capped"].includes(job.status)) return;
    const acc = await getAccount(job.accountId);
    const ownerUid = (acc?.ownerUserId ?? "").trim();
    if (!acc || !ownerUid) {
      log.warn({ ...harnessLogFields(job) }, "không có UID chủ để bàn giao kết quả harness");
      return;
    }
    // [2026-10-12 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B7: started from Cell Chat ⇒ the result is written into the shared thread (what Cell Chat's history shows), nothing is sent on Zalo.
    // Same claim key as the Zalo path, so a re-run never writes it twice. An Excel table is not carried to the browser in v1 (said in the text).
    if (job.deliver === "web") {
      const claimWeb = await claimOutbound(job.tenantId, acc.id, `harness-result:${jobId}`, createHash("sha256").update(job.status + (job.finishedAt ?? "")).digest("hex"));
      if (claimWeb.status !== "claimed") return;
      try {
        const stepLogWeb = await listHarnessEvents(job.jobId).then(harnessStepLog).catch(() => "");
        const withFile = harnessTableSheets(job) ? "\n\n(Bảng kết quả có dạng file Excel — nhắn \"gửi file Excel\" để trợ lý tạo và gửi.)" : "";
        const body = `${harnessDeliverText(job)}${stepLogWeb}${withFile}${notice ? `\n\n${notice}` : ""}`;
        await appendMessage(acc.id, ownerUid, { role: "assistant", content: body, origin: "cell_chat" });
        await completeOutbound(claimWeb.id, { ok: true, job_id: jobId, via: "cell_chat" });
      } catch (err) {
        await failOutbound(claimWeb.id);
        log.warn({ ...harnessLogFields(job), err: String((err as Error)?.message ?? err).slice(0, 120) }, "ghi kết quả harness vào thread Cell Chat lỗi");
      }
      return;
    }
    const api = wpRuntime().getRunningAccountApi(acc.id);
    if (!api) {
      log.warn({ ...harnessLogFields(job) }, "số chưa đăng nhập Zalo - không gửi được kết quả harness");
      return;
    }
    const claim = await claimOutbound(job.tenantId, acc.id, `harness-result:${jobId}`, createHash("sha256").update(job.status + (job.finishedAt ?? "")).digest("hex"));
    if (claim.status !== "claimed") return; // đã gửi (replayed) hoặc đang gửi (in_progress) hoặc đổi nội dung (conflict)
    const threadKey = `${acc.id}:${ownerUid}`;
    try {
      // PHASE-0.99 S99-P11 — the result carries the step log (same words as R-AF-13 T5)
      const stepLog = await listHarnessEvents(job.jobId).then(harnessStepLog).catch(() => "");
      const sent = await deliverProactively(threadKey, async () => {
        const { text, styles } = dinhDangNeuBat(notice ? `${harnessDeliverText(job)}${stepLog}

${notice}` : `${harnessDeliverText(job)}${stepLog}`);
        const s = await sendScheduledReplyInParts({ api, threadKey, threadId: ownerUid, threadType: ThreadType.User }, text, styles);
        if (s.deliveredText) await appendMessage(acc.id, ownerUid, { role: "assistant", content: s.deliveredText }).catch(() => {});
        return s;
      });
      // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B6 — bảng ⇒ file Excel gửi SAU chữ; lỗi dựng/gửi file không làm hỏng việc đã gửi chữ
      const sheets = sent.deliveredText ? harnessTableSheets(job) : null;
      if (sheets) {
        try {
          const data = await withDocumentSemaphore(() => renderXlsx(sheets));
          const fileName = safeFileName(String(sheets[0]!.title ?? "bang-tong-hop"), "xlsx");
          await withNamedTempFile(fileName, data, (p) => guiFileKemCaption(api, threadKey, ownerUid, ThreadType.User, p, undefined));
          await appendMessage(acc.id, ownerUid, { role: "assistant", content: `[Đã gửi file ${fileName}]` }).catch(() => {});
        } catch (err) {
          log.warn({ ...harnessLogFields(job), err: String((err as Error)?.message ?? err).slice(0, 120) }, "gửi file Excel của harness lỗi");
        }
      }
      if (sent.deliveredText) await completeOutbound(claim.id, { ok: true, job_id: jobId, parts: sent.sentParts, file: !!sheets });
      else await failOutbound(claim.id);
    } catch (err) {
      await failOutbound(claim.id);
      log.warn({ ...harnessLogFields(job), err: String((err as Error)?.message ?? err).slice(0, 120) }, "gửi kết quả harness lỗi");
    }
  } catch (err) {
    log.warn({ job: jobId, err: String((err as Error)?.message ?? err).slice(0, 120) }, "bàn giao kết quả harness lỗi");
  }
}

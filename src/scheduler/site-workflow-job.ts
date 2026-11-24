/**
 * Bizcity Central Brain - dòng neo workflow của site trên đồng hồ cell (PHASE-0.95 D95-21, doc 80).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-09 09:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W2/W3 — file mới.
//
// Một workflow có giờ của Automation (graph trả lời qua cell) gửi lên MỘT dòng neo (`job_upsert` + workflow_id). Tới giờ cell chạy
// đúng lượt chủ của thư `job_due` (bizcityRunJobDueOwnerTurn: tool đọc, không hẹn việc mới, publish_scenario đúng một lần) thay cho
// lượt cô lập của lịch tạo qua chat. Phần gửi/trần/chốt sổ giữ nguyên của run-scheduled-job (blockedByGuard, sendAndConclude, conclude).
import { ThreadType, type API } from "zca-js";
import type { ChannelJobDueInbound } from "../agent/channel-turn.js";
import type { OnAnomaly } from "./on-anomaly.js";
import { isAgentRole, resolveTurnRole } from "../agent/turn-role.js";
import type { AccountConfig } from "../config/account-store.js";
import { getDb, nowIso } from "../db/index.js";
import { createLogger } from "../shared/logger.js";
import { lamSachTheoCauHinh } from "../zalo/prepare-outgoing-text.js";
import type { ReplyTarget } from "../zalo/send-reply-in-parts.js";
import { bizcitySendJobResultMessage, type JobResultRecipient } from "./job-result-delivery.js";
import { bizcityJobDueFailureText, bizcityRunJobDueOwnerTurn, type JobDueTurnOutcome } from "./job-due-turn.js";
import { conclude } from "./scheduled-job-conclude.js";
import { withLateLabel } from "./scheduled-job-prompt.js";
import { blockedByGuard, sendAndConclude } from "./scheduled-job-send.js";
import type { ScheduledJob } from "./scheduled-job-store.js";
import { isSilentResponse } from "./silent-sentinel.js";
import { scheduleAnomalyCheck } from "../harness/anomaly-watch.js";

const log = createLogger("site-workflow-job");

/** Gắn/gỡ dấu workflow cho một job origin=site (sau create/update của site-job-intake). Không phát sự kiện mirror: cột này site đã biết. */
export async function bizcitySetSiteJobWorkflow(id: string, workflowId: number | null, publishScenario: string | null, onAnomaly: OnAnomaly | null = null): Promise<void> {
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B4 — + on_anomaly (JSON ≤ 400 byte; luôn ghi kể cả null: kịch bản bỏ điều kiện thì cell cũng thôi kiểm)
  const oa = workflowId && onAnomaly ? JSON.stringify(onAnomaly).slice(0, 400) : null;
  await getDb().run("UPDATE scheduled_jobs SET workflow_id = ?, publish_scenario = ?, on_anomaly = ?, updated_at = ? WHERE id = ? AND origin = 'site'", [
    workflowId && workflowId > 0 ? workflowId : null,
    workflowId && publishScenario ? publishScenario : null,
    oa,
    nowIso(),
    id,
  ]);
}

// [2026-10-09 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W14 — sống ở job-publish-scenario.ts (module nhẹ, không vòng import); giữ lối cũ
export { bizcityIsWorkflowAnchorJob, bizcitySetJobPublishScenario } from "./job-publish-scenario.js";

/** Mã lần chạy cell gửi kèm lượt (log, agent_turns.meta.job, run_scenario) - không trùng run_id của Run_Ledger site */
export function bizcityWorkflowRunId(job: Pick<ScheduledJob, "id">, runId: number): string {
  return `cj.${job.id}.${runId}`;
}

/** Thư job_due tổng hợp từ dòng neo (THUẦN): chỉ phần `job` được lượt dùng; phong bì để kiểu khớp, không qua route */
export function bizcityWorkflowJobDueLetter(job: ScheduledJob, tenantId: number, runId: number): ChannelJobDueInbound {
  return {
    contract: "channel-inbound@1.3.0",
    kind: "job_due",
    tenant: { key_id: Math.max(1, tenantId) },
    contact: { platform: "scheduler", channel_ref: job.channelRef || job.accountId, platform_uid: "" },
    channel: { platform: "scheduler", channel_ref: job.channelRef || job.accountId },
    job: {
      event_type: "automation_workflow",
      status: "due",
      run_id: bizcityWorkflowRunId(job, runId),
      event_id: Math.max(1, job.siteEventId ?? 1),
      instruction: job.payload,
      origin_surface: "cell_clock",
      ...(job.publishScenario ? { publish_scenario: job.publishScenario } : {}),
      ...(job.workflowId ? { workflow_id: job.workflowId } : {}),
      ...(job.skillName ? { skill: job.skillName } : {}), // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7
    },
  } as ChannelJobDueInbound;
}

/** Người nhận của dòng neo = chủ/nhân sự của thread 1-1 job đang giữ (site-job-intake đã giải lúc nhận thư) */
export function bizcityWorkflowRecipient(job: ScheduledJob, account: AccountConfig): JobResultRecipient | null {
  const r = resolveTurnRole({
    account: { ownerUserId: account.ownerUserId, ownerAgent: account.ownerAgent ?? null },
    latest: { senderId: job.threadId, isGroup: job.threadType === ThreadType.Group, isSelf: false },
  });
  if (!r.turn || !isAgentRole(r.role)) return null;
  return { account, uid: job.threadId, role: r.role as JobResultRecipient["role"] };
}

export type WorkflowJobDeps = {
  runTurn?: (i: { letter: ChannelJobDueInbound; who: JobResultRecipient; api: API }) => Promise<JobDueTurnOutcome>;
  sendFailure?: (target: ReplyTarget, text: string) => Promise<unknown>;
};

export type WorkflowJobOptions = { late: boolean; scheduledFor: string; now: Date };

/**
 * Chạy một dòng neo workflow tới giờ. Never throws ra vòng tick: lỗi của lượt ⇒ một tin "Việc theo lịch chưa làm được: …" cho chủ
 * + run `error` (mirror ⇒ site thấy `failed`). Lượt đã chạy thì không chạy lại trong cùng run (kịch bản đăng tối đa một lần).
 */
export async function bizcityRunWorkflowJob(
  job: ScheduledJob,
  account: AccountConfig,
  api: API,
  target: ReplyTarget,
  runId: number,
  timeZone: string,
  options: WorkflowJobOptions,
  deps: WorkflowJobDeps = {},
): Promise<void> {
  const who = bizcityWorkflowRecipient(job, account);
  if (!who) {
    await conclude(job, runId, { status: "error", detail: "Người nhận không còn là chủ/nhân sự của số này - chưa chạy workflow." });
    return;
  }
  const letter = bizcityWorkflowJobDueLetter(job, account.tenantId ?? 0, runId);
  const trace = { jobId: job.id, workflowId: job.workflowId, siteEventId: job.siteEventId, run_id: letter.job.run_id };
  const outcome = await (deps.runTurn ?? ((i) => bizcityRunJobDueOwnerTurn(i)))({ letter, who, api }).catch(
    (err: unknown): JobDueTurnOutcome => ({ ok: false, reason: err instanceof Error ? err.message : "lỗi không rõ" }),
  );

  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B4 — kịch bản khai on_anomaly ⇒ cell tự so chỉ số (không model) và có thể mở 1 việc harness; chạy nền
  if (outcome.ok) scheduleAnomalyCheck(job, account, who, timeZone, options.now);

  if (!outcome.ok) {
    const text = bizcityJobDueFailureText(outcome.reason);
    await (deps.sendFailure ?? bizcitySendJobResultMessage)(target, text).catch(() => {});
    log.warn({ ...trace, reason: outcome.reason }, "Workflow theo lịch chưa làm được");
    await conclude(job, runId, { status: "error", detail: outcome.reason.slice(0, 300) });
    return;
  }

  const text = outcome.text.trim();
  if (!text || isSilentResponse(text)) {
    await conclude(job, runId, { status: "silent", detail: text ? "Agent trả [SILENT]." : "Agent không trả nội dung." });
    return;
  }
  const sach = lamSachTheoCauHinh(text);
  if (sach.chan) {
    log.error({ ...trace, dauText: text.slice(0, 200) }, "Chặn câu trả lời rò system prompt (workflow theo lịch)");
    await conclude(job, runId, { status: "error", detail: "Câu trả lời rò system prompt - đã chặn." });
    return;
  }
  if (!sach.text.trim()) {
    await conclude(job, runId, { status: "silent", detail: "Không còn nội dung sau khi làm sạch." });
    return;
  }
  if (await blockedByGuard(job, target, runId, timeZone, options.scheduledFor, options.now)) return;
  const finalText = options.late ? withLateLabel(sach.text, options.scheduledFor, timeZone) : sach.text;
  log.info(trace, "Workflow theo lịch đã chạy - giao kết quả");
  await sendAndConclude(job, target, runId, timeZone, finalText, options.scheduledFor, options.now);
}

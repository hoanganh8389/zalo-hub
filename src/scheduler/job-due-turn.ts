/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — cell nhận `job_due`: MỘT lượt nội bộ của chủ qua runAgentTurn, kết quả vào chat 1-1 đã có
import { ThreadType, type API } from "zca-js";
import { runAgentTurn, type AgentTurnParams } from "../agent/agent-loop.js";
import type { StepTrace } from "../agent/agent-step-trace.js";
import { saveTurnTrace } from "../agent/agent-trace-store.js";
import type { ChannelJobDueInbound } from "../agent/channel-turn.js";
import { zaloChannelPort } from "../agent/channel-port.js";
import { contactOut, personIdOfRole } from "../agent/contact-ref.js";
import type { TurnAxis } from "../agent/turn-axis.js";
import { zaloTraceId } from "../agent/turn-complete.js";
import { isAgentRole, resolveTurnRole } from "../agent/turn-role.js";
import { evaluate } from "../brain-core/entitlement/store.js";
import { saveTurnMeta, type TurnMeta } from "../brain-core/trace/turn-meta.js";
import { recordSideCallUsage } from "../brain-core/usage/record.js";
import { partialUsageOfSteps } from "../brain-core/usage/read-usage.js"; // [2026-10-13 06:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30/B34
import { listAccountsOfTenant, type AccountConfig } from "../config/account-store.js";
import { env } from "../config/env.js";
import { botTimeZone, getTuningForAccount } from "../config/runtime-tuning-settings.js";
import { appendMessage } from "../conversation/history-store.js";
import { markThreadTurn } from "../conversation/thread-store.js";
import { finishAgentTurn, openAgentTurn } from "../conversation/usage-store.js";
import { createLogger } from "../shared/logger.js";
import { todayKey } from "../shared/zone-time.js";
import { acquireTurnSlot, assertCircuitClosed } from "../tenant/tenant-quota.js";
import { getRunningAccountApi } from "../zalo/account-manager.js";
import { lamSachTheoCauHinh } from "../zalo/prepare-outgoing-text.js";
import type { ReplyResult, ReplyTarget } from "../zalo/send-reply-in-parts.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import { bizcityConsultGaps, bizcityConsultGapsBrief, bizcityIsCustomerReportInstruction } from "../conversation/consult-gaps.js";
import { bizcityCatalogGroups, bizcityGroupLabel } from "../conversation/consult-groups.js";
import {
  BizCityJobResultRefusal,
  bizcityIsWebHomeOwner,
  bizcityResolveJobResultRecipient,
  bizcitySendJobResultMessage,
  bizcitySkipCodeOf,
  type JobResultRecipient,
} from "./job-result-delivery.js";
import { recordJobDoneActivity } from "../brain-core/activity/record-activity.js";
import { refundProactiveSlot as refundCounterSlot, tryReserveProactiveSlot } from "./proactive-send-counter-store.js";
import { checkAccountAndThreadReady, recordProactiveSend, refundProactiveSlot, reserveProactiveSlot, type GuardResult, type PreflightResult } from "./proactive-send-guard.js";

const log = createLogger("job-due");

/**
 * Thư `job_due` (channel-inbound@1.1, fixture cid/channel-inbound.job-due.json, doc 70 §7 bước 4). Route đã kiểm khoá cấm,
 * hình dạng, tenant, kênh `scheduler`, client instance và giành khoá idem; hàm này chạy ĐÚNG MỘT LẦN mỗi thư mới:
 *   1. Người nhận như job_result: `contact.platform_uid` (user_hash) ⇒ chủ/nhân sự của một số Zalo của tenant. Chỉ là chủ web
 *      home ⇒ `no_zalo_chat`; không ai ⇒ 409 `principal_unknown` (BizCityJobResultRefusal, khoá idem được nhả).
 *   2. Account chạy + thread 1-1 ĐÃ CÓ + bot bật ⇒ không thì skip (`account_stopped` / `bot_disabled` / `no_thread` / `not_ready`).
 *   3. Trần job_due/ngày/TENANT (`JOB_DUE_PER_DAY`, đếm trên web home) ⇒ `due_cap_reached`; trần tin chủ động của thread ⇒ `cap_reached`.
 *      Cả hai giành NGUYÊN TỬ trước khi tốn token; chưa chạy lượt thì hoàn.
 *   4. MỘT lượt chủ qua `runAgentTurn` (persona Guru của số, vai chủ/nhân sự của người nhận, `axis.jobDue` ép luật tool).
 *   5. Câu cuối (hoặc "Việc theo lịch chưa làm được: …") vào chat 1-1; `run_id`/`event_id` vào log + `agent_turns.meta.job`.
 * Lượt đã chạy thì KHÔNG ném nữa (site gửi lại ⇒ chạy lại ⇒ có thể đăng hai lần): gửi hỏng ⇒ `delivered:false`, `send_failed`.
 */

export type JobDueDelivery = { delivered: boolean; skip_reason?: string; turn_ok?: boolean };

/** Thread tổng hợp đếm trần job_due của tenant trong `proactive_send_counters` (không trùng UID Zalo: UID chỉ có chữ số) */
export const BIZCITY_JOB_DUE_CAP_THREAD = "#job_due";

const MAX_TEXT = 3_000;

/** Đầu câu người dùng của lượt: đánh dấu rõ đây là việc theo lịch (không phải người vừa nhắn) */
export const BIZCITY_JOB_DUE_LABEL = "[Việc theo lịch]";

/** Câu người nhận thấy khi lượt không làm được (THUẦN) */
export function bizcityJobDueFailureText(reason: string): string {
  const r = reason.trim().replace(/\s+/g, " ").slice(0, 200);
  return `Việc theo lịch chưa làm được: ${r || "lỗi không rõ"}. Bạn xem lại bước «Nhờ AI» trên Lịch của trang quản trị nhé.`;
}

/** Tin người dùng tổng hợp của lượt (THUẦN): nhãn + luật của lượt + chỉ dẫn đã lưu trên Lịch */
// [2026-10-09 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G6 — `extra` = khối dữ kiện thêm của cell (vd khoảng trống tư vấn cho báo cáo khách)
export function bizcityJobDueUserText(job: ChannelJobDueInbound["job"], extra = ""): string {
  const rules = [
    "Đây là việc chủ đã đặt lịch trước, tới giờ thì làm ngay - không có ai đang ngồi chờ để trả lời câu hỏi, đừng hỏi lại.",
    "Không hẹn thêm việc/nhắc mới. Câu trả lời cuối của bạn được gửi thẳng vào chat này - viết kết quả hoàn chỉnh.",
    job.publish_scenario
      ? `Khi nội dung đã xong, gọi automation_run_scenario ĐÚNG MỘT LẦN với scenario "${job.publish_scenario}" để đăng (chủ đã uỷ quyền khi đặt lịch, không cần xác nhận), rồi báo kết quả.`
      : "Việc này không đăng qua kịch bản tự động nào.",
  ];
  const tail = extra.trim() ? `\n\n${extra.trim()}` : "";
  return `${BIZCITY_JOB_DUE_LABEL} ${job.instruction.trim()}\n\n(${rules.join(" ")})${tail}`;
}

/**
 * [2026-10-09 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G6 — báo cáo khách buổi sáng kèm khoảng trống tư vấn 7 ngày của tenant.
 * Không phải báo cáo khách / không có khoảng trống / lỗi đọc ⇒ "" (lượt chạy như cũ).
 */
export async function bizcityJobDueConsultGapsExtra(letter: ChannelJobDueInbound, tenantId: number, accountId: string): Promise<string> {
  if (tenantId <= 0 || !bizcityIsCustomerReportInstruction(letter.job.instruction)) return "";
  try {
    const [gaps, groups] = await Promise.all([bizcityConsultGaps(tenantId), bizcityCatalogGroups(tenantId, accountId).catch(() => [])]);
    return bizcityConsultGapsBrief(gaps, (g) => bizcityGroupLabel(groups, g));
  } catch {
    return "";
  }
}

export type JobDueTurnInput = { letter: ChannelJobDueInbound; who: JobResultRecipient; api: API };
export type JobDueTurnOutcome = { ok: true; text: string } | { ok: false; reason: string };

/** Phụ thuộc tiêm được (test): mặc định là module thật */
export type JobDueDeps = {
  now?: Date;
  timeZone?: string;
  listAccountsOfTenant?: (tenantId: number) => Promise<AccountConfig[]>;
  getApi?: (accountId: string) => API | undefined;
  checkReady?: (accountId: string, threadId: string) => Promise<PreflightResult>;
  /** trần job_due/ngày của tenant (mặc định tuning JOB_DUE_PER_DAY của web home) */
  dueCapOf?: (homeId: string) => number;
  reserveDue?: (homeId: string, day: string, max: number) => Promise<boolean>;
  refundDue?: (homeId: string, day: string) => Promise<void>;
  reserveSlot?: (accountId: string, threadId: string, tz: string, now: Date) => Promise<GuardResult>;
  refundSlot?: (accountId: string, threadId: string, tz: string, now: Date) => Promise<void>;
  /** [2026-10-09 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G6 — khối khoảng trống tư vấn cho báo cáo khách (test thay được) */
  consultGapsExtra?: (letter: ChannelJobDueInbound, tenantId: number, accountId: string) => Promise<string>;
  recordSend?: (accountId: string, threadId: string, tz: string, count: number, now: Date) => Promise<void>;
  send?: (target: ReplyTarget, text: string) => Promise<ReplyResult>;
  /** [2026-10-16 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S112-B11 — hàng activity/job_done (test thay được) */
  recordJobDone?: typeof recordJobDoneActivity;
  /** lượt chủ; mặc định `bizcityRunJobDueOwnerTurn` (runAgentTurn thật) */
  runTurn?: (i: JobDueTurnInput) => Promise<JobDueTurnOutcome>;
  /** seam của lượt mặc định (test: model giả / runAgentTurn giả) */
  run?: typeof runAgentTurn;
  resolveModel?: AgentTurnParams["resolveModel"];
};

/** [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — trục của lượt job_due (THUẦN): vai của người nhận như thể họ vừa nhắn 1-1 */
export function bizcityJobDueAxisOf(letter: ChannelJobDueInbound, who: JobResultRecipient, traceId: string): TurnAxis | null {
  const acc = who.account;
  const vai = resolveTurnRole({ account: { ownerUserId: acc.ownerUserId, ownerAgent: acc.ownerAgent }, latest: { senderId: who.uid, isGroup: false, isSelf: false } });
  if (!vai.turn || !isAgentRole(vai.role)) return null;
  const tenantId = acc.tenantId ?? 0;
  const personId = personIdOfRole(acc.ownerAgent, vai.role, vai.userHash);
  return {
    surface: "zalo_personal",
    role: vai.role,
    modes: [...vai.modes],
    blocks: [...vai.blocks],
    userHash: vai.userHash,
    traceId,
    tenantId,
    accountId: acc.id,
    // không có tệp nào tới; "ghi nhớ" theo công tắc của chính người đó như lượt chủ thường
    capture: { files: false, remember: vai.capture.remember },
    anchorMsgId: `jd:${letter.job.run_id}`,
    packsRead: [],
    captured: 0,
    rememberCalls: 0,
    contact: contactOut(tenantId, "zalo", acc.id, who.uid, personId),
    ...(personId ? { personId } : {}),
    jobDue: { publishScenario: letter.job.publish_scenario ?? null, scenarioRuns: 0, runId: letter.job.run_id, eventId: letter.job.event_id, ...(letter.job.workflow_id ? { workflowId: letter.job.workflow_id } : {}), ...(letter.job.skill ? { skill: letter.job.skill } : {}) }, // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7 // [2026-10-10 12:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W13 — + workflowId
  };
}

function bizcityJobDueMessage(letter: ChannelJobDueInbound, who: JobResultRecipient, extra = ""): ParsedMessage {
  return {
    accountId: who.account.id,
    threadId: who.uid,
    threadType: ThreadType.User,
    isGroup: false,
    senderId: who.uid,
    senderName: "Lịch",
    text: bizcityJobDueUserText(letter.job, extra),
    images: [],
    // không có tin thật: msgId rỗng như lượt lịch của cell (add_reaction cũng vắng ở lượt job_due)
    msgId: "",
    cliMsgId: "",
    isSelf: false,
    mentionsMe: false,
    rawData: {},
  };
}

/**
 * [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — lượt chủ mặc định: CÙNG `runAgentTurn` của mọi bề mặt (không não thứ hai).
 * Không cô lập (isolated:false) để có tool chủ/MCP/notebook; lịch sử adapter = rỗng (việc theo lịch tự đủ nghĩa, không neo vào chat cũ).
 * Never throws.
 */
export async function bizcityRunJobDueOwnerTurn(i: JobDueTurnInput, deps: Pick<JobDueDeps, "run" | "resolveModel" | "consultGapsExtra"> = {}): Promise<JobDueTurnOutcome> {
  const { letter, who, api } = i;
  const acc = who.account;
  const tenantId = acc.tenantId ?? 0;
  const trace: StepTrace[] = [];
  let turnId = 0;
  let release: (() => void) | undefined;
  const meta: TurnMeta = {};
  let axis: TurnAxis | null = null;
  const stepSink: { providerMetadata?: unknown; usage?: unknown }[] = []; // [2026-10-13 06:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30/B34 (G1)
  let startedAtMs = Date.now();
  try {
    release = await acquireTurnSlot(tenantId);
    assertCircuitClosed(tenantId);
    if (tenantId > 0) {
      const quyen = await evaluate(tenantId);
      if (!quyen.ok) return { ok: false, reason: "gói AI của cửa hàng chưa cho phép" };
    }
    turnId = await openAgentTurn(acc.id, who.uid, "schedule");
    axis = bizcityJobDueAxisOf(letter, who, zaloTraceId(env.CELL_ID, turnId));
    if (!axis) return { ok: false, reason: "người nhận không còn là chủ/nhân sự của số này" };
    const t0 = Date.now();
    startedAtMs = t0;
    const result = await (deps.run ?? runAgentTurn)({
      port: zaloChannelPort(api),
      account: acc,
      batch: [bizcityJobDueMessage(letter, who, await (deps.consultGapsExtra ?? bizcityJobDueConsultGapsExtra)(letter, tenantId, acc.id))],
      history: [],
      trace,
      turnId,
      purpose: "scheduled",
      axis,
      meta,
      stepSink,
      ...(deps.resolveModel ? { resolveModel: deps.resolveModel } : {}),
    });
    await finishAgentTurn(turnId, result.usage).catch(() => {});
    await markThreadTurn(acc.id, who.uid, { status: "ok", role: axis.role }).catch(() => {});
    if (tenantId >= 0) { // [2026-10-13 06:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30/B34 (G4)
      await recordSideCallUsage({
        tenantId,
        accountId: acc.id,
        purpose: "scheduled",
        turnId,
        model: result.usage.model ?? "",
        usage: { cost_usd: result.usage.costUsd ?? null, prompt_tokens: result.usage.inputTokens, completion_tokens: result.usage.outputTokens, cached_tokens: result.usage.cachedTokens ?? 0, reasoning_tokens: result.usage.reasoningTokens ?? 0 },
        startedAt: t0,
      }).catch(() => {});
    }
    const text = result.text.trim();
    if (!text) return { ok: false, reason: "AI không trả nội dung" };
    return { ok: true, text };
  } catch (err) {
    if (turnId > 0) {
      await finishAgentTurn(turnId, { inputTokens: 0, outputTokens: 0, totalTokens: 0, steps: trace.length }).catch(() => {});
      await markThreadTurn(acc.id, who.uid, { status: "error", ...(axis ? { role: axis.role } : {}) }).catch(() => {});
      if (stepSink.length > 0) await recordSideCallUsage({ tenantId, accountId: acc.id, purpose: "scheduled", turnId, model: "", usage: partialUsageOfSteps(stepSink), startedAt: startedAtMs, isError: true, errorCode: "turn_failed" }).catch(() => {}); // [2026-10-13 06:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30/B34 (G1)
    }
    log.warn({ run_id: letter.job.run_id, event_id: letter.job.event_id, err: err instanceof Error ? err.message : String(err) }, "Lượt job_due lỗi");
    return { ok: false, reason: "AI đang trục trặc, chưa chạy xong" };
  } finally {
    release?.();
    if (turnId > 0) {
      if (trace.length > 0) await saveTurnTrace(turnId, trace).catch(() => {});
      const jd = axis?.jobDue;
      Object.assign(meta, {
        axis: "twin-agent-axis@1",
        surface: "zalo_personal",
        ...(axis ? { role: axis.role, modes: axis.modes, blocks: axis.blocks, trace_id: axis.traceId, ...(axis.mcpCalls?.length ? { mcp_calls: axis.mcpCalls } : {}), ...(axis.contact ? { contact: axis.contact } : {}) } : {}),
        job: {
          kind: "job_due",
          run_id: letter.job.run_id,
          event_id: letter.job.event_id,
          ...(letter.job.workflow_id ? { workflow_id: letter.job.workflow_id } : {}),
          ...(letter.job.publish_scenario ? { publish_scenario: letter.job.publish_scenario } : {}),
          scenario_runs: jd?.scenarioRuns ?? 0,
        },
      } satisfies Partial<TurnMeta>);
      await saveTurnMeta(turnId, meta).catch(() => {});
    }
  }
}

/** [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — nhận một thư job_due (xem chú thích đầu file) */
export async function bizcityReceiveJobDue(letter: ChannelJobDueInbound, home: AccountConfig, deps: JobDueDeps = {}): Promise<JobDueDelivery> {
  const now = deps.now ?? new Date(); // MỘT mốc cho cả lượt: giành và hoàn suất cùng ngày
  const tz = deps.timeZone ?? botTimeZone();
  const job = letter.job;
  const userHash = letter.contact.platform_uid;
  const getApi = deps.getApi ?? getRunningAccountApi;
  const trace = { run_id: job.run_id, event_id: job.event_id, event_type: job.event_type, workflow_id: job.workflow_id ?? null };

  const accounts = await (deps.listAccountsOfTenant ?? listAccountsOfTenant)(home.tenantId);
  const who = bizcityResolveJobResultRecipient(userHash, accounts, (id) => Boolean(getApi(id)));
  if (!who) {
    if (bizcityIsWebHomeOwner(userHash, home)) {
      log.info({ ...trace, skip: "no_zalo_chat" }, "job_due: người nhận chưa có chat Zalo");
      return { delivered: false, skip_reason: "no_zalo_chat" };
    }
    throw new BizCityJobResultRefusal(409, "principal_unknown", "Người nhận việc theo lịch không còn là chủ/nhân sự của số nào", "Việc không chạy cho ai khác; kiểm tra Bot Studio (chủ / nhân sự của số) rồi để Lịch gửi lại.");
  }
  const accountId = who.account.id;
  const ready = await (deps.checkReady ?? checkAccountAndThreadReady)(accountId, who.uid);
  if (!ready.ok) {
    const skip = bizcitySkipCodeOf(ready.reason);
    log.info({ ...trace, accountId, skip }, "job_due: chưa sẵn sàng");
    return { delivered: false, skip_reason: skip };
  }
  const api = getApi(accountId);
  if (!api) return { delivered: false, skip_reason: "account_stopped" };

  const day = todayKey(tz, now);
  const dueMax = (deps.dueCapOf ?? ((h: string) => getTuningForAccount(h, "JOB_DUE_PER_DAY")))(home.id);
  const reserveDue = deps.reserveDue ?? ((h: string, d: string, m: number) => tryReserveProactiveSlot(h, BIZCITY_JOB_DUE_CAP_THREAD, d, m));
  const refundDue = deps.refundDue ?? ((h: string, d: string) => refundCounterSlot(h, BIZCITY_JOB_DUE_CAP_THREAD, d));
  if (!(await reserveDue(home.id, day, dueMax))) {
    log.info({ ...trace, accountId, skip: "due_cap_reached", max: dueMax }, "job_due: chạm trần ngày của tenant");
    return { delivered: false, skip_reason: "due_cap_reached" };
  }
  const slot = await (deps.reserveSlot ?? reserveProactiveSlot)(accountId, who.uid, tz, now);
  if (!slot.ok) {
    await refundDue(home.id, day).catch(() => {});
    log.info({ ...trace, accountId, skip: "cap_reached" }, "job_due: chạm trần tin chủ động của chat");
    return { delivered: false, skip_reason: "cap_reached" };
  }

  // Từ đây lượt CHẠY: suất job_due đã tiêu, không ném nữa
  const outcome = await (deps.runTurn ?? ((i: JobDueTurnInput) => bizcityRunJobDueOwnerTurn(i, deps)))({ letter, who, api }).catch(
    (err: unknown): JobDueTurnOutcome => ({ ok: false, reason: err instanceof Error ? err.message : "lỗi không rõ" }),
  );
  let outText: string;
  let turnOk = outcome.ok;
  if (outcome.ok) {
    const sach = lamSachTheoCauHinh(outcome.text);
    if (sach.chan || !sach.text.trim()) {
      turnOk = false;
      outText = bizcityJobDueFailureText(sach.chan ? "câu trả lời có dấu hiệu lộ chỉ dẫn nội bộ nên đã bị chặn" : "AI không trả nội dung");
    } else outText = sach.text;
  } else outText = bizcityJobDueFailureText(outcome.reason);
  if (outText.length > MAX_TEXT) outText = `${outText.slice(0, MAX_TEXT - 1)}…`;

  const target: ReplyTarget = { api, threadKey: `${accountId}:${who.uid}`, threadId: who.uid, threadType: ThreadType.User };
  const r = await (deps.send ?? bizcitySendJobResultMessage)(target, outText).catch((err: unknown): ReplyResult => ({ deliveredText: "", sentParts: 0, error: err }) as unknown as ReplyResult);
  if (!r.deliveredText) {
    await (deps.refundSlot ?? refundProactiveSlot)(accountId, who.uid, tz, now).catch(() => {});
    log.warn({ ...trace, accountId, turn_ok: turnOk }, "job_due: gửi vào chat 1-1 hỏng - không gửi lại (lượt đã chạy)");
    return { delivered: false, skip_reason: "send_failed", turn_ok: turnOk };
  }
  await appendMessage(accountId, who.uid, { role: "assistant", content: r.deliveredText }).catch((err) => log.error({ ...trace, err }, "job_due: ghi history sau khi giao bị lỗi"));
  if (r.sentParts > 1) await (deps.recordSend ?? recordProactiveSend)(accountId, who.uid, tz, r.sentParts - 1, now).catch(() => {});
  log.info({ ...trace, accountId, role: who.role, parts: r.sentParts, turn_ok: turnOk }, "job_due: đã giao kết quả vào chat 1-1");
  // [2026-10-16 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S112-B11: kết quả đã tới chủ VÀ lượt chạy đạt ⇒ một hàng `job_done` (một run_id một hàng)
  if (turnOk) await (deps.recordJobDone ?? recordJobDoneActivity)({ tenantId: home.tenantId, accountId, runId: job.run_id });
  return { delivered: true, turn_ok: turnOk };
}

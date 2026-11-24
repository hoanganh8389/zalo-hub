/**
 * Bizcity Central Brain - soạn lại kết quả việc nền (`job_result` có `compose:true`) bằng MỘT lượt ngắn của não cell (B-1.3b).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
import { ThreadType, type API } from "zca-js";
import { runAgentTurn } from "../agent/agent-loop.js";
import type { StepTrace } from "../agent/agent-step-trace.js";
import { saveTurnTrace } from "../agent/agent-trace-store.js";
import type { ChannelJobInbound } from "../agent/channel-turn.js";
import { zaloChannelPort } from "../agent/channel-port.js";
import type { resolveLanguageModel } from "../agent/llm-provider.js";
import { phanLoaiLoiProvider } from "../agent/provider-error-classifier.js";
import { evaluate } from "../brain-core/entitlement/store.js";
import { recordSideCallUsage } from "../brain-core/usage/record.js";
import { partialUsageOfSteps } from "../brain-core/usage/read-usage.js"; // [2026-10-13 06:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30/B34
import type { AccountConfig } from "../config/account-store.js";
import { finishAgentTurn, openAgentTurn } from "../conversation/usage-store.js";
import { createLogger } from "../shared/logger.js";
import { runInTurnLogContext } from "../shared/turn-log-context.js";
import { acquireTurnSlot, assertCircuitClosed, recordLlmFailure, recordLlmSuccess } from "../tenant/tenant-quota.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";
import { lamSachTheoCauHinh } from "../zalo/prepare-outgoing-text.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import { isSilentResponse } from "./silent-sentinel.js";

const log = createLogger("job-result");

/**
 * [2026-10-05 05:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B-1.3b — `compose:true` (hợp đồng automation-scenario@1 §5): cell
 * soạn lại kết quả thành MỘT tin ngắn cho người giao việc, đi ĐÚNG đường của lượt hẹn giờ (`run-scheduled-job.ts`): giữ suất lượt
 * của tenant · mạch LLM · quyền gói C-1 · mở/chốt `agent_turns` · trace · usage `scheduled`. Một não (R-TWIN-AGENT-AXIS): không
 * có lời gọi model thứ hai ngoài `runAgentTurn`.
 *
 * KHÔNG BAO GIỜ làm mất kết quả: mọi trường hợp không soạn được (không quyền, mạch mở, model lỗi, trả rỗng/[SILENT], rò prompt)
 * ⇒ trả `null` và người gọi giao NGUYÊN VĂN. Kết quả lỗi (`status: failed`) không bao giờ đi qua đây (hợp đồng: failed ⇒ compose:false).
 */

/** Phụ thuộc tiêm được (test) */
export type BizCityJobResultComposeDeps = {
  run?: typeof runAgentTurn;
  resolveModel?: typeof resolveLanguageModel;
};

/** [2026-10-05 05:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B-1.3b — đề bài cho lượt soạn (THUẦN): chỉ dữ liệu của thư, không lịch sử */
export function bizcityJobResultComposePrompt(job: ChannelJobInbound["job"]): string {
  const p = job.progress;
  const lines = [
    "[Đây là KẾT QUẢ MỘT VIỆC NỀN website vừa làm xong cho chính người đang nhận tin - không phải người dùng vừa nhắn.]",
    "Soạn MỘT tin nhắn ngắn (tối đa 4 câu, tiếng Việt, thân thiện) báo kết quả cho họ. KHÔNG gọi công cụ nào.",
    "Giữ NGUYÊN mọi con số, tên, mốc giờ và đường link bên dưới; không thêm thông tin không có trong dữ liệu.",
    "",
    `Kế hoạch: ${job.scenario ?? `việc #${job.event_id}`}${job.workflow_id ? ` (#${job.workflow_id})` : ""}`,
    p && p.total > 0 ? `Tiến độ: xong ${p.ok}/${p.total} bước` : "",
    `Dữ liệu: ${job.data.text.trim() || "(không có câu tóm tắt)"}`,
    ...job.data.artifacts.slice(0, 5).map((a) => `Link: ${a.title ? `${a.title} - ` : ""}${a.url}`),
  ];
  return lines.filter((l) => l !== "").join("\n");
}

/** Link nào model làm rơi thì gắn lại cuối tin (D91-21: báo lại phải kèm link) */
function bizcityKeepLinks(text: string, job: ChannelJobInbound["job"]): string {
  const missing = job.data.artifacts.slice(0, 3).filter((a) => !text.includes(a.url));
  return missing.length === 0 ? text : `${text}\n${missing.map((a) => `- ${a.title ? `${a.title}: ` : ""}${a.url}`).join("\n")}`;
}

/** [2026-10-05 05:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B-1.3b — một lượt soạn ngắn; `null` = giao nguyên văn */
export async function bizcityComposeJobResult(
  job: ChannelJobInbound["job"],
  account: AccountConfig,
  uid: string,
  api: API,
  deps: BizCityJobResultComposeDeps = {},
): Promise<string | null> {
  if (!job.compose || job.status !== "done") return null;
  const tenantId = tenantIdOf(account.id);
  const releaseSlot = await acquireTurnSlot(tenantId);
  try {
    try {
      assertCircuitClosed(tenantId);
      if (tenantId > 0 && !(await evaluate(tenantId)).ok) return null;
    } catch {
      return null;
    }
    const message: ParsedMessage = {
      accountId: account.id,
      threadId: uid,
      threadType: ThreadType.User,
      isGroup: false,
      senderId: uid,
      senderName: "Lịch việc",
      text: bizcityJobResultComposePrompt(job),
      images: [],
      msgId: "",
      cliMsgId: "",
      isSelf: false,
      mentionsMe: false,
      rawData: {},
    };
    const trace: StepTrace[] = [];
    const turnId = await openAgentTurn(account.id, uid, "schedule");
    const startedAt = Date.now();
    const stepSink: { providerMetadata?: unknown; usage?: unknown }[] = []; // [2026-10-13 06:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30/B34 (G1)
    return await runInTurnLogContext({ accountId: account.id, threadId: uid, turnId }, async () => {
      try {
        const result = await (deps.run ?? runAgentTurn)({ port: zaloChannelPort(api), account, batch: [message], trace, turnId, isolated: true, resolveModel: deps.resolveModel, stepSink });
        await finishAgentTurn(turnId, result.usage);
        if (trace.length > 0) await saveTurnTrace(turnId, trace);
        recordLlmSuccess(tenantId);
        if (tenantId >= 0) { // [2026-10-13 06:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30/B34 (G4)
          await recordSideCallUsage({
            tenantId,
            accountId: account.id,
            purpose: "scheduled",
            turnId,
            model: result.usage.model ?? "",
            usage: { cost_usd: result.usage.costUsd ?? null, prompt_tokens: result.usage.inputTokens, completion_tokens: result.usage.outputTokens, cached_tokens: result.usage.cachedTokens ?? 0, reasoning_tokens: result.usage.reasoningTokens ?? 0 },
            startedAt,
          }).catch(() => {});
        }
        const text = result.text.trim();
        if (!text || isSilentResponse(text)) return null;
        const sach = lamSachTheoCauHinh(text);
        if (sach.chan || !sach.text.trim()) {
          log.warn({ event_id: job.event_id, run_id: job.run_id ?? null }, "Câu soạn bị chặn/rỗng sau khi làm sạch - giao nguyên văn");
          return null;
        }
        return bizcityKeepLinks(sach.text.trim(), job);
      } catch (err) {
        const loai = phanLoaiLoiProvider(err);
        if (loai !== "cau_hinh" && loai !== "auth") recordLlmFailure(tenantId);
        await finishAgentTurn(turnId, { inputTokens: 0, outputTokens: 0, totalTokens: 0, steps: trace.length }).catch(() => {});
        if (trace.length > 0) await saveTurnTrace(turnId, trace).catch(() => {});
        if (stepSink.length > 0) await recordSideCallUsage({ tenantId, accountId: account.id, purpose: "scheduled", turnId, model: "", usage: partialUsageOfSteps(stepSink), startedAt, isError: true, errorCode: loai }).catch(() => {}); // [2026-10-13 06:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B30/B34 (G1)
        log.warn({ event_id: job.event_id, run_id: job.run_id ?? null, err: err instanceof Error ? err.message : String(err) }, "Soạn kết quả lỗi - giao nguyên văn");
        return null;
      }
    });
  } finally {
    releaseSlot();
  }
}

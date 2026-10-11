// @axis twin-agent-axis@1 tool request_deep_analysis
import { createHash } from "node:crypto";
import { tool } from "ai";
import { z } from "zod";
import { enqueueOutboxOnce } from "../../../hub-sink/outbox-store.js";
import { drainOutbox, hubSinkEnabled } from "../../../hub-sink/hub-sink.js";
import type { DeepAnalysisJobEvent } from "../../../hub-sink/events.js";
import type { TurnAxis } from "../../turn-axis.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";

/**
 * PHASE-0.87 BC-10 - owner tool `request_deep_analysis` (mode `deep_analysis`, R-TAA-9): the ONLY way an axis turn reaches
 * MPR. Queues `deep-analysis-job@1.1.0` in the outbox (cell → Hub → site) and returns at once - the site runs TwinBrain
 * in a background job and sends ONE result back (`POST /wp/deep-analysis/result`), delivered to the owner's 1-1 chat and
 * to TwinChat / Twin GPT from the same event (D-TAA-4). Group `action`: "Thử bot" only simulates it.
 *
 * job_id is derived from (key, account, trace, call index): a retried turn re-derives the same id and the outbox writes
 * nothing new (`enqueueOutboxOnce`).
 */
export const REQUEST_DEEP_ANALYSIS_GATE = { mode: "deep_analysis", group: "action" } as const;
export const DEEP_ANALYSIS_CONTRACT = "deep-analysis-job@1.1.0";
export const DEEP_VERTICALS = ["woo_bizops", "astro", "crm_customer", "notebooks"] as const;

export function deepJobId(keyId: number, accountId: string, traceId: string, index: number): string {
  return `da_${createHash("sha256").update(`${keyId}|${accountId}|${traceId}|${index}`).digest("hex").slice(0, 24)}`;
}

export async function requestDeepAnalysis(
  axis: TurnAxis,
  input: { vertical: DeepAnalysisJobEvent["vertical"]; question: string; index: number },
  now = new Date(),
): Promise<{ status: "queued" | "duplicate"; jobId: string } | { status: "unavailable" }> {
  if (!hubSinkEnabled() || axis.tenantId <= 0) return { status: "unavailable" };
  const jobId = deepJobId(axis.tenantId, axis.accountId, axis.traceId, input.index);
  const ev: DeepAnalysisJobEvent = {
    event: "deep_analysis_job",
    contract: DEEP_ANALYSIS_CONTRACT,
    idempotency_key: `da:${axis.tenantId}:${axis.accountId}:${jobId}`,
    job_id: jobId,
    trace_id: axis.traceId,
    started_on: axis.surface,
    account_id: axis.accountId,
    user_hash: axis.userHash,
    vertical: input.vertical,
    question: input.question.slice(0, 2000),
    sent_at: now.toISOString(),
  };
  const id = await enqueueOutboxOnce(axis.tenantId, axis.accountId, ev);
  if (id !== null) void drainOutbox();
  return { status: id === null ? "duplicate" : "queued", jobId };
}

export function createRequestDeepAnalysisTool(ctx: Pick<ToolContext, "axis">) {
  let calls = 0;
  return tool({
    description:
      "Nhờ hệ thống PHÂN TÍCH SÂU một câu hỏi lớn của CHỦ tài khoản (tổng hợp nhiều nguồn: kinh doanh, khách hàng, lá số, sổ ghi chú). Chạy nền vài phút; kết quả được gửi lại sau vào chat này và TwinChat. Chỉ dùng khi chủ muốn phân tích kỹ/báo cáo, không dùng cho câu hỏi tra nhanh.",
    inputSchema: z.object({
      vertical: z.enum(DEEP_VERTICALS).describe("Mảng dữ liệu chính: woo_bizops (bán hàng), crm_customer (khách hàng), astro (lá số), notebooks (sổ ghi chú)"),
      question: z.string().min(5).max(2000).describe("Câu hỏi phân tích, viết đủ ý như chủ hỏi"),
    }),
    execute: async ({ vertical, question }) => {
      const axis = ctx.axis;
      if (!axis || axis.role !== "owner") return ketQuaLoi("not_owner_turn: chỉ chủ tài khoản mới yêu cầu phân tích sâu được.");
      if (!axis.modes.includes("deep_analysis")) return ketQuaLoi("mode_not_allowed: chủ số chưa được cấp quyền phân tích sâu.");
      try {
        const r = await requestDeepAnalysis(axis, { vertical, question, index: calls++ });
        if (r.status === "unavailable") return ketQuaLoi("Số này chưa nối với máy chủ phân tích - chưa bắt đầu được, nói thật với chủ.");
        return `Đã gửi yêu cầu phân tích sâu (mã ${r.jobId}). Kết quả sẽ được gửi vào cuộc trò chuyện này khi xong (thường vài phút) - báo ngắn cho chủ như vậy, KHÔNG tự trả lời thay kết quả phân tích.`;
      } catch (err) {
        return ketQuaLoi(`Gửi yêu cầu phân tích sâu lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

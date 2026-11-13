// @axis twin-agent-axis@1 tool request_harness
/**
 * Bizcity Central Brain - tool `request_harness` (mode `deep_analysis`, R-BCB-12): đường DUY NHẤT để cell giao một việc
 * NGHIÊN CỨU SÂU cho harness (OpenClaw) — bậc 3 của thang ba bậc, chỉ khi tool builtin/kịch bản (bậc 1) và workflow
 * Automation (bậc 2) đều không có. Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), reg. No. 8877/2026/QTG. See NOTICE.md / LICENSE.
 *
 * Giới hạn (R-BCB-12, harness-scope@1):
 *  - Chỉ CHỦ số (role owner) có mode `deep_analysis`; khách/nhân sự không có tool này trong schema (catalog + tool-registry).
 *  - `checkHarnessGoal` chặn yêu cầu ngoài phạm vi (cài máy, tắt/khởi động, viết/chạy shell·mã, chạm bảo mật, tự gọi lại)
 *    NGAY tại cell, không tạo việc, không tiêu lượt.
 *  - Trần ngày / 1 việc đồng thời / cầu dao kiểm TRƯỚC khi tạo việc; harness chưa bật ⇒ nói thật, không treo.
 *  - Trả NGAY "đang phân tích"; harness chạy nền, kết quả gửi về đúng chat 1-1 của chủ (`harness-deliver.ts`), model KHÔNG tự viết thay.
 */
// [2026-10-11 11:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B4 — new file (cell dùng được harness; executor = OpenClaw qua harness-client).

import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { checkHarnessGoal } from "../../../harness/harness-policy.js";
import { dispatchHarnessJob } from "../../../harness/harness-runner.js";
import { harnessGate } from "../../../harness/harness-breaker.js";
import { createHarnessJob, harnessLogFields } from "../../../harness/harness-job-store.js";
import { createLogger } from "../../../shared/logger.js";

const log = createLogger("request-harness");

export const REQUEST_HARNESS_GATE = { mode: "deep_analysis", group: "action" } as const;
export const HARNESS_JOB_CONTRACT = "harness-job@1.0.0";
const KIND_MAP: Record<string, string> = { analysis: "analysis@1", equivalence: "equivalence@1", draft: "draft@1", table: "table@1" }; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B6 — + table (bảng ⇒ cell dựng Excel khi bàn giao)

export function createRequestHarnessTool(ctx: Pick<ToolContext, "axis" | "account">) {
  return tool({
    description:
      "Giao một việc NGHIÊN CỨU SÂU cho công cụ chuyên trách (chạy nền vài phút, chỉ ĐỌC dữ liệu + web, trả về phân tích có bằng chứng và đề xuất). CHỈ dùng khi KHÔNG có công cụ sẵn và KHÔNG có kịch bản phù hợp cho câu hỏi lớn của CHỦ (vì sao…, so sánh nhiều kỳ, tìm mã/sản phẩm tương đương, soạn bản dài). Hỏi chủ đồng ý trước rồi mới gọi một lần. Không dùng cho tra cứu nhanh, không dùng cho việc hệ thống/lập trình.",
    inputSchema: z.object({
      kind: z.enum(["analysis", "equivalence", "draft", "table"]).describe("analysis = vì sao/điểm bất thường; equivalence = mã/sản phẩm tương đương; draft = soạn nội dung dài; table = tổng hợp nhiều nguồn thành BẢNG (gửi kèm file Excel)"),
      goal: z.string().min(5).max(2000).describe("Câu hỏi/mục tiêu nghiên cứu, viết đủ ý như chủ hỏi"),
    }),
    execute: async ({ kind: asked, goal }) => {
      const axis = ctx.axis;
      // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B6 — skill ghim đòi Excel/CSV ⇒ việc nền luôn là bảng (cell dựng file); kế hoạch + cổng nguồn đi kèm việc
      const plan = axis?.skillPlan;
      const kind = plan && (plan.output.kind === "xlsx" || plan.output.kind === "csv") ? "table" : asked;
      if (!axis || axis.role !== "owner") return ketQuaLoi("not_owner_turn: chỉ chủ tài khoản mới yêu cầu nghiên cứu sâu được.");
      if (!axis.modes.includes("deep_analysis")) return ketQuaLoi("mode_not_allowed: chủ số chưa được cấp quyền nghiên cứu sâu.");

      // Cửa vào harness-scope@1: việc nghiên cứu sâu CHỈ là đọc/phân tích. Từ chối tại cell, không tạo việc, không tiêu lượt.
      const scope = checkHarnessGoal(goal);
      if (!scope.ok) return ketQuaLoi(scope.say);

      const tenantId = axis.tenantId;
      const accountId = axis.accountId;
      // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B5 — MỘT cổng (harness-breaker): tắt · ops tắt · tạm dừng 24 h · đang có việc · hàng chờ VPS · trần ngày · trần chi phí
      const gate = await harnessGate(tenantId, accountId);
      if (!gate.ok) return ketQuaLoi(`${gate.code}: ${gate.message} ${gate.hint} Nói thật với chủ.`);
      const used = gate.quota.used;

      try {
        const job = await createHarnessJob({ tenantId, accountId, userHash: axis.userHash, role: "owner", kind: KIND_MAP[kind], mode: "live", ladder: "3", deliver: axis.via === "cell_chat" ? "web" : "zalo", origin: "chat", originRef: axis.traceId }); // [2026-10-11 05:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B23 — lượt chat đã mở việc
        const dispatched = dispatchHarnessJob(job, { prompt: goal, fixtures: null, kind: KIND_MAP[kind]!, toolsAllowed: [], ...(plan && axis?.skillPinned ? { skill: { plan, guard: axis.skillPinned } } : {}) }, (err) => log.warn({ ...harnessLogFields(job), err: String((err as Error)?.message ?? err).slice(0, 120) }, "harness runner lỗi"));
        if (!dispatched) return ketQuaLoi("Công cụ nghiên cứu sâu vừa tắt - chưa giao được việc, nói thật với chủ.");
        // [2026-10-11 07:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 reflect — lượt còn lại = nhỏ hơn giữa trần SỐ và trần DOANH NGHIỆP (S101-B18), không hứa quá trần tenant
        const left = Math.max(0, Math.min(gate.quota.limit - used, gate.tenant_quota.left) - 1);
        log.info({ ...harnessLogFields(job) }, "đã giao việc harness");
        return `Đã bắt đầu nghiên cứu sâu (mã ${job.jobId}). Mình sẽ gửi kết quả vào cuộc trò chuyện này khi xong (thường vài phút); còn ${left} lượt hôm nay. Báo ngắn cho chủ như vậy, KHÔNG tự viết thay bản phân tích.`;
      } catch (err) {
        return ketQuaLoi(`Giao việc nghiên cứu sâu lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

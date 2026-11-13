/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-16 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L2 — block LLM / ảnh của Automation chạy ở site: cell ghi hàng sổ SAU KHI bàn giao kết quả
//
// Chủ chốt: token chỉ có MỘT nguồn sự thật là cell, ghi sau khi executor bàn giao kết quả; site không lưu thêm gì. Nên KHÔNG có `ledger_ref`/token/usage trên thư:
// thư `job_result` đã mang `progress.steps[] {step, block, status}`; cell đọc chính nó, và với mỗi bước thuộc một block "tốn LLM / ảnh" ghi MỘT hàng `tool`
// (1 đơn vị khi bước đạt, 0 khi hỏng) gắn `run_id`. Hàng này chỉ nói "executor này đã chạy"; số token vẫn ở đường tính tiền của Hub.
import { recordBuiltinTaskRun } from "../brain-core/usage/tool-usage.js";

/** block id của Automation ⇒ id executor ghi trên sổ (`<connector>.<đối tượng>.<động từ>`, R-EXEC-1). Chỉ block gọi LLM / sinh ảnh / nghiên cứu. */
export const LEDGER_STEP_BLOCKS: Readonly<Record<string, string>> = {
  "llm.compose_reply": "automation.reply.compose",
  "action.generate_content": "automation.content.generate",
  "action.generate_image": "automation.image.generate",
  "action.edit_image": "automation.image.edit",
  "action.run_astro": "automation.astro.run",
  "action.trending_research": "automation.trend.research",
  "action.twinbrain_deep_research": "automation.deep_research.run",
};

export type JobStepLike = { step: number; block?: string; status: string };

/** Công tắc lùi: `LEDGER_TASK_RUNS=off` (cùng công tắc với B4). */
const enabled = (): boolean => (process.env.LEDGER_TASK_RUNS ?? "on").toLowerCase() !== "off";

/**
 * Ghi hàng sổ cho các bước thuộc block tốn LLM / ảnh của một lần chạy đã bàn giao. Trả số hàng đã gửi đi ghi. Không ném.
 * Chạy lại cùng `runId` (site gửi lại thư) ⇒ cùng khoá ⇒ ledger coi là trùng, không đếm đôi.
 */
export async function recordJobStepRows(i: { tenantId: number; accountId: string; runId: string; steps: readonly JobStepLike[] | undefined }): Promise<number> {
  if (!enabled() || i.tenantId <= 0 || !i.accountId || !i.runId) return 0;
  let n = 0;
  for (const s of i.steps ?? []) {
    const tool = s.block ? LEDGER_STEP_BLOCKS[s.block] : undefined;
    if (!tool) continue;
    await recordBuiltinTaskRun({ tenantId: i.tenantId, accountId: i.accountId, traceId: i.runId, index: s.step, tool, ok: s.status === "done" });
    n++;
  }
  return n;
}

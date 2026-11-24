/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-16 03:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B5 — R-EXEC-4: mỗi lần chạy một executor để lại MỘT hàng sổ cái, kể cả khi tool gọi site thẳng
//
// Đường generic (`site-tool-definitions.ts`, `mcp-first.ts`, `save-memory-tool.ts`…) đã gọi `recordMcpCall` ⇒ `recordMcpToolLedger` ghi hàng sổ `tool_kind = mcp`. Ba nhóm tool gọi
// `callSiteTool` TRỰC TIẾP lại quên bước đó, nên việc thật (đặt đơn, gửi thông tin thanh toán, đổi hồ sơ Guru) không có hàng sổ, không có điểm, không vào báo cáo:
//   place_order (order.place)  · send_order_payment (order.pay_info)  · profile_propose / profile_set_policy / profile_list
// Một hàm duy nhất, dùng ở cả ba nơi, để mai mốt thêm tool thứ tư không phải nhớ gọi `recordMcpCall` đúng kiểu.
import type { HubMcpResult } from "../../brain-core/mcp/hub-mcp-client.js";
import { recordMcpCall, type TurnAxis } from "../turn-axis.js";
import { interpretMcpResult } from "./mcp-result.js";

/**
 * Ghi MỘT lời gọi tool site vào chứng cứ lượt và sổ cái (nền, không chặn lượt, không ném).
 *
 * @param tool  tên ghi trên hàng sổ. Xem trước (chưa ghi gì) dùng tên RIÊNG (vd `order.place.preview`) để không bị tính là một "việc".
 * @param ok    mặc định = site trả kết quả ok. Truyền rõ khi "ok" cần nghĩa chặt hơn (vd đặt đơn phải `status = done`).
 */
export function recordSiteCall(axis: TurnAxis | undefined, tool: string, r: HubMcpResult, startedAt: number, ok?: boolean): void {
  if (!axis) return;
  try {
    const success = ok ?? interpretMcpResult(r).kind === "ok";
    recordMcpCall(axis, { tool, ms: Math.max(0, Date.now() - startedAt), ok: success, degraded: false });
  } catch {
    /* một hàng sổ không bao giờ làm hỏng lượt trả lời */
  }
}

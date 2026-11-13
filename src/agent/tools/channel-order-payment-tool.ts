// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3b — tool `send_order_payment`: how the customer of a chat channel pays the order THEY placed (QR + link), queued for the runner to send after the text answer
import { tool } from "ai";
import { z } from "zod";
import { callSiteTool, turnSiteScopeOf } from "../../brain-core/mcp/site-tools.js";
import type { ChannelPayment } from "../../channel-hook/fb-graph.js";
import type { ToolContext } from "./tool-catalog-types.js";
import { interpretMcpResult } from "./mcp-result.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { recordSiteCall } from "./site-call-ledger.js"; // [2026-10-16 03:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B5

const https = (v: unknown): string => (typeof v === "string" && /^https:\/\/[^\s]{1,1900}$/.test(v) ? v : "");
const text = (v: unknown, n: number): string => (typeof v === "string" ? v.trim().slice(0, n) : "");
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** order.pay_info data → ChannelPayment, or null when it is not a usable payment (no amount / order) */
export function bizcityPaymentOf(data: Record<string, unknown>): ChannelPayment | null {
  const orderId = Number(data.order_id);
  const total = Number(data.total);
  if (!Number.isInteger(orderId) || orderId <= 0 || !Number.isFinite(total) || total <= 0) return null;
  const bank = obj(data.bank);
  return {
    orderId,
    number: text(data.number, 40) || String(orderId),
    total,
    currency: text(data.currency, 8) || "VND",
    payUrl: https(data.pay_url),
    qrImageUrl: https(data.qr_image_url),
    bankName: text(bank.name, 80),
    accountNumber: text(bank.account_number, 40),
    accountName: text(bank.account_name, 80),
    note: text(data.transfer_note, 80),
  };
}

/**
 * The model gives ONLY an order id. The site looks the order up for THIS customer (identity from the Hub-forwarded header, matched with the identity stamped
 * on the order): someone else's order, a paid one or a made-up id all answer "not found". Account number, amount, note, QR and link come from the site's
 * answer, never from the model (no risk of a wrong account or amount).
 */
export function createSendOrderPaymentTool(ctx: ToolContext) {
  return tool({
    description:
      "Gửi cho khách THÔNG TIN THANH TOÁN của đơn họ vừa đặt (mã QR chuyển khoản, tài khoản, nút Thanh toán). Chỉ truyền order_id mà công cụ tạo đơn vừa trả về. Thông tin được gửi ngay sau câu trả lời chữ của bạn; KHÔNG tự viết số tài khoản, số tiền hay link.",
    inputSchema: z.object({ order_id: z.number().int().min(1).describe("mã đơn vừa tạo cho khách này") }),
    execute: async ({ order_id }) => {
      const axis = ctx.axis;
      const scope = turnSiteScopeOf(axis, ctx.isolated === true);
      if (!axis || !scope || !scope.customer) return ketQuaLoi("order_payment_unavailable: kênh này chưa nhận ra khách để tra đơn. Nhờ nhân viên gửi thông tin thanh toán.");
      const t0 = Date.now();
      const r = await callSiteTool(scope, "order.pay_info", { order_id }, { readOnly: true });
      const oc = interpretMcpResult(r);
      recordSiteCall(axis, "order.pay_info", r, t0); // [2026-10-16 03:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B5
      if (oc.kind !== "ok") return ketQuaLoi("order_not_found: không tìm thấy đơn chờ thanh toán của khách này (đã thanh toán, hết hạn hoặc không phải đơn của họ). Không đoán số đơn; nhờ nhân viên kiểm tra.");
      const p = bizcityPaymentOf(oc.data);
      if (!p) return ketQuaLoi("order_payment_unavailable: website chưa có thông tin thanh toán cho đơn này. Nhờ nhân viên gửi sau.");
      axis.outboundPayment = p;
      return `Đã xếp gửi thông tin thanh toán đơn #${p.number} ngay sau câu trả lời của bạn. Câu chữ chỉ cần báo ngắn gọn và nhắc quét mã hoặc bấm Thanh toán; đừng chép lại số tài khoản, số tiền hay link.`;
    },
  });
}

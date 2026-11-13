// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.115 S115-W3 — tool `place_order`: the customer of a chat channel (Messenger first) places an order. Two steps, one tool:
// 1) preview (site prices it, nothing is written)  2) confirm=true (the customer agreed) → order + stock hold + CRM contact + payment info in ONE answer → the runner sends QR + button.
import { tool } from "ai";
import { z } from "zod";
import { callSiteTool, turnSiteScopeOf } from "../../brain-core/mcp/site-tools.js";
import type { ToolContext } from "./tool-catalog-types.js";
import { interpretMcpResult, mcpResultText } from "./mcp-result.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { recordSiteCall } from "./site-call-ledger.js"; // [2026-10-16 03:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B5
import { bizcityPaymentOf } from "./channel-order-payment-tool.js";
import { bizcityOfferedOf, bizcityRememberOffered, bizcityResolveOffered, offeredKey } from "../consult/offered-products.js";

export const PLACE_ORDER_TOOL = "order.place";
const PENDING_TTL_MS = 10 * 60_000;
const PENDING_MAX = 500;

type Pending = { args: Record<string, unknown>; token: string; expiresAt: number };
/** one preview per conversation; the CONFIRM replays exactly these arguments (the model cannot change a line between the preview and the confirmation) */
const pending = new Map<string, Pending>();

/** tests only */
export function bizcityResetPendingOrders(): void {
  pending.clear();
}
export const bizcityPendingOrderOf = (key: string): Pending | undefined => pending.get(key);

const itemSchema = z.object({
  product_id: z.number().int().min(1).optional().describe("id sản phẩm (từ kết quả tìm), hoặc dùng ref"),
  ref: z.string().max(80).optional().describe("ref của sản phẩm, vd 'product:412'"),
  name: z.string().max(120).optional().describe("tên sản phẩm khách nhắc, khi chưa có ref: cell tự đối chiếu với món đã gợi ý cho khách"),
  qty: z.number().int().min(1).max(100),
});

/** [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.115 — one counter per turn: every site call of this tool needs its OWN idempotency key (turn:tool:seq); the site replays the stored answer (even a failure) for a repeated key */
const seqOf = new WeakMap<object, number>();
const nextSeq = (axis: object): number => {
  const n = (seqOf.get(axis) ?? 0) + 1;
  seqOf.set(axis, n);
  return n;
};

export function createPlaceOrderTool(ctx: ToolContext) {
  const key = `${ctx.account.id}:${ctx.message.threadId}`;
  return tool({
    description:
      "Đặt hàng cho khách đang chat. BƯỚC 1: gọi KHÔNG confirm với dòng hàng (product_id hoặc ref, qty) và thông tin nhận hàng khách đã nói (tên, SĐT, địa chỉ) - website tính giá và trả bản xem trước, CHƯA tạo đơn: đọc lại nguyên văn cho khách (món, số lượng, TỔNG TIỀN, địa chỉ) và hỏi \"xác nhận đặt hàng nhé?\". BƯỚC 2: khi khách đồng ý, gọi lại với confirm=true (không cần truyền lại gì khác) - đơn được tạo, hàng được giữ, khách mới được ghi vào CRM, QR chuyển khoản và nút Thanh toán gửi ngay sau câu trả lời của bạn. Thiếu tên, SĐT hoặc địa chỉ thì hỏi MỘT câu gộp, không đoán, không tự điền. Không bao giờ tự nói giá hay số tài khoản: chỉ nói số website trả về.",
    inputSchema: z.object({
      items: z.array(itemSchema).min(1).max(10).optional(),
      customer: z.object({ name: z.string().max(80).optional(), phone: z.string().max(20).optional(), address: z.string().max(255).optional() }).optional(),
      note: z.string().max(300).optional(),
      confirm: z.boolean().optional().describe("true = khách ĐÃ đồng ý bản xem trước"),
    }),
    execute: async (input) => {
      const axis = ctx.axis;
      const scope = turnSiteScopeOf(axis, ctx.isolated === true);
      if (!axis || !scope || !scope.customer) {
        return ketQuaLoi("order_unavailable: kênh này chưa nhận ra khách để đặt hàng. Nhờ nhân viên hỗ trợ lên đơn; đừng hứa là đã đặt.");
      }
      if (pending.size > PENDING_MAX) for (const [k, v] of pending) if (v.expiresAt < Date.now()) pending.delete(k);

      if (input.confirm === true) {
        const p = pending.get(key);
        if (!p || p.expiresAt < Date.now()) {
          pending.delete(key);
          return ketQuaLoi("order_confirm_missing: chưa có bản xem trước còn hạn. Gọi place_order KHÔNG confirm trước, đọc lại cho khách và đợi khách đồng ý.");
        }
        pending.delete(key); // one confirmation = one attempt (a retry starts from a fresh preview)
        const t0 = Date.now();
        const r = await callSiteTool(scope, PLACE_ORDER_TOOL, { ...p.args, confirm_token: p.token }, { readOnly: false, seq: nextSeq(axis) });
        const oc = interpretMcpResult(r);
        // [2026-10-16 03:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B5: MỘT hàng sổ cho lần đặt thật; chỉ `status = done` mới là việc xong (nhãn "đơn hàng", 10 điểm), còn lại là lần thử hỏng (0 điểm)
        recordSiteCall(axis, PLACE_ORDER_TOOL, r, t0, oc.kind === "ok" && oc.data.status === "done");
        if (oc.kind !== "ok") return mcpResultText("place_order", "Đặt hàng", false, r);
        if (oc.data.status !== "done") return ketQuaLoi("order_failed: website chưa tạo đơn. Nói thật với khách và nhờ nhân viên hỗ trợ.");
        const orderId = Number(oc.data.order_id);
        const total = Number(oc.data.total);
        const pay = bizcityPaymentOf((oc.data.payment && typeof oc.data.payment === "object" ? oc.data.payment : {}) as Record<string, unknown>);
        if (pay) axis.outboundPayment = pay;
        return pay
          ? `Đã tạo đơn #${pay.number} (tổng ${total.toLocaleString("vi-VN")}đ) và giữ hàng. Thông tin thanh toán (QR, nút Thanh toán) sẽ hiện ngay sau câu trả lời của bạn: chỉ cần báo đã nhận đơn, nhắc quét mã hoặc bấm Thanh toán và nhắc hạn giữ hàng; đừng chép lại số tài khoản, số tiền hay link.`
          : `Đã tạo đơn #${orderId} (tổng ${total.toLocaleString("vi-VN")}đ) và giữ hàng. Website chưa có thông tin chuyển khoản tự động: báo khách đã nhận đơn và nhân viên sẽ gửi cách thanh toán; đừng tự bịa số tài khoản.`;
      }

      if (!input.items?.length) return ketQuaLoi("order_items_missing: cần ít nhất một sản phẩm và số lượng khách chọn (tìm sản phẩm trước nếu chưa có).");
      // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.115: a line with no id/ref (or a ref the model made up) is resolved from the products this customer was offered; the website is not searched again
      const offered = bizcityOfferedOf(offeredKey(axis));
      const lines: { product_id?: number; ref?: string; name?: string; qty: number }[] = [];
      for (const i of input.items) {
        // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.115: the model invented product_id 1 in prod. An id counts only when this customer was OFFERED it or the search of this turn returned it; otherwise the NAME is what we trust
        const realId = (id: number): boolean => offered.some((o) => o.ref === `product:${id}`) || (axis.consultItems ?? []).some((c) => c.ref === `product:${id}`);
        if (i.product_id && realId(i.product_id)) { lines.push({ product_id: i.product_id, qty: i.qty }); continue; }
        if (i.product_id && !i.ref && !i.name?.trim()) return ketQuaLoi("order_product_unknown: mã sản phẩm này không có trong món đã gợi ý cho khách. Hỏi lại tên sản phẩm rồi gọi lại với name; không đoán mã.");
        const known = i.ref && offered.find((o) => o.ref === i.ref);
        const hit = known || (i.ref ? null : bizcityResolveOffered(offered, i.name ?? ""));
        const ref = known ? i.ref : hit?.ref ?? i.ref;
        // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.115: nothing remembered ⇒ send the NAME, the website finds the product itself (one cheap query); no name either ⇒ ask
        if (!ref) {
          if (!i.name?.trim()) return ketQuaLoi("order_product_unknown: chưa biết khách chọn sản phẩm nào. Hỏi lại tên sản phẩm rồi gọi lại; không đoán mã.");
          lines.push({ name: i.name.trim().slice(0, 120), qty: i.qty });
          continue;
        }
        lines.push({ ref, qty: i.qty });
      }
      const args: Record<string, unknown> = {
        items: lines,
        customer: { ...(input.customer?.name ? { name: input.customer.name } : {}), ...(input.customer?.phone ? { phone: input.customer.phone } : {}), ...(input.customer?.address ? { address: input.customer.address } : {}) },
        ...(input.note ? { note: input.note } : {}),
      };
      // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.115: the website may be slow once (6 s ceiling at the Hub); one more try before giving up, preview only (nothing is written)
      const tPreview = Date.now();
      let r = await callSiteTool(scope, PLACE_ORDER_TOOL, args, { readOnly: false, seq: nextSeq(axis) });
      if (!r.ok && (r.kind === "timeout" || r.kind === "network")) r = await callSiteTool(scope, PLACE_ORDER_TOOL, args, { readOnly: false, seq: nextSeq(axis) });
      const oc = interpretMcpResult(r);
      recordSiteCall(axis, `${PLACE_ORDER_TOOL}.preview`, r, tPreview); // [2026-10-16 03:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B5: xem trước chưa ghi gì ⇒ tên riêng, không bị tính là một "việc"
      if (oc.kind !== "ok") return mcpResultText("place_order", "Đặt hàng", false, r);
      const token = typeof oc.data.confirm_token === "string" ? oc.data.confirm_token : "";
      const preview = oc.data.preview && typeof oc.data.preview === "object" ? (oc.data.preview as Record<string, unknown>) : {};
      if (oc.data.status !== "needs_confirmation" || !token) return ketQuaLoi("order_preview_failed: website không trả bản xem trước. Nói thật với khách và nhờ nhân viên hỗ trợ.");
      pending.set(key, { args, token, expiresAt: Date.now() + PENDING_TTL_MS });
      // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.115: the website told us which real products these lines are (id + name): remember them for this customer, so the next order/turn needs no lookup at all
      const ls = Array.isArray(preview.lines) ? (preview.lines as Record<string, unknown>[]) : [];
      bizcityRememberOffered(offeredKey(axis), ls.filter((l) => Number(l.product_id) > 0 && typeof l.name === "string").map((l) => ({ ref: `product:${Number(l.product_id)}`, title: String(l.name) })));
      const summary = typeof preview.summary === "string" ? preview.summary : "";
      return `BẢN XEM TRƯỚC (chưa tạo đơn). Đọc lại nguyên văn cho khách rồi hỏi "xác nhận đặt hàng nhé?": ${summary}\nKhi khách đồng ý, gọi place_order với confirm=true (không đổi gì khác). Nếu khách sửa số lượng/địa chỉ thì gọi lại KHÔNG confirm để có bản xem trước mới.`;
    },
  });
}

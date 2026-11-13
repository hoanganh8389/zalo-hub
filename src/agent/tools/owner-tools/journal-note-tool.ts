/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-12 09:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B8 — tool chủ/nhân sự `journal_note`: thẻ do cell trích cho MỘT tệp vừa gửi
import { tool } from "ai";
import { z } from "zod";
import { attachmentsOf, captureOwnerCard } from "../../owner-capture.js";
import { isAgentRole } from "../../turn-role.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { collectingMeeting } from "../../../meeting/meeting-store.js";

/**
 * PHASE-0.100 S100-B8 (doc 92 §2, INTERFACES I-3) — chỉ chủ/nhân sự, chỉ chat riêng, chỉ khi batch của lượt này có ÍT
 * NHẤT một tệp đính kèm (ảnh/file/thoại). Gọi MỘT LẦN mỗi tệp model muốn gắn thẻ; việc LƯU TỆP THÔ (owner-capture
 * kind:"file") KHÔNG BAO GIỜ phụ thuộc tool này - nó đã chạy TRƯỚC lượt agent (message-turn-processor.ts), nên thẻ ở
 * đây luôn đi theo đường "card" (I-3): site cập nhật dòng chỉ mục theo idempotency_key của chính file đó.
 */
export const JOURNAL_NOTE_GATE = { mode: "notebook", group: "action" } as const;

const DESC =
  "Gắn thẻ phân loại (kind, tiêu đề, ngày, chủ đề, nhãn) cho MỘT tệp (ảnh/file/thoại) chủ/nhân sự vừa gửi trong lượt này, để sổ ghi chú lưu có cấu trúc (không phải chữ thô). Chỉ gọi khi lượt NÀY có tệp đính kèm thật; mỗi tệp gọi tối đa một lần.";

/** [2026-10-18 11:43 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 — seams for tests (default = the real outbox / meeting store) */
export type JournalNoteDeps = { card?: typeof captureOwnerCard; meeting?: typeof collectingMeeting };

export function createJournalNoteTool(ctx: Pick<ToolContext, "axis" | "batch">, deps: JournalNoteDeps = {}) {
  return tool({
    description: DESC,
    inputSchema: z.object({
      msg_id: z.string().max(200).optional().describe("ID tin nhắn mang tệp cần gắn thẻ (bỏ trống = tin mới nhất của lượt)"),
      index: z.number().int().min(0).max(19).optional().describe("Thứ tự tệp trong tin đó nếu tin có nhiều tệp (bỏ trống = tệp đầu)"),
      kind: z.string().trim().min(1).max(60).describe('Mã loại tài liệu, dạng "họ.loại" (vd nutri.meal, biz.contract, edu.homework)'),
      title: z.string().trim().min(1).max(200),
      doc_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Ngày của tài liệu (YYYY-MM-DD), không phải ngày hôm nay"),
      // [2026-10-18 02:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A2-4 (S121-R2)
      summary: z
        .string()
        .trim()
        .min(10)
        .max(300)
        .optional()
        .describe("1-3 câu tóm tắt NỘI DUNG tài liệu (ai, cái gì, số tiền / hạn chính) - viết từ nội dung đã đọc được trong lượt này, không đoán; chưa đọc được nội dung thì bỏ trống"),
      subject: z
        .object({ type: z.enum(["self", "contact", "thread", "none"]), hash: z.string().max(80).optional() })
        .optional(),
      tags: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
      fields: z.record(z.string(), z.unknown()).default({}),
      // [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M2 — chữ viết tay / ảnh mờ đọc không chắc ⇒ < 0.6, site đánh dấu "cần xem lại"
      confidence: z.number().min(0).max(1).describe('Độ chắc của thẻ: chữ viết tay khó đọc / ảnh mờ / đoán loại ⇒ dưới 0.6 (sổ đánh dấu "cần xem lại"); đọc rõ ⇒ 0.8-1'),
    }),
    execute: async ({ msg_id, index, kind, title, doc_date, summary, subject, tags, fields, confidence }) => {
      const axis = ctx.axis;
      if (!axis || !isAgentRole(axis.role) || !axis.userHash) return ketQuaLoi("Chỉ chủ tài khoản hoặc nhân sự mới gắn thẻ tài liệu được.");
      const atts = attachmentsOf(ctx.batch ?? []);
      if (atts.length === 0) return ketQuaLoi("Lượt này không có tệp đính kèm nào để gắn thẻ.");
      const match = msg_id ? atts.filter((a) => a.msgId === msg_id) : atts;
      const picked = match[index ?? 0] ?? match[0];
      if (!picked) return ketQuaLoi("Không tìm thấy tệp phù hợp trong lượt này để gắn thẻ (msg_id/index sai).");
      try {
        // [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 — the card replaces the row's tags: a file sent during an open meeting keeps the meeting tag
        const threadId = (ctx.batch ?? []).find((m) => m.msgId === picked.msgId)?.threadId ?? "";
        const meeting = threadId ? await (deps.meeting ?? collectingMeeting)(axis.accountId, threadId, new Date()).catch(() => null) : null;
        if (meeting && !tags.includes(meeting.tag)) tags = [...tags.slice(0, 9), meeting.tag];
        const r = await (deps.card ?? captureOwnerCard)(
          { tenantId: axis.tenantId, accountId: axis.accountId, userHash: axis.userHash, traceId: axis.traceId, role: axis.role },
          { msgId: picked.msgId, index: picked.index, card: { kind, title, ...(doc_date ? { doc_date } : {}), ...(summary ? { summary } : {}), ...(subject ? { subject } : {}), tags, fields, confidence } },
        );
        if (r === "unavailable") return ketQuaLoi("Số này chưa nối với máy chủ sổ ghi chú - chưa gắn thẻ được.");
        axis.journalNotes = (axis.journalNotes ?? 0) + (r === "queued" ? 1 : 0);
        return r === "duplicate" ? "Thẻ này đã được gắn trước đó (không gắn trùng)." : `Đã gắn thẻ "${title}" cho tệp vừa gửi.`;
      } catch (err) {
        return ketQuaLoi(`Gắn thẻ lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

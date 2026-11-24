// @axis twin-agent-axis@1 tool notebook_remember
import { tool } from "ai";
import { z } from "zod";
import { botTimeZone } from "../../../config/runtime-tuning-settings.js";
import { captureDayLabel, captureOwnerRemember } from "../../owner-capture.js";
import { isAgentRole } from "../../turn-role.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";

/**
 * PHASE-0.87 BC-14 - owner tool `notebook_remember(text, title?)` (mode `notebook`, group action, not in scheduled
 * turns): queues `owner-capture@1 {kind:"remember"}` in the outbox; the site files it in today's notebook. Absent from
 * customer turns' schema (tool-registry mode gate), and when bundle `owner_agent.capture.remember === false`.
 */
/** Gate of this tool (agent-mode-access@1): catalog reads it, the axis validator checks it is declared here */
export const NOTEBOOK_REMEMBER_GATE = { mode: "notebook", group: "action" } as const;

/** W2-10: staff turns read a staff wording; the owner wording (and so the owner schema bytes) is unchanged */
const DESC_OWNER =
  "Ghi một điều CHỦ tài khoản nhờ nhớ vào sổ ghi chú hôm nay (hẹn, việc cần làm, thông tin cần giữ). Chỉ gọi khi chủ nói rõ muốn ghi nhớ/lưu lại.";
const DESC_STAFF =
  "Ghi một điều người đang nhắn (nhân sự của shop) nhờ nhớ vào sổ ghi chú hôm nay CỦA RIÊNG họ (hẹn, việc cần làm, thông tin cần giữ). Chỉ gọi khi họ nói rõ muốn ghi nhớ/lưu lại.";

export function createNotebookRememberTool(ctx: Pick<ToolContext, "axis">) {
  return tool({
    description: ctx.axis?.role === "staff" ? DESC_STAFF : DESC_OWNER,
    inputSchema: z.object({
      text: z.string().min(1).max(8000).describe("Nội dung cần ghi nhớ, viết đủ ý để sau này đọc lại hiểu được"),
      title: z.string().max(200).optional().describe("Tiêu đề ngắn (tuỳ chọn)"),
    }),
    execute: async ({ text, title }) => {
      const axis = ctx.axis;
      // W2-10: chủ hoặc nhân sự được phép (mode notebook đã lọc ở schema) - ghi vào sổ của ĐÚNG người của lượt
      if (!axis || !isAgentRole(axis.role) || !axis.userHash) return ketQuaLoi("Chỉ chủ tài khoản mới yêu cầu lưu vào sổ ghi chú được.");
      if (!axis.capture.remember) return ketQuaLoi("Chủ số đã tắt ghi nhớ vào sổ ghi chú trong Bot Studio.");
      try {
        const index = axis.rememberCalls++;
        const r = await captureOwnerRemember(
          { tenantId: axis.tenantId, accountId: axis.accountId, userHash: axis.userHash, traceId: axis.traceId, role: axis.role },
          { msgId: axis.anchorMsgId, index, text, title },
        );
        if (r === "unavailable") return ketQuaLoi("Số này chưa nối với máy chủ lưu sổ ghi chú - chưa lưu được, nói thật với chủ.");
        if (r === "queued") axis.captured++;
        // [2026-10-23 09:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — chủ 21:3x: "Ghi nhớ vào sổ ghi chú … cần thông báo đã lưu rõ ràng như bên zalo cá nhân" ⇒ one FIXED receipt
        // sentence (what was kept, which day, where to see it) instead of the model's own wording; the first sentence stays byte-equal for older readers.
        const day = captureDayLabel(new Date(), botTimeZone());
        const said = (title || text).replace(/\s+/g, " ").trim();
        const quote = said.length > 80 ? `${said.slice(0, 79)}…` : said;
        return `Đã ghi vào sổ ghi chú ngày ${day}. Trả lời đúng một câu: "✅ Đã ghi vào sổ ghi chú ngày ${day} (Bộ não thứ hai): “${quote}”. Anh nhắn 'mở bản đồ não' để xem lại." KHÔNG thêm mã sổ tự bịa.`;
      } catch (err) {
        return ketQuaLoi(`Ghi nhớ lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

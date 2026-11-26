// @axis twin-agent-axis@1 tool notebook_remember
import { tool } from "ai";
import { z } from "zod";
import { botTimeZone } from "../../../config/runtime-tuning-settings.js";
import { captureDayLabel } from "../../owner-capture.js";
import { rememberInVault } from "../remember-in-vault.js";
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
  // [2026-11-13 10:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.148 S148-C15 — "ghi nhớ" = một tệp .md ghi chú trong Kho tri thức (core/vault), không còn ghi vào sổ ghi chú (notebook)
  "Lưu một điều CHỦ tài khoản nhờ nhớ thành một ghi chú (tệp .md) trong Kho tri thức của chính họ (hẹn, việc cần làm, thông tin cần giữ). Chỉ gọi khi chủ nói rõ muốn ghi nhớ/lưu lại.";
const DESC_STAFF =
  "Lưu một điều người đang nhắn (nhân sự của shop) nhờ nhớ thành một ghi chú (tệp .md) trong Kho tri thức CỦA RIÊNG họ (hẹn, việc cần làm, thông tin cần giữ). Chỉ gọi khi họ nói rõ muốn ghi nhớ/lưu lại.";

export function createNotebookRememberTool(ctx: Pick<ToolContext, "axis"> & { message?: { threadId?: string } }) {
  return tool({
    description: ctx.axis?.role === "staff" ? DESC_STAFF : DESC_OWNER,
    inputSchema: z.object({
      text: z.string().min(1).max(8000).describe("Nội dung cần ghi nhớ, viết đủ ý để sau này đọc lại hiểu được"),
      title: z.string().max(200).optional().describe("Tiêu đề ngắn (tuỳ chọn)"),
      // [2026-11-22 03:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L3 (link-import@1) — "học / lưu link này vào kho" ⇒ the cell reads the page (and the links behind it) into the Kho
      url: z.string().max(2048).optional().describe("Chỉ khi người dùng nhờ HỌC / LƯU một trang web vào Kho tri thức: link đầy đủ https://… (text = lời nhờ). Cell đọc trang rồi tự lưu, có ghi nguồn."),
      depth: z.number().int().min(0).max(2).optional().describe("Kèm url: 0 = chỉ trang đó; 1 = thêm các link liên quan cùng site (mặc định); 2 = thêm 2 tầng (khi người dùng nói đọc sâu / cả các trang con)."),
      // [2026-11-22 07:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C4 (site-crawl@1) — "học cả website" through the same tool: the whole site (≤ 200 pages) instead of one page
      site: z.boolean().optional().describe("Kèm url: true khi người dùng nhờ học / lưu CẢ website (toàn bộ trang), không chỉ một trang."),
    }),
    execute: async ({ text, title, url, depth, site }) => {
      const axis = ctx.axis;
      // W2-10: chủ hoặc nhân sự được phép (mode notebook đã lọc ở schema) - ghi vào sổ của ĐÚNG người của lượt
      if (!axis || !isAgentRole(axis.role) || !axis.userHash) return ketQuaLoi("Chỉ chủ tài khoản mới yêu cầu lưu vào sổ ghi chú được.");
      if (!axis.capture.remember) return ketQuaLoi("Chủ số đã tắt ghi nhớ vào sổ ghi chú trong Bot Studio.");
      if (url && site) {
        // [2026-11-22 07:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C4 — the website job; busy / refused is said back in the chat by the start itself
        const { bizcityStartSiteCrawl } = await import("../../../link-learn/site-crawl-sweep.js");
        const { bizcityNotifyThread } = await import("../../../link-learn/link-learn-sweep.js");
        const { hostOf, normalizeUrl } = await import("../../../link-learn/link-url.js");
        const root = normalizeUrl(/^https?:\/\//i.test(url) ? url : `https://${url}`);
        const host = root ? hostOf(root) : "";
        if (!host) return ketQuaLoi("Địa chỉ website không hợp lệ hoặc là địa chỉ nội bộ - nói thật với người dùng là em không học được website này.");
        const threadId = ctx.message?.threadId ?? "";
        const out = await bizcityStartSiteCrawl(
          { scope: { keyId: axis.tenantId, accountId: axis.accountId, principalHash: axis.userHash, turnId: `sc-${axis.traceId}` }, host, url: `https://${host}/`, folder: "05" },
          threadId ? (t) => bizcityNotifyThread(axis.accountId, threadId, t) : async () => false,
        );
        // [2026-11-22 08:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C4 — the start returns the ONE sentence to say (acceptance or the reason)
        if (out.out !== "queued") return ketQuaLoi(`Chưa xếp được việc học website. Trả lời đúng một câu: "${out.text}"`);
        return `Đã xếp việc học website. Trả lời đúng một câu: "${out.text}" KHÔNG tự tóm tắt website (chưa đọc xong).`;
      }
      if (url) {
        // [2026-11-22 03:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L3 — the same background job as the Zalo question; the result comes back to this chat
        const { bizcityNotifyThread, bizcityStartLinkLearn } = await import("../../../link-learn/link-learn-sweep.js");
        const { linkAckText } = await import("../../../link-learn/link-intake.js");
        const d = (depth === 0 || depth === 2 ? depth : 1) as 0 | 1 | 2;
        const threadId = ctx.message?.threadId ?? "";
        const out = bizcityStartLinkLearn(
          { scope: { keyId: axis.tenantId, accountId: axis.accountId, principalHash: axis.userHash, turnId: `lk-${axis.traceId}` }, who: { accountId: axis.accountId, threadId }, url, depth: d, folder: "05", from: "zalo" },
          threadId ? (t) => bizcityNotifyThread(axis.accountId, threadId, t) : undefined,
        );
        if (out === "invalid") return ketQuaLoi("Link không hợp lệ hoặc là link nội bộ - nói thật với người dùng là em không đọc được link này.");
        if (out === "off") return ketQuaLoi("Học từ link đang tắt ở cell - nói thật là chưa lưu được trang này.");
        if (out === "capped") return ketQuaLoi("Hôm nay đã đọc đủ 20 link cho số này - hẹn người dùng gửi lại vào ngày mai.");
        return `Đã xếp việc đọc link. Trả lời đúng một câu: "${linkAckText(url, d)}" KHÔNG tự tóm tắt trang (chưa đọc xong).`;
      }
      try {
        // [2026-11-14 10:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B7 — one shared door with save_memory (the same text once per turn)
        const r = await rememberInVault(axis, { text, title });
        if (r === "unavailable") return ketQuaLoi("Số này chưa nối với máy chủ lưu sổ ghi chú - chưa lưu được, nói thật với chủ.");
        // [2026-10-23 09:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — chủ 21:3x: "Ghi nhớ vào sổ ghi chú … cần thông báo đã lưu rõ ràng như bên zalo cá nhân" ⇒ one FIXED receipt
        // sentence (what was kept, which day, where to see it) instead of the model's own wording; the first sentence stays byte-equal for older readers.
        const day = captureDayLabel(new Date(), botTimeZone());
        const said = (title || text).replace(/\s+/g, " ").trim();
        const quote = said.length > 80 ? `${said.slice(0, 79)}…` : said;
        // [2026-11-13 10:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.148 S148-C15 — "ghi nhớ" = một tệp .md ghi chú trong Kho tri thức (core/vault), không còn ghi vào sổ ghi chú (notebook)
        return `Đã lưu ghi chú vào Kho tri thức ngày ${day}. Trả lời đúng một câu: "✅ Đã lưu ghi chú vào Kho tri thức ngày ${day}: “${quote}”. Anh nhắn 'mở bản đồ não' để xem lại." KHÔNG thêm mã sổ tự bịa.`;
      } catch (err) {
        return ketQuaLoi(`Ghi nhớ lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

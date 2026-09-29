import { Hono } from "hono";
import { z } from "zod";
import { listMessagesPaged } from "../../conversation/history-store.js";
import { backupThreadDeep } from "../../conversation/memory-backup.js";
import {
  getThreadSummary,
  getThreadType,
  listThreads,
  setBotEnabled,
  setThreadAgentId,
  setThreadSummary,
} from "../../conversation/thread-store.js";
import { getAgent } from "../../config/agent-store.js";
import { getThreadUsageTotals } from "../../conversation/usage-store.js";
import { xoaNguCanhThread } from "../../conversation/wipe-thread-context.js";
import { huyBatchCuaThread } from "../../middleware/message-batcher.js";
import { anCuaAccount, redactMessage, redactThread } from "../tenant-redact.js";

/** /api/threads - màn Sessions: list, xem hội thoại, bật/tắt bot per thread */
export const threadRoutes = new Hono()

  .get("/", async (c) => {
    // accountId bỏ trống = xem trộn mọi account (lọc bằng dropdown trong trang)
    const accountId = c.req.query("accountId") ?? "";
    const page = Math.max(0, Number(c.req.query("page") ?? 0));
    const pageSize = Math.min(100, Math.max(1, Number(c.req.query("pageSize") ?? 50)));

    const rows = await listThreads({
      accountId,
      query: c.req.query("q") ?? "",
      limit: pageSize + 1, // lấy dư 1 để biết còn trang sau không
      offset: page * pageSize,
    });

    const items = await Promise.all(
      rows.slice(0, pageSize).map(async (t) =>
        // PHASE-0.81 S81-X1a: số của tenant chỉ còn số liệu
        redactThread({
          ...t,
          usage: await getThreadUsageTotals(t.accountId, t.threadId),
          summary: (await getThreadSummary(t.accountId, t.threadId)).summary,
        }),
      ),
    );
    return c.json({ items, hasMore: rows.length > pageSize });
  })

  .get("/:threadId/messages", async (c) => {
    const accountId = c.req.query("accountId") ?? "";
    if (!accountId) return c.json({ error: "Thiếu accountId" }, 400);

    const beforeIdRaw = c.req.query("beforeId");
    const items = await listMessagesPaged(accountId, c.req.param("threadId"), {
      limit: Math.min(200, Math.max(1, Number(c.req.query("limit") ?? 50))),
      beforeId: beforeIdRaw ? Number(beforeIdRaw) : undefined,
    });
    return c.json({ items: items.map((m) => redactMessage(accountId, m)) });
  })

  .patch("/:threadId", async (c) => {
    const bodySchema = z.object({ accountId: z.string().min(1), botEnabled: z.boolean() });
    const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Body cần { accountId, botEnabled }" }, 400);

    const ok = await setBotEnabled(parsed.data.accountId, c.req.param("threadId"), parsed.data.botEnabled);
    if (!ok) return c.json({ error: "Thread không tồn tại" }, 404);
    return c.json({ ok: true, botEnabled: parsed.data.botEnabled });
  })

  /**
   * Gán/gỡ agent riêng cho 1 thread - mỗi nhóm một "tính cách" khác nhau dù
   * chung một account. `agentId: null` gỡ gán, quay về agent của account.
   */
  .patch("/:threadId/agent", async (c) => {
    const bodySchema = z.object({ accountId: z.string().min(1), agentId: z.string().nullable() });
    const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Body cần { accountId, agentId }" }, 400);

    // Chặn gán agent không tồn tại (đã xóa, gõ nhầm id) - lỗi thầm lặng ở đây
    // nghĩa là thread rơi về agent mặc định mà không ai biết vì sao.
    if (parsed.data.agentId && !(await getAgent(parsed.data.agentId))) {
      return c.json({ error: "Agent không tồn tại" }, 400);
    }

    const ok = await setThreadAgentId(parsed.data.accountId, c.req.param("threadId"), parsed.data.agentId);
    if (!ok) return c.json({ error: "Thread không tồn tại" }, 404);
    return c.json({ ok: true, agentId: parsed.data.agentId });
  })

  /**
   * Xóa bản tóm tắt hội thoại cũ của 1 thread.
   *
   * Đặt `summary_covers_to_message_id` về 0 chứ KHÔNG chỉ xóa chữ: cột đó là
   * mốc "đã gộp tới tin nào". Giữ nguyên mốc thì lần tóm tắt sau chỉ gộp phần
   * backlog MỚI, và toàn bộ đoạn hội thoại cũ mất hẳn thay vì được viết lại -
   * tức là xóa một bản tóm tắt sai lại thành xóa luôn trí nhớ về đoạn đó.
   *
   * Về 0 thì lần gộp sau đọc lại từ đầu và dựng bản mới. Tốn ĐÚNG một lần gọi
   * LLM (đường tóm tắt vốn chỉ chạy khi backlog đủ lớn, và chạy sau khi đã trả
   * lời nên không làm chậm ai).
   */
  .delete("/:threadId/summary", async (c) => {
    const accountId = c.req.query("accountId") ?? "";
    if (!accountId) return c.json({ error: "Thiếu accountId" }, 400);

    await setThreadSummary(accountId, c.req.param("threadId"), "", 0);
    return c.json({ ok: true });
  })

  /**
   * "Backup sâu" (đắt, 1 lượt LLM): tóm tắt lại TOÀN BỘ backlog của thread từ
   * đầu, không cộng dồn lên summary cuộn hiện có. Xem `memory-backup.ts`.
   */
  .post("/:threadId/backup-deep", async (c) => {
    const accountId = c.req.query("accountId") ?? "";
    if (!accountId) return c.json({ error: "Thiếu accountId" }, 400);
    const threadId = c.req.param("threadId");

    const threadType = await getThreadType(accountId, threadId);
    if (threadType === undefined) return c.json({ error: "Thread không tồn tại" }, 404);
    // PHASE-0.81 S81-X1a: kết quả là văn bản tóm tắt hội thoại của tenant - không trả ra dashboard khi đang ẩn
    if (anCuaAccount(accountId)) return c.json({ error: "Hội thoại của tenant - dashboard cell đang ẩn nội dung (DASHBOARD_TENANT_REDACT)" }, 403);

    const result = await backupThreadDeep(accountId, threadId, threadType);
    if (!result.ok) return c.json({ error: result.error }, 502);
    return c.json(result);
  })

  /**
   * Xóa SẠCH ngữ cảnh cuộc trò chuyện: tin nhắn, tóm tắt, trace, ảnh đã tải.
   * `xoaTriNho=true` xóa thêm fact bền đã học trong thread này.
   *
   * Hủy hàng chờ TRƯỚC khi xóa DB: đảo thứ tự thì một batch đang đỗ có thể
   * chạy xen vào giữa và ghi lại tin cũ vào lịch sử vừa dọn.
   *
   * KHÔNG có lệnh tương ứng trong chat (goclaw có `/reset` nhưng phải giới hạn
   * "chỉ writer trong nhóm"). Bot này đọc tin người lạ, nên một lệnh xóa qua
   * chat là bề mặt tấn công không đáng đánh đổi - dashboard đã có mật khẩu.
   */
  .delete("/:threadId/history", async (c) => {
    const accountId = c.req.query("accountId") ?? "";
    if (!accountId) return c.json({ error: "Thiếu accountId" }, 400);
    const threadId = c.req.param("threadId");

    const tinDangCho = huyBatchCuaThread(`${accountId}:${threadId}`);
    const ketQua = await xoaNguCanhThread(accountId, threadId, {
      xoaTriNho: c.req.query("xoaTriNho") === "true",
    });

    return c.json({ ok: true, ...ketQua, tinDangCho });
  });

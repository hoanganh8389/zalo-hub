import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { TOOL_KEYS } from "../../agent/tools/index.js";
import {
  createAccount,
  deleteAccount,
  getAccount,
  listAccounts,
  updateAccount,
} from "../../config/account-store.js";
import { getAgent } from "../../config/agent-store.js";
import { dataDir } from "../../config/env.js";
import { backupAccountMemory, exportAccountGroups, importAccountGroups } from "../../conversation/memory-backup.js";
import { listAllMemoriesForAccount, saveMemoryFact } from "../../conversation/memory-store.js";
import { createLogger } from "../../shared/logger.js";
import { isAccountRunning, startAccount, stopAccount } from "../../zalo/account-manager.js";
import { getQrLoginStatus, startQrLogin } from "../../zalo/qr-login-manager.js";
import { REACTION_ICON_KEYS, REACTION_ICONS } from "../../zalo/reaction-icons.js";
import { hasCredentials } from "../../zalo/zalo-credential-store.js";
import { parseCtxEntry } from "../../agent/tools/tool-context.js"; // [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 B3

const log = createLogger("account-routes");

const idSchema = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "id phải là kebab-case");

const createSchema = z.object({
  id: idSchema,
  label: z.string().min(1).max(100),
  agentId: z.string().optional(),
});

const patchSchema = z.object({
  label: z.string().min(1).max(100).optional(),
  enabled: z.boolean().optional(),
  agentId: z.string().optional(),
  allowlist: z
    .object({ mode: z.enum(["all", "list"]), userIds: z.array(z.string()) })
    .optional(),
  groupRequireMention: z.boolean().optional(),
  respondToGroups: z.boolean().optional(),
  groupPassiveListen: z.boolean().optional(),
  autoReactEnabled: z.boolean().optional(),
  // Chặn icon lạ ngay ở API thay vì để rơi về mặc định lúc chạy
  autoReactIcon: z.enum(REACTION_ICON_KEYS as [string, ...string[]]).optional(),
  typingIndicatorEnabled: z.boolean().optional(),
  // Chặn key tool lạ ngay ở API - key sai âm thầm nằm trong DB sẽ không tắt gì cả
  // [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 B3 — + mục theo ngữ cảnh `zalo.owner|zalo.customer|zalo.group|channel.customer:<key>` (key vẫn phải có thật)
  disabledTools: z.array(z.string().max(80).refine((v) => (TOOL_KEYS as readonly string[]).includes(v) || (TOOL_KEYS as readonly string[]).includes(parseCtxEntry(v)?.key ?? ""), { message: "tool không có thật hoặc ngữ cảnh lạ" })).max(1000).optional(),
  // UID Zalo của chủ tài khoản - gate cho list_threads/read_thread. Chuỗi rỗng
  // hợp lệ (gỡ cấu hình, quay về fail-closed), không cần .min(1).
  ownerUserId: z.string().optional(),
  // Cho phép bot TỰ ĐỘNG kick tài khoản nghi spam dồn dập trong nhóm - mặc
  // định TẮT, xem group-flood-kick-scheduler.ts.
  autoKickFloodEnabled: z.boolean().optional(),
});

const importMemorySchema = z.object({
  format: z.literal("zalo-agent-memory-backup"),
  version: z.literal(1),
  facts: z.array(
    z.object({
      subjectId: z.string().min(1),
      content: z.string().min(1),
      learnedInThreadId: z.string().min(1),
      learnedInGroup: z.boolean(),
    }),
  ),
  // Optional - file Export từ TRƯỚC khi có phần nhóm vẫn Import được (không có
  // trường này = coi như không có nhóm nào để phục hồi).
  groups: z
    .array(
      z.object({
        threadId: z.string().min(1),
        threadType: z.number(),
        displayName: z.string(),
        summary: z.string().min(1),
      }),
    )
    .optional(),
});

const withStatus = (a: Awaited<ReturnType<typeof listAccounts>>[number]) => ({
  ...a,
  running: isAccountRunning(a.id),
  hasCredentials: hasCredentials(a.id),
});

/** /api/accounts - quản lý tài khoản Zalo từ dashboard (DB là source of truth) */
export const accountRoutes = new Hono()

  .get("/", async (c) => c.json({ items: (await listAccounts()).map(withStatus) }))

  // Danh sách reaction cho UI chọn - giữ 1 nguồn duy nhất ở server, tránh
  // frontend chép lại rồi lệch. Đặt trước route /:id để không bị nuốt.
  .get("/reaction-icons", (c) =>
    c.json({
      items: REACTION_ICON_KEYS.map((key) => ({
        key,
        emoji: REACTION_ICONS[key].emoji,
        label: REACTION_ICONS[key].label,
      })),
    }),
  )

  .post("/", async (c) => {
    const parsed = createSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);
    if (await getAccount(parsed.data.id)) return c.json({ error: "Account id đã tồn tại" }, 409);
    if (parsed.data.agentId && !(await getAgent(parsed.data.agentId))) {
      return c.json({ error: "Agent không tồn tại" }, 400);
    }

    const account = await createAccount(parsed.data);
    log.info({ accountId: account.id }, "Tạo account từ dashboard");
    return c.json({ account: withStatus(account) }, 201);
  })

  .patch("/:id", async (c) => {
    const id = c.req.param("id");
    const parsed = patchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);
    if (parsed.data.agentId && !(await getAgent(parsed.data.agentId))) {
      return c.json({ error: "Agent không tồn tại" }, 400);
    }

    const account = await updateAccount(id, parsed.data);
    if (!account) return c.json({ error: "Account không tồn tại" }, 404);

    // Toggle enabled tác động listener ngay; start fail (chưa login QR) không
    // phải lỗi của PATCH - trả warning để UI hiện, account vẫn ở trạng thái bật
    let warning: string | undefined;
    if (parsed.data.enabled === false) {
      stopAccount(id);
    } else if (parsed.data.enabled === true && !isAccountRunning(id)) {
      try {
        await startAccount(id);
      } catch (err) {
        warning = `Chưa chạy được: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    return c.json({ account: withStatus(account), warning });
  })

  /**
   * "Sao lưu" 1-click (rẻ, không LLM): quét mọi thread của account, thăng cấp
   * summary của chat 1-1 thành `memories`. Xem `memory-backup.ts`.
   */
  .post("/:id/backup-memory", async (c) => {
    const id = c.req.param("id");
    if (!(await getAccount(id))) return c.json({ error: "Account không tồn tại" }, 404);

    const result = await backupAccountMemory(id);
    log.info({ accountId: id, ...result }, "Sao lưu trí nhớ account");
    return c.json(result);
  })

  /**
   * Xuất TOÀN BỘ trí nhớ của account (chat 1-1 qua `memories` + nhóm qua
   * `threads.summary`) thành file JSON gọn - để mang TRỌN VẸN cả 1-1 lẫn nhóm
   * sang máy khác/DB khác (không giống "Sao lưu" chỉ ghi trong cùng DB, và
   * không chỉ dựa vào giả định thread_id nhóm tự sống lại). KHÔNG kèm
   * accountId gốc vào phần đọc lại của Import - mục đích chính là phục hồi
   * vào account KHÁC (đổi SIM), không phải khôi phục đúng account cũ.
   */
  .get("/:id/export-memory", async (c) => {
    const id = c.req.param("id");
    if (!(await getAccount(id))) return c.json({ error: "Account không tồn tại" }, 404);

    const facts = await listAllMemoriesForAccount(id);
    return c.json({
      format: "zalo-agent-memory-backup",
      version: 1,
      accountId: id,
      exportedAt: new Date().toISOString(),
      facts: facts.map((f) => ({
        subjectId: f.subjectId,
        content: f.content,
        learnedInThreadId: f.learnedInThreadId,
        learnedInGroup: f.learnedInGroup,
      })),
      groups: await exportAccountGroups(id),
    });
  })

  /**
   * Nạp file đã xuất ở trên vào 1 account (thường là account MỚI sau đổi
   * SIM). Dedup qua `saveMemoryFact` sẵn có - import lại file cũ nhiều lần
   * vẫn an toàn, không đẻ dòng trùng. Phần `groups` (nếu có) tạo/gộp lại đúng
   * `threads.summary` - xem `importAccountGroups`.
   */
  .post("/:id/import-memory", async (c) => {
    const id = c.req.param("id");
    if (!(await getAccount(id))) return c.json({ error: "Account không tồn tại" }, 404);

    const parsed = importMemorySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "File không đúng định dạng backup của zalo-agent" }, 400);

    let imported = 0;
    let unchanged = 0;
    for (const f of parsed.data.facts) {
      const ghi = await saveMemoryFact({ accountId: id, ...f });
      if (ghi.ghi) imported++;
      else unchanged++;
    }
    const { created: groupsCreated, merged: groupsMerged } = await importAccountGroups(id, parsed.data.groups ?? []);

    log.info({ accountId: id, imported, unchanged, groupsCreated, groupsMerged }, "Phục hồi trí nhớ từ file");
    return c.json({
      imported,
      unchanged,
      total: parsed.data.facts.length,
      groupsCreated,
      groupsMerged,
      groupsTotal: (parsed.data.groups ?? []).length,
    });
  })

  // Bắt đầu phiên login QR (idempotent - đang có phiên sống thì trả phiên đó)
  .post("/:id/login", async (c) => {
    const id = c.req.param("id");
    if (!(await getAccount(id))) return c.json({ error: "Account không tồn tại" }, 404);
    await startQrLogin(id);
    return c.json(await getQrLoginStatus(id));
  })

  // UI polling mỗi ~1.5s: trạng thái + ảnh QR (data URI) khi đang chờ quét
  .get("/:id/login/status", async (c) => c.json(await getQrLoginStatus(c.req.param("id"))))

  .delete("/:id", async (c) => {
    const id = c.req.param("id");
    stopAccount(id);
    if (!(await deleteAccount(id))) return c.json({ error: "Account không tồn tại" }, 404);

    // Xóa luôn credentials (cookie mã hóa) - account đã xóa thì không giữ chìa khóa.
    // History/contacts giữ lại để còn tra cứu.
    fs.rmSync(path.join(dataDir, "accounts", id), { recursive: true, force: true });
    log.info({ accountId: id }, "Xóa account + credentials từ dashboard");
    return c.json({ ok: true });
  });

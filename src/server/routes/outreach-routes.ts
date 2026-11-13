// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-17 01:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-C1 — `/api/outreach/*` cho trang Danh bạ của dashboard cell.
import { Hono } from "hono";
import { z } from "zod";
import { getAccount } from "../../config/account-store.js";
import { getTuningForAccount } from "../../config/runtime-tuning-settings.js";
import { readAccountSetting, writeAccountSetting } from "../../config/settings-cache.js";
import { clearDirectory, directorySyncedAt, listDirectory } from "../../outreach/directory-store.js";
import { syncDirectory, zaloDirectorySource } from "../../outreach/directory-sync.js";
import { SIGNATURE_ENABLED_KEY, SIGNATURE_NAME_KEY } from "../../outreach/outreach-signature.js";
import { listDraftsForAccount } from "../../outreach/outreach-store.js";
import { directoryForUi, logForUi } from "../../outreach/ui-shape.js";
import { tenantIdOf } from "../../tenant/tenant-registry.js";
import { getRunningAccountApi } from "../../zalo/account-manager.js";
import { getDb } from "../../db/index.js";
import { AN_NOI_DUNG, AN_TEN, anCuaAccount } from "../tenant-redact.js";

/**
 * Trang Danh bạ của dashboard (ops): CHỈ tên · loại · "đã từng nhắn / chưa" · UID 4 ký tự cuối (D120-15). Không số điện thoại, không
 * ảnh, KHÔNG có đường xuất. Số của tenant (key_id > 0) bị ẩn tên + nội dung như mọi trang khác của dashboard (DASHBOARD_TENANT_REDACT).
 */
const settingsSchema = z.object({ signatureName: z.string().max(80).optional(), signatureEnabled: z.boolean().optional() });

async function messagedSet(accountId: string): Promise<Set<string>> {
  const rows = await getDb().all<{ thread_id: string }>("SELECT DISTINCT thread_id FROM messages WHERE account_id = ? AND role = 'user'", [accountId]);
  return new Set(rows.map((r) => r.thread_id));
}

export const outreachRoutes = new Hono()
  .get("/directory", async (c) => {
    const acc = await getAccount((c.req.query("accountId") ?? "").trim());
    if (!acc) return c.json({ error: "Không có account này" }, 404);
    const enabled = getTuningForAccount(acc.id, "OUTREACH_DIRECTORY_SYNC_ENABLED");
    if (!enabled) return c.json({ enabled: false, syncedAt: "", items: [] });
    const rows = await listDirectory(acc.id);
    return c.json({
      enabled: true,
      syncedAt: await directorySyncedAt(acc.id),
      items: directoryForUi(rows, await messagedSet(acc.id), anCuaAccount(acc.id), AN_TEN),
    });
  })

  .post("/directory/sync", async (c) => {
    const acc = await getAccount((c.req.query("accountId") ?? "").trim());
    if (!acc) return c.json({ error: "Không có account này" }, 404);
    if (!getTuningForAccount(acc.id, "OUTREACH_DIRECTORY_SYNC_ENABLED")) {
      await clearDirectory(acc.id);
      return c.json({ error: 'Đang tắt "Giữ danh bạ Zalo để gửi thay" (Cấu hình → Lịch hẹn)' }, 409);
    }
    const api = getRunningAccountApi(acc.id);
    if (!api) return c.json({ error: "Account chưa kết nối Zalo" }, 409);
    const r = await syncDirectory(acc.id, zaloDirectorySource(api));
    return r.ok ? c.json({ ok: true, friends: r.friends, groups: r.groups, syncedAt: r.at }) : c.json({ error: r.reason }, 502);
  })

  .get("/log", async (c) => {
    const acc = await getAccount((c.req.query("accountId") ?? "").trim());
    if (!acc) return c.json({ error: "Không có account này" }, 404);
    const limit = Number(c.req.query("limit") ?? 100);
    const drafts = await listDraftsForAccount(acc.id, Number.isFinite(limit) ? limit : 100);
    return c.json({ items: logForUi(drafts, anCuaAccount(acc.id), AN_TEN, AN_NOI_DUNG) });
  })

  .get("/settings", async (c) => {
    const acc = await getAccount((c.req.query("accountId") ?? "").trim());
    if (!acc) return c.json({ error: "Không có account này" }, 404);
    return c.json({
      signatureName: readAccountSetting(acc.id, SIGNATURE_NAME_KEY) ?? "",
      signatureEnabled: readAccountSetting(acc.id, SIGNATURE_ENABLED_KEY) !== "0",
      ownerConfigured: !!acc.ownerUserId,
      maxPerDay: getTuningForAccount(acc.id, "OUTREACH_MAX_PER_DAY"),
    });
  })

  .put("/settings", async (c) => {
    const acc = await getAccount((c.req.query("accountId") ?? "").trim());
    if (!acc) return c.json({ error: "Không có account này" }, 404);
    const parsed = settingsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ" }, 400);
    const tenantId = tenantIdOf(acc.id);
    if (parsed.data.signatureName !== undefined) await writeAccountSetting(acc.id, tenantId, SIGNATURE_NAME_KEY, parsed.data.signatureName.trim());
    if (parsed.data.signatureEnabled !== undefined) await writeAccountSetting(acc.id, tenantId, SIGNATURE_ENABLED_KEY, parsed.data.signatureEnabled ? "1" : "0");
    return c.json({ ok: true });
  });

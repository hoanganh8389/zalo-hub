// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-17 11:26 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B13 — site client đọc danh bạ (CRM contacts) + sổ gửi thay (admin trace), D120-17/18.
// [2026-10-17 01:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-H1 — thêm dạng /wp/brain/{directory,outreach}/… để đi qua relay brain/* sẵn có của Hub.
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AccountConfig } from "../../config/account-store.js";
import { getTuningForAccount } from "../../config/runtime-tuning-settings.js";
import { readAccountSetting, writeAccountSetting } from "../../config/settings-cache.js";
import { clearDirectory, directorySyncedAt, listDirectory } from "../../outreach/directory-store.js";
import { syncDirectory, zaloDirectorySource } from "../../outreach/directory-sync.js";
import { hasInboundFrom, listDraftsForAccount } from "../../outreach/outreach-store.js";
import { SIGNATURE_ENABLED_KEY, SIGNATURE_NAME_KEY } from "../../outreach/outreach-signature.js";
import { audit } from "../../tenant/audit-log.js";
import { accountOfTenant, notFoundAccount, type WpEnv } from "../middleware.js";
import { wpRuntime } from "../runtime.js";

/**
 * Máy-với-máy (Bearer cell secret + tenant header, qua Hub): trả UID ĐẦY ĐỦ để site gắn vào CRM contacts.
 * Che UID / số điện thoại là việc của GIAO DIỆN (D120-15); không route nào ở đây trả số điện thoại, ảnh, ngày sinh (D120-19).
 *
 * Hai dạng đường, cùng một handler:
 *   /wp/accounts/:id/directory · /directory/sync · /outreach/log · /outreach/settings      (gọi thẳng cell)
 *   /wp/brain/directory · /brain/directory/sync · /brain/outreach/log · /brain/outreach/settings  ?accountId=…
 *       ↑ dạng Hub đang chuyển tiếp: `zalo-personal-bridge/brain/<path>` → cell `/wp/brain/<path>?accountId=<bridge id>`
 *         (Hub chỉ cần thêm `directory`, `outreach` vào BRAIN_ROOTS).
 */
const settingsSchema = z.object({
  signature_name: z.string().max(80).optional(),
  signature_enabled: z.boolean().optional(),
});

type C = Context<WpEnv>;
type Handler = (c: C, acc: AccountConfig) => Promise<Response>;

const getDirectory: Handler = async (c, acc) => {
  if (!getTuningForAccount(acc.id, "OUTREACH_DIRECTORY_SYNC_ENABLED")) {
    return c.json({ ok: true, account_id: acc.id, enabled: false, synced_at: "", entries: [] });
  }
  const rows = await listDirectory(acc.id);
  const entries = [];
  for (const r of rows) {
    entries.push({ uid: r.uid, kind: r.kind, display_name: r.displayName, member_count: r.memberCount, has_messaged: await hasInboundFrom(acc.id, r.uid) });
  }
  return c.json({ ok: true, account_id: acc.id, enabled: true, synced_at: await directorySyncedAt(acc.id), entries });
};

const postSync: Handler = async (c, acc) => {
  const t = c.get("tenant");
  if (!getTuningForAccount(acc.id, "OUTREACH_DIRECTORY_SYNC_ENABLED")) {
    await clearDirectory(acc.id);
    return c.json({ ok: false, error: "directory_disabled" }, 409);
  }
  const api = wpRuntime().getRunningAccountApi(acc.id);
  if (!api) return c.json({ ok: false, error: "session_unavailable" }, 409);
  const r = await syncDirectory(acc.id, zaloDirectorySource(api));
  await audit({ tenantId: t.keyId, accountId: acc.id, action: "outreach.directory_sync", detail: r.ok ? { friends: r.friends, groups: r.groups } : { error: r.reason }, requestId: t.requestId });
  return r.ok ? c.json({ ok: true, friends: r.friends, groups: r.groups, synced_at: r.at }) : c.json({ ok: false, error: "directory_unavailable", message: r.reason }, 502);
};

const getLog: Handler = async (c, acc) => {
  const limit = Number(c.req.query("limit") ?? 100);
  const since = (c.req.query("since") ?? "").trim();
  const drafts = await listDraftsForAccount(acc.id, Number.isFinite(limit) ? limit : 100, since);
  return c.json({
    ok: true,
    account_id: acc.id,
    items: drafts.map((d) => ({
      id: d.id,
      code: d.code,
      requested_by: d.ownerThreadId,
      status: d.status,
      recipients: d.recipients.map((r) => ({ uid: r.threadId, kind: r.threadType === 1 ? "group" : "friend", display_name: r.name, ...(r.body ? { body: r.body } : {}) })),
      body: d.body,
      signature: d.signature,
      attachment: d.attachment ? d.attachment.fileName : "",
      send_at: d.sendAt,
      results: d.results.map((x) => ({ uid: x.threadId, display_name: x.name, status: x.status, reason: x.reason ?? "", at: x.at, ...(x.jobId ? { job_id: x.jobId } : {}) })),
      error_code: d.errorCode,
      created_at: d.createdAt,
      decided_at: d.decidedAt,
      expires_at: d.expiresAt,
    })),
  });
};

const getSettings: Handler = async (c, acc) =>
  c.json({ ok: true, signature_name: readAccountSetting(acc.id, SIGNATURE_NAME_KEY) ?? "", signature_enabled: readAccountSetting(acc.id, SIGNATURE_ENABLED_KEY) !== "0" });

const putSettings: Handler = async (c, acc) => {
  const t = c.get("tenant");
  const parsed = settingsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ ok: false, error: "invalid_outreach_settings", issues: parsed.error.issues }, 400);
  if (parsed.data.signature_name !== undefined) await writeAccountSetting(acc.id, t.keyId, SIGNATURE_NAME_KEY, parsed.data.signature_name.trim());
  if (parsed.data.signature_enabled !== undefined) await writeAccountSetting(acc.id, t.keyId, SIGNATURE_ENABLED_KEY, parsed.data.signature_enabled ? "1" : "0");
  await audit({ tenantId: t.keyId, accountId: acc.id, action: "outreach.settings", detail: parsed.data, requestId: t.requestId });
  return c.json({ ok: true });
};

/** Số theo id trong ĐƯỜNG DẪN (dạng gọi thẳng) */
const byPath = (h: Handler) => async (c: C) => {
  const acc = await accountOfTenant(c, c.req.param("id") ?? "");
  return acc ? h(c, acc) : notFoundAccount(c);
};
/** Số theo `accountId` trên query (dạng relay brain/* của Hub) */
const byQuery = (h: Handler) => async (c: C) => {
  const acc = await accountOfTenant(c, (c.req.query("accountId") ?? "").trim());
  return acc ? h(c, acc) : notFoundAccount(c);
};

export const outreachRoutes = new Hono<WpEnv>()
  .get("/accounts/:id/directory", byPath(getDirectory))
  .post("/accounts/:id/directory/sync", byPath(postSync))
  .get("/accounts/:id/outreach/log", byPath(getLog))
  .get("/accounts/:id/outreach/settings", byPath(getSettings))
  .put("/accounts/:id/outreach/settings", byPath(putSettings))
  .get("/brain/directory", byQuery(getDirectory))
  .post("/brain/directory/sync", byQuery(postSync))
  .get("/brain/outreach/log", byQuery(getLog))
  .get("/brain/outreach/settings", byQuery(getSettings))
  .put("/brain/outreach/settings", byQuery(putSettings))
  // client site (BizCity_LLM_Client) chỉ có GET/POST ⇒ POST cùng nghĩa với PUT
  .post("/brain/outreach/settings", byQuery(putSettings));

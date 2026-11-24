import { Hono } from "hono";
import { z } from "zod";
import {
  ACCOUNT_PLATFORMS,
  createAccount,
  deleteAccount,
  listAccounts,
  listAccountsOfTenant,
  updateAccount,
  type AccountConfig,
  type AccountPlatform,
} from "../../config/account-store.js";
import { env } from "../../config/env.js";
import { getTenant, setAcceptedPlatforms, tenantAcceptsPlatform } from "../../tenant/tenant-store.js";
import { createAgent, getAgent, tenantAgentId } from "../../config/agent-store.js";
import { deleteAllAccountSettings } from "../../config/settings-cache.js";
import { audit } from "../../tenant/audit-log.js";
import { fail } from "../errors.js";
import { accountOfTenant, newAccountId, notFoundAccount, type WpEnv } from "../middleware.js";
import { wpRuntime } from "../runtime.js";

/**
 * `/wp/accounts` parity zca (`wpRoutes.ts`): hình dạng response giữ y hệt
 * (`{ok, account:{id,label,type,status,zaloUid,zaloOaId}}`) để Hub relay
 * không phải sửa. Khác zca: mọi account gắn `tenant_id` = key của header, và
 * danh sách CHỈ trả account của tenant đó.
 *
 * `PUT /wp/accounts/:id/ai-enabled` (HB-11, D-L36): Hub đặt `ai_enabled=0`
 * cho số vượt hạn mức gói - cell ngừng gọi LLM nhưng vẫn forward tin.
 */

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

export function projectAccount(a: AccountConfig, running: boolean) {
  return {
    id: a.id,
    label: a.label,
    type: "personal" as const,
    status: running ? "connected" : a.status,
    zaloUid: a.zaloUid || null,
    zaloOaId: null,
    provider: "zalo_hub" as const,
    ai_enabled: a.aiEnabled,
    mode: a.mode,
    agent_ref: "",
    draining: a.draining,
    // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z10 (zalo-hub-bridge/1.3): chỉ nick Facebook mang thêm trường ⇒ trả lời cho số Zalo
    // giữ y hình dạng 1.0 (fixture accounts.create); site / Hub cũ không gặp khoá lạ.
    ...(a.platform === "facebook_personal" ? { platform: a.platform, fbUid: a.fbUid || null } : {}),
  };
}

/**
 * PHASE-017 — ba cổng trước khi tạo nick Facebook: cell bật (D017-2), site đã khai nhận Facebook (D017-5),
 * còn chỗ trên cell (`FB_MAX_ACCOUNTS`, theo RAM). Giới hạn theo gói của tenant là việc của Hub (Q017-5).
 */
async function chanTaoFacebook(keyId: number, contract: string | undefined): Promise<{ code: string; message: string } | null> {
  if (!env.FB_PERSONAL_ENABLED) return { code: "platform_disabled", message: "Cell này chưa bật Facebook cá nhân" };
  // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 017.12 — lệnh tạo nick Facebook theo hợp đồng 1.3 CHÍNH LÀ lời khai nhận Facebook của site:
  // Hub chỉ chuyển lệnh này sau khi đã xét quyền gói, và chỉ Zalo Brain biết Facebook mới gửi được. Không có nó thì site có nick ĐẦU TIÊN là Facebook
  // kẹt vĩnh viễn: config_bundle chỉ tới được cell đang giữ số của site (Hub handle_config_relay), mà chưa có số nào. Lệnh không kèm 1.3 vẫn bị chặn.
  if (contract === "zalo-hub-bridge/1.3" && !(await tenantAcceptsPlatform(keyId, "facebook_personal"))) {
    const t = await getTenant(keyId);
    await setAcceptedPlatforms(keyId, [...(t?.acceptsPlatforms ?? []), "facebook_personal"]);
  }
  if (!(await tenantAcceptsPlatform(keyId, "facebook_personal"))) {
    return { code: "platform_not_accepted", message: "Site chưa khai nhận Facebook cá nhân (config_bundle 1.3 accepts_platforms)" };
  }
  const dangCo = (await listAccounts()).filter((a) => a.platform === "facebook_personal").length;
  if (dangCo >= env.FB_MAX_ACCOUNTS) return { code: "platform_capacity", message: `Cell đã đủ ${env.FB_MAX_ACCOUNTS} nick Facebook` };
  return null;
}

const createSchema = z.object({
  label: z.string().min(1).max(100),
  // Hub sinh bridge id dạng SỐ (D-L40) và gửi JSON number - nhận cả hai
  account_id: z
    .union([z.string(), z.number().int().positive()])
    .transform((v) => String(v))
    .pipe(z.string().regex(ID_RE).max(64))
    .optional(),
  agent_ref: z.string().max(191).optional(),
  contract: z.string().optional(),
  // PHASE-017 (1.3): vắng = Zalo như cũ
  platform: z.enum(ACCOUNT_PLATFORMS as [AccountPlatform, ...AccountPlatform[]]).default("zalo_personal"),
});

/** Agent mặc định RIÊNG của tenant - account tenant không bao giờ dùng agent của cell */
async function ensureTenantDefaultAgent(keyId: number): Promise<string> {
  const id = tenantAgentId(keyId, "default");
  if (!(await getAgent(id))) {
    await createAgent({ id, name: `Trợ lý (tenant ${keyId})`, persona: "", tenantId: keyId, agentRef: "default" });
  }
  return id;
}

export const accountRoutes = new Hono<WpEnv>()
  .get("/accounts", async (c) => {
    const t = c.get("tenant");
    const rt = wpRuntime();
    const accounts = await listAccountsOfTenant(t.keyId);
    return c.json({ ok: true, accounts: accounts.map((a) => projectAccount(a, rt.isAccountRunning(a.id))) });
  })

  .post("/accounts", async (c) => {
    const t = c.get("tenant");
    const parsed = createSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ ok: false, error: "label_required", issues: parsed.error.issues }, 400);
    const id = parsed.data.account_id ?? newAccountId();
    // Account id là toàn cục trong cell - trùng (kể cả của tenant khác) ⇒ 409, không lộ tenant nào
    const { getAccount } = await import("../../config/account-store.js");
    if (await getAccount(id)) return fail(c, 409, "account_exists", "account id đã tồn tại");
    const platform = parsed.data.platform;
    if (platform === "facebook_personal") {
      const chan = await chanTaoFacebook(t.keyId, parsed.data.contract);
      if (chan) return fail(c, 409, chan.code, chan.message);
    }

    let agentId = await ensureTenantDefaultAgent(t.keyId);
    if (parsed.data.agent_ref) {
      const ref = tenantAgentId(t.keyId, parsed.data.agent_ref);
      if (await getAgent(ref)) agentId = ref;
    }
    let account = await createAccount({ id, label: parsed.data.label, agentId, tenantId: t.keyId, platform });
    if (platform === "facebook_personal") {
      // Nick FB mới: chưa đăng nhập (Z7). P1 không có AI tự trả lời trên Facebook (D017-7)
      account = (await updateAccount(id, { status: "auth_required", aiEnabled: false, mode: "manual" }))!;
    }
    await audit({ tenantId: t.keyId, accountId: id, action: "account.create", requestId: t.requestId });
    return c.json({ ok: true, account: projectAccount(account, false) });
  })

  .delete("/accounts/:id", async (c) => {
    const t = c.get("tenant");
    const acc = await accountOfTenant(c, c.req.param("id"));
    if (!acc) return notFoundAccount(c);
    const rt = wpRuntime();
    rt.stopAccount(acc.id);
    // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 — nick Facebook: dừng bridge + huỷ lượt đăng nhập đang mở; deleteCredentials bên dưới xoá cả fb-session.enc / fb-device.enc
    if (acc.platform === "facebook_personal") {
      await (await import("../../facebook/fb-account-manager.js")).stopFbAccount(acc.id);
      await (await import("../../facebook/fb-login-registry.js")).cancelFbLogin(acc.id);
    }
    await deleteAccount(acc.id);
    await deleteAllAccountSettings(acc.id);
    // Xóa luôn credentials (cookie mã hóa) - account đã xóa thì không giữ chìa khóa.
    // History/contacts giữ lại để còn tra cứu (xoá hẳn khi xoá tenant, 1c-5).
    rt.deleteCredentials(acc.id);
    await audit({ tenantId: t.keyId, accountId: acc.id, action: "account.delete", requestId: t.requestId });
    return c.json({ ok: true });
  })

  .put("/accounts/:id/ai-enabled", async (c) => {
    const t = c.get("tenant");
    const acc = await accountOfTenant(c, c.req.param("id"));
    if (!acc) return notFoundAccount(c);
    const body = (await c.req.json().catch(() => null)) as { enabled?: unknown } | null;
    if (!body || typeof body.enabled !== "boolean") return fail(c, 400, "invalid_param", "enabled must be boolean");
    await updateAccount(acc.id, { aiEnabled: body.enabled });
    await audit({ tenantId: t.keyId, accountId: acc.id, action: "account.ai_enabled", detail: { enabled: body.enabled }, requestId: t.requestId });
    return c.json({ ok: true, account_id: acc.id, ai_enabled: body.enabled });
  })

  // ── Nhóm / hồ sơ (1a: group-members, group-info; 1c-7: user-profile, history) ──
  .get("/accounts/:id/group-members", async (c) => {
    const acc = await accountOfTenant(c, c.req.param("id"));
    if (!acc) return notFoundAccount(c);
    const groupId = (c.req.query("groupId") ?? "").trim();
    if (!groupId) return c.json({ ok: false, error: "invalid_group_members_request" }, 400);
    const api = wpRuntime().getRunningAccountApi(acc.id);
    if (!api) return c.json({ ok: false, success: false, _degraded: true, code: "group_members_session_unavailable", profiles: [] });
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const info: any = await api.getGroupInfo(groupId);
      const g = info?.gridInfoMap?.[groupId] ?? {};
      const memberIds: string[] = Array.isArray(g.memVerList)
        ? g.memVerList.map((m: string) => String(m).split("_")[0])
        : Array.isArray(g.memberIds)
          ? g.memberIds.map(String)
          : [];
      let members: unknown[] = [];
      if (memberIds.length > 0) {
        const profiles = await api.getGroupMembersInfo(memberIds.slice(0, 500));
        members = Object.values(profiles?.profiles ?? {}).map((p) => ({
          id: p.id,
          display_name: p.displayName,
          zalo_name: p.zaloName,
          avatar: p.avatar,
          is_admin: Array.isArray(g.adminIds) && g.adminIds.includes(p.id),
          is_creator: g.creatorId === p.id,
        }));
      }
      return c.json({ ok: true, success: true, account_id: acc.id, group_id: groupId, members, provider_method: "getGroupInfo|getGroupMembersInfo" });
    } catch {
      return c.json({ ok: false, success: false, _degraded: true, code: "group_members_unavailable", profiles: [], provider_method: "getGroupInfo|getGroupMembersInfo" });
    }
  })

  .get("/accounts/:id/group-info", async (c) => {
    const acc = await accountOfTenant(c, c.req.param("id"));
    if (!acc) return notFoundAccount(c);
    const groupId = (c.req.query("groupId") ?? "").trim();
    if (!groupId) return c.json({ ok: false, error: "invalid_group_info_request" }, 400);
    const api = wpRuntime().getRunningAccountApi(acc.id);
    if (!api) return c.json({ ok: false, success: false, _degraded: true, code: "group_info_session_unavailable", group_name: "" });
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const info: any = await api.getGroupInfo(groupId);
      const g = info?.gridInfoMap?.[groupId] ?? {};
      return c.json({ ok: true, success: true, account_id: acc.id, group_id: groupId, group_name: String(g.name ?? ""), avatar_url: String(g.avt ?? g.fullAvt ?? ""), total_member: g.totalMember ?? null, provider_method: "getGroupInfo" });
    } catch {
      return c.json({ ok: false, success: false, _degraded: true, code: "group_info_unavailable", group_name: "", avatar_url: "", provider_method: "getGroupInfo" });
    }
  })

  .get("/accounts/:id/user-profile", async (c) => {
    const acc = await accountOfTenant(c, c.req.param("id"));
    if (!acc) return notFoundAccount(c);
    const userId = (c.req.query("userId") ?? "").trim();
    if (!/^\d{5,32}$/.test(userId)) return c.json({ ok: false, error: "invalid_user_profile_request" }, 400);
    const api = wpRuntime().getRunningAccountApi(acc.id);
    if (!api) return c.json({ ok: false, success: false, _degraded: true, code: "user_profile_session_unavailable", display_name: "", avatar_url: "" });
    try {
      const r = await api.getUserInfo(userId);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const p: any = r?.changed_profiles?.[userId] ?? Object.values(r?.changed_profiles ?? {})[0] ?? {};
      return c.json({ ok: true, success: true, account_id: acc.id, display_name: String(p.displayName ?? p.zaloName ?? ""), avatar_url: String(p.avatar ?? ""), provider_method: "getUserInfo" });
    } catch {
      return c.json({ ok: false, success: false, _degraded: true, code: "user_profile_unavailable", display_name: "", avatar_url: "", provider_method: "getUserInfo" });
    }
  })

  .get("/accounts/:id/history/groups", async (c) => {
    const acc = await accountOfTenant(c, c.req.param("id"));
    if (!acc) return notFoundAccount(c);
    const api = wpRuntime().getRunningAccountApi(acc.id);
    if (!api) return c.json({ ok: false, success: false, _degraded: true, code: "history_session_unavailable", groups: [] });
    try {
      const r = (await api.getAllGroups()) as { gridVerMap?: Record<string, unknown> };
      const ids = Object.keys(r?.gridVerMap ?? {});
      // `threadRef` = chính group id: cell không ký ref như zca; Hub relay nguyên
      // chuỗi này vào `history/group?threadRef=` nên vòng đi-về vẫn khớp.
      return c.json({ ok: true, success: true, experimental: true, scope: { account_id: acc.id, thread_kind: "group" }, groups: ids.map((id) => ({ group_id: id, threadRef: id, thread_ref: id })) });
    } catch {
      return c.json({ ok: false, success: false, _degraded: true, code: "history_unavailable", groups: [] });
    }
  })

  .get("/accounts/:id/history/group", async (c) => {
    const acc = await accountOfTenant(c, c.req.param("id"));
    if (!acc) return notFoundAccount(c);
    const groupId = (c.req.query("groupId") ?? c.req.query("threadRef") ?? "").trim();
    const countRaw = Number(c.req.query("count") ?? 20);
    const count = Math.min(Math.max(Number.isFinite(countRaw) ? Math.floor(countRaw) : 20, 1), 50);
    if (!/^\d{3,32}$/.test(groupId)) return c.json({ ok: false, error: "invalid_group_history_request" }, 400);
    const api = wpRuntime().getRunningAccountApi(acc.id);
    if (!api) return c.json({ ok: false, success: false, _degraded: true, code: "history_session_unavailable", messages: [], has_more: false, next_cursor: null });
    try {
      const page = (await api.getGroupChatHistory(groupId, count)) as unknown;
      return c.json({ ok: true, success: true, experimental: true, scope: { account_id: acc.id, thread_kind: "group" }, page, next_cursor: null, has_more: false });
    } catch {
      return c.json({ ok: false, success: false, _degraded: true, code: "history_unavailable", messages: [], has_more: false, next_cursor: null });
    }
  })

  // ── OA ở lại zca (01 §5.2) ──
  .post("/accounts/oa", (c) => c.json({ ok: false, code: "not_supported", error: "not_supported", message: "Zalo OA không hỗ trợ trên zalo-hub - dùng zca" }, 400))
  .all("/oa/*", (c) => c.json({ ok: false, code: "not_supported", error: "not_supported", message: "Zalo OA không hỗ trợ trên zalo-hub - dùng zca" }, 400));

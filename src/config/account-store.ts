import { getDb, nowIso } from "../db/index.js";
import { ACCOUNT_OWNED_TABLES } from "../db/migrations/tenant-integrity.js";
import { markPresence } from "../brain-core/presence/presence-store.js";
import { createLogger } from "../shared/logger.js";
import { forgetAccount, setTenantOf, tenantIdOf } from "../tenant/tenant-registry.js";
import { createAgent, ensureDefaultAgent, getAgent, tenantAgentId } from "./agent-store.js";
import { readAccountsSeedFile } from "./accounts.js";
import { parseDisabledTools } from "./parse-disabled-tools.js";
import { parseOwnerAgentJson, type OwnerAgentBlock } from "./owner-agent-block.js";
import { deleteAllAccountSettings } from "./settings-cache.js";

const log = createLogger("account-store");

/** Trạng thái phiên Zalo theo từ vựng zca (01 §5.2 / 10 §3) - Hub và WP đọc y hệt zca */
export type AccountStatus = "pending_qr" | "connected" | "expired" | "logged_out"
  // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 — chỉ Facebook cá nhân dùng: cần đăng nhập lại / Facebook giữ kiểm tra (dừng hẳn) / chạy nhưng thiếu (vd site chưa nhận FB)
  | "auth_required" | "checkpoint" | "degraded";

export const ACCOUNT_STATUSES: readonly AccountStatus[] = ["pending_qr", "connected", "expired", "logged_out", "auth_required", "checkpoint", "degraded"];

/** PHASE-017 — nền tảng của số / nick. Tên luôn có hậu tố `_personal` (D017-8: Fanpage không đi đường này). */
export type AccountPlatform = "zalo_personal" | "facebook_personal";
export const ACCOUNT_PLATFORMS: readonly AccountPlatform[] = ["zalo_personal", "facebook_personal"];

/** `auto` bot trả lời; `hybrid` bot trả lời trừ khi thread bị pause/tắt; `manual` bot im hẳn (01 §5.5) */
export type AccountMode = "auto" | "hybrid" | "manual";

/** Giờ trực theo `office_hours_json` của binding WP (01 §5.5) - rỗng = luôn trực */
export type OfficeHours = {
  enabled: boolean;
  /** key = 0..6 (CN..T7) hoặc mon..sun; value = [["08:00","17:00"], …] */
  days: Record<string, [string, string][]>;
  timezone?: string;
};

/** Tài khoản Zalo (kênh). Não nằm ở agent, trỏ qua agentId. */
export type AccountConfig = {
  id: string;
  label: string;
  enabled: boolean;
  agentId: string;
  allowlist: { mode: "all" | "list"; userIds: string[] };
  groupRequireMention: boolean;
  respondToGroups: boolean;
  groupPassiveListen: boolean;
  /** Thả reaction ngay khi nhận tin để người nhắn biết bot đã thấy */
  autoReactEnabled: boolean;
  /** Key trong REACTION_ICONS (zalo/reaction-icons.ts) */
  autoReactIcon: string;
  /** Báo "đang nhập" trong lúc agent xử lý */
  typingIndicatorEnabled: boolean;
  /**
   * Key các tool bị tắt trên trang Tools (danh sách trắng ngược: mặc định
   * mọi tool bật, tắt cái nào ghi cái đó - tool MỚI thêm vào registry tự bật
   * cho account cũ, không cần migration).
   */
  disabledTools: string[];
  /**
   * UID Zalo của CHỦ tài khoản - gate cho tool đọc chéo thread (list_threads,
   * read_thread). Rỗng = chưa cấu hình, những tool đó tự chặn hết (fail-closed).
   */
  ownerUserId: string;
  /**
   * Cho phép bot TỰ ĐỘNG kick tài khoản bị nghi là bot rác/spam dồn dập trong
   * nhóm (group-flood-kick-scheduler.ts). Mặc định TẮT - khác auto_react_enabled
   * (mặc định BẬT) vì đây là hành động khó đảo ngược, ảnh hưởng người thật.
   * Cảnh báo dồn dập (tag admin thật) vẫn LUÔN chạy bất kể cờ này.
   */
  autoKickFloodEnabled: boolean;

  // ===== PHASE-0.80 · tenant (T-1′) =====
  /** exact `key_id` của Hub; 0 = cell-local (bản cài đơn chủ, không qua Hub) */
  tenantId: number;
  mode: AccountMode;
  /** null = không cấu hình giờ trực */
  officeHours: OfficeHours | null;
  /** Nhân viên gõ tay ⇒ bot tự pause thread (1a-7). Tắt = nhân viên và bot cùng trả lời. */
  pauseOnManualReply: boolean;
  /** Hub đặt `ai_enabled=0` cho số vượt hạn mức gói (D-L36) - cell không gọi LLM nhưng vẫn forward */
  aiEnabled: boolean;
  status: AccountStatus;
  /** Zalo uid của chính nick sau khi đăng nhập - một uid không sống ở hai tenant */
  zaloUid: string;
  /** Đang drain để chuyển cell (1c-9): không nhận listener, chỉ xả outbox */
  draining: boolean;
  /**
   * PHASE-0.87 BC-2 - bundle `owner_agent` (principal/modes/capture). null = bundle chưa gửi ⇒ số chỉ có lượt khách.
   * Optional để fixture/test cũ dựng AccountConfig tay vẫn hợp lệ (vắng = null).
   */
  ownerAgent?: OwnerAgentBlock | null;
  /** PHASE-017 — vắng = zalo_personal (fixture cũ dựng tay). Không đổi sau khi tạo. */
  platform?: AccountPlatform;
  /** PHASE-017 — uid Facebook sau khi đăng nhập; rỗng với Zalo */
  fbUid?: string;
};

type Row = {
  id: string;
  label: string;
  enabled: number;
  agent_id: string;
  allowlist_mode: "all" | "list";
  allowlist_user_ids: string | null;
  group_require_mention: number;
  respond_to_groups: number;
  group_passive_listen: number;
  auto_react_enabled: number;
  auto_react_icon: string;
  typing_indicator_enabled: number;
  disabled_tools: string | null;
  owner_user_id: string;
  auto_kick_flood_enabled: number;
  tenant_id: number;
  mode: string;
  office_hours: string | null;
  pause_on_manual_reply: number;
  ai_enabled: number;
  status: string;
  zalo_uid: string;
  draining: number;
  owner_agent_json: string | null;
  platform: string | null;
  fb_uid: string | null;
};

function parseOfficeHours(raw: string | null): OfficeHours | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as OfficeHours;
    return v && typeof v === "object" && v.days ? { enabled: Boolean(v.enabled), days: v.days, timezone: v.timezone } : null;
  } catch {
    return null;
  }
}

function parseIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

const toConfig = (r: Row): AccountConfig => ({
  id: r.id,
  label: r.label,
  enabled: r.enabled === 1,
  agentId: r.agent_id,
  allowlist: { mode: r.allowlist_mode, userIds: parseIds(r.allowlist_user_ids) },
  groupRequireMention: r.group_require_mention === 1,
  respondToGroups: r.respond_to_groups === 1,
  groupPassiveListen: r.group_passive_listen === 1,
  autoReactEnabled: r.auto_react_enabled === 1,
  autoReactIcon: r.auto_react_icon,
  typingIndicatorEnabled: r.typing_indicator_enabled === 1,
  disabledTools: parseDisabledTools(r.disabled_tools ?? "[]"),
  ownerUserId: r.owner_user_id,
  autoKickFloodEnabled: r.auto_kick_flood_enabled === 1,
  tenantId: Number(r.tenant_id),
  mode: (["auto", "hybrid", "manual"].includes(r.mode) ? r.mode : "auto") as AccountMode,
  officeHours: parseOfficeHours(r.office_hours),
  pauseOnManualReply: r.pause_on_manual_reply === 1,
  aiEnabled: r.ai_enabled === 1,
  status: ((ACCOUNT_STATUSES as readonly string[]).includes(r.status) ? r.status : "logged_out") as AccountStatus,
  zaloUid: r.zalo_uid ?? "",
  draining: r.draining === 1,
  ownerAgent: parseOwnerAgentJson(r.owner_agent_json),
  platform: r.platform === "facebook_personal" ? "facebook_personal" : "zalo_personal",
  fbUid: r.fb_uid ?? "",
});

const SELECT = `SELECT id, label, enabled, agent_id, allowlist_mode, allowlist_user_ids,
                       group_require_mention, respond_to_groups, group_passive_listen,
                       auto_react_enabled, auto_react_icon, typing_indicator_enabled,
                       disabled_tools, owner_user_id, auto_kick_flood_enabled,
                       tenant_id, mode, office_hours, pause_on_manual_reply, ai_enabled,
                       status, zalo_uid, draining, owner_agent_json, platform, fb_uid
                FROM accounts`;

export async function listAccounts(): Promise<AccountConfig[]> {
  return (await getDb().all<Row>(`${SELECT} ORDER BY id`)).map(toConfig);
}

export async function listEnabledAccounts(): Promise<AccountConfig[]> {
  return (await listAccounts()).filter((a) => a.enabled);
}

/** Account của MỘT tenant - đường duy nhất `/wp/accounts` được liệt kê (không lộ tenant khác) */
export async function listAccountsOfTenant(tenantId: number): Promise<AccountConfig[]> {
  return (await getDb().all<Row>(`${SELECT} WHERE tenant_id = ? ORDER BY id`, [tenantId])).map(toConfig);
}

export async function getAccount(id: string): Promise<AccountConfig | null> {
  const row = await getDb().get<Row>(`${SELECT} WHERE id = ?`, [id]);
  return row ? toConfig(row) : null;
}

/** Account theo Zalo uid đã đăng nhập - kiểm "một uid không sống ở hai tenant" (10 §2) */
export async function findAccountByZaloUid(zaloUid: string): Promise<AccountConfig | null> {
  if (!zaloUid) return null;
  const row = await getDb().get<Row>(`${SELECT} WHERE zalo_uid = ? LIMIT 1`, [zaloUid]);
  return row ? toConfig(row) : null;
}

export async function createAccount(input: {
  id: string;
  label: string;
  agentId?: string;
  tenantId?: number;
  platform?: AccountPlatform;
}): Promise<AccountConfig> {
  const tenantId = input.tenantId ?? 0;
  let agentId: string;
  if (input.agentId && (await getAgent(input.agentId))) {
    agentId = input.agentId;
  } else if (tenantId > 0) {
    // Account của tenant KHÔNG BAO GIỜ rơi về agent của cell (persona/khoá của cell): dùng
    // agent mặc định riêng của tenant, tạo nếu chưa có (DB cũng chặn: agent_tenant_mismatch)
    agentId = tenantAgentId(tenantId, "default");
    if (!(await getAgent(agentId))) {
      await createAgent({ id: agentId, name: `Trợ lý (tenant ${tenantId})`, persona: "", tenantId, agentRef: "default" });
    }
  } else {
    agentId = (await ensureDefaultAgent()).id;
  }
  await getDb().run(
    `INSERT INTO accounts (id, label, agent_id, tenant_id, allowlist_user_ids, disabled_tools, created_at, platform)
     VALUES (?, ?, ?, ?, '[]', '[]', ?, ?)`,
    [input.id, input.label, agentId, tenantId, nowIso(), input.platform ?? "zalo_personal"],
  );
  setTenantOf(input.id, tenantId);
  return (await getAccount(input.id))!;
}

export async function updateAccount(
  id: string,
  patch: Partial<Omit<AccountConfig, "id">>,
): Promise<AccountConfig | null> {
  const current = await getAccount(id);
  if (!current) return null;
  const patchSach = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as typeof patch;
  const next = { ...current, ...patchSach, allowlist: patchSach.allowlist ?? current.allowlist };
  await getDb().run(
    `UPDATE accounts SET label = ?, enabled = ?, agent_id = ?, allowlist_mode = ?,
       allowlist_user_ids = ?, group_require_mention = ?, respond_to_groups = ?,
       group_passive_listen = ?, auto_react_enabled = ?, auto_react_icon = ?,
       typing_indicator_enabled = ?, disabled_tools = ?, owner_user_id = ?,
       auto_kick_flood_enabled = ?, tenant_id = ?, mode = ?, office_hours = ?,
       pause_on_manual_reply = ?, ai_enabled = ?, status = ?, zalo_uid = ?, draining = ?,
       owner_agent_json = ?, fb_uid = ?
     WHERE id = ?`,
    [
      next.label,
      next.enabled ? 1 : 0,
      next.agentId,
      next.allowlist.mode,
      JSON.stringify(next.allowlist.userIds),
      next.groupRequireMention ? 1 : 0,
      next.respondToGroups ? 1 : 0,
      next.groupPassiveListen ? 1 : 0,
      next.autoReactEnabled ? 1 : 0,
      next.autoReactIcon,
      next.typingIndicatorEnabled ? 1 : 0,
      JSON.stringify(next.disabledTools),
      next.ownerUserId,
      next.autoKickFloodEnabled ? 1 : 0,
      next.tenantId,
      next.mode,
      // Cột NOT NULL DEFAULT '' ở SQLite (nâng cấp tại chỗ) - rỗng = không cấu hình
      next.officeHours ? JSON.stringify(next.officeHours) : "",
      next.pauseOnManualReply ? 1 : 0,
      next.aiEnabled ? 1 : 0,
      next.status,
      next.zaloUid,
      next.draining ? 1 : 0,
      next.ownerAgent ? JSON.stringify(next.ownerAgent) : null,
      next.fbUid ?? "",
      id,
    ],
  );
  setTenantOf(id, next.tenantId);
  return getAccount(id);
}

/**
 * Đổi riêng trạng thái phiên - gọi từ QR/listener, không đụng cấu hình khác.
 *
 * PHASE-0.85 §Z5 (S85-A8): mỗi lần đổi cũng ghi một khoảng `account_presence`
 * để tính uptime. Chỉ `connected` tính là `up`; mọi trạng thái khác
 * (`pending_qr`, `expired`, `logged_out`) tính là `down` - số không nhận
 * được tin trong các trạng thái đó, kể cả đang chờ quét QR.
 */
export async function setAccountStatus(id: string, status: AccountStatus, zaloUid?: string): Promise<void> {
  if (zaloUid !== undefined) {
    await getDb().run("UPDATE accounts SET status = ?, zalo_uid = ? WHERE id = ?", [status, zaloUid, id]);
  } else {
    await getDb().run("UPDATE accounts SET status = ? WHERE id = ?", [status, id]);
  }
  await markPresence(id, tenantIdOf(id), status === "connected" ? "up" : "down");
}

/**
 * Xoá account KÈM toàn bộ dữ liệu của nó trong một giao dịch: tin, thread,
 * contact, trí nhớ, lịch hẹn, vết lượt, cấu hình theo account. Trước đây chỉ
 * xoá dòng `accounts` nên lịch chat (PII) mồ côi vĩnh viễn mà không route nào
 * còn đọc/xoá được. `outbox`/`audit_log` được GIỮ: Hub còn cần nhận sự kiện
 * cuối và tenant cần dấu vết. Xoá account không phải hạ gói - hạ gói giữ dữ
 * liệu (R-B2B2C-ZH §7) và không đi qua hàm này.
 */
export async function deleteAccount(id: string): Promise<boolean> {
  const xoa = await getDb().withTx(async (tx) => {
    for (const bang of ACCOUNT_OWNED_TABLES) await tx.run(`DELETE FROM ${bang} WHERE account_id = ?`, [id]);
    return (await tx.run("DELETE FROM accounts WHERE id = ?", [id])).changes > 0;
  });
  await deleteAllAccountSettings(id); // dọn cache trong bộ nhớ (dòng DB đã xoá ở trên)
  forgetAccount(id);
  return xoa;
}

/**
 * Seed 1 lần từ config/accounts.json (bản cũ trước khi DB là source of truth).
 * Account có persona riêng được tách thành agent riêng để giữ nguyên hành vi;
 * persona rỗng dùng agent mặc định. Bảng accounts đã có dữ liệu thì bỏ qua.
 */
export async function runAccountsSeedMigration(configPath?: string): Promise<void> {
  const db = getDb();
  const count = (await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM accounts"))?.n ?? 0;
  if (Number(count) > 0) {
    await ensureDefaultAgent();
    return;
  }

  const defaultAgent = await ensureDefaultAgent();
  const seed = readAccountsSeedFile(configPath);
  if (!seed) return;

  for (const acc of seed) {
    let agentId = defaultAgent.id;
    if (acc.persona.trim()) {
      const created = await createAgent({
        id: `${acc.id}-agent`,
        name: `Não của ${acc.label}`,
        persona: acc.persona.trim(),
      });
      agentId = created.id;
    }
    await db.run(
      `INSERT INTO accounts (id, label, enabled, agent_id, allowlist_mode, allowlist_user_ids,
         group_require_mention, respond_to_groups, group_passive_listen, disabled_tools, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?)`,
      [
        acc.id,
        acc.label,
        acc.enabled ? 1 : 0,
        agentId,
        acc.allowlist.mode,
        JSON.stringify(acc.allowlist.userIds),
        acc.groupRequireMention ? 1 : 0,
        acc.respondToGroups ? 1 : 0,
        acc.groupPassiveListen ? 1 : 0,
        nowIso(),
      ],
    );
    setTenantOf(acc.id, 0);
  }
  log.info({ imported: seed.length }, "Đã import accounts.json vào DB (chỉ chạy 1 lần)");
}

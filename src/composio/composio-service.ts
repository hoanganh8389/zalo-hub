// @axis twin-agent-axis@1 surface channel
import { createHash, randomUUID } from "node:crypto";
import { env } from "../config/env.js";
import { bizcityDeleteConnection, bizcityGetConnection, bizcityPutConnection, MESSENGER } from "../channel-hook/channel-store.js";
import { bizcityPaymentText, MESSENGER_CARD_MAX, type ChannelCard, type ChannelPayment } from "../channel-hook/fb-graph.js"; // [2026-10-15 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B23
import { audit } from "../tenant/audit-log.js";
import { bizcityGetPostApproval, bizcitySetPostApproval } from "./composio-post-policy.js";
import { bizcityGetReportSettings, bizcityReportNow, bizcitySetReportSettings } from "./composio-report.js"; // [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R3
import { createLogger } from "../shared/logger.js";
import { bizcityWriteKinds, FB_PAGE_FIELDS, READ_OPS, type ReadOpName, type WriteKind } from "./composio-catalog.js";
import {
  bizcityComposioCreateLink,
  bizcityComposioPersonId,
  bizcityComposioDeleteAccount,
  bizcityComposioExecute,
  bizcityComposioGetAccount,
  composioEnabled,
  COMPOSIO_TOOLKITS,
  COMPOSIO_TOOLKIT_LABEL,
  type ComposioError,
  type ComposioToolkit,
} from "./composio-client.js";
import {
  ACTION_PENDING_MAX,
  bizcityAssignConnectionOwner,
  bizcityClaimComposioAction,
  bizcityCountPendingActions,
  bizcityCountSentSince,
  bizcityDeleteComposioConnection,
  bizcityDeleteComposioPage,
  bizcityEnsureDefaultConnection,
  bizcityFinishComposioAction,
  bizcityGetComposioAction,
  bizcityGetComposioConnection,
  bizcityGetComposioPage,
  bizcityInsertComposioAction,
  bizcityListComposioActions,
  bizcityListComposioConnections,
  bizcityListComposioPages,
  bizcitySetComposioPageMode,
  bizcitySetComposioPageYield,
  bizcityPutComposioConnection,
  bizcityPutComposioPage,
  bizcityRejectComposioAction,
  bizcitySetDefaultConnection,
  type ComposioAction,
} from "./composio-store.js";
import { z } from "zod";
import { getTenant } from "../tenant/tenant-store.js";
import { videoLinkOf } from "../photo-video/photo-video-event.js";
import { bizcityLedgerReport, countSheetDataRows, defaultRange } from "../sheets/ledger-report.js";
import { usableCellBinding, cellWorkbookOf, runBookSetup, getCellBinding } from "../sheets/book-setup.js";
import { FAMILIES, TEMPLATES, familyFromInput, isFamily, isTemplateId } from "../sheets/book-templates.js";
import { FAMILY_OF, TEMPLATE_IDS, type TemplateId } from "../sheets/template-ids.js"; // [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7
import { bizcityGetUserWorkspace } from "../brain-core/identity/user-workspace-store.js";
import { extractUpdatedRange, keyColumnRange, quoteTab, verifyReadBack } from "../sheets/sheet-ledger.js";
import { extractValues } from "../sheets/sheet-ledger.js";
import { bizcityComposioSmallWin } from "./composio-small-win.js"; // [2026-10-18 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-B5
import { connView, maskLabel, mayUse, mayUseAction, nobody, resolveConnection, scopeMode, visibleConnections, type ConnView, type Who } from "./composio-user-scope.js"; // [2026-10-16 07:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB2

const log = createLogger("composio");

/**
 * PHASE-0.113 S113-B4 — one service for the three callers (Hub-signed `/wp/composio/*`, the owner agent tools, tests).
 * Every function takes the tenant FIRST and resolves the connected account itself; no caller can hand in a connected account
 * id that is not the tenant's (lock 1: cell table; lock 2: Composio `user_id` = bzc_t<tenant>).
 *
 * Result shape is the cell's usual `{ ok, code, message, hint }` so routes map it 1:1 onto `fail()` and tools onto `ketQuaLoi`.
 */
// [2026-10-15 02:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B4

export type SvcOk<T> = { ok: true; data: T };
export type SvcErr = { ok: false; status: number; code: string; message: string; hint: string };
export type Svc<T> = SvcOk<T> | SvcErr;

const err = (status: number, code: string, message: string, hint: string): SvcErr => ({ ok: false, status, code, message, hint });

/** Composio failure -> a message the owner can act on. 424 (not 502) so Cloudflare never swaps the body (lesson T-424). */
export function bizcityComposioFailure(e: ComposioError): SvcErr {
  switch (e.kind) {
    case "disabled":
      return err(503, "composio_disabled", "Kết nối nhanh (Composio) chưa bật trên máy chủ.", "Người vận hành đặt COMPOSIO_API_KEY trên cell.");
    case "auth":
      return err(424, "composio_auth", "Máy chủ chưa đăng nhập được Composio.", "Người vận hành kiểm tra COMPOSIO_API_KEY.");
    case "credit":
      return err(424, "composio_credit", "Hết hạn mức Composio của máy chủ.", "Báo người vận hành nạp thêm hạn mức.");
    case "permission":
      // Composio's own words ride in the hint: a 403 can be the project API key (scoped / wrong type) OR the connected account (missing Page rights)
      return err(424, "provider_permission", "Composio từ chối: không đủ quyền làm việc này.", `${e.message ? `Composio: ${e.message}. ` : ""}Nếu đang bấm Kết nối: kiểm quyền của COMPOSIO_API_KEY (phải là Project API key đủ quyền). Nếu đã kết nối: kết nối lại và cấp đủ quyền Page / nhắn tin.`);
    case "not_found":
      return err(404, "provider_not_found", "Không tìm thấy (bài, bình luận, thư hoặc kết nối đã bị xoá).", "Làm mới danh sách rồi thử lại.");
    case "account_state":
      return err(424, "connection_inactive", "Kết nối đang không hoạt động (hết hạn hoặc bị thu hồi).", "Bấm Kết nối lại.");
    case "rate":
      return err(429, "provider_rate", "Gọi quá nhanh, nền tảng tạm chặn.", "Thử lại sau ít phút.");
    case "bad_request":
      return err(400, "provider_bad_request", "Nền tảng từ chối tham số.", e.message);
    case "timeout":
      return err(424, "provider_timeout", "Nền tảng trả lời quá chậm.", "Thử lại.");
    default:
      return err(424, "provider_error", "Nền tảng báo lỗi.", e.message);
  }
}

function ensureOn(): SvcErr | null {
  return composioEnabled() ? null : bizcityComposioFailure({ kind: "disabled", status: 0, message: "" });
}

/** callback_url must be a public https page (the site admin screen the owner returns to). No credentials, no private host. */
export function bizcityCallbackUrlOk(u: string): boolean {
  if (u === "") return true;
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password) return false;
  const h = url.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":")) return false;
  return u.length <= 500;
}

/* ---------------- status / connect / refresh / remove ---------------- */

export type ComposioStatusView = {
  enabled: boolean;
  fb_publish: boolean;
  /** [2026-10-15 06:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B5: the poller is on, and the cell may send without a review (COMPOSIO_AUTO_SEND) */
  poll_enabled: boolean;
  auto_send_enabled: boolean;
  /** [2026-10-15 05:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B11: the mode a newly selected page starts with (after the AUTO_SEND downgrade) */
  default_mode: string;
  /** [2026-10-15 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B14: off | draft | send — what the cell does with Fanpage comments */
  comments_mode: string;
  /** [2026-10-16 07:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB2 — `mine` / `default` / `scope` / `owner` (8 hex, admin only): the caller sees its own logins with the real label, everyone else's masked */
  toolkits: { toolkit: ComposioToolkit; connections: ConnView[] }[];
  /** off | compat | enforce — how the cell separates connections by person (COMPOSIO_USER_SCOPE) */
  user_scope: string;
  /** the cell got a user_ref for THIS call (false in compat = a site that has not been updated) */
  user_ref_present: boolean;
  pages: { page_id: string; page_name: string; connected_account_id: string; automation_mode: string; last_poll_at: string | null; last_in_at: string | null; poll_note: string; yield_minutes: number; yield_custom: boolean }[];
  /** [2026-10-15 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B19: what a page without its own setting uses */
  default_yield_minutes: number;
  pending_actions: number;
  /** [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R3: the daily Fanpage report to the owner's Zalo — hour (bot time), on/off, last day reported */
  report: { enabled: boolean; hour: number; custom: boolean; default_hour: number; last_day: string; cell_on: boolean };
};

export async function bizcityComposioStatus(tenantId: number, who: Who = nobody(tenantId), all = false): Promise<ComposioStatusView> {
  const conns = await visibleConnections(who, all);
  return {
    enabled: composioEnabled(),
    fb_publish: env.COMPOSIO_FB_PUBLISH,
    poll_enabled: composioEnabled() && env.COMPOSIO_POLL !== "off",
    auto_send_enabled: env.COMPOSIO_AUTO_SEND,
    default_mode: bizcityDefaultModeFor(env.COMPOSIO_DEFAULT_MODE, env.COMPOSIO_AUTO_SEND),
    default_yield_minutes: env.COMPOSIO_HUMAN_YIELD_MIN,
    comments_mode: env.COMPOSIO_COMMENTS === "send" && !env.COMPOSIO_AUTO_SEND ? "draft" : env.COMPOSIO_COMMENTS,
    toolkits: COMPOSIO_TOOLKITS.map((t) => ({
      toolkit: t,
      connections: conns.filter((c) => c.toolkit === t).map((c) => connView(who, c)),
    })),
    user_scope: scopeMode(),
    user_ref_present: who.userRef !== "",
    pages: (await bizcityListComposioPages(tenantId)).map((p) => ({ page_id: p.pageId, page_name: p.pageName, connected_account_id: p.connectedAccountId, automation_mode: p.automationMode, last_poll_at: p.lastPollAt || null, last_in_at: p.lastInAt || null, poll_note: p.pollNote, yield_minutes: p.yieldMin > 0 ? p.yieldMin : env.COMPOSIO_HUMAN_YIELD_MIN, yield_custom: p.yieldMin > 0 })),
    pending_actions: await bizcityCountPendingActions(tenantId),
    report: await bizcityComposioGetReport(tenantId),
  };
}

/* ---------------- [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R3 — daily Fanpage report: view, change, send now ---------------- */

type ReportView = ComposioStatusView["report"];

export async function bizcityComposioGetReport(tenantId: number): Promise<ReportView> {
  const r = await bizcityGetReportSettings(tenantId);
  return { enabled: r.enabled, hour: r.hour, custom: r.custom, default_hour: r.defaultHour, last_day: r.lastDay, cell_on: env.COMPOSIO_REPORT === "on" };
}

/** `hour` null = back to the cell default; each call is audited (who changed what) */
export async function bizcityComposioSetReport(tenantId: number, patch: { enabled?: boolean; hour?: number | null }, actor: string, requestId = ""): Promise<Svc<ReportView>> {
  if (patch.hour !== undefined && patch.hour !== null && (!Number.isInteger(patch.hour) || patch.hour < 0 || patch.hour > 23)) return err(400, "invalid_param", "Giờ gửi báo cáo phải từ 0 đến 23.", "");
  if (patch.enabled === undefined && patch.hour === undefined) return err(400, "invalid_param", "Cần enabled và/hoặc hour.", "");
  await bizcitySetReportSettings(tenantId, patch, actor);
  await audit({ tenantId, actor, action: "composio.report.set", detail: { enabled: patch.enabled ?? null, hour: patch.hour === undefined ? null : patch.hour }, requestId });
  return { ok: true, data: await bizcityComposioGetReport(tenantId) };
}

/** "Gửi thử ngay": the same report as the daily one, to the owner's Zalo, without touching the daily mark */
export async function bizcityComposioReportNow(tenantId: number, actor: string, requestId = ""): Promise<Svc<{ sent: boolean; reason: string }>> {
  const r = await bizcityReportNow(tenantId);
  await audit({ tenantId, actor, action: "composio.report.now", detail: { sent: r.sent, reason: r.reason }, requestId });
  if (!r.sent && r.reason === "no_pages") return err(409, "no_pages", "Chưa chọn Fanpage nào để báo cáo.", "Chọn Fanpage ở Kết nối nhanh trước.");
  return { ok: true, data: r };
}

/**
 * [2026-10-16 07:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB2 — WHOSE login is being made. Facebook = the shop's (an admin; scope `shop`, Composio user bzc_t<tenant>). Anything else = a PERSON's own (scope `user`,
 * owner = their user_ref, Composio user bzc_t<tenant>_u<16 hex>): without a user_ref nothing new is created for a person (compat: a site that is not updated yet can still connect the shop's Facebook).
 * COMPOSIO_USER_SCOPE=off keeps the pre-049 behaviour (everything under bzc_t<tenant>, no owner).
 */
export async function bizcityComposioConnect(tenantId: number, toolkit: ComposioToolkit, callbackUrl: string, actor: string, requestId = "", who: Who = nobody(tenantId)): Promise<Svc<{ connected_account_id: string; redirect_url: string; expires_at: string }>> {
  const off = ensureOn();
  if (off) return off;
  if (!bizcityCallbackUrlOk(callbackUrl)) return err(400, "invalid_param", "callback_url phải là https công khai.", "Truyền URL trang quản trị của site.");
  const mode = scopeMode();
  const shop = toolkit === "facebook";
  if (mode !== "off") {
    if (shop && who.userRef !== "" && !who.admin) return err(403, "admin_only", "Chỉ quản trị viên nối Facebook của cửa hàng.", "Nhờ quản trị viên kết nối Fanpage.");
    if (!shop && who.userRef === "") return err(400, "user_ref_required", "Chưa biết bạn là ai nên chưa nối được tài khoản riêng.", "Cập nhật website lên bản mới rồi thử lại.");
  }
  const personal = mode !== "off" && !shop;
  const composioUserId = personal ? bizcityComposioPersonId(tenantId, who.userRef) : undefined;
  const link = await bizcityComposioCreateLink(tenantId, toolkit, callbackUrl, composioUserId);
  if (!link.ok) {
    log.warn({ tenantId, toolkit, kind: link.error.kind, status: link.error.status, composio: link.error.message }, "Composio: không tạo được link kết nối");
    return bizcityComposioFailure(link.error);
  }
  const put = await bizcityPutComposioConnection({ connectedAccountId: link.data.connectedAccountId, tenantId, toolkit, status: "INITIATED", createdBy: actor, scope: personal ? "user" : shop ? "shop" : "user", ownerUserRef: personal ? who.userRef : "", composioUserId: composioUserId ?? `bzc_t${tenantId}` });
  if (put === "taken") return err(409, "connection_taken", "Kết nối này thuộc tài khoản khác.", "Tạo kết nối mới.");
  await audit({ tenantId, actor: actor || "hub", action: "composio.connect.start", detail: { toolkit, connected_account_id: link.data.connectedAccountId }, requestId });
  return { ok: true, data: { connected_account_id: link.data.connectedAccountId, redirect_url: link.data.redirectUrl, expires_at: link.data.expiresAt } };
}

/** [2026-10-16 07:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB2 — the caller's own row, or a shop row (or the pre-049 behaviour when COMPOSIO_USER_SCOPE=off); anything else answers like a row that does not exist */
async function ownRow(tenantId: number, id: string, who: Who): Promise<ComposioConnectionRow | null> {
  const row = await bizcityGetComposioConnection(tenantId, id);
  if (!row) return null;
  return mayUse(who, row) ? row : null;
}
type ComposioConnectionRow = NonNullable<Awaited<ReturnType<typeof bizcityGetComposioConnection>>>;

/** Re-reads one connection at Composio (after the OAuth return) and stores its status; proves ownership via user_id filter (the user the ROW was created under) */
export async function bizcityComposioRefresh(tenantId: number, connectedAccountId: string, who: Who = nobody(tenantId), notify?: { suggestions?: unknown }): Promise<Svc<{ id: string; status: string; default_set: boolean; small_win?: string }>> {
  const off = ensureOn();
  if (off) return off;
  const mine = await ownRow(tenantId, connectedAccountId, who);
  if (!mine) return err(404, "connection_not_found", "Không có kết nối này.", "Bấm Kết nối để tạo mới.");
  const r = await bizcityComposioGetAccount(tenantId, connectedAccountId, mine.composioUserId || undefined);
  if (!r.ok) return bizcityComposioFailure(r.error);
  const status = r.data === null ? "NOT_FOUND" : r.data.disabled ? "DISABLED" : r.data.status || "UNKNOWN";
  await bizcityPutComposioConnection({ connectedAccountId, tenantId, toolkit: mine.toolkit, status });
  // a person's FIRST working login of a toolkit becomes their default (Q116-16: there is always exactly one)
  const set = status === "ACTIVE" && mine.scope === "user" && mine.ownerUserRef !== "" ? (await bizcityEnsureDefaultConnection(tenantId, mine.ownerUserRef, mine.toolkit)) !== null : false;
  // [2026-10-18 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-B5 — asked by the owner panel (`notify`): a login that JUST became ACTIVE ⇒ one fixed small-win note to the owner's Zalo
  // [2026-10-18 10:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 W4 — Facebook is not usable before a Fanpage is picked: its note is sent by bizcityComposioSelectPages, so here it only says what is missing
  const smallWin = notify && status === "ACTIVE" && mine.status !== "ACTIVE" && mine.toolkit === "facebook"
    ? "needs_pages"
    : notify && status === "ACTIVE" && mine.status !== "ACTIVE"
    ? await bizcityComposioSmallWin(tenantId, { connectedAccountId, toolkit: mine.toolkit as ComposioToolkit, ownerUserRef: mine.scope === "user" ? mine.ownerUserRef : who.userRef, label: mine.label }, notify.suggestions)
    : undefined;
  return { ok: true, data: { id: connectedAccountId, status, default_set: set, ...(smallWin ? { small_win: smallWin } : {}) } };
}

/** The owner removes their own login; an admin may REVOKE any (never use it). A removed default hands the slot to the owner's next login and says so. */
export async function bizcityComposioRemove(tenantId: number, connectedAccountId: string, actor: string, requestId = "", who: Who = nobody(tenantId)): Promise<Svc<{ removed: true; default_moved_to: string | null }>> {
  const row = await bizcityGetComposioConnection(tenantId, connectedAccountId);
  const allowed = row && (mayUse(who, row) || (scopeMode() !== "off" && who.admin));
  if (!row || !allowed) return err(404, "connection_not_found", "Không có kết nối này.", "");
  if (composioEnabled()) {
    const d = await bizcityComposioDeleteAccount(connectedAccountId);
    if (!d.ok) return bizcityComposioFailure(d.error);
  }
  const gone = await bizcityDeleteComposioConnection(tenantId, connectedAccountId);
  await audit({ tenantId, actor: actor || "hub", action: "composio.connect.remove", detail: { toolkit: row.toolkit, connected_account_id: connectedAccountId, scope: row.scope, by_admin: scopeMode() !== "off" && who.admin && !mayUse(who, row) }, requestId });
  return { ok: true, data: { removed: true, default_moved_to: gone.defaultMovedTo } };
}

/** [2026-10-16 07:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB2 — make one of the caller's own logins their default for its toolkit */
export async function bizcityComposioSetDefault(tenantId: number, connectedAccountId: string, who: Who, actor: string, requestId = ""): Promise<Svc<{ id: string; default: true }>> {
  const row = await bizcityGetComposioConnection(tenantId, connectedAccountId);
  if (!row || row.scope !== "user" || who.userRef === "" || row.ownerUserRef !== who.userRef) return err(404, "connection_not_found", "Không có kết nối này.", "");
  if (!(await bizcitySetDefaultConnection(tenantId, who.userRef, connectedAccountId))) return err(404, "connection_not_found", "Không có kết nối này.", "");
  await audit({ tenantId, actor, action: "composio.connect.default", detail: { toolkit: row.toolkit, connected_account_id: connectedAccountId }, requestId });
  return { ok: true, data: { id: connectedAccountId, default: true } };
}

/** [2026-10-16 07:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB2 — an ADMIN gives a login made before 049 (no owner) to a person. Never takes a login from its owner. */
export async function bizcityComposioAssignOwner(tenantId: number, connectedAccountId: string, ownerUserRef: string, who: Who, actor: string, requestId = ""): Promise<Svc<{ id: string; owner: string }>> {
  if (!who.admin) return err(403, "admin_only", "Chỉ quản trị viên gán chủ cho kết nối.", "");
  if (!/^[0-9a-f]{64}$/.test(ownerUserRef)) return err(400, "invalid_param", "owner_user_ref không hợp lệ.", "");
  if (!(await bizcityAssignConnectionOwner(tenantId, connectedAccountId, ownerUserRef))) return err(409, "not_assignable", "Kết nối này đã có chủ hoặc không phải kết nối riêng.", "");
  const row = await bizcityGetComposioConnection(tenantId, connectedAccountId);
  if (row && row.status === "ACTIVE") await bizcityEnsureDefaultConnection(tenantId, ownerUserRef, row.toolkit);
  await audit({ tenantId, actor, action: "composio.connect.assign", detail: { connected_account_id: connectedAccountId, owner: ownerUserRef.slice(0, 8) }, requestId });
  return { ok: true, data: { id: connectedAccountId, owner: ownerUserRef.slice(0, 8) } };
}

/* ---------------- Facebook pages: discover + select ---------------- */

export type ManagedPage = { page_id: string; name: string; category: string; can_reply: boolean; selected: boolean };

function pagesOf(data: unknown): { id: string; name: string; category: string; tasks: string[] }[] {
  const d = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const list = Array.isArray(d.data) ? d.data : Array.isArray(d.pages) ? d.pages : Array.isArray(data) ? data : [];
  return (list as Record<string, unknown>[])
    .filter((p) => p && /^[0-9]{5,30}$/.test(String(p.id ?? "")))
    .slice(0, 200)
    .map((p) => ({ id: String(p.id), name: String(p.name ?? "").slice(0, 191), category: String(p.category ?? "").slice(0, 80), tasks: Array.isArray(p.tasks) ? p.tasks.map(String) : [] }));
}

async function liveManagedPages(tenantId: number, connectedAccountId: string) {
  const t0 = Date.now();
  const r = await bizcityComposioExecute(tenantId, connectedAccountId, READ_OPS["facebook.pages"].slug, { fields: FB_PAGE_FIELDS, limit: 100 }, READ_OPS["facebook.pages"].timeoutMs);
  await bizcityMeterComposio(tenantId, null, "connected_apps_read", "facebook.pages", r.ok, Date.now() - t0, r.ok ? "" : r.error.kind);
  return r.ok ? { ok: true as const, pages: pagesOf(r.data) } : { ok: false as const, error: r.error };
}

export async function bizcityComposioManagedPages(tenantId: number, connectedAccountId: string): Promise<Svc<ManagedPage[]>> {
  const off = ensureOn();
  if (off) return off;
  const conn = await bizcityGetComposioConnection(tenantId, connectedAccountId);
  if (!conn || conn.toolkit !== "facebook") return err(404, "connection_not_found", "Không có kết nối Facebook này.", "Kết nối Facebook trước.");
  const live = await liveManagedPages(tenantId, connectedAccountId);
  if (!live.ok) return bizcityComposioFailure(live.error);
  const selected = new Set((await bizcityListComposioPages(tenantId)).map((p) => p.pageId));
  return {
    ok: true,
    data: live.pages.map((p) => ({ page_id: p.id, name: p.name, category: p.category, can_reply: p.tasks.length === 0 || p.tasks.some((t) => t === "MODERATE" || t === "MANAGE" || t === "MESSAGING"), selected: selected.has(p.id) })),
  };
}

/**
 * Replaces the tenant's selection for ONE Facebook connection. Each page must be in the LIVE managed list of that connection
 * (no picking a page id you merely know) and not already owned by another tenant.
 */
/** [2026-10-15 05:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B11: what a NEWLY selected page starts with; `auto` needs COMPOSIO_AUTO_SEND, otherwise it starts as a draft */
export function bizcityDefaultModeFor(def: "manual" | "assisted" | "auto", autoSend: boolean): "manual" | "assisted" | "auto" {
  return def === "auto" && !autoSend ? "assisted" : def;
}

export async function bizcityComposioSelectPages(tenantId: number, connectedAccountId: string, pageIds: string[], actor: string, requestId = "", notify?: { suggestions?: unknown; ownerUserRef: string }): Promise<Svc<{ selected: string[]; default_mode: string; default_applied: string[]; small_win?: string }>> {
  const off = ensureOn();
  if (off) return off;
  const conn = await bizcityGetComposioConnection(tenantId, connectedAccountId);
  if (!conn || conn.toolkit !== "facebook") return err(404, "connection_not_found", "Không có kết nối Facebook này.", "Kết nối Facebook trước.");
  const live = await liveManagedPages(tenantId, connectedAccountId);
  if (!live.ok) return bizcityComposioFailure(live.error);
  const byId = new Map(live.pages.map((p) => [p.id, p]));
  const unknown = pageIds.filter((id) => !byId.has(id));
  if (unknown.length) return err(403, "page_not_managed", "Tài khoản Facebook này không quản lý page đã chọn.", `Page: ${unknown.slice(0, 3).join(", ")}`);
  const had = new Set((await bizcityListComposioPages(tenantId)).map((p) => p.pageId));
  const taken: string[] = [];
  for (const id of pageIds) {
    // [2026-10-18 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 — Facebook vừa xác nhận login NÀY quản lý page (byId) ⇒ kết nối mới nhất thắng: nhận page từ tài khoản cũ, ghi audit
    const r = await bizcityPutComposioPage({ pageId: id, tenantId, connectedAccountId, pageName: byId.get(id)?.name ?? "", takeover: true });
    if (r === "taken") taken.push(id);
    else if (typeof r === "object") {
      log.warn({ tenantId, page: id.slice(-4), from: r.tookOverFrom }, "Composio: page chuyển sang kết nối mới nhất (tài khoản cũ nhả page)");
      await audit({ tenantId, actor: actor || "hub", action: "composio.page.takeover", detail: { page_id: id, from_tenant: r.tookOverFrom, connected_account_id: connectedAccountId }, requestId });
    }
  }
  // un-select pages of THIS connection the owner unticked
  for (const p of await bizcityListComposioPages(tenantId)) {
    if (p.connectedAccountId === connectedAccountId && !pageIds.includes(p.pageId)) await bizcityDeleteComposioPage(tenantId, p.pageId);
  }
  await audit({ tenantId, actor: actor || "hub", action: "composio.pages.select", detail: { connected_account_id: connectedAccountId, pages: pageIds.length, taken: taken.length }, requestId });
  // [2026-10-15 05:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B11: only pages selected for the FIRST time get the default; a page the owner already had (and may have set to manual on purpose) is never touched
  const defMode = bizcityDefaultModeFor(env.COMPOSIO_DEFAULT_MODE, env.COMPOSIO_AUTO_SEND);
  const applied: string[] = [];
  if (defMode !== "manual") {
    for (const id of pageIds) {
      if (had.has(id) || taken.includes(id)) continue;
      const r = await bizcityComposioSetPageMode(tenantId, id, defMode, null, actor || "hub", requestId);
      if (r.ok) applied.push(id);
      else log.warn({ tenantId, page: id.slice(-4), code: r.code }, "Composio: không áp được chế độ mặc định cho page mới");
    }
  }
  if (taken.length) return err(409, "page_taken", "Có page đã thuộc tài khoản khác.", `Page: ${taken.slice(0, 3).join(", ")}`);
  // [2026-10-18 10:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 W4 (S122-B5) — the owner panel asked: a Fanpage is picked ⇒ NOW the Facebook login is usable ⇒ one fixed small-win note (once per login, key sw:<id>)
  let smallWin: string | undefined;
  if (notify && pageIds.length > 0) {
    const names = pageIds.map((id) => byId.get(id)?.name ?? "").filter(Boolean).slice(0, 3).join(", ");
    smallWin = await bizcityComposioSmallWin(tenantId, { connectedAccountId, toolkit: "facebook", ownerUserRef: notify.ownerUserRef, label: names, note: FACEBOOK_SMALL_WIN_NOTE }, notify.suggestions);
  }
  return { ok: true, data: { selected: pageIds, default_mode: defMode, default_applied: applied, ...(smallWin ? { small_win: smallWin } : {}) } };
}

/** What the owner must know right after the Fanpage is picked: nothing is answered to customers yet */
export const FACEBOOK_SMALL_WIN_NOTE = "Em chưa tự trả lời khách. Muốn em soạn nháp trả lời tin nhắn / bình luận cho Boss duyệt: nhắn em \"kết nối facebook\" để mở Bảng nhanh rồi bật.";

/* ---------------- metering (Q113-2) ---------------- */

/**
 * [2026-10-15 04:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 Q113-2 (chủ chốt): BizCity trả tiền Composio, nhưng MỌI lời gọi vẫn vào sổ
 * token (tool_usage + hàng sổ cái + event Hub) để khách đo được: unit `call`, provider_cost_usd = null (không tính tiền khách).
 * account = người hỏi trong lượt agent, hoặc web-home của tenant khi thao tác từ màn quản trị. Không bao giờ chặn/ném.
 */
export async function bizcityMeterComposio(tenantId: number, accountId: string | null, tool: "connected_apps_read" | "connected_apps_send" | "connected_apps_poll", model: string, ok: boolean, latencyMs: number, errorCode = ""): Promise<void> {
  try {
    // lazy: a static import of the ledger / web-home store closes a cycle with the tool catalog (catalog → connected-apps-tools → this file → … → catalog)
    const { recordToolUsage } = await import("../brain-core/usage/tool-usage.js");
    const acc = accountId || (await (await import("../conversation/web-home-store.js")).ensureWebHomeAccount(tenantId)).id;
    await recordToolUsage({ tenantId, accountId: acc, callId: randomUUID(), tool, provider: "composio", model, unit: "call", units: ok ? 1 : 0, providerCostUsd: null, latencyMs, ok, ...(errorCode ? { errorCode } : {}) });
  } catch (e) {
    log.warn({ tenantId, tool, err: e instanceof Error ? e.message : String(e) }, "Không ghi được sổ Composio");
  }
}

/* ---------------- read ---------------- */

const RESULT_MAX_CHARS = 60_000;

/** Bounds a tool result so one huge mailbox / thread can never flood the model context or the Hub relay */
export function bizcityBoundResult(data: unknown): { data: unknown; truncated: boolean } {
  const json = JSON.stringify(data ?? null);
  if (json.length <= RESULT_MAX_CHARS) return { data, truncated: false };
  return { data: { preview: json.slice(0, RESULT_MAX_CHARS) }, truncated: true };
}

async function accountFor(tenantId: number, toolkit: ComposioToolkit, pageId: string | null, who: Who): Promise<Svc<{ id: string; used: string }>> {
  if (pageId !== null) {
    const page = await bizcityGetComposioPage(tenantId, pageId);
    if (!page) return err(403, "page_not_selected", "Fanpage này chưa được chọn đưa vào BizCity.", "Vào Công cụ › Kết nối nhanh › Facebook và chọn page.");
    const conn = await bizcityGetComposioConnection(tenantId, page.connectedAccountId);
    if (!conn || conn.status !== "ACTIVE") return err(424, "connection_inactive", "Kết nối Facebook của page này không hoạt động.", "Bấm Kết nối lại Facebook.");
    return { ok: true, data: { id: conn.connectedAccountId, used: "" } };
  }
  // [2026-10-17 10:35 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B7 — Facebook is the SHOP's login (scope 'shop': an admin connects it, a person never has one of their own), so an op with
  // NO page (facebook.permissions) runs on the newest ACTIVE shop login — NOT on the person path below, which only knows 'user' rows and answered "chưa kết nối Facebook" on a site with two ACTIVE ones.
  if (toolkit === "facebook") {
    const shop = (await bizcityListComposioConnections(tenantId)).filter((c) => c.toolkit === "facebook" && c.scope === "shop" && c.status === "ACTIVE").sort((x, y) => String(y.updatedAt).localeCompare(String(x.updatedAt)));
    if (shop.length === 0) return err(424, "not_connected", "Chưa kết nối Facebook.", "Quản trị viên vào Công cụ › Kết nối nhanh › Facebook và bấm Kết nối.");
    return { ok: true, data: { id: shop[0].connectedAccountId, used: "" } };
  }
  // [2026-10-16 07:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB2 — Gmail / Drive / …: the CALLER's own login (several ⇒ propose the default and ask; background ⇒ the default, said out loud). Never the tenant's newest.
  const res = await resolveConnection(who, toolkit);
  if (res.kind === "ask") return err(409, "needs_choice", res.question, res.options.map((o, i) => `${i + 1}) ${o.label}${o.default ? " (mặc định)" : ""}`).join(" · "));
  if (res.kind === "none") {
    if (res.unassigned) return err(424, "connection_unassigned", `Tài khoản ${COMPOSIO_TOOLKIT_LABEL[toolkit]} của cửa hàng chưa được gán cho ai.`, "Nhờ quản trị viên gán chủ cho kết nối trong Công cụ › Kết nối nhanh.");
    // [2026-10-18 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-B2 — the owner on Zalo connects from a one-time link (open_panel) instead of being sent to a website screen
    return err(424, "not_connected", `Bạn chưa kết nối ${COMPOSIO_TOOLKIT_LABEL[toolkit]}.`, `Chủ số: gọi open_panel("connect.${toolkit}") để gửi link kết nối ngay trong Zalo. Người khác: vào Công cụ › Kết nối nhanh và bấm Kết nối.`);
  }
  return { ok: true, data: { id: res.row.connectedAccountId, used: res.noted ? maskLabelIfNotMine(who, res.row) : "" } };
}

function maskLabelIfNotMine(who: Who, row: ComposioConnectionRow): string {
  return who.userRef !== "" && row.ownerUserRef === who.userRef ? row.label : maskLabel(row.label);
}

/**
 * [2026-10-16 10:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S1 — the person's OWN cash book, taken from the workspace bundle the site pushed (never from the model): spreadsheet, tab, template.
 * Several bindings ⇒ the first one of the asked template (cash book only for now).
 */
export async function bizcitySheetBinding(tenantId: number, who: Who, template?: string): Promise<{ spreadsheet_id: string; tab: string; template: TemplateId } | null> {
  if (who.userRef === "") return null;
  const ws = await bizcityGetUserWorkspace(tenantId, who.userRef);
  // [2026-10-17 03:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W1 — `template` is a template id OR a book family ("cashbook" | "debts"); absent ⇒ the first binding (legacy)
  const hit = (ws?.bindings?.sheets ?? []).find((b) => !template || b.template === template || FAMILY_OF[b.template as TemplateId] === template);
  if (hit) return { spreadsheet_id: hit.spreadsheet_id, tab: hit.tab, template: hit.template };
  // [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7 — a book the CELL created for this person and the site has not adopted yet (once the bundle carries it, this row is retired)
  const own = await usableCellBinding(tenantId, who.userRef, template);
  return own && own.tab !== "" ? { spreadsheet_id: own.spreadsheet_id, tab: own.tab, template: own.template } : null;
}

/**
 * [2026-10-18 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2c (R-JOURNAL v1.4 R-JN-23, doc 67, Q117-K2-4) — "gửi google sheet cho anh": the person ASKED, so this runs at once (no draft) in THEIR own Drive:
 * the book's tab is found (site binding / cell binding) or created ("Sổ của tôi", or a tab of the workbook they already have), the rows they do not have yet are
 * appended (column J = record id), read back, and the LINK comes back. The rows were built from the journal by the caller — the Sheet is never the source.
 */
export type SheetExportOutcome = { link: string; appended: number; already: number; created: boolean; tab: string };
export async function bizcitySheetsExport(tenantId: number, who: Who, family: string, rowsFor: (columns: readonly string[], template: string) => string[][]): Promise<Svc<SheetExportOutcome>> {
  const off = ensureOn();
  if (off) return off;
  if (who.userRef === "") return err(400, "user_ref_required", "Chưa biết bạn là ai nên chưa xuất được.", "");
  if (!isFamily(family)) return err(400, "invalid_param", "Loại sổ không đúng.", "");
  const acc = await accountFor(tenantId, "googlesheets", null, who);
  if (!acc.ok) return acc;
  const exec = (slug: string, args: Record<string, unknown>) => bizcityComposioExecute(tenantId, acc.data.id, slug, args, 30_000);
  let bound = await bizcitySheetBinding(tenantId, who, family);
  let created = false;
  if (!bound) {
    const template = FAMILIES[family].newTemplate;
    const other = (await bizcitySheetBinding(tenantId, who))?.spreadsheet_id ?? (await cellWorkbookOf(tenantId, who.userRef));
    const made = await runBookSetup({ tenantId, userRef: who.userRef, exec, args: { title: family === "cashbook" ? "Sổ thu chi" : "Sổ của tôi", template, tab: TEMPLATES[template].tab, values: [], source_ref: "export", ...(other ? { add_to: { spreadsheet_id: other } } : {}) } });
    if (!made.ok) return "readBackFailed" in made ? err(502, "read_back_mismatch", "Đã tạo bảng tính nhưng chưa đọc lại được dòng tiêu đề.", "Thử lại — hệ thống dùng lại bảng tính đó.") : bizcityComposioFailure(made.error);
    const b = await getCellBinding(tenantId, who.userRef, template);
    if (!b || b.state !== "ready") return err(502, "read_back_mismatch", "Bảng tính chưa sẵn sàng.", "Thử lại sau ít phút.");
    bound = { spreadsheet_id: b.spreadsheet_id, tab: b.tab, template: b.template };
    created = true;
  }
  const cols = TEMPLATES[bound.template].columns;
  const rows = rowsFor(cols, bound.template);
  const jIdx = cols.indexOf("source_ref");
  // what the sheet already has (column J), so exporting twice never doubles a row
  const have = new Set<string>();
  for (let from = 2, page = 0; page < 4; page++, from += 5000) {
    const g = await exec("GOOGLESHEETS_BATCH_GET", { spreadsheet_id: bound.spreadsheet_id, ranges: [keyColumnRange(bound.tab, from, 5000)] });
    if (!g.ok) return bizcityComposioFailure(g.error);
    const col = extractValues(g.data).map((r) => r[0] ?? "");
    for (const v of col) if (v) have.add(v);
    if (col.length < 5000) break;
  }
  const fresh = rows.filter((r) => r.length === cols.length && !have.has(r[jIdx] ?? ""));
  const link = `https://docs.google.com/spreadsheets/d/${bound.spreadsheet_id}/edit`;
  if (fresh.length === 0) return { ok: true, data: { link, appended: 0, already: rows.length, created, tab: bound.tab } };
  let appended = 0;
  for (let i = 0; i < fresh.length; i += 200) {
    const part = fresh.slice(i, i + 200);
    const put = await exec("GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND", { spreadsheet_id: bound.spreadsheet_id, range: `${quoteTab(bound.tab)}!A1`, values: part, value_input_option: "RAW", insert_data_option: "INSERT_ROWS" });
    if (!put.ok) return bizcityComposioFailure(put.error);
    const range = extractUpdatedRange(put.data);
    const back = range ? await exec("GOOGLESHEETS_BATCH_GET", { spreadsheet_id: bound.spreadsheet_id, ranges: [range] }) : null;
    if (!back || !back.ok || !verifyReadBack(part, extractValues(back.data))) return err(502, "read_back_mismatch", `Đã gửi ${appended + part.length} dòng lên bảng tính nhưng chưa đọc lại được.`, `Mở bảng tính kiểm tra: ${link} — xuất lại không ghi trùng.`);
    appended += part.length;
  }
  return { ok: true, data: { link, appended, already: rows.length - appended, created, tab: bound.tab } };
}

const NO_BINDING = (): Svc<never> => err(424, "no_sheet_binding", "Bạn chưa có sổ này.", "Trợ lý có thể tạo giúp (soạn nháp tạo sổ), hoặc vào Công cụ › Kết nối nhanh › Google Sheets chọn bảng tính và tab một lần.");

export type BindCheck = { match: boolean; empty: boolean; expected: string[]; missing: string[]; header: string[] };

/**
 * [2026-10-16 10:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S1 — "so mẫu cột dòng 1" before a sheet is bound: the header of the chosen tab must start with the template's columns IN ORDER (rows are appended by
 * position). An empty tab is reported as empty (the screen offers to write the header); a mismatch lists what is missing — the cell never edits the tab.
 */
export async function bizcitySheetBindCheck(tenantId: number, who: Who, rawInput: unknown): Promise<Svc<BindCheck>> {
  const off = ensureOn();
  if (off) return off;
  const p = z
    .object({ spreadsheet_id: z.string().regex(/^[A-Za-z0-9_-]{20,80}$/, "spreadsheet_id"), tab: z.string().trim().min(1).max(60).regex(/^[^\[\]*?:\\/!']+$/, "tên tab"), template: z.enum(TEMPLATE_IDS).default("cashbook_v1") })
    .safeParse(rawInput ?? {});
  if (!p.success) return err(400, "invalid_param", "Cần spreadsheet_id, tab, template.", p.error.issues.map((i) => i.path.join(".") + ": " + i.message).join("; ").slice(0, 200));
  const acc = await accountFor(tenantId, "googlesheets", null, who);
  if (!acc.ok) return acc;
  const cols = TEMPLATES[p.data.template].columns;
  const last = String.fromCharCode(64 + cols.length);
  const g = await bizcityComposioExecute(tenantId, acc.data.id, "GOOGLESHEETS_BATCH_GET", { spreadsheet_id: p.data.spreadsheet_id, ranges: [quoteTab(p.data.tab) + "!A1:" + last + "1"] }, 25_000);
  if (!g.ok) return bizcityComposioFailure(g.error);
  const header = (extractValues(g.data)[0] ?? []).map((c) => c.trim());
  const empty = header.every((c) => c === "");
  const missing = cols.filter((c, i) => header[i] !== c);
  return { ok: true, data: { match: !empty && missing.length === 0, empty, expected: [...cols], missing: empty ? [...cols] : missing, header } };
}

export async function bizcityComposioRead(tenantId: number, op: string, rawInput: unknown, accountId: string | null = null, who: Who = nobody(tenantId)): Promise<Svc<{ op: string; data: unknown; truncated: boolean; used?: string }>> {
  const off = ensureOn();
  if (off) return off;
  // [2026-10-16 10:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S3 — a COMPUTED read: read the cash book page by page, the CELL adds it up (the model never does)
  if (op === "sheets.report") {
    const asked = rawInput && typeof rawInput === "object" ? (rawInput as Record<string, unknown>) : {};
    const fam = familyFromInput(asked);
    if (fam === null) return err(400, "invalid_param", "book phải là cashbook, debts, progress, checklist hoặc plan.", "");
    const bound = await bizcitySheetBinding(tenantId, who, isTemplateId(asked.template) ? asked.template : fam);
    if (!bound) return NO_BINDING();
    const acc = await accountFor(tenantId, "googlesheets", null, who);
    if (!acc.ok) return acc;
    const t0 = Date.now();
    const journalCash = async (cb: { spreadsheet_id: string; tab: string }, from: string, to: string) => {
      const jf = await import("../jobs/journal-first.js");
      const r = await jf.journalCashSummary({ tenantId, accountId, userRef: who.userRef, from, to, sheetDataRows: () => countSheetDataRows(readRange, cb.spreadsheet_id, cb.tab) });
      return r.ok ? r : null;
    };
    const readRange = async (spreadsheetId: string, range: string) => {
      const g = await bizcityComposioExecute(tenantId, acc.data.id, "GOOGLESHEETS_BATCH_GET", { spreadsheet_id: spreadsheetId, ranges: [range] }, 30_000);
      return g.ok ? { ok: true as const, rows: extractValues(g.data) } : { ok: false as const, message: bizcityComposioFailure(g.error).message };
    };
    // [2026-10-17 03:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1 — a PLAN report reads its actuals from the person's own cash book (same login, same code that adds the cash book up)
    const cashbook = async (from: string, to: string) => {
      const cb = await bizcitySheetBinding(tenantId, who, "cashbook");
      if (!cb) return "nobook" as const;
      // [2026-10-18 03:11 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1c (R-JN-16) — the journal answers first (same numbers, same adding-up function); the Sheet answers when it cannot
      const jr = await journalCash(cb, from, to);
      if (jr) return { income: jr.summary.income, expense: jr.summary.expense, net: jr.summary.net };
      const r = await bizcityLedgerReport({ ...cb, from, to }, readRange);
      return r.ok && "income" in r.summary ? { income: r.summary.income, expense: r.summary.expense, net: r.summary.net } : null;
    };
    // the cash book itself: journal first
    if (fam === "cashbook" && (bound.template === "cashbook_v1" || bound.template === "cashbook_v2")) {
      const day = defaultRange(new Date());
      const ymd = /^\d{4}-\d{2}-\d{2}$/;
      const from = typeof asked.from === "string" && ymd.test(asked.from) ? asked.from : day.from;
      const to = typeof asked.to === "string" && ymd.test(asked.to) ? asked.to : day.to;
      if (from <= to) {
        const jr = await journalCash(bound, from, to);
        if (jr) {
          await bizcityMeterComposio(tenantId, accountId, "connected_apps_read", op, true, Date.now() - t0, "");
          return { ok: true, data: { op, data: { ...jr.summary, source: "journal", journal_rows: jr.journal_rows }, truncated: false, ...(acc.data.used ? { used: acc.data.used } : {}) } };
        }
      }
    }
    const rep = await bizcityLedgerReport({ ...asked, ...bound }, readRange, new Date(), { cashbook });
    await bizcityMeterComposio(tenantId, accountId, "connected_apps_read", op, rep.ok, Date.now() - t0, rep.ok ? "" : rep.code);
    if (!rep.ok) return err(rep.code === "invalid_param" ? 400 : rep.code === "read_failed" ? 424 : 422, rep.code, rep.message, rep.code === "template_mismatch" ? "Sửa dòng tiêu đề đúng mẫu hoặc chọn tab khác." : "");
    return { ok: true, data: { op, data: rep.summary, truncated: false, ...(acc.data.used ? { used: acc.data.used } : {}) } };
  }
  if (!Object.hasOwn(READ_OPS, op)) return err(400, "unknown_op", "Thao tác đọc không có trong danh sách cho phép.", `Dùng một trong: ${Object.keys(READ_OPS).join(", ")}, sheets.report`);
  const def = READ_OPS[op as ReadOpName];
  if (op === "facebook.pages") return err(400, "unknown_op", "Dùng màn chọn Fanpage để liệt kê page.", "");
  const parsed = def.input.safeParse(rawInput ?? {});
  if (!parsed.success) return err(400, "invalid_param", "Tham số không hợp lệ.", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 300));
  const input = parsed.data;
  // the isolation lock is the ACCOUNT (this tenant's own Facebook login), not the object id: Composio runs with that login's
  // rights only, so an object id of a page the login does not manage is refused by Meta, never served across tenants
  const page = def.pageOf ? def.pageOf(input) : null;
  const acc = await accountFor(tenantId, def.toolkit, page, who);
  if (!acc.ok) return acc;
  const t0 = Date.now();
  const r = await bizcityComposioExecute(tenantId, acc.data.id, def.slug, def.args(input), def.timeoutMs);
  await bizcityMeterComposio(tenantId, accountId, "connected_apps_read", op, r.ok, Date.now() - t0, r.ok ? "" : r.error.kind);
  if (!r.ok) {
    log.warn({ tenantId, op, kind: r.error.kind }, "Composio đọc lỗi");
    return bizcityComposioFailure(r.error);
  }
  const bounded = bizcityBoundResult(r.data);
  return { ok: true, data: { op, ...bounded, ...(acc.data.used ? { used: acc.data.used } : {}) } };
}

/* ---------------- write: draft -> approve -> send ---------------- */

export const SENDS_PER_HOUR_MAX = 60; // per tenant: approvals are human, but a script clicking "approve" must still not spam

/**
 * [2026-10-15 04:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 Q113-3 — "mã duyệt": 6 ký tự đọc được của một nháp, để nhân sự (không vào được
 * màn quản trị) duyệt ngay trong Zalo bằng cách GÕ "duyệt ABC123". Băm id ⇒ không đoán ngược id, không trùng giữa các nháp đang chờ (kiểm lúc tra).
 */
export function bizcityApproveCode(id: string): string {
  return createHash("sha256").update(id).digest("hex").slice(0, 6).toUpperCase();
}

export type ActionView = {
  id: string;
  code: string;
  /** the customer message this draft answers ("" for a draft the owner or the agent wrote by hand) */
  context: string;
  kind: string;
  label: string;
  page_id: string;
  target: string;
  text: string;
  status: string;
  requested_by: string;
  decided_by: string;
  result_ref: string;
  /** link of the published Facebook post ("" when none / not a post) */
  link: string;
  error_code: string;
  created_at: string;
  decided_at: string;
};

/** [2026-10-16 10:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S2 — what a reviewer sees for a ledger draft: one line per row (date · type · amount · category · counterparty) */
function ledgerPreview(values: unknown): string {
  if (!Array.isArray(values)) return "";
  if (String((values as unknown[][])[0]?.[0] ?? "").startsWith("doc_")) return TEMPLATES.docs_v1.preview(values as string[][]); // [2026-10-18 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A2-3
  if ((values as unknown[][])[0]?.[2] === "plan") return TEMPLATES.plan_v1.preview(values as string[][]);
  if ((values as unknown[][])[0]?.[2] === "task") return TEMPLATES.checklist_v1.preview(values as string[][]);
  if ((values as unknown[][])[0]?.[2] === "progress") return TEMPLATES.progress_v1.preview(values as string[][]);
  if ((values as unknown[][])[0]?.[2] === "open" || (values as unknown[][])[0]?.[2] === "settle") return TEMPLATES.debts_v1.preview(values as string[][]);
  return (values as unknown[][])
    .map((r) => `${String(r[1] ?? "")} · ${r[2] === "income" ? "THU" : "CHI"} ${Number(r[3] ?? 0).toLocaleString("vi-VN")} ₫${r[5] ? ` · ${String(r[5])}` : ""}${r[7] ? ` · ${String(r[7])}` : ""}`)
    .join("\n");
}

export function bizcityActionView(a: ComposioAction): ActionView {
  const kinds = bizcityWriteKinds({ fbPublish: env.COMPOSIO_FB_PUBLISH });
  const k = kinds[a.kind];
  return {
    id: a.id,
    code: bizcityApproveCode(a.id),
    context: a.context,
    kind: a.kind,
    label: k?.label ?? a.kind,
    page_id: a.pageId,
    target: a.targetRef,
    text: k ? (k.textArg === "values" ? ledgerPreview(a.args.values) : String(a.args[k.textArg] ?? "")) : "",
    status: a.status,
    requested_by: a.requestedBy,
    decided_by: a.decidedBy,
    result_ref: a.resultRef,
    link: a.status === "sent" ? bizcityPostLink(a.kind, a.resultRef) : "",
    error_code: a.errorCode,
    created_at: a.createdAt,
    decided_at: a.decidedAt,
  };
}

// [2026-10-17 15:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — what the owner needs after a post goes out: a link to open it. Composio answers {id} or {post_id} (maybe under data); a Page post id is <pageId>_<postId> and facebook.com/<that> opens it
export function bizcityPostRefOf(data: unknown): string {
  const seen = (v: unknown, depth: number): string => {
    if (!v || typeof v !== "object" || depth > 3) return "";
    const o = v as Record<string, unknown>;
    for (const k of ["post_id", "id", "message_id"]) if ((typeof o[k] === "string" || typeof o[k] === "number") && String(o[k]) !== "") return String(o[k]);
    for (const k of ["data", "response_data", "result"]) {
      const r = seen(o[k], depth + 1);
      if (r !== "") return r;
    }
    return "";
  };
  return seen(data, 0);
}
export function bizcityPostLink(kind: string, ref: string): string {
  return (kind === "facebook.create_post" || kind === "facebook.create_photo_post") && /^[0-9]{5,30}(_[0-9]{1,30})?$/.test(ref) ? `https://www.facebook.com/${ref}` : "";
}

// [2026-10-17 15:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — the picture link in a draft is the SITE's output link; at approval it must already be a stored media file (the site copies it a little after the picture is drawn). We re-build the address from the tenant row (never trust a host in the draft) and read the redirect target ourselves.
type ImageFetch = (url: string) => Promise<{ status: number; location: string }>;
const realImageFetch: ImageFetch = async (url) => {
  const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(8000) });
  return { status: r.status, location: r.headers.get("location") ?? "" };
};
let imageFetch: ImageFetch = realImageFetch;
export function bizcitySetImageFetch(f: ImageFetch | null): void {
  imageFetch = f ?? realImageFetch;
}
async function resolvePostImage(tenantId: number, draftUrl: string): Promise<{ ok: true; url: string } | { ok: false; why: string }> {
  const cm = /cm_[0-9a-f]{24}/.exec(draftUrl)?.[0] ?? "";
  const go = cm ? videoLinkOf((await getTenant(tenantId))?.callbackUrl ?? "", cm) : null;
  if (!go) return { ok: false, why: "Không dựng được link ảnh của website." };
  try {
    const r = await imageFetch(go);
    if ([301, 302, 303, 307, 308].includes(r.status) && /^https:\/\/[^\s]{4,1500}$/i.test(r.location)) return { ok: true, url: r.location };
    return { ok: false, why: r.status === 202 ? "Ảnh đang được lưu lên website." : `Website chưa trả được ảnh (mã ${r.status}).` };
  } catch {
    return { ok: false, why: "Chưa kiểm tra được ảnh trên website." };
  }
}

// [2026-10-17 16:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — owner 2026-10-17: a Fanpage post goes out AT ONCE unless this tenant switched approval on
export async function bizcityComposioGetPostPolicy(tenantId: number): Promise<{ approval: boolean; custom: boolean; default_approval: boolean }> {
  const a = await bizcityGetPostApproval(tenantId);
  return { approval: a.approval, custom: a.custom, default_approval: env.COMPOSIO_FB_POST_APPROVAL };
}
export async function bizcityComposioSetPostPolicy(tenantId: number, approval: boolean | null, actor: string, requestId = ""): Promise<Svc<{ approval: boolean; custom: boolean; default_approval: boolean }>> {
  await bizcitySetPostApproval(tenantId, approval, actor);
  await audit({ tenantId, actor, action: "composio.post_policy.set", detail: { approval }, requestId });
  return { ok: true, data: await bizcityComposioGetPostPolicy(tenantId) };
}

export type PublishOutcome =
  | { done: "published"; action: ActionView }
  | { done: "drafted"; action: ActionView; why: "approval_on" | "image_pending" | "send_failed"; message: string };

/**
 * One call for "post it": draft, and — unless this tenant wants approval — approve in the same breath (the draft row is still written, so the trail, the dedupe and the ledger are the same as a human approval).
 * A picture the site has not stored yet is waited for (default ~90 s: the site pulls it a few seconds after it is drawn); still not ready ⇒ the draft stays, honestly reported.
 */
export async function bizcityComposioPublishOrDraft(
  tenantId: number,
  kind: string,
  rawInput: unknown,
  requestedBy: string,
  actor: string,
  who: Who,
  accountId: string | null,
  opts: { wait?: { tries: number; delayMs: number }; forceDraft?: boolean } = {},
): Promise<Svc<PublishOutcome>> {
  const p = await bizcityComposioPropose(tenantId, kind, rawInput, requestedBy, "", "", who);
  if (!p.ok) return p;
  if (opts.forceDraft || (await bizcityGetPostApproval(tenantId)).approval) return { ok: true, data: { done: "drafted", action: p.data, why: "approval_on", message: "" } };
  const { tries, delayMs } = opts.wait ?? { tries: 9, delayMs: 10_000 };
  let last: Svc<ActionView> = err(500, "unknown", "", "");
  for (let i = 0; i < Math.max(1, tries); i++) {
    last = await bizcityComposioDecide(tenantId, p.data.id, "approve", actor, null, "", accountId, who);
    if (last.ok || last.code !== "image_not_ready") break;
    if (i < tries - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  if (last.ok) return last.data.status === "sent" ? { ok: true, data: { done: "published", action: last.data } } : { ok: true, data: { done: "drafted", action: last.data, why: "send_failed", message: last.data.status } };
  return { ok: true, data: { done: "drafted", action: p.data, why: last.code === "image_not_ready" ? "image_pending" : "send_failed", message: last.message } };
}

function kindOf(kind: string): WriteKind | null {
  const kinds = bizcityWriteKinds({ fbPublish: env.COMPOSIO_FB_PUBLISH });
  return Object.hasOwn(kinds, kind) ? (kinds[kind] as WriteKind) : null;
}

/** Creates a DRAFT. Never sends. `requestedBy` = "agent:<role>" or "hub:<actor>" — for the trail only. */
export async function bizcityComposioPropose(tenantId: number, kind: string, rawInput: unknown, requestedBy: string, requestId = "", context = "", who: Who = nobody(tenantId)): Promise<Svc<ActionView>> {
  const off = ensureOn();
  if (off) return off;
  const def = kindOf(kind);
  if (!def) return err(400, "unknown_kind", "Loại việc ghi không có trong danh sách cho phép.", "facebook.reply_comment | facebook.send_message | facebook.create_post | gmail.send | sheets.append | sheets.create_book");
  if (!def.enabled()) return err(403, "kind_disabled", `"${def.label}" đang tắt.`, "Người vận hành bật COMPOSIO_FB_PUBLISH khi chủ đồng ý cho AI soạn bài đăng.");
  // [2026-10-16 10:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S1 — a ledger draft writes ONLY to the sheet this person bound (the model cannot name another one)
  let bound: Record<string, unknown> = {};
  if (kind === "sheets.append" || kind === "sheets.update_items") {
    const asked = rawInput && typeof rawInput === "object" ? (rawInput as Record<string, unknown>) : {};
    const fam = kind === "sheets.update_items" ? "checklist" : isTemplateId(asked.template) ? asked.template : familyFromInput(asked);
    if (fam === null) return err(400, "invalid_param", "book phải là cashbook, debts, progress, checklist hoặc plan.", "");
    const b = await bizcitySheetBinding(tenantId, who, fam);
    if (!b) return NO_BINDING();
    bound = b;
  }
  // [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7 — one cash book per person: a person who already has one is never offered a second
  if (kind === "sheets.create_book") {
    const fam = familyFromInput(rawInput);
    if (fam === null) return err(400, "invalid_param", "book phải là cashbook, debts, progress, checklist hoặc plan.", "");
    const have = who.userRef !== "" ? await bizcitySheetBinding(tenantId, who, fam) : null; // the site's binding, or the cell's own READY one — a half-made book (creating) is NOT a book: the retry reuses its file
    if (have) return err(409, "book_exists", `Bạn đã có ${FAMILIES[fam].label} rồi.`, "Nhắn trợ lý ghi như bình thường.");
    // a person who already keeps ANOTHER book gets this one as a new TAB of the same workbook (one file, one link) — never a second file
    const other = who.userRef !== "" ? ((await bizcitySheetBinding(tenantId, who))?.spreadsheet_id ?? (await cellWorkbookOf(tenantId, who.userRef))) : "";
    if (other !== "") bound = { add_to_spreadsheet_id: other };
  }
  // [2026-10-16 10:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S2 — a personal kind gets the caller's user_ref from the CELL (seeds the record ids); anything the model sent under that name is overwritten
  const withBy = def.personal && who.userRef !== "" && rawInput && typeof rawInput === "object" ? { ...(rawInput as Record<string, unknown>), ...bound, _by: who.userRef } : rawInput;
  const parsed = def.input.safeParse(withBy ?? {});
  if (!parsed.success) return err(400, "invalid_param", "Tham số không hợp lệ.", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 300));
  // [2026-10-16 08:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB4 — a personal kind (Gmail) rides the CALLER's own login: no Fanpage; the draft belongs to them and nobody else can approve it
  let connectedAccountId = "";
  let pageId = "";
  let ownerUserRef = "";
  if (def.personal) {
    if (who.userRef === "") return err(400, "user_ref_required", "Chưa biết bạn là ai nên chưa soạn được thư từ tài khoản của bạn.", "Cập nhật website lên bản mới rồi thử lại.");
    const acc = await accountFor(tenantId, def.toolkit, null, who);
    if (!acc.ok) return acc;
    connectedAccountId = acc.data.id;
    ownerUserRef = who.userRef;
  } else {
    const page = await bizcityGetComposioPage(tenantId, def.pageOf(parsed.data));
    if (!page) return err(403, "page_not_selected", "Fanpage này chưa được chọn đưa vào BizCity.", "Vào Công cụ › Kết nối nhanh › Facebook và chọn page.");
    connectedAccountId = page.connectedAccountId;
    pageId = page.pageId;
  }
  if ((await bizcityCountPendingActions(tenantId)) >= ACTION_PENDING_MAX) return err(429, "too_many_pending", "Đang có quá nhiều bản nháp chờ duyệt.", "Duyệt hoặc bỏ bớt bản nháp cũ.");
  const action = await bizcityInsertComposioAction({ tenantId, kind, toolSlug: def.slug, connectedAccountId, pageId, targetRef: def.targetOf(parsed.data), args: def.args(parsed.data), requestedBy, ownerUserRef, actorUserRef: who.userRef, context });
  await audit({ tenantId, actor: requestedBy, action: "composio.action.draft", detail: { id: action.id, kind, page_id: pageId }, requestId });
  return { ok: true, data: bizcityActionView(action) };
}

/**
 * The ONLY path that writes to Facebook. Atomic claim (pending -> sending) first, so a double click / retry never sends twice;
 * a provider failure ends as `failed` (never re-sent automatically — the owner drafts again on purpose).
 */
/**
 * [2026-10-17 02:11 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J2 — every decision on a draft also settles the Job that owns it (if any): the Job ledger reads the action's final state and moves the Job.
 * Loaded lazily (the jobs module imports this service); a Job error never changes the answer about the draft itself.
 */
export async function bizcityComposioDecide(tenantId: number, id: string, decision: "approve" | "reject", actor: string, editedText: string | null, requestId = "", accountId: string | null = null, who: Who = nobody(tenantId)): Promise<Svc<ActionView>> {
  const out = await decideDraft(tenantId, id, decision, actor, editedText, requestId, accountId, who);
  try {
    const jobs = await import("../jobs/ledger-job.js");
    await jobs.bizcityJobOnActionSettled(tenantId, id);
    // [2026-10-20 02:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — the draft of a WAITING background step: settle it and resume the job (no-op for every other draft)
    const [quest, live] = await Promise.all([import("../jobs/quest-runner.js"), import("../jobs/quest-live.js")]);
    await quest.questOnDraftSettled(tenantId, id, live.liveQuestDeps());
  } catch (e) {
    log.warn({ tenantId, err: (e as Error).message }, "job settle after decision failed");
  }
  return out;
}

async function decideDraft(tenantId: number, id: string, decision: "approve" | "reject", actor: string, editedText: string | null, requestId = "", accountId: string | null = null, who: Who = nobody(tenantId)): Promise<Svc<ActionView>> {
  const a = await bizcityGetComposioAction(tenantId, id);
  // [2026-10-16 07:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB2 — a draft that runs on SOMEONE'S login is decided by that person only; for anyone else it does not exist (404, no existence leak)
  if (!a || !mayUseAction(who, a)) return err(404, "action_not_found", "Không có bản nháp này.", "");
  if (decision === "reject") {
    const ok = await bizcityRejectComposioAction(tenantId, id, actor);
    if (!ok) return err(409, "action_decided", "Bản nháp đã được xử lý trước đó.", "");
    await audit({ tenantId, actor, action: "composio.action.reject", detail: { id, kind: a.kind }, requestId });
    return { ok: true, data: bizcityActionView((await bizcityGetComposioAction(tenantId, id)) as ComposioAction) };
  }
  const off = ensureOn();
  if (off) return off;
  const def = kindOf(a.kind);
  if (!def || !def.enabled()) return err(403, "kind_disabled", "Loại việc này đang tắt.", "");
  const sinceIso = new Date(Date.now() - 3600_000).toISOString();
  if ((await bizcityCountSentSince(tenantId, sinceIso)) >= SENDS_PER_HOUR_MAX) return err(429, "send_rate", "Đã gửi quá nhiều trong một giờ.", "Thử lại sau.");
  // re-check ownership at send time: the page may have been unselected since the draft
  if (def.personal) {
    // [2026-10-16 08:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB4 — the login must still be the drafter's own and working; the approver is the owner (mayUseAction above)
    const conn = await bizcityGetComposioConnection(tenantId, a.connectedAccountId);
    if (!conn || conn.status !== "ACTIVE" || a.ownerUserRef === "" || conn.ownerUserRef !== a.ownerUserRef) return err(403, "connection_gone", "Tài khoản dùng để soạn thư không còn kết nối.", "Kết nối lại rồi soạn lại.");
  } else {
    const page = await bizcityGetComposioPage(tenantId, a.pageId);
    if (!page || page.connectedAccountId !== a.connectedAccountId) return err(403, "page_not_selected", "Fanpage này không còn được chọn hoặc đã đổi kết nối.", "Soạn lại.");
  }
  let execOverride: Record<string, unknown> = {};
  if (a.kind === "facebook.create_photo_post") {
    const img = await resolvePostImage(tenantId, String(a.args.url ?? ""));
    if (!img.ok) return err(409, "image_not_ready", `${img.why} Bản nháp vẫn còn chờ.`, "Đợi khoảng một phút rồi duyệt lại cùng mã; nếu vẫn không được thì đăng bài chỉ có chữ.");
    execOverride = { url: img.url };
  }
  let edited: Record<string, unknown> | null = null;
  if (editedText !== null && def.editable === false) return err(400, "not_editable", "Bản nháp này gồm các dòng có cấu trúc nên không sửa chữ được.", "Bỏ nháp và nhờ trợ lý soạn lại với số đúng.");
  if (editedText !== null) {
    const text = editedText.trim();
    const max = def.textMax ?? (a.kind === "facebook.send_message" ? 1900 : a.kind === "facebook.create_post" ? 20_000 : 8000);
    if (text === "" || text.length > max) return err(400, "invalid_param", "Nội dung sửa trống hoặc quá dài.", `Tối đa ${max} ký tự.`);
    edited = { ...a.args, [def.textArg]: text };
  }
  if (!(await bizcityClaimComposioAction(tenantId, id, actor, edited, Date.now(), who.userRef))) return err(409, "action_decided", "Bản nháp đã được xử lý hoặc đã quá hạn.", "");
  const claimed = (await bizcityGetComposioAction(tenantId, id)) as ComposioAction;
  // [2026-10-16 10:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S2 — the SAME login reads for the write kind's own checks (dedupe before, read-back after); a failed read is null, never an exception
  const io = { read: async (slug: string, args: Record<string, unknown>): Promise<unknown | null> => { const g = await bizcityComposioExecute(tenantId, claimed.connectedAccountId, slug, args, 30_000); return g.ok ? g.data : null; } };
  // [2026-10-17 08:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1b (R-JN-15, doc 66) — the journal row first, the Sheet is its mirror: a journal that cannot be written stops the write (same words can be tried again — the key is the record id)
  let journal: import("../jobs/journal-first.js").JournalGate | null = null;
  const mirror = async (o: { ok: true; range: string } | { ok: false; code: string }): Promise<void> => {
    if (journal) await (await import("../jobs/journal-first.js")).journalMirrorAfter(journal, o);
  };
  if (def.journalFirst) {
    const jf = await import("../jobs/journal-first.js");
    journal = await jf.journalBeforeSheetWrite({ tenantId, actionId: id, action: { kind: a.kind, args: claimed.args, ownerUserRef: claimed.ownerUserRef } });
    if (!journal.ok) {
      await bizcityFinishComposioAction(tenantId, id, { status: "failed", errorCode: journal.code });
      await audit({ tenantId, actor, action: "composio.action.journal_failed", detail: { id, kind: a.kind }, requestId });
      return err(502, journal.code, journal.message, "Thử lại sau ít phút — hệ thống không ghi trùng.");
    }
  }
  if (def.preflight) {
    const skip = await def.preflight(io, claimed.args);
    if (skip !== "") {
      await mirror({ ok: true, range: "" });
      await bizcityFinishComposioAction(tenantId, id, { status: "sent", resultRef: skip });
      await audit({ tenantId, actor, action: "composio.action.skipped", detail: { id, kind: a.kind, reason: skip }, requestId });
      return { ok: true, data: bizcityActionView((await bizcityGetComposioAction(tenantId, id)) as ComposioAction) };
    }
  }
  const t0 = Date.now();
  // [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7 — a MULTI-STEP kind (create the book, write + read back the header, bind, write the first rows) runs its own steps and its own read-backs
  let customUnverified = false;
  let customHint = "";
  let sheetLink = ""; // [2026-10-17 05:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W2 — a book just created ⇒ the person gets the link to open it at once
  let r: Awaited<ReturnType<typeof bizcityComposioExecute>>;
  if (def.custom) {
    const out = await def.custom({
      tenantId,
      userRef: claimed.ownerUserRef,
      args: claimed.args,
      exec: (slug, args) => bizcityComposioExecute(tenantId, claimed.connectedAccountId, slug, args, 30_000),
      // [2026-10-18 03:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1d — rows known only at write time (a checklist's new versions): the journal row first, then the append
      ...(def.journalFirst
        ? {
            beforeAppend: async (rows: string[][]): Promise<string> => {
              if (journal && journal.ok && journal.state === "journaled") return ""; // the gate above already journaled these rows
              const jf = await import("../jobs/journal-first.js");
              journal = await jf.journalBeforeRows({ tenantId, actionId: id, ownerUserRef: claimed.ownerUserRef, rows });
              return journal.ok ? "" : journal.message;
            },
          }
        : {}),
    });
    const lateGate = journal as import("../jobs/journal-first.js").JournalGate | null; // set inside beforeAppend (TS cannot see the closure)
    if (lateGate && !lateGate.ok) {
      await bizcityFinishComposioAction(tenantId, id, { status: "failed", errorCode: lateGate.code });
      await audit({ tenantId, actor, action: "composio.action.journal_failed", detail: { id, kind: a.kind }, requestId });
      return err(502, lateGate.code, lateGate.message, "Thử lại sau ít phút — hệ thống không ghi trùng.");
    }
    if (out.ok) {
      r = { ok: true, data: out.data };
      const made = out.data as { spreadsheet_id?: string; created?: boolean; tab_added?: boolean };
      if ((made.created || made.tab_added) && typeof made.spreadsheet_id === "string" && /^[A-Za-z0-9_-]{20,80}$/.test(made.spreadsheet_id)) sheetLink = `https://docs.google.com/spreadsheets/d/${made.spreadsheet_id}/edit`;
    }
    else if ("readBackFailed" in out) {
      r = { ok: true, data: {} };
      customUnverified = true;
    } else {
      r = { ok: false, error: out.error };
      customHint = out.hint ?? "";
    }
  } else {
    r = await bizcityComposioExecute(tenantId, claimed.connectedAccountId, claimed.toolSlug, { ...claimed.args, ...execOverride }, 30_000);
  }
  await bizcityMeterComposio(tenantId, accountId, "connected_apps_send", a.kind, r.ok, Date.now() - t0, r.ok ? "" : r.error.kind);
  if (!r.ok) {
    await mirror({ ok: false, code: r.error.kind });
    await bizcityFinishComposioAction(tenantId, id, { status: "failed", errorCode: r.error.kind });
    await audit({ tenantId, actor, action: "composio.action.failed", detail: { id, kind: a.kind, error: r.error.kind }, requestId });
    const f = bizcityComposioFailure(r.error);
    return { ...f, message: `Chưa gửi được: ${f.message}`, ...(customHint ? { hint: customHint } : {}) };
  }
  if (customUnverified || (def.verify && !(await def.verify(io, claimed.args, r.data)))) {
    // written or not, we could not PROVE it: say so loudly (a retry is safe — the dedupe finds a row that did land)
    await mirror({ ok: false, code: "read_back_mismatch" });
    await bizcityFinishComposioAction(tenantId, id, { status: "failed", errorCode: "read_back_mismatch" });
    await audit({ tenantId, actor, action: "composio.action.unverified", detail: { id, kind: a.kind }, requestId });
    return err(502, "read_back_mismatch", "Đã gửi lệnh ghi nhưng chưa đọc lại được dòng vừa ghi.", "Mở sổ kiểm tra; nếu chưa có thì soạn lại — hệ thống không ghi trùng.");
  }
  const ref = def.resultRefOf ? def.resultRefOf(r.data).slice(0, 191) : bizcityPostRefOf(r.data);
  await mirror({ ok: true, range: ref === "already_recorded" ? "" : ref });
  await bizcityFinishComposioAction(tenantId, id, { status: "sent", resultRef: ref });
  // [2026-10-24 06:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-E2 — a Fanpage post out ⇒ external-publication-evidence@1 (native id verbatim, read-back through the same login); detached, never fails the send
  if (a.kind === "facebook.create_post" || a.kind === "facebook.create_photo_post") void import("../brain-api/evidence-record.js").then((ev) => ev.bizcityRecordFbPublication({ tenantId, accountId, principalHash: who.userRef || claimed.actorUserRef, action: { id, kind: a.kind, pageId: a.pageId, createdAt: a.createdAt }, nativeId: ref, readBack: () => io.read("FACEBOOK_GET_PAGE_POSTS", { page_id: a.pageId, limit: 10, fields: "id,permalink_url,created_time" }) })).catch(() => false);
  await audit({ tenantId, actor, action: "composio.action.sent", detail: { id, kind: a.kind, page_id: a.pageId, result: ref ? "id" : "none" }, requestId });
  const sentView = bizcityActionView((await bizcityGetComposioAction(tenantId, id)) as ComposioAction);
  return { ok: true, data: sheetLink !== "" ? { ...sentView, link: sheetLink } : sentView };
}

/** [2026-10-15 04:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 Q113-3 — mã duyệt ⇒ id của MỘT nháp đang chờ của tenant (null khi không có hoặc trùng) */
export async function bizcityPendingByCode(tenantId: number, code: string, who: Who = nobody(tenantId)): Promise<ComposioAction | null> {
  const want = code.trim().toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(want)) return null;
  // [2026-10-16 07:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB2 — only the drafts THIS person may decide: another person's code does not match
  const hits = (await bizcityListComposioActions(tenantId, "pending", 200)).filter((a) => mayUseAction(who, a) && bizcityApproveCode(a.id) === want);
  return hits.length === 1 ? hits[0] : null;
}

/* ---------------- [2026-10-15 06:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B5 — auto-reply: page mode + the reply leg ---------------- */

export type PageMode = "manual" | "assisted" | "auto";

/**
 * Switch what the cell does with the customer messages of ONE selected page.
 *   manual    nothing automatic (the owner reads and drafts by hand)
 *   assisted  the cell polls the page and DRAFTS a reply for each new customer message into "Chờ duyệt" — nothing is sent without a click / "duyệt <mã>"
 *   auto      the cell SENDS the reply itself (refused unless COMPOSIO_AUTO_SEND is on)
 * A page that already receives its messages by Meta webhook (the Dev path) is refused: two answerers would double-reply.
 */
export async function bizcityComposioSetPageMode(tenantId: number, pageId: string, mode: PageMode, guruId: number | null, actor: string, requestId = ""): Promise<Svc<{ page_id: string; automation_mode: PageMode }>> {
  const off = ensureOn();
  if (off) return off;
  const page = await bizcityGetComposioPage(tenantId, pageId);
  if (!page) return err(404, "page_not_selected", "Fanpage này chưa được chọn đưa vào BizCity.", "Chọn Fanpage trước.");
  if (mode === "auto" && !env.COMPOSIO_AUTO_SEND) return err(403, "auto_send_disabled", "Chế độ tự gửi chưa được bật trên máy chủ.", "Người vận hành đặt COMPOSIO_AUTO_SEND=true sau khi đã thử thật; dùng 'Tự soạn nháp' trong lúc này.");
  const cur = await bizcityGetConnection(MESSENGER, pageId);
  if (mode === "manual") {
    if (cur && cur.tenantId === tenantId && cur.delivery === "composio") await bizcityDeleteConnection(tenantId, MESSENGER, pageId);
    await bizcitySetComposioPageMode(tenantId, pageId, "manual", "");
    await audit({ tenantId, actor, action: "composio.page.mode", detail: { page_id: pageId, mode }, requestId });
    return { ok: true, data: { page_id: pageId, automation_mode: "manual" } };
  }
  const conn = await bizcityGetComposioConnection(tenantId, page.connectedAccountId);
  if (!conn || conn.status !== "ACTIVE") return err(424, "connection_inactive", "Kết nối Facebook của page này không hoạt động.", "Bấm Kết nối lại Facebook.");
  // [2026-10-18 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 — kết nối mới nhất thắng (như Zalo R-ZP-DUP v2): page đã được CHỌN bởi tài khoản này (bước chọn đã kiểm với
  // Facebook) và kết nối đang ACTIVE ⇒ dòng kênh của tài khoản khác là cũ ⇒ nhả, không chặn "Page này đã gắn với tài khoản khác" nữa. Audit giữ dấu tài khoản cũ.
  const takeoverFrom = cur && cur.tenantId !== tenantId ? cur.tenantId : 0;
  if (cur && cur.tenantId === tenantId && cur.delivery === "graph") return err(409, "page_has_webhook", "Page này đã nhận tin bằng webhook (Facebook cho Dev).", "Dùng chế độ đó cho page này, hoặc tắt nó trước khi chuyển sang Kết nối nhanh.");
  const put = await bizcityPutConnection(tenantId, {
    platform: MESSENGER,
    channelRef: pageId,
    routeId: "composio",
    enabled: true,
    // cấu hình của tài khoản CŨ (Guru, tool tắt) không mang sang
    guruId: guruId ?? (takeoverFrom ? 0 : cur?.guruId ?? 0),
    toolsOff: !takeoverFrom && cur && cur.toolsConfigured ? cur.toolsOff : null,
    pageToken: null,
    delivery: "composio",
    takeover: takeoverFrom > 0,
  });
  if (put === "taken") return err(409, "channel_taken", "Page này đã gắn với tài khoản khác.", "Một Fanpage chỉ thuộc một tài khoản.");
  if (takeoverFrom > 0) {
    log.warn({ tenantId, page: pageId.slice(-4), from: takeoverFrom }, "Composio: kênh Messenger chuyển sang kết nối mới nhất");
    await audit({ tenantId, actor, action: "composio.channel.takeover", detail: { page_id: pageId, from_tenant: takeoverFrom }, requestId });
  }
  // a switch ON starts the cursor at NOW: what the customers wrote before is history, never answered
  await bizcitySetComposioPageMode(tenantId, pageId, mode, page.automationMode === "manual" || page.pollCursor === "" ? new Date().toISOString() : undefined);
  await audit({ tenantId, actor, action: "composio.page.mode", detail: { page_id: pageId, mode }, requestId });
  return { ok: true, data: { page_id: pageId, automation_mode: mode } };
}

/**
 * [2026-10-15 08:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B21 (chủ chốt: không gửi nháp mặc định): when the AUTO leg is refused before anything was claimed (hourly cap, the page was unselected…),
 * the row is still `pending` — it would show up in "Chờ duyệt" as a draft nobody asked for. Reject it: the outcome is `failed` and the CRM hands the customer to a person.
 */
async function dropUnsentAuto(tenantId: number, id: string): Promise<void> {
  await bizcityRejectComposioAction(tenantId, id, "cell:auto").catch(() => false);
}

export type ReplyOutcome =
  | { kind: "drafted"; actionId: string }
  | { kind: "sent"; actionId: string; mid: string }
  | { kind: "failed"; actionId: string; reason: "window_closed" | "token_invalid" | "send_failed" }
  | { kind: "refused"; reason: string };

const MESSENGER_MAX = 1900;

/**
 * The reply leg of the polled Messenger path. ALWAYS goes through the same draft → decide pair as a hand-written reply, so the
 * sends-per-hour cap, the audit trail, the token ledger and the "sent once" claim all apply to the cell's own answers too.
 *   assisted            → a draft, nothing sent
 *   auto + AUTO_SEND    → draft then approve as "cell:auto"
 *   auto, AUTO_SEND off → a draft (the safe downgrade)
 */
export async function bizcityComposioDeliverReply(tenantId: number, pageId: string, psid: string, text: string, customerText: string, mode: PageMode): Promise<ReplyOutcome> {
  const clean = text.trim();
  if (clean === "") return { kind: "refused", reason: "empty" };
  const body = clean.length > MESSENGER_MAX ? `${clean.slice(0, MESSENGER_MAX - 1)}…` : clean;
  const d = await bizcityComposioPropose(tenantId, "facebook.send_message", { page_id: pageId, recipient_id: psid, text: body }, "cell:auto", "", customerText.slice(0, 500));
  if (!d.ok) return { kind: "refused", reason: d.code };
  if (mode !== "auto" || !env.COMPOSIO_AUTO_SEND) return { kind: "drafted", actionId: d.data.id };
  const r = await bizcityComposioDecide(tenantId, d.data.id, "approve", "cell:auto", null);
  if (r.ok) return r.data.status === "sent" ? { kind: "sent", actionId: d.data.id, mid: r.data.result_ref } : { kind: "failed", actionId: d.data.id, reason: "send_failed" };
  await dropUnsentAuto(tenantId, d.data.id);
  const window = /window|24|2018278|outside|allowed/i.test(r.message + r.hint);
  return { kind: "failed", actionId: d.data.id, reason: window ? "window_closed" : r.code === "provider_permission" ? "token_invalid" : "send_failed" };
}

/**
 * [2026-10-15 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B14 — the PUBLIC reply leg of a Fanpage comment (a reply UNDER the comment). Same draft → decide pair as a Messenger reply, with one
 * more rule: a public reply is sent by the cell only when the owner asked for it twice — page mode `auto` AND env COMPOSIO_COMMENTS=send
 * (and COMPOSIO_AUTO_SEND). Everything else is a draft a person approves (spec §11: no public reply without approval unless configured).
 */
export async function bizcityComposioDeliverComment(tenantId: number, pageId: string, commentId: string, text: string, customerText: string, mode: PageMode): Promise<ReplyOutcome> {
  const clean = text.trim();
  if (clean === "") return { kind: "refused", reason: "empty" };
  const body = clean.length > 8000 ? `${clean.slice(0, 7999)}…` : clean;
  const d = await bizcityComposioPropose(tenantId, "facebook.reply_comment", { page_id: pageId, comment_id: commentId, text: body }, "cell:auto", "", customerText.slice(0, 500));
  if (!d.ok) return { kind: "refused", reason: d.code };
  if (mode !== "auto" || env.COMPOSIO_COMMENTS !== "send" || !env.COMPOSIO_AUTO_SEND) return { kind: "drafted", actionId: d.data.id };
  const r = await bizcityComposioDecide(tenantId, d.data.id, "approve", "cell:auto", null);
  if (r.ok) return r.data.status === "sent" ? { kind: "sent", actionId: d.data.id, mid: r.data.result_ref } : { kind: "failed", actionId: d.data.id, reason: "send_failed" };
  await dropUnsentAuto(tenantId, d.data.id);
  return { kind: "failed", actionId: d.data.id, reason: r.code === "provider_permission" ? "token_invalid" : "send_failed" };
}

/**
 * [2026-10-15 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B19 (chủ chốt) — how long the cell leaves a conversation alone after a person (or the old bot) replied in the Page inbox. Per page; the
 * owner picks it on the setup screen and it is written HERE, in the cell, which is the only place that reads it (nothing to sync back).
 * `minutes` null = back to the cell default (COMPOSIO_HUMAN_YIELD_MIN, 15).
 */
export async function bizcityComposioSetPageYield(tenantId: number, pageId: string, minutes: number | null, actor: string, requestId = ""): Promise<Svc<{ page_id: string; yield_minutes: number; yield_custom: boolean }>> {
  const page = await bizcityGetComposioPage(tenantId, pageId);
  if (!page) return err(404, "page_not_selected", "Fanpage này chưa được chọn đưa vào BizCity.", "Chọn Fanpage trước.");
  if (minutes !== null && (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440)) return err(400, "invalid_param", "Thời gian nhường phải từ 1 đến 1440 phút.", "");
  await bizcitySetComposioPageYield(tenantId, pageId, minutes ?? 0);
  await audit({ tenantId, actor, action: "composio.page.yield", detail: { page_id: pageId, minutes: minutes ?? 0 }, requestId });
  return { ok: true, data: { page_id: pageId, yield_minutes: minutes ?? env.COMPOSIO_HUMAN_YIELD_MIN, yield_custom: minutes !== null } };
}

/* ---------------- [2026-10-15 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B23 — product cards + payment on a polled page ---------------- */

const isHttps = (u: string): boolean => /^https:\/\/[^\s]+$/i.test(u);
const clipText = (v: string, n: number): string => (v.length > n ? `${v.slice(0, n - 1)}…` : v);

/** one write, NOW: the same draft → decide pair as every reply, so the cap, the audit and the ledger apply; true only when Meta took it */
async function sendNow(tenantId: number, kind: string, input: Record<string, unknown>, context: string): Promise<boolean> {
  const d = await bizcityComposioPropose(tenantId, kind, input, "cell:auto", "", context.slice(0, 500));
  if (!d.ok) return false;
  const r = await bizcityComposioDecide(tenantId, d.data.id, "approve", "cell:auto", null);
  if (r.ok) return r.data.status === "sent";
  await dropUnsentAuto(tenantId, d.data.id);
  return false;
}

/**
 * The Facebook-Dev path sends a carousel (generic template with an "Đặt hàng" button) and a payment block (text + QR + pay button). Composio has no
 * template and a postback is never visible to a poller, so on a polled page the same content goes as plain messages the customer can act on:
 *   a card    → text (name · price line · link "Xem sản phẩm" · how to order) + the photo as an image message
 *   a payment → text (order, total, bank, note, pay link) + the QR as an image message
 * Only after the main reply was SENT (like the Dev path); stops at the first refusal so a refused window never turns into a burst of failures.
 */
export async function bizcityComposioSendChannelExtras(
  tenantId: number,
  pageId: string,
  psid: string,
  extras: { cards: readonly ChannelCard[]; payment?: ChannelPayment },
  context: string,
): Promise<{ cardsSent: number; cardTitles: string[]; paymentSent: boolean }> {
  const out = { cardsSent: 0, cardTitles: [] as string[], paymentSent: false };
  const text = async (t: string): Promise<boolean> => sendNow(tenantId, "facebook.send_message", { page_id: pageId, recipient_id: psid, text: clipText(t, 1900) }, context);
  const image = async (u: string): Promise<boolean> => sendNow(tenantId, "facebook.send_media", { page_id: pageId, recipient_id: psid, media_url: u }, context);
  for (const c of extras.cards.slice(0, MESSENGER_CARD_MAX)) {
    // [2026-10-28 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G — a Kho PHOTO (ref media:n) is the picture alone: no product line, no "Muốn đặt", no link
    if (c.ref.startsWith("media:")) {
      if (isHttps(c.imageUrl) && (await image(c.imageUrl))) {
        out.cardsSent++;
        out.cardTitles.push(c.title.trim() || "ảnh");
      }
      continue;
    }
    const title = c.title.trim() || "Sản phẩm";
    const lines = [title, c.subtitle.trim(), isHttps(c.link) ? `Xem sản phẩm: ${c.link}` : "", `Muốn đặt: nhắn "đặt ${clipText(title, 40)}"`].filter((l) => l !== "");
    if (!(await text(lines.join("\n")))) return out;
    if (isHttps(c.imageUrl)) await image(c.imageUrl); // a missing photo never blocks the order flow
    out.cardsSent++;
    out.cardTitles.push(title);
  }
  const p = extras.payment;
  if (p) {
    const body = `${bizcityPaymentText(p)}${isHttps(p.payUrl) ? `\nThanh toán trực tuyến: ${p.payUrl}` : ""}`;
    if (!(await text(body))) return out;
    if (isHttps(p.qrImageUrl)) await image(p.qrImageUrl);
    out.paymentSent = true;
  }
  return out;
}

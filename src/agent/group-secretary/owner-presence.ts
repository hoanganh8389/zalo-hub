/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// @mcp bizcity-mcp-standard@1 cell-client
// [2026-11-16 09:04 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 V4 (Q153-1) — "nhóm có chủ" = UID chủ số là thành viên nhóm. Chỉ cell đọc được danh sách
// thành viên (zca getGroupInfo), nên cell báo cờ lên site bằng MCP hệ thống `group.presence.record` (model không thấy). Site dùng cờ này để chọn cột
// "Nhóm có chủ" / "Nhóm không có chủ" của ma trận lưu (BizCity_Vault_Policy). Cờ CHỈ quyết định lưu hay không; vai trả lời trong nhóm không đổi.
//
// Chạy nền sau mỗi tin nhóm, không bao giờ chặn tin. Danh sách thành viên nhớ 10 phút (ownerIsInGroup); chỉ gọi site khi cờ đổi hoặc đã quá 6 giờ.
import type { AccountConfig } from "../../config/account-store.js";
import { callSiteTool, type SiteToolScope } from "../../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../../brain-core/mcp/hub-mcp-client.js";
import { createLogger } from "../../shared/logger.js";
import { interpretMcpResult } from "../tools/mcp-result.js";
import { memberIdsFromGroupInfo, ownerIsInGroup } from "./group-access.js";

const log = createLogger("group-presence");

export const GROUP_PRESENCE_TOOL = "group.presence.record";
/** cờ không đổi vẫn báo lại sau ngần này (site coi cờ quá 7 ngày là "chưa biết") */
// [2026-11-17 11:38 AM Johnny Chu - Chu Hoàng Anh] 6 h ⇒ 1 h: the answer also carries the "Biên bản ngày" flag (Q153-3), a matrix change reaches the cell within the hour
export const PRESENCE_RESEND_MS = 60 * 60_000;
/** gọi site lỗi ⇒ không thử lại trước ngần này */
export const PRESENCE_RETRY_MS = 10 * 60_000;

type Acc = Pick<AccountConfig, "id" | "tenantId" | "ownerUserId" | "ownerAgent">;

export type PresenceOutcome = "sent" | "same" | "unknown" | "no_owner_agent" | "failed" | "busy";

export type PresenceDeps = {
  readMemberIds?: (gid: string) => Promise<string[] | null>;
  callSite?: (scope: SiteToolScope, name: string, args: Record<string, unknown>) => Promise<HubMcpResult>;
  now?: () => number;
};

/** account:gid ⇒ cờ đã báo + lúc báo (hoặc lúc lỗi gần nhất) */
const sent = new Map<string, { v: boolean | null; at: number }>();
const inFlight = new Set<string>();
/** account:gid ⇒ the site asked for day minutes in this group (matrix "Biên bản ngày" = auto) — the brief job counts it without "Theo dõi" */
const minutesFlag = new Map<string, boolean>();

/** [2026-11-17 11:38 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 Q153-3 — does the site want a notebook (day minutes) for this group? */
export function minutesOn(accountId: string, gid: string): boolean {
  return minutesFlag.get(`${accountId}:${gid}`) === true;
}

const okOf = (r: HubMcpResult | null): boolean => !!r && r.ok && !(r as { result?: { isError?: boolean } }).result?.isError;

/** zca session ⇒ đọc UID thành viên; không có phiên ⇒ null */
export function zcaMemberReader(api: { getGroupInfo: (gid: string) => Promise<unknown> } | null | undefined): (gid: string) => Promise<string[] | null> {
  return async (gid: string) => (api ? memberIdsFromGroupInfo(await api.getGroupInfo(gid), gid) : null);
}

export async function reportOwnerPresence(account: Acc, gid: string, deps: PresenceDeps): Promise<PresenceOutcome> {
  const hash = account.ownerAgent?.enabled ? account.ownerAgent.principal?.userHash : undefined;
  const owner = (account.ownerUserId ?? "").trim();
  if (!gid || !owner || !hash || !/^[0-9a-f]{64}$/.test(hash) || !account.tenantId || account.tenantId <= 0) return "no_owner_agent";
  const key = `${account.id}:${gid}`;
  if (inFlight.has(key)) return "busy";
  const now = deps.now ?? Date.now;
  const last = sent.get(key);
  // vừa lỗi ⇒ chờ; vừa báo cùng cờ ⇒ chỉ đọc danh sách khi cache 10 phút của ownerIsInGroup hết hạn (rẻ: trúng cache không gọi zca)
  if (last && last.v === null && now() - last.at < PRESENCE_RETRY_MS) return "busy";
  inFlight.add(key);
  try {
    const inGroup = await ownerIsInGroup(account, gid, deps.readMemberIds ?? (async () => null), now());
    if (inGroup === null) return "unknown";
    if (last && last.v === inGroup && now() - last.at < PRESENCE_RESEND_MS) return "same";
    const scope: SiteToolScope = { keyId: account.tenantId, accountId: account.id, principalHash: hash, turnId: `gp-${gid.slice(-6)}-${now()}` };
    const call = deps.callSite ?? ((sc: SiteToolScope, n: string, a: Record<string, unknown>) => callSiteTool(sc, n, a, { readOnly: false }));
    const res = await call(scope, GROUP_PRESENCE_TOOL, { requester_uid: owner, thread_id: gid, owner_in: inGroup }).catch(() => null);
    if (!okOf(res)) {
      sent.set(key, { v: null, at: now() });
      log.debug({ accountId: account.id, gid: `…${gid.slice(-4)}` }, "Chưa báo được chủ có trong nhóm (site chưa có tool hoặc lỗi) - thử lại sau");
      return "failed";
    }
    sent.set(key, { v: inGroup, at: now() });
    const out = interpretMcpResult(res!);
    minutesFlag.set(key, out.kind === "ok" && out.data.minutes === true); // older site (no key) ⇒ false: only "Theo dõi" groups, as before
    return "sent";
  } finally {
    inFlight.delete(key);
  }
}

/** Chỉ dùng cho test */
export function resetOwnerPresenceForTest(): void {
  sent.clear();
  inFlight.clear();
  minutesFlag.clear();
}

/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-A5/F10 — khối `contact` (automation-scenario@1 1.5.0, doc 25 §1.1) gửi kèm lời gọi site
import { bizcityNameWithoutPhone } from "../../conversation/memory-rollup.js";

/**
 * Người của lượt để site tra/tạo contact CRM (R-CONTACT-ID): `{platform, channel_ref, platform_uid, display_name?}`.
 *   - Zalo 1-1: `channel_ref` = id của số (account), `platform_uid` = UID người nhắn (giống save_memory).
 *   - Nhóm ⇒ null (G-12: không ghi CRM khách trong nhóm). Web (`twinchat`/`gpt`) ⇒ null: site tự lấy người gọi.
 *   - Bề mặt `channel` (kênh khác qua channel-inbound) ⇒ platform của ContactOut lượt đó, chữ thường.
 * KHÔNG BAO GIỜ dựng từ `axis.contact` cho phần định danh: đó là ContactOutTrace đã băm, site không tra được.
 * UID thô chỉ nằm trong args gửi site (hub-mcp-client chỉ log kind/status/code), không vào log/trace/prompt.
 */

export const SITE_CALL_CONTACT_TOOLS: ReadonlySet<string> = new Set(["automation.run_scenario", "order.create", "commerce.search_products"]);
export const SITE_CALL_CONTACT_NAME_MAX = 80;

export type BizCitySiteCallContact = { platform: string; channel_ref: string; platform_uid: string; display_name?: string };

/** Phần ToolContext cần để dựng (ToolContext thoả) */
export type BizCitySiteCallContactCtx = {
  account?: { id: string } | null;
  message?: { senderId?: string; senderName?: string; isGroup?: boolean } | null;
  axis?: { surface?: string; contact?: { platform?: string } } | null;
};

const PLATFORM_RE = /^[a-z][a-z0-9_]{0,31}$/;

export function bizcitySiteCallContact(ctx: BizCitySiteCallContactCtx): BizCitySiteCallContact | null {
  const surface = ctx.axis?.surface ?? "zalo_personal";
  if (surface === "twinchat" || surface === "gpt") return null;
  const msg = ctx.message;
  if (!msg || msg.isGroup !== false) return null;
  const uid = String(msg.senderId ?? "").trim();
  const ref = String(ctx.account?.id ?? "").trim();
  if (!uid || !ref) return null;
  const platform = surface === "channel" ? String(ctx.axis?.contact?.platform ?? "").trim().toLowerCase() : "zalo";
  if (!PLATFORM_RE.test(platform)) return null;
  const name = bizcityNameWithoutPhone(String(msg.senderName ?? "").trim()).slice(0, SITE_CALL_CONTACT_NAME_MAX).trim();
  return { platform, channel_ref: ref.slice(0, 64), platform_uid: uid.slice(0, 64), ...(name ? { display_name: name } : {}) };
}

/**
 * args của lời gọi site + `contact` ở MỨC TRÊN CÙNG (không trong `input`) cho đúng 3 tool của doc 25 §2.1. Tool khác,
 * hoặc không dựng được người ⇒ args nguyên vẹn (bỏ luôn `contact` model tự đặt: định danh chỉ do cell dựng).
 */
export function bizcityWithSiteCallContact(name: string, args: Record<string, unknown>, ctx: BizCitySiteCallContactCtx): Record<string, unknown> {
  if (!SITE_CALL_CONTACT_TOOLS.has(name)) return args;
  const { contact: _fromModel, ...rest } = args;
  const c = bizcitySiteCallContact(ctx);
  return c ? { ...rest, contact: c } : rest;
}

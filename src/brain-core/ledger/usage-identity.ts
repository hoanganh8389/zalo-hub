/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 01:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B11 — trục danh tính của MỘT hàng sổ (62 §5.1, D107-11)
//
// Mỗi đường lượt (Zalo · web · Cell Chat · kênh ngoài) mở một "phạm vi usage" quanh cả lượt và đặt danh tính khi đã biết vai.
// Mọi `recordLlmUsage` / `recordToolUsage` / lời gọi MCP chạy bên trong (kể cả trong tool, sau await) tự đọc danh tính đó -
// không phải luồn tham số qua 14 tool và agent-loop (cùng lý do với `turn-log-context.ts`). Ngoài phạm vi (lịch, tóm tắt
// nền, embeddings) ⇒ `actor_role = system`.
//
// KHÔNG BAO GIỜ có WP user id thô: chủ / nhân sự = `user_hash` của bundle; khách = `contact_ref` = `platform_ref` của
// `contactOut()` (agent/contact-ref.ts) - CÙNG một hàm băm với trace / turn-complete (R-CID-11), không có hàm thứ hai.
import { AsyncLocalStorage } from "node:async_hooks";
import type { ActorRole } from "./ledger-math.js";

/** Cùng mẫu với `isWebHomeAccountId` (conversation/web-home-store.ts) - chép lại để sổ không kéo cả account-store/knowledge vào vòng import */
export const isLedgerWebAccount = (id: string): boolean => /^web-[1-9]\d{0,17}$/.test(id);

export type UsageIdentity = {
  /** zalo_personal · web · messenger · fb · … (fixture: "zalo_personal") */
  platform: string;
  /** kênh trong platform: `zp:<account>` cho số Zalo, `web:<account>` cho web home, channel_ref của kênh ngoài */
  channelRef: string;
  threadId: string | null;
  actorRole: ActorRole;
  /** owner / staff: user_hash của bundle; khách / system: null */
  actorUserHash: string | null;
  /** khách: platform_ref của contactOut(); còn lại null */
  contactRef: string | null;
  /** zalo · cell_chat · gpt · twinchat · channel · system */
  surface: string;
  /**
   * [2026-10-15 03:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B1 — gợi ý của adapter về nơi lượt diễn ra (direct · group · comment · web · internal) và loại sự kiện.
   * Vắng ⇒ `meter-registry` chọn mặc định của nền tảng; nhóm Zalo PHẢI được caller nói rõ (`threadKind: "group"`), cell không đoán nhóm từ id.
   */
  /** [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I3 — chủ số lúc ghi (user_ref); thường vắng, `ownerUserRefOf` điền ở chỗ ghi */
  ownerUserRef?: string | null;
  threadKind?: "direct" | "group" | "comment" | "web" | "internal";
  eventKind?: "message" | "comment" | "reaction" | "postback" | "system";
};

const storage = new AsyncLocalStorage<{ identity?: UsageIdentity }>();

/** Mở một phạm vi usage quanh cả lượt (danh tính đặt sau bằng `setUsageIdentity` khi đã biết vai) */
export function withUsageScope<T>(fn: () => T): T {
  return storage.run({}, fn);
}

/** Đặt danh tính cho phạm vi đang mở. Ngoài phạm vi ⇒ không làm gì (không rò sang lượt khác). */
export function setUsageIdentity(identity: UsageIdentity): void {
  const s = storage.getStore();
  if (s) s.identity = identity;
}

export function currentUsageIdentity(): UsageIdentity | undefined {
  return storage.getStore()?.identity;
}

/** Danh tính khi không có lượt (lịch, tóm tắt, embeddings, harness): system trên kênh của account */
export function systemIdentityOf(accountId: string): UsageIdentity {
  const web = isLedgerWebAccount(accountId);
  return {
    platform: web ? "web" : "zalo_personal",
    channelRef: web ? `web:${accountId}` : `zp:${accountId}`,
    threadId: null,
    actorRole: "system",
    actorUserHash: null,
    contactRef: null,
    surface: "system",
  };
}

/** Danh tính từ các sự thật của lượt (TurnAxis) - một hàm cho cả bốn đường lượt */
export function identityOfTurn(i: {
  platform: string;
  channelRef: string;
  threadId: string | null;
  role: "owner" | "staff" | "customer";
  userHash: string;
  contactPlatformRef?: string | null;
  surface: string;
  threadKind?: UsageIdentity["threadKind"];
  eventKind?: UsageIdentity["eventKind"];
}): UsageIdentity {
  const agent = i.role === "owner" || i.role === "staff";
  return {
    platform: i.platform,
    channelRef: i.channelRef,
    threadId: i.threadId,
    actorRole: i.role,
    actorUserHash: agent && i.userHash ? i.userHash : null,
    contactRef: !agent && i.contactPlatformRef ? i.contactPlatformRef : null,
    surface: i.surface,
    ...(i.threadKind ? { threadKind: i.threadKind } : {}),
    ...(i.eventKind ? { eventKind: i.eventKind } : {}),
  };
}

/**
 * [2026-10-15 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 (kiểm sổ cái) — chiều danh tính đưa lên event Hub (additive, Hub cũ bỏ qua): nền tảng + kênh + nơi phát sinh.
 * Hub lưu vào bảng phụ `bizcity_llm_usage_dims` để xem usage theo SỐ ZALO và theo KÊNH (trước đây chỉ theo API key). Không có user_hash / contact / thread (R-B2B2C).
 */
export function eventDimsOf(identity: UsageIdentity): { platform: string; channel_ref: string; surface: string } {
  return { platform: identity.platform, channel_ref: identity.channelRef, surface: identity.surface };
}

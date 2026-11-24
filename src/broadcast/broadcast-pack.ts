// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-28 02:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B1 — hợp đồng `group-broadcast@1` (đề xuất, doc 20 §2/§6):
// gói nội dung một chiến dịch "Thông báo nhóm" (site đóng gói, cell kéo về lúc tới giờ hoặc chạy ngay). Thuần zod, 0 phụ thuộc DB.
import { createHash } from "node:crypto";
import { z } from "zod";

export const BROADCAST_PACK_CONTRACT = "group-broadcast@1";

/**
 * Người nhận một lần chạy. `threadId` LÀ uid Zalo thật (nhóm hoặc khách) - khớp thẳng tham số
 * `threadId` của `deliverToThread`, không phải một mã đã hash (đơn giản hoá so với ví dụ "g:…"/"u:…"
 * của doc 20 §2; site cầm uid thật vì đây là server-to-server qua Hub, không phải thứ hiện ra UI).
 */
export const broadcastRecipientSchema = z.object({
  threadId: z.string().min(1).max(64),
  kind: z.enum(["group", "user"]),
  /** Tên hiển thị để thay vào {ten_nhom}/{ten_khach} - KHÔNG phải định danh, chỉ để xưng hô trong tin */
  display: z.string().max(120).default(""),
  // [2026-10-28 05:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B8 — id hội thoại CRM của site (doc 21 §3) để UI mở đúng hội thoại; không phải uid
  convRef: z.string().max(24).default(""),
});
export type BroadcastRecipient = z.infer<typeof broadcastRecipientSchema>;

/** ≤ 5 tệp/lần gửi theo mặc định D146-08 (chỉnh được ở lớp gọi, không ép cứng ở đây) */
export const broadcastAttachmentSchema = z.object({
  url: z.string().url().max(500),
  mime: z.string().max(80),
  /** Chặn an toàn ở tầng hợp đồng (25 MB); mặc định nghiệp vụ ảnh ≤ 5 MB / tệp ≤ 20 MB là của lớp gọi (D146-08) */
  size: z.number().int().min(1).max(25 * 1024 * 1024),
  name: z.string().min(1).max(180),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});
export type BroadcastAttachment = z.infer<typeof broadcastAttachmentSchema>;

export const broadcastPackSchema = z.object({
  contract: z.literal(BROADCAST_PACK_CONTRACT),
  /** mã chiến dịch của site, dạng BC-<hex> */
  broadcastRef: z.string().regex(/^BC-[0-9a-f]{6,32}$/),
  /** tăng mỗi lần sửa nội dung/người nhận/lịch (ADR 15) - "now" mode không cần đối chiếu, vẫn giữ để nhất quán hợp đồng */
  rev: z.number().int().min(1).default(1),
  /** số Zalo gửi - một pack chỉ một số (D146-15 tách mỗi số một lịch/gói ở lớp site) */
  accountId: z.string().min(1).max(64),
  /** ≤ 3 biến thể chữ xoay vòng theo vị trí người nhận (D146-00: chỉ khuyến nghị, không ép) */
  variants: z.array(z.string().min(1).max(2000)).min(1).max(3),
  attachments: z.array(broadcastAttachmentSchema).max(5).default([]),
  /** mặc định site chặn ở 100 (D146-03) - đây chỉ là chặn an toàn tầng hợp đồng, không phải trần nghiệp vụ */
  recipients: z.array(broadcastRecipientSchema).min(1).max(1000),
  /** [2026-10-28 05:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B7 — tên chiến dịch cho 2 tin báo chủ */
  title: z.string().max(180).default(""),
});
export type BroadcastPack = z.infer<typeof broadcastPackSchema>;

/** Mã lỗi theo doc 20 §6 - tập con runner "Gửi ngay" dùng tới; mở rộng khi lịch (B3) và site (CL) vào */
export const BROADCAST_ERROR_CODES = [
  "broadcast_not_member",
  "broadcast_thread_gone",
  "broadcast_rate_limited",
  "broadcast_session_lost",
  "broadcast_attachment_failed",
  "broadcast_daily_cap",
  "broadcast_rev_mismatch",
  "broadcast_disabled",
] as const;
export type BroadcastErrorCode = (typeof BROADCAST_ERROR_CODES)[number];

/** Thay {ten_nhom}/{ten_khach} bằng tên hiển thị của ĐÚNG người nhận này - không đụng gì khác trong chữ */
export function fillBroadcastVariant(template: string, recipient: Pick<BroadcastRecipient, "kind" | "display">): string {
  const ten = recipient.display || (recipient.kind === "group" ? "" : "");
  return template.replace(/\{ten_nhom\}/g, recipient.kind === "group" ? ten : "").replace(/\{ten_khach\}/g, recipient.kind === "user" ? ten : "");
}

/** Biến thể xoay vòng theo VỊ TRÍ người nhận trong mảng (ổn định: cùng pack, cùng thứ tự ⇒ cùng ai nhận biến thể nào) */
export function pickVariant(variants: readonly string[], recipientIndex: number): string {
  return variants[recipientIndex % variants.length]!;
}

// ─── [2026-10-28 05:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B3 — dạng DÂY (doc 21 §3, snake_case) ⇒ gói nội bộ ───

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Gói site gửi trong thư `job_upsert` (snapshot) và trả ở MCP `broadcast.pack`. `thread_id` = uid thật, chỉ server ⇄ server. */
export const broadcastWirePackSchema = z.object({
  contract: z.literal(BROADCAST_PACK_CONTRACT),
  broadcast_ref: z.string().regex(/^BC-[0-9a-f]{6,32}$/),
  rev: z.number().int().min(1),
  account_ref: z.union([z.string(), z.number()]).transform((v) => String(v)).pipe(z.string().min(1).max(64)),
  title: z.string().max(180).optional(),
  variants: z.array(z.string().min(1).max(2000)).min(1).max(3),
  attachments: z.array(broadcastAttachmentSchema).max(5).default([]),
  recipients: z
    .array(
      z.object({
        thread_id: z.union([z.string(), z.number()]).transform((v) => String(v)).pipe(z.string().min(1).max(64)),
        kind: z.enum(["group", "user"]),
        display: z.string().max(120).default(""),
        conv_ref: z.union([z.string(), z.number()]).transform((v) => String(v)).pipe(z.string().max(24)).optional(),
      }),
    )
    .min(1)
    .max(1000),
  /** chỉ để site hiện cảnh báo lúc tạo (D146-10) - cell giữ, KHÔNG chặn */
  quiet_hours: z.object({ from: hhmm, to: hhmm, tz: z.string().max(64).optional() }).optional(),
});
export type BroadcastWirePack = z.infer<typeof broadcastWirePackSchema>;

/** Dây ⇒ BroadcastPack (camelCase). Không ném: trả lỗi đọc được để thư bị từ chối 400 có lý do. */
export function broadcastPackFromWire(raw: unknown): { ok: true; pack: BroadcastPack } | { ok: false; error: string } {
  const p = broadcastWirePackSchema.safeParse(raw);
  if (!p.success) return { ok: false, error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 300) };
  const w = p.data;
  const pack = broadcastPackSchema.parse({
    contract: BROADCAST_PACK_CONTRACT,
    broadcastRef: w.broadcast_ref,
    rev: w.rev,
    accountId: w.account_ref,
    variants: w.variants,
    attachments: w.attachments,
    recipients: w.recipients.map((r) => ({ threadId: r.thread_id, kind: r.kind, display: r.display, convRef: r.conv_ref ?? "" })),
    title: w.title ?? "",
  });
  return { ok: true, pack };
}

/** `schedule_json` của site (doc 20 §3) - cell tự ánh xạ sang dòng `scheduled_jobs` (broadcast-schedule.ts) */
export const broadcastScheduleSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("now") }),
  z.object({ mode: z.literal("once"), at: z.string().min(10).max(40).optional(), date: ymd.optional(), time: hhmm.optional(), tz: z.string().max(64).optional() }),
  z.object({
    mode: z.literal("daily"),
    time: hhmm,
    weekdays: z.array(z.number().int().min(0).max(7)).max(7).optional(),
    tz: z.string().max(64).optional(),
    start: ymd.optional(),
    end: ymd.optional(),
    max_runs: z.number().int().min(1).max(10000).nullable().optional(),
  }),
  z.object({
    mode: z.literal("monthly"),
    time: hhmm,
    day: z.union([z.number().int().min(1).max(28), z.literal("last")]),
    tz: z.string().max(64).optional(),
    start: ymd.optional(),
    end: ymd.optional(),
    max_runs: z.number().int().min(1).max(10000).nullable().optional(),
  }),
  z.object({ mode: z.literal("dates"), time: hhmm, dates: z.array(ymd).min(1).max(31), tz: z.string().max(64).optional() }),
]);
export type BroadcastSchedule = z.infer<typeof broadcastScheduleSchema>;

/**
 * Một lần chạy THEO LỊCH: cùng giờ hẹn ⇒ cùng run_ref (chống chạy đôi sau restart, doc 20 §4). 10 hex (doc 21 ghi hex6): run_ref là khoá
 * chính TOÀN cell, 6 hex (16,7 triệu) đụng nhau theo nghịch lý ngày sinh sau vài nghìn lần chạy ⇒ lần chạy mới bị coi là "đã chạy".
 */
export function scheduledRunRef(broadcastRef: string, scheduledFor: string): string {
  return `BR-${createHash("sha256").update(`${broadcastRef}|${scheduledFor}`).digest("hex").slice(0, 10)}`;
}

/** Gửi ngay / Chạy ngay / Gửi lại lỗi: một lần bấm = một run_ref (nonce = idem của thư hoặc run gốc) */
export function adHocRunRef(broadcastRef: string, nonce: string): string {
  return `BR-${createHash("sha256").update(`${broadcastRef}|now|${nonce}`).digest("hex").slice(0, 10)}`;
}

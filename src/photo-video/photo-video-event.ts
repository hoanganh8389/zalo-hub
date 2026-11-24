/**
 * Bizcity Central Brain - event `cell_output_ready@1` của việc "video từ ảnh" (PHASE-0.110 S110-B8, doc 30 §6, D110-12).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * Sau khi video đã GỬI Zalo: lưu bản sao vào kho `cell-chat-media` (7 ngày, 50 MB) rồi xếp event vào outbox (cell → Hub → site). Site ghi
 * `cell_output_created` (KHÔNG tin bot, KHÔNG đếm lượt) và kéo file về thư viện media (hook R2 đẩy lên R2). Idempotent theo `cor:<key_id>:<job_id>`.
 * Chỉ tenant > 0 (tenant 0 không có site: `hubSinkEnabled()`/`tenantId <= 0` ⇒ không phát). Không ném lỗi ra ngoài.
 */
// [2026-10-14 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B8 — new file.

import { env } from "../config/env.js";
import { saveCellChatMedia, MEDIA_FILE_MAX_BYTES } from "../agent/cell-chat/cell-chat-media-store.js";
import { toCellOutput, type CellOutput } from "../agent/cell-chat/cell-output.js";
import { drainOutbox, hubSinkEnabled } from "../hub-sink/hub-sink.js";
import type { CellOutputReadyEvent } from "../hub-sink/events.js";
import { enqueueOutboxOnce } from "../hub-sink/outbox-store.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("photo-video-event");

export function cellOutputReadyKey(tenantId: number, jobId: string): string {
  return `cor:${tenantId}:${jobId}`;
}

/** Event theo đúng fixture `taa/cell-output-ready.json` (THUẦN) */
export function buildCellOutputReady(i: { tenantId: number; accountId: string; traceId: string; jobId: string; files: CellOutput[]; wpUserId?: number; source?: CellOutputReadyEvent["source"] }): CellOutputReadyEvent {
  return {
    event: "cell_output_ready",
    contract: "cell-output-ready@1.0.0",
    idempotency_key: cellOutputReadyKey(i.tenantId, i.jobId),
    trace_id: i.traceId,
    surface: "zalo_personal",
    account_id: i.accountId,
    wp_user_id: i.wpUserId ?? 0,
    role: "owner",
    source: i.source ?? "photo_video",
    job_id: i.jobId,
    files: i.files,
  };
}

export function webSyncEnabled(mode: "auto" | "on" | "off" = env.PHOTO_VIDEO_WEB_SYNC): boolean {
  return mode !== "off";
}

export type WebSyncResult = { ok: true; mediaId: string; bytes: number } | { ok: false; reason: "off" | "tenant_zero" | "too_large" | "save_failed" | "enqueue_failed" };

export type WebSyncDeps = {
  save: typeof saveCellChatMedia;
  enqueue: (tenantId: number, accountId: string, ev: CellOutputReadyEvent) => Promise<number | null>;
  /** Hub sink có mở không (false khi không có CELL_SECRET/HUB_BASE_URL) */
  hubEnabled: () => boolean;
  kick: () => void;
};

const realDeps: WebSyncDeps = {
  save: saveCellChatMedia,
  enqueue: (t, a, ev) => enqueueOutboxOnce(t, a, ev),
  hubEnabled: hubSinkEnabled,
  kick: () => void drainOutbox(),
};

/**
 * Lưu file kết quả và xếp event. Trả `mediaId` (`cm_…`) để tin Zalo dựng LINK ổn định khi file quá cỡ (D110-11) — kể cả khi event không phát được
 * vì Hub tắt, `mediaId` vẫn có nếu lưu được. `tenant 0` ⇒ không lưu, không event (không có site để nhận).
 */
export async function syncVideoToWeb(
  i: { tenantId: number; accountId: string; userHash: string; traceId: string; jobId: string; filePath: string; fileName: string; bytes: number; mime?: string; source?: CellOutputReadyEvent["source"] },
  deps: WebSyncDeps = realDeps,
  mode: "auto" | "on" | "off" = env.PHOTO_VIDEO_WEB_SYNC,
): Promise<WebSyncResult> {
  if (!webSyncEnabled(mode)) return { ok: false, reason: "off" };
  if (i.tenantId <= 0 || !deps.hubEnabled()) return { ok: false, reason: "tenant_zero" };
  if (i.bytes > MEDIA_FILE_MAX_BYTES) return { ok: false, reason: "too_large" };
  let saved: { mediaId: string; expiresAt: number; bytes: number };
  try {
    saved = await deps.save({ tenantId: i.tenantId, accountId: i.accountId, ownerHash: i.userHash, name: i.fileName, mime: i.mime ?? "video/mp4", sourcePath: i.filePath });
  } catch (err) {
    log.warn({ jobId: i.jobId, err: String((err as Error)?.message ?? err).slice(0, 100) }, "lưu video vào kho cell-chat-media lỗi");
    return { ok: false, reason: "save_failed" };
  }
  try {
    const out = toCellOutput({ mediaId: saved.mediaId, name: i.fileName, mime: i.mime ?? "video/mp4", bytes: saved.bytes, expiresAt: saved.expiresAt }, { traceId: i.traceId, sessionId: "", via: "zalo" });
    const id = await deps.enqueue(i.tenantId, i.accountId, buildCellOutputReady({ tenantId: i.tenantId, accountId: i.accountId, traceId: i.traceId, jobId: i.jobId, files: [out], ...(i.source ? { source: i.source } : {}) }));
    if (id !== null) deps.kick();
    return { ok: true, mediaId: saved.mediaId, bytes: saved.bytes };
  } catch (err) {
    log.error({ jobId: i.jobId, err: String((err as Error)?.message ?? err).slice(0, 100) }, "không xếp được cell_output_ready vào outbox");
    return { ok: false, reason: "enqueue_failed" };
  }
}

/**
 * Link web ổn định của một video (D110-11): site đổi sang URL R2 khi đã lưu, hoặc báo "đang lưu" khi chưa — cell không cần biết URL R2.
 * `callbackUrl` của tenant có dạng `https://<host>` (client-ref/touchTenant). Không hợp lệ ⇒ null (tin Zalo nói thật là chưa có link).
 */
export function videoLinkOf(callbackUrl: string, mediaId: string): string | null {
  if (!/^cm_[a-f0-9]{24}$/.test(mediaId)) return null;
  let u: URL;
  try {
    u = new URL(callbackUrl);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !/^[a-z0-9.-]+$/i.test(u.hostname) || !u.hostname.includes(".")) return null;
  return `https://${u.hostname}/wp-json/bizcity-twin/v1/outputs/${mediaId}/go`;
}

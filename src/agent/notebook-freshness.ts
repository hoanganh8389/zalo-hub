/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P8/P9/P16/P10 — công tắc của gói production (mỗi việc tắt được) + "vừa ghi, đang lưu" từ outbox.
import { listOwnerCapturesSince } from "../hub-sink/outbox-store.js";

/** Way back for each production-pack item (doc 50 §4): unset = on. Read at call time so tests can flip them. */
export const notebookDayFresh = (): boolean => (process.env.NOTEBOOK_DAY_FRESH ?? "").toLowerCase() !== "off";
export const notebookMultiQuery = (): boolean => (process.env.NOTEBOOK_MULTI_QUERY ?? "") !== "0";
export const notebookFocusOn = (): boolean => (process.env.NOTEBOOK_FOCUS ?? "").toLowerCase() !== "off";
/** Tin tiến độ "Đang xử lý… ① Vẽ ảnh — đang chạy…": TẮT mặc định (owner 2026-10-14, tin rác trên Zalo). Bật lại: ZALO_TURN_PROGRESS=on */
export const zaloTurnProgressOn = (): boolean => (process.env.ZALO_TURN_PROGRESS ?? "").toLowerCase() === "on";
/** S99-P44/P45 (doc 90 §3) — trạng thái lưu tệp bền qua nhiều lượt + tên sổ tất định. Tắt quay về hành vi cũ nguyên bản. */
export const captureStatusNoteOn = (): boolean => (process.env.CAPTURE_STATUS_NOTE ?? "").toLowerCase() !== "off";
/** S99-P47 (doc 90 §3) — tool `notebook_digest` (tổng hợp sổ + quickview). Tắt ⇒ tool vắng khỏi schema. */
export const notebookDigestOn = (): boolean => (process.env.NOTEBOOK_DIGEST ?? "").toLowerCase() !== "off";

/** Day questions that must see the very latest notes: today and yesterday (Ymd, bot time) */
export const FRESH_DAYS = 2;
/** A copy older than this gets an awaited re-pull (≤ 3 s) before a fresh-day answer */
export const DAY_SYNC_AFTER_MS = 60_000;
export const DAY_SYNC_WAIT_MS = 3_000;
/** The owner pack exporter keeps 90 days (class-kg-owner-pack-exporter.php WINDOW_DAYS) */
export const COPY_WINDOW_DAYS = 90;

export type PendingCaptures = { texts: string[]; files: number };

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 80);

/**
 * Notes this person sent to THIS number TODAY that the cell copy does not hold yet: `remember` texts verbatim (a text
 * already present in the copy is dropped — the site files captures by cron, so "before the last sync" does not mean
 * "in the copy"), files counted only when sent after the last sync (they cannot be matched by content). Only the
 * asker's own rows (user_hash). `rows` for tests, else the outbox of the last 24 h. Never throws.
 */
export async function pendingCaptures(
  t: { tenantId: number; accountId: string; userHash: string },
  o: { isToday: (createdAtIso: string) => boolean; syncedAtIso: string; copyTexts: readonly string[]; now?: number },
  rows?: readonly { payload: unknown; createdAt: string }[],
): Promise<PendingCaptures> {
  const out: PendingCaptures = { texts: [], files: 0 };
  let list: readonly { payload: unknown; createdAt: string }[];
  try {
    list = rows ?? (await listOwnerCapturesSince(t.tenantId, t.accountId, new Date((o.now ?? Date.now()) - 86_400_000).toISOString()));
  } catch {
    return out;
  }
  const inCopy = o.copyTexts.map(norm).filter((c) => c.length > 0); // an empty passage must not "match" every note
  for (const r of list) {
    if (!o.isToday(r.createdAt)) continue;
    const p = (r.payload ?? {}) as { user_hash?: string; kind?: string; items?: { kind?: string; text?: string }[] };
    if (!p.user_hash || p.user_hash !== t.userHash) continue;
    if (p.kind === "remember") {
      for (const it of p.items ?? []) {
        const text = it.kind === "text" ? (it.text ?? "").trim() : "";
        if (text && !inCopy.some((c) => c.includes(norm(text)) || norm(text).includes(c))) out.texts.push(text);
      }
    } else if (p.kind === "file" && r.createdAt > o.syncedAtIso) {
      out.files += (p.items ?? []).length || 1;
    }
  }
  out.texts.reverse(); // rows come newest first; show in the order they were written
  return out;
}

/** The section appended to a day answer; "" when nothing is pending */
export function pendingSection(p: PendingCaptures): string {
  if (p.texts.length === 0 && p.files === 0) return "";
  const lines = p.texts.slice(0, 10).map((x) => `- ${x.length > 400 ? `${x.slice(0, 399)}…` : x}`);
  const files = p.files > 0 ? [`- ${p.files} tệp/ảnh vừa gửi (đang lưu, chưa đọc được nội dung)`] : [];
  return `\nVừa ghi, đang lưu (chưa vào sổ trên website — vẫn tính là ghi chú hôm nay):\n${[...lines, ...files].join("\n")}`;
}

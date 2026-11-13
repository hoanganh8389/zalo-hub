/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B19 (doc 10 §3, D140-14, F7) — new file: a video message is no longer "caption only". Before the agent turn (like the
// recording intake): download (≤ 150 MB) ⇒ keep the original in the chat store (re-read later) ⇒ ≤ 3 min read now (speech + frames ⇒ a timeline) into `msg.text`; longer ⇒ one honest
// line (needs the owner's ok, doc 10 §3); > 30 min ⇒ refused kindly. Owner / staff only (a customer's video costs nothing, gets a one-line description). Never throws.
import type { ProviderScope } from "../brain-core/providers/registry.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("video-intake");
/** text of the timeline put into the turn (the full markdown stays in the vault once saved) */
export const VIDEO_TURN_CHARS = 6000;

export type VideoMessage = { videoUrl?: string; videoDurationSec?: number; text: string; threadId?: string; msgId?: string; isSelf?: boolean };
export type VideoIntakeDeps = {
  download?: (url: string) => Promise<{ data: Buffer; fileName: string } | null>;
  read?: typeof import("./video-read.js").bizcityReadVideo;
  persist?: (accountId: string, threadId: string, msgId: string, name: string, data: Buffer) => void;
};

const clock = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;

export async function bizcityReadBatchVideos(scope: ProviderScope, messages: VideoMessage[], identity: { tenantId: number; accountId: string; threadId?: string; turnId?: number }, o: { allow: boolean } & VideoIntakeDeps = { allow: true }): Promise<number> {
  let n = 0;
  for (const msg of messages) {
    if (msg.isSelf || !msg.videoUrl) continue;
    n++;
    const caption = (msg.text ?? "").trim();
    const dur = msg.videoDurationSec ? ` - ${clock(msg.videoDurationSec)}` : "";
    if (!o.allow) {
      msg.text = [caption, `[Video${dur}]`].filter(Boolean).join("\n");
      continue;
    }
    try {
      const download = o.download ?? (await import("../shared/download-document.js")).downloadRecording;
      const file = await download(msg.videoUrl);
      if (!file) {
        msg.text = [caption, `[Video${dur} - không tải được (lỗi mạng hoặc lớn hơn 150 MB)]`].filter(Boolean).join("\n");
        continue;
      }
      const name = `video-${msg.msgId || Date.now()}.mp4`;
      if (identity.accountId && msg.threadId && msg.msgId) (o.persist ?? (await import("../conversation/media-store.js")).persistDocumentBytes)(identity.accountId, msg.threadId, msg.msgId, name, file.data);
      const read = o.read ?? (await import("./video-read.js")).bizcityReadVideo;
      const r = await read({ data: file.data, fileName: name, identity, scope });
      if (r.status === "skipped") {
        msg.text = [
          caption,
          r.reason === "too_long"
            ? `[Video dài ${clock(r.durationSec)} - quá 30 phút nên em chưa đọc; Boss cắt đoạn cần xem rồi gửi lại giúp em]`
            : `[Video dài ${clock(r.durationSec)} - em chưa đọc (dài hơn 3 phút). Boss nhắn "đọc video" nếu cần: em đọc phần lời trước (rẻ nhất), phần hình sau]`,
        ]
          .filter(Boolean)
          .join("\n");
        continue;
      }
      if (r.status === "failed" || !r.markdown.trim()) {
        msg.text = [caption, `[Video${dur} - em chưa đọc được nội dung (${r.reason ?? "lỗi"})]`].filter(Boolean).join("\n");
        continue;
      }
      const body = r.markdown.length > VIDEO_TURN_CHARS ? `${r.markdown.slice(0, VIDEO_TURN_CHARS)}\n…` : r.markdown;
      msg.text = [caption, `[Video ${clock(r.durationSec)} - em đã xem${r.status === "partial" ? " một phần" : ""}: lời nói + ${r.frames} khung hình]`, body].filter(Boolean).join("\n");
      log.info({ accountId: identity.accountId, sec: r.durationSec, frames: r.frames, status: r.status, units: r.units }, "Đã đọc video");
    } catch (err) {
      log.warn({ accountId: identity.accountId, err: err instanceof Error ? err.message : String(err) }, "Đọc video lỗi - giữ chú thích");
      msg.text = [caption, `[Video${dur} - lỗi đọc nội dung]`].filter(Boolean).join("\n");
    }
  }
  return n;
}

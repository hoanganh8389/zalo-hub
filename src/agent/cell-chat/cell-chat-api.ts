// @axis twin-agent-axis@1 surface twinchat
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
import { stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import type { API } from "zca-js";

/**
 * [2026-10-12 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B4 — a stand-in for the zca `API` of a Cell Chat turn.
 *
 * The media / file builtins (`create_image`, `create_voice`, `create_music`, `create_video`, `create_*_file`, `send_file`) end in
 * `zaloOf(ctx).sendMessage({msg, attachments:[path]}, threadId, type)` (`send-attachment-with-caption.ts`). Instead of widening
 * every tool, the Cell Chat turn hands them THIS object as the Zalo handle: an attachment becomes a `media` frame for the browser,
 * a text-only message (the "Đang vẽ ảnh…" notice) becomes a `tool_notice`. Every other zca method refuses - the tools that need
 * them are left out of the turn (`CELL_CHAT_TOOLS_OFF`), this is only the bug guard.
 *
 * v2 ([2026-10-13 01:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 v2 S105-M1): the sink receives the file PATH and must copy it into the media store before it returns (the tool deletes its temp file the
 * moment `sendMessage` returns); the browser gets a LINK, not the bytes. A file bigger than MEDIA_FILE_MAX_BYTES is `too_large`.
 */
import { MEDIA_FILE_MAX_BYTES } from "./cell-chat-media-store.js";
export { MEDIA_FILE_MAX_BYTES };

export type CellChatMedia = {
  kind: "image" | "audio" | "video" | "file";
  name: string;
  mime: string;
  bytes: number;
  caption: string;
  /** where the tool wrote it (a temp file - copy it, do not keep the path); absent when too_large */
  path?: string;
  too_large?: true;
};

export type CellChatSink = {
  media(m: CellChatMedia): void | Promise<void>;
  notice(text: string): void;
};

const MIME: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg", ".aac": "audio/aac",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
  ".pdf": "application/pdf", ".txt": "text/plain", ".md": "text/markdown", ".csv": "text/csv", ".html": "text/html",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

export function mimeOfName(name: string): string {
  return MIME[extname(name).toLowerCase()] ?? "application/octet-stream";
}

export function kindOfMime(mime: string): CellChatMedia["kind"] {
  return mime.startsWith("image/") ? "image" : mime.startsWith("audio/") ? "audio" : mime.startsWith("video/") ? "video" : "file";
}

/** Reads one attachment path into a frame body. Never throws: an unreadable file becomes a notice. */
export async function mediaOfPath(path: string, caption: string, size: (p: string) => Promise<number> = async (p) => (await stat(p)).size): Promise<CellChatMedia | null> {
  try {
    const name = basename(path);
    const mime = mimeOfName(name);
    const bytes = await size(path);
    const base = { kind: kindOfMime(mime), name, mime, bytes, caption } as const;
    if (bytes > MEDIA_FILE_MAX_BYTES) return { ...base, too_large: true };
    return { ...base, path };
  } catch {
    return null;
  }
}

type SendBody = { msg?: unknown; attachments?: unknown };

export function makeCellChatApi(sink: CellChatSink, deps: { size?: (p: string) => Promise<number> } = {}): API {
  const sendMessage = async (body: SendBody | string, _threadId?: string, _type?: unknown) => {
    const msg = typeof body === "string" ? body : typeof body?.msg === "string" ? body.msg : "";
    const paths = typeof body === "object" && body && Array.isArray(body.attachments) ? body.attachments.filter((a): a is string => typeof a === "string") : [];
    if (paths.length === 0) {
      if (msg.trim()) sink.notice(msg.trim());
    } else {
      for (let i = 0; i < paths.length; i++) {
        const m = await mediaOfPath(paths[i]!, i === 0 ? msg.trim() : "", deps.size);
        try {
          if (m) await sink.media(m);
          else sink.notice("Không đọc được tệp vừa tạo để hiển thị.");
        } catch {
          sink.notice("Không lưu được tệp vừa tạo để gửi về.");
        }
      }
    }
    // the shape callers may read (ids of a sent message): nothing real was sent
    return { message: null, attachment: [] };
  };
  const noop = async () => undefined;
  const known: Record<string, unknown> = { sendMessage, sendTypingEvent: noop, sendSeen: noop, sendDeliveredEvent: noop };
  return new Proxy(known, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === "then") return undefined; // never look like a thenable
      return async () => {
        throw new Error(`Cell Chat: "${prop}" chỉ có trên Zalo thật.`);
      };
    },
  }) as unknown as API;
}

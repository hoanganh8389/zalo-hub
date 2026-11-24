/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M1/M2 (media-out@1) — ảnh từ website gửi thẳng qua Zalo, không chỉ dán link.
//
// Một chuẩn cho mọi đường ra ảnh của site (sản phẩm Woo, bài viết, CPT, thư viện ảnh, ảnh vừa tạo cho bài đăng):
//   1. Tool site của lượt trả về URL ảnh https ở các khoá chuẩn (image_url, featured_image_url, thumbnail_url, gallery[], images[]).
//      Cell GOM các URL đó vào `axis.siteMedia` (danh sách cho phép của lượt) — `bizcityCollectSiteMedia`.
//   2. Tool dựng sẵn `send_site_media` chỉ gửi URL CÓ trong danh sách đó (model không bao giờ tự đưa URL ⇒ chống chèn link),
//      tải qua safe-remote-download (chặn SSRF, ≤ MEDIA_OUT_MAX_BYTES, ≤ MEDIA_OUT_TIMEOUT_MS), gửi ảnh kèm caption;
//      tải hỏng ⇒ gửi chữ "caption + link" và GHI LÝ DO vào log (bài học thẻ sản phẩm rơi về chữ mà không ai biết vì sao).
//   3. Kết quả việc nền (job_result) mang artifact `kind: "image"` ⇒ cell gửi ảnh thật (job-result-delivery.ts dùng
//      `bizcitySendImageOrLink` ở đây).
import { tool } from "ai";
import { z } from "zod";
import { enqueueSend } from "../../middleware/rate-limiter.js";
import { createLogger } from "../../shared/logger.js";
import { downloadFromPublicUrl } from "../../shared/safe-remote-download.js";
import { withTempFile } from "../../shared/temp-file-store.js";
import { zaloOf } from "../channel-port.js";
import type { ToolContext } from "./tool-catalog-types.js";
import { guiFileKemCaption } from "./send-attachment-with-caption.js";
import { ghiChuDaGuiChu, ghiChuDaGuiFile } from "./sent-by-tool-note.js";
import { ketQuaLoi } from "./tool-failure-result.js";

const log = createLogger("media-out");

export const MEDIA_OUT_MAX_BYTES = 5 * 1024 * 1024;
// [2026-10-28 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G (Zalo 20:14: the poster went out as a raw signed link) — was 8 s; a Kho photo comes from a site that boots in 3–4 s before it streams ~1 MB
export const MEDIA_OUT_TIMEOUT_MS = 20_000;
/** Tối đa ảnh mỗi lần gọi / mỗi kết quả việc */
export const MEDIA_OUT_MAX_SEND = 3;
/** Tối đa URL nhớ trong một lượt */
export const MEDIA_OUT_MAX_COLLECT = 24;

// [2026-10-28 03:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-G5 — at most this many photos per conversation per day for a CUSTOMER / group turn (doc 57); owners are not capped
export const MEDIA_OUT_MAX_PER_THREAD_DAY = 20;
const sentToday = new Map<string, number>();
/** pure-ish: counts + reserves n sends for a thread today; false when the cap would be passed */
export function reserveMediaQuota(threadKey: string, n: number, now = Date.now()): boolean {
  const day = new Date(now + 7 * 3600_000).toISOString().slice(0, 10);
  const key = `${day}|${threadKey}`;
  for (const k of sentToday.keys()) if (!k.startsWith(day)) sentToday.delete(k);
  const used = sentToday.get(key) ?? 0;
  if (used + n > MEDIA_OUT_MAX_PER_THREAD_DAY) return false;
  sentToday.set(key, used + n);
  return true;
}

export type SiteMediaItem = { url: string; title: string };

/** Khoá chuẩn mang MỘT URL ảnh / NHIỀU URL ảnh trong kết quả tool site (media-out@1 §1) */
const ONE_URL_KEYS = new Set(["image_url", "featured_image_url", "thumbnail_url", "image", "src"]);
const MANY_URL_KEYS = new Set(["gallery", "images", "image_urls"]);
const TITLE_KEYS = ["title", "name", "label", "post_title", "alt"] as const;

const httpsUrl = (v: unknown): string => (typeof v === "string" && /^https:\/\/[^\s"'<>]{4,2000}$/i.test(v.trim()) ? v.trim() : "");
const titleOf = (o: Record<string, unknown>): string => {
  for (const k of TITLE_KEYS) if (typeof o[k] === "string" && (o[k] as string).trim()) return (o[k] as string).trim().slice(0, 200);
  return "";
};

/**
 * THUẦN: URL ảnh https trong dữ liệu một kết quả tool site (đệ quy ≤ 6 tầng, ≤ max mục, giữ thứ tự, không trùng).
 * Tiêu đề lấy từ object gần nhất có title/name; `media: {image_url}` lồng trong object sản phẩm vẫn mượn tiêu đề của cha.
 */
export function bizcitySiteMediaOf(data: unknown, max = MEDIA_OUT_MAX_COLLECT): SiteMediaItem[] {
  const out: SiteMediaItem[] = [];
  const seen = new Set<string>();
  const add = (url: string, title: string) => {
    if (!url || seen.has(url) || out.length >= max) return;
    seen.add(url);
    out.push({ url, title });
  };
  const walk = (v: unknown, depth: number, parentTitle: string) => {
    if (out.length >= max || depth > 6 || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1, parentTitle);
      return;
    }
    const o = v as Record<string, unknown>;
    const title = titleOf(o) || parentTitle;
    for (const [k, x] of Object.entries(o)) {
      if (ONE_URL_KEYS.has(k)) add(httpsUrl(x), title);
      else if (MANY_URL_KEYS.has(k) && Array.isArray(x)) for (const y of x) add(httpsUrl(typeof y === "object" && y ? (y as Record<string, unknown>).url : y), title);
      else if (x && typeof x === "object") walk(x, depth + 1, title);
    }
  };
  walk(data, 0, "");
  return out;
}

/** Gom ảnh của một kết quả tool site vào danh sách cho phép của lượt (không trùng, ≤ MEDIA_OUT_MAX_COLLECT) */
export function bizcityCollectSiteMedia(axis: { siteMedia?: SiteMediaItem[] } | undefined, data: unknown): void {
  if (!axis) return;
  const have = axis.siteMedia ?? [];
  const known = new Set(have.map((m) => m.url));
  const fresh = bizcitySiteMediaOf(data).filter((m) => !known.has(m.url));
  if (fresh.length) axis.siteMedia = [...have, ...fresh].slice(0, MEDIA_OUT_MAX_COLLECT);
}

// [2026-10-28 03:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 (chủ: ảnh > 5 MB không gửi được thì báo rõ) — a typed error so the caller can say it plainly instead of falling back to a link
export class MediaTooLargeError extends Error {
  constructor() {
    super(`Ảnh lớn hơn ${MEDIA_OUT_MAX_BYTES / 1024 / 1024} MB`);
    this.name = "MediaTooLargeError";
  }
}

// the photo could not be fetched (after one retry) and the caller does not want a raw link in the chat
export class MediaDownloadFailedError extends Error {
  constructor() {
    super("Không tải được ảnh để gửi");
    this.name = "MediaDownloadFailedError";
  }
}

export type MediaOutDeps = {
  /** true ⇒ one retry, then MediaDownloadFailedError instead of "caption + link" as text (a signed Kho link must not be pasted to a customer) */
  noLinkFallback?: boolean;
  /** true ⇒ a photo over the size cap throws MediaTooLargeError (no link fallback) */
  failOnOversize?: boolean;
  download?: (url: string) => Promise<{ data: Buffer; fileName: string }>;
  withFile?: <T>(name: string, data: Buffer, use: (p: string) => Promise<T>) => Promise<T>;
  sendImage: (filePath: string, caption: string) => Promise<void>;
  sendText: (text: string) => Promise<void>;
};

// [2026-10-28 07:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G (Zalo 19:23: the poster arrived as a file "1a5fac1aecf6-7290") — a signed Kho URL has no extension, and Zalo sends a path as a PHOTO only when it ends
// in an image extension. Name the temp file by what the BYTES are (JPEG / PNG / GIF / WEBP); anything else keeps its name (a non-image is not sent as a photo).
export function imageNameOf(fileName: string, data: Buffer): string {
  if (/\.(jpe?g|png|gif|webp)$/i.test(fileName)) return fileName;
  const ext = data.length > 12 && data[0] === 0xff && data[1] === 0xd8 ? "jpg" : data.length > 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? "png" : data.length > 6 && data.subarray(0, 3).toString("latin1") === "GIF" ? "gif" : data.length > 12 && data.subarray(0, 4).toString("latin1") === "RIFF" && data.subarray(8, 12).toString("latin1") === "WEBP" ? "webp" : "";
  return ext ? `${fileName.replace(/\.[A-Za-z0-9]{1,5}$/, "")}.${ext}` : fileName;
}

/** Một ảnh: tải + gửi kèm caption; hỏng tải ⇒ chữ "caption\nurl" và log lý do. Trả "image" | "text". Lỗi GỬI thì ném ra. */
export async function bizcitySendImageOrLink(url: string, caption: string, deps: MediaOutDeps, logCtx: Record<string, unknown> = {}): Promise<"image" | "text"> {
  const download = deps.download ?? ((u: string) => downloadFromPublicUrl(u, { maxBytes: MEDIA_OUT_MAX_BYTES, timeoutMs: MEDIA_OUT_TIMEOUT_MS }));
  const withFile = deps.withFile ?? withTempFile;
  let file: { data: Buffer; fileName: string } | null = null;
  const attempts = deps.noLinkFallback ? 2 : 1;
  for (let i = 0; i < attempts && !file; i++) {
  try {
    file = await download(url);
  } catch (err) {
    if (deps.failOnOversize && err instanceof Error && /vượt giới hạn/.test(err.message)) throw new MediaTooLargeError();
    // Không log URL đầy đủ (có thể chứa token CDN) — chỉ host + lý do
    let host = "";
    try {
      host = new URL(url).host;
    } catch {
      /* bỏ */
    }
    log.warn({ ...logCtx, host, attempt: i + 1, reason: err instanceof Error ? err.message.slice(0, 160) : String(err) }, "Tải ảnh để gửi thất bại - gửi chữ kèm link");
  }
  }
  if (!file && deps.noLinkFallback) throw new MediaDownloadFailedError();
  if (file) {
    await withFile(imageNameOf(file.fileName, file.data), file.data, (p) => deps.sendImage(p, caption));
    return "image";
  }
  await deps.sendText([caption, url].filter((x) => x.trim() !== "").join("\n"));
  return "text";
}

/**
 * Tool dựng sẵn `send_site_media`: gửi ≤ 3 ảnh mà tool website của LƯỢT NÀY đã trả về (sản phẩm, bài viết, thư viện ảnh, ảnh bài
 * vừa đăng). Model đưa URL (phải có trong axis.siteMedia) + caption ngắn tuỳ chọn.
 */
export function createSendSiteMediaTool(ctx: ToolContext, deps: Partial<MediaOutDeps> = {}) {
  const { account, message, ghiNhanDaGui } = ctx;
  const threadKey = `${account.id}:${message.threadId}`;
  const full: MediaOutDeps = {
    failOnOversize: true,
    noLinkFallback: true,
    ...deps,
    sendImage: deps.sendImage ?? ((p: string, caption: string) => guiFileKemCaption(zaloOf(ctx), threadKey, message.threadId, message.threadType, p, caption)),
    sendText: deps.sendText ?? (async (text: string) => void (await enqueueSend(threadKey, () => zaloOf(ctx).sendMessage(text, message.threadId, message.threadType)))),
  };
  return tool({
    description:
      "Gửi ẢNH (không chỉ link) từ website vào chat: ảnh sản phẩm, ảnh đại diện bài viết, ảnh trong thư viện, ảnh của bài vừa đăng. " +
      "Chỉ dùng URL ảnh mà công cụ website trả về TRONG LƯỢT NÀY (không tự đặt URL). Tối đa 3 ảnh mỗi lần, caption ngắn (tên món / tiêu đề bài).",
    inputSchema: z.object({
      items: z
        .array(z.object({ url: z.string().min(8).max(2000), caption: z.string().max(300).optional() }))
        .min(1)
        .max(MEDIA_OUT_MAX_SEND),
    }),
    execute: async ({ items }) => {
      const allowed = ctx.axis?.siteMedia ?? [];
      const unknown = items.filter((it) => !allowed.some((m) => m.url === it.url.trim()));
      if (unknown.length > 0) {
        const known = allowed.slice(0, 6).map((m) => `${m.title || "ảnh"}: ${m.url}`).join(" · ");
        return ketQuaLoi(`media_url_not_from_site: URL ảnh phải lấy từ kết quả công cụ website của lượt này. ${known ? `Có thể gửi: ${known}` : "Lượt này chưa có ảnh nào từ website — tra sản phẩm / bài viết trước."}`);
      }
      if (ctx.axis?.role === "customer" && !reserveMediaQuota(threadKey, items.length)) return ketQuaLoi(`media_daily_cap: hôm nay đã gửi đủ ${MEDIA_OUT_MAX_PER_THREAD_DAY} ảnh vào cuộc trò chuyện này. Nói em nhờ nhân viên gửi thêm.`);
      let images = 0;
      let texts = 0;
      let big = 0;
      let failed = 0;
      for (const it of items) {
        const m = allowed.find((x) => x.url === it.url.trim())!;
        const caption = (it.caption ?? m.title ?? "").trim();
        try {
          const via = await bizcitySendImageOrLink(m.url, caption, full, { accountId: account.id, tool: "send_site_media" });
          if (via === "image") {
            images++;
            ghiNhanDaGui?.(ghiChuDaGuiFile("ảnh từ website", caption || m.url));
          } else {
            texts++;
            ghiNhanDaGui?.(ghiChuDaGuiChu(caption ? `${caption}\n${m.url}` : m.url));
          }
        } catch (err) {
          if (err instanceof MediaDownloadFailedError) {
            failed++;
            await full.sendText(`⚠️ Em chưa gửi được ảnh${caption ? ` «${caption}»` : ""} lúc này, anh/chị nhắn lại giúp em một lần nữa nhé.`).catch(() => undefined);
            continue;
          }
          if (err instanceof MediaTooLargeError) {
            big++;
            await full.sendText(`⚠️ Ảnh${caption ? ` «${caption}»` : ""} lớn hơn ${MEDIA_OUT_MAX_BYTES / 1024 / 1024} MB nên em không gửi được.`).catch(() => undefined);
            continue;
          }
          return images + texts > 0
            ? `Đã gửi ${images + texts} mục; mục kế gửi lỗi (${err instanceof Error ? err.message : String(err)}) - nói phần còn lại bằng lời.`
            : ketQuaLoi(`Gửi ảnh thất bại: ${err instanceof Error ? err.message : String(err)}. Gửi link bằng lời.`);
        }
      }
      if (failed > 0 && big === 0) return `${failed} ảnh không tải được để gửi (em đã báo trong chat); ${images} ảnh đã gửi. Không gửi link, không hứa gửi lại ngay.`;
      if (big > 0) return `${big} ảnh lớn hơn 5 MB nên KHÔNG gửi được (em đã báo trong chat); ${images} ảnh đã gửi. Nói rõ với người hỏi là ảnh quá 5 MB không gửi được, không gửi link, không hứa gửi lại.`;
      return texts > 0
        ? `Đã gửi ${images} ảnh; ${texts} ảnh tải không được nên đã gửi link thay. Không gửi lại.`
        : `Đã gửi ${images} ảnh vào chat. Không nhắc lại link trong câu trả lời.`;
    },
  });
}

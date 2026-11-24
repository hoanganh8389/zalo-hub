/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 03:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-B4/F8 — tool builtin `send_product_card`: ảnh + tên/giá/tồn/link của món ĐÃ CHỌN trong lượt
import { tool } from "ai";
import { z } from "zod";
import { enqueueSend } from "../../middleware/rate-limiter.js";
import { botTimeZone, getTuningForAccount } from "../../config/runtime-tuning-settings.js";
import { refundProactiveSlot, tryReserveProactiveSlot } from "../../scheduler/proactive-send-counter-store.js";
import { downloadFromPublicUrl } from "../../shared/safe-remote-download.js";
import { withTempFile } from "../../shared/temp-file-store.js";
import { todayKey } from "../../shared/zone-time.js";
import { zaloOf } from "../channel-port.js";
import type { BizCityConsultItem } from "../consult/consult-result.js";
import type { ToolContext } from "./tool-catalog-types.js";
import { guiFileKemCaption } from "./send-attachment-with-caption.js";
import { ghiChuDaGuiChu, ghiChuDaGuiFile } from "./sent-by-tool-note.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { MEDIA_OUT_MAX_BYTES, MEDIA_OUT_TIMEOUT_MS } from "./site-media.js";
import { createLogger } from "../../shared/logger.js";

const cardLog = createLogger("product-card");
// [2026-10-09 04:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5/CU2 — thẻ đã gửi cho ref đã gợi ý ⇒ vết tư vấn `chosen` + bước 5 của meta.consult
import { bizcityMarkConsultChosen } from "../../conversation/consult-trace-store.js";
import { bizcityConsultMetaCardSent } from "../consult/consult-meta.js";

/**
 * Bước ⑤ Gợi ý của luật bác sĩ: gửi tối đa 3 THẺ (ảnh kèm caption "Tên\nGiá · còn hàng\nlink") cho món cell vừa chọn
 * từ `consult-result` CỦA LƯỢT NÀY (`axis.consultItems`, do commerce.search_products điền). Model chỉ đưa `ref`, không bao
 * giờ đưa URL ảnh/link (chống chèn link: mọi URL lấy từ dữ liệu site của lượt). Ảnh https ≤ 2 MB, ≤ 5 s qua
 * safe-remote-download (chặn SSRF); ảnh lỗi ⇒ gửi chữ. Trần `PRODUCT_CARDS_PER_DAY` thẻ/khách/ngày (đếm bền, theo ngày múi
 * giờ bot, giành trước gửi, gửi hỏng hoàn suất). Mọi nhánh hỏng ⇒ ketQuaLoi.
 */

export const PRODUCT_CARD_MAX_REFS = 3;
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M3 — cùng trần với media-out@1 (ảnh Woo "single" thường > 2 MB ⇒ thẻ rơi về chữ ở ca thật 2026-10-11)
export const PRODUCT_CARD_IMAGE_MAX_BYTES = MEDIA_OUT_MAX_BYTES;
export const PRODUCT_CARD_IMAGE_TIMEOUT_MS = MEDIA_OUT_TIMEOUT_MS;
/** "thread" tổng hợp của bộ đếm (không trùng UID Zalo nào: UID chỉ có chữ số) */
export const productCardCapThread = (threadId: string): string => `#product_card:${threadId}`;

export function bizcityProductCardCaption(it: Pick<BizCityConsultItem, "title" | "facts" | "link">): string {
  const f = it.facts ?? {};
  const price = typeof f.price === "number" && f.price > 0 ? ((f.currency ?? "VND").toUpperCase() === "VND" ? `${f.price.toLocaleString("vi-VN")}đ` : `${f.price} ${f.currency}`) : "Giá liên hệ";
  const stock = f.stock === "instock" ? "còn hàng" : f.stock === "low" ? "sắp hết" : f.stock === "out" ? "hết hàng" : "";
  return [it.title, stock ? `${price} · ${stock}` : price, it.link].filter((x) => x && String(x).trim() !== "").join("\n");
}

export type ProductCardDeps = {
  download?: (url: string) => Promise<{ data: Buffer; fileName: string }>;
  sendImage?: (filePath: string, caption: string) => Promise<void>;
  sendText?: (text: string) => Promise<void>;
  withFile?: <T>(name: string, data: Buffer, use: (p: string) => Promise<T>) => Promise<T>;
  reserve?: (accountId: string, capThread: string, day: string, max: number) => Promise<boolean>;
  refund?: (accountId: string, capThread: string, day: string) => Promise<void>;
  now?: () => Date;
  /** [2026-10-09 04:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5 — ghi `chosen` (mặc định store consult_traces, nền) */
  markChosen?: (accountId: string, personRef: string, refs: string[]) => Promise<unknown>;
};

export function createSendProductCardTool(ctx: ToolContext, deps: ProductCardDeps = {}) {
  const { account, message, ghiNhanDaGui } = ctx;
  const threadKey = `${account.id}:${message.threadId}`;
  const sendImage =
    deps.sendImage ??
    ((filePath: string, caption: string) => guiFileKemCaption(zaloOf(ctx), threadKey, message.threadId, message.threadType, filePath, caption));
  const sendText = deps.sendText ?? (async (text: string) => void (await enqueueSend(threadKey, () => zaloOf(ctx).sendMessage(text, message.threadId, message.threadType))));
  const download = deps.download ?? ((url: string) => downloadFromPublicUrl(url, { maxBytes: PRODUCT_CARD_IMAGE_MAX_BYTES, timeoutMs: PRODUCT_CARD_IMAGE_TIMEOUT_MS }));
  const withFile = deps.withFile ?? withTempFile;
  const reserve = deps.reserve ?? tryReserveProactiveSlot;
  const refund = deps.refund ?? refundProactiveSlot;
  const markChosen = deps.markChosen ?? bizcityMarkConsultChosen;
  const sentRefs: string[] = [];
  /** mọi đường ra sau khi đã gửi ≥ 1 thẻ: ghi chosen (nền, không chờ) + bước 5 */
  const daGui = <T>(out: T): T => {
    if (sentRefs.length > 0) {
      bizcityConsultMetaCardSent(ctx.axis?.consultTrace);
      const person = ctx.axis?.contact?.person_ref ?? ctx.axis?.contact?.platform_ref ?? "";
      if (person) void Promise.resolve().then(() => markChosen(account.id, person, [...sentRefs])).catch(() => {});
    }
    return out;
  };

  return tool({
    description:
      "Gửi THẺ sản phẩm (ảnh + tên, giá, tình trạng, link) cho người đang chat. Chỉ dùng SAU khi công cụ tìm sản phẩm của lượt này đã trả món nên gợi ý; chỉ truyền đúng ref (vd product:412) có trong kết quả đó, tối đa 3. Không đưa URL.",
    inputSchema: z.object({
      refs: z.array(z.string().min(3).max(80)).min(1).max(PRODUCT_CARD_MAX_REFS).describe("ref của món đã được gợi ý trong lượt này, vd ['product:412']"),
    }),
    execute: async ({ refs }) => {
      sentRefs.length = 0;
      const items = ctx.axis?.consultItems ?? [];
      const uniq = [...new Set(refs.map((r) => r.trim()))].slice(0, PRODUCT_CARD_MAX_REFS);
      const unknown = uniq.filter((r) => !items.some((it) => it.ref === r));
      if (unknown.length > 0 || uniq.length === 0) {
        const known = items.map((it) => it.ref).join(", ");
        return ketQuaLoi(`consult_card_unknown_ref: ${unknown.join(", ") || "(trống)"} không nằm trong kết quả tư vấn của lượt này. ${known ? `Chỉ gửi được: ${known}.` : "Chưa có kết quả tư vấn nào trong lượt — tìm sản phẩm trước."} Không đoán ref.`);
      }
      const day = todayKey(botTimeZone(), (deps.now ?? (() => new Date()))());
      const max = getTuningForAccount(account.id, "PRODUCT_CARDS_PER_DAY");
      const cap = productCardCapThread(message.threadId);
      let sent = 0;
      let asText = 0;
      for (const ref of uniq) {
        const it = items.find((x) => x.ref === ref)!;
        if (!(await reserve(account.id, cap, day, max))) {
          return sent > 0
            ? daGui(`Đã gửi ${sent} thẻ; hết lượt thẻ sản phẩm hôm nay cho người này (tối đa ${max}/ngày) - phần còn lại nói bằng lời.`)
            : ketQuaLoi(`product_card_cap: đã đủ ${max} thẻ sản phẩm hôm nay cho người này. Giới thiệu món bằng lời (tên, giá, link), không gọi lại công cụ này hôm nay.`);
        }
        const caption = bizcityProductCardCaption(it);
        try {
          let viaImage = false;
          // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M3 — món chỉ có ảnh gallery (không đặt ảnh sản phẩm, ca Ostelin 2026-10-11) ⇒ ảnh gallery đầu tiên
          const url = it.media?.image_url || (it.media?.gallery ?? [])[0] || "";
          if (/^https:\/\//i.test(url)) {
            // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M3 — rơi về chữ thì GHI LÝ DO (trước đây nuốt im lặng)
            const file = await download(url).catch((err: unknown) => {
              let host = "";
              try { host = new URL(url).host; } catch { /* bỏ */ }
              cardLog.warn({ accountId: account.id, ref, host, reason: err instanceof Error ? err.message.slice(0, 160) : String(err) }, "Tải ảnh thẻ sản phẩm thất bại - gửi chữ");
              return null;
            });
            if (file) {
              await withFile(file.fileName, file.data, (p) => sendImage(p, caption));
              ghiNhanDaGui?.(ghiChuDaGuiFile(`ảnh ${ref}`, caption));
              viaImage = true;
            }
          }
          if (!viaImage) {
            await sendText(caption);
            ghiNhanDaGui?.(ghiChuDaGuiChu(caption));
            asText++;
          }
          sent++;
          sentRefs.push(ref);
        } catch (err) {
          await refund(account.id, cap, day).catch(() => {});
          return sent > 0
            ? daGui(`Đã gửi ${sent} thẻ; thẻ ${ref} gửi lỗi - giới thiệu món đó bằng lời.`)
            : ketQuaLoi(`Gửi thẻ sản phẩm thất bại: ${err instanceof Error ? err.message : String(err)}. Giới thiệu món bằng lời.`);
        }
      }
      return daGui(`Đã gửi ${sent} thẻ sản phẩm${asText > 0 ? ` (${asText} thẻ không tải được ảnh nên gửi dạng chữ)` : ""}. Câu trả lời chữ chỉ cần nói lý do hợp nhu cầu và việc tiếp theo, KHÔNG nhắc lại giá/link đã có trong thẻ.`);
    },
  });
}

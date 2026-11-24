import { zaloOf } from "../channel-port.js";
import { tool } from "ai";
import { z } from "zod";
import { isImageGenConfigured } from "../../config/runtime-image-settings.js";
import { loadStoredImage } from "../../conversation/media-store.js";
import { generateImage } from "../../images/image-generation-client.js";
import { checkImageRateLimit } from "../../images/image-rate-limit.js";
import { enqueueSend } from "../../middleware/rate-limiter.js";
import { createLogger } from "../../shared/logger.js";
import { withNamedTempFile } from "../../shared/temp-file-store.js";
import { CREATE_IMAGE_DESCRIPTION } from "./create-image-tool-description.js";
import { veVoiMotLanThuLai } from "./draw-image-with-one-retry.js";
import { collectRecentImagePaths } from "./read-image-tool.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { guiFileKemCaption } from "./send-attachment-with-caption.js";
import { ghiChuDaGuiAnh, ghiChuDaGuiChu } from "./sent-by-tool-note.js";
import { meterTool } from "../../brain-core/usage/tool-usage.js";
import { syncVideoToWeb, videoLinkOf } from "../../photo-video/photo-video-event.js";
import { getTenant } from "../../tenant/tenant-store.js";
import { recentImageKey, rememberRecentImage } from "./owner-tools/recent-image-link.js";
import type { ToolContext } from "./index.js";

/**
 * Tool vẽ ảnh mới hoặc SỬA ảnh người dùng vừa gửi, rồi gửi luôn vào hội thoại.
 *
 * Nhắn báo trước khi vẽ: đo thật là ~70 giây mỗi ảnh. Im lặng ngần ấy thời gian
 * thì người nhắn tưởng bot lơ và nhắn lại - vừa khó chịu vừa đẻ thêm một lượt.
 * Câu báo chỉ gửi SAU khi đã qua cửa kiểm trần và cấu hình, để không hứa lèo.
 *
 * Gửi ảnh với ĐÚNG đuôi file provider trả về: zca-js định tuyến theo đuôi, chỉ
 * jpg/jpeg/png/webp mới đi đường photo_original và hiện thành ẢNH trong chat -
 * sai đuôi thì nó thành file đính kèm phải bấm tải mới xem được.
 *
 * `generate` tiêm được để test không chạm mạng và không tốn tiền.
 */

const log = createLogger("create-image");

const DELIVERED_NOTE =
  "Đã vẽ và GỬI ảnh cho người dùng rồi. KHÔNG gọi send_file để gửi lại ảnh này.";

/**
 * Câu báo khi lần vẽ đầu hụt và đang gọi lại provider.
 *
 * Nói THẲNG là lần đầu chưa ra chứ không ậm ừ "vẫn đang xử lý": người dùng đã
 * đợi hơn hai phút, giấu đi thì lần chờ thứ hai không có lý do nào giải thích.
 * Nhắc lại mốc thời gian vì lời hứa "1-3 phút" ở đầu lượt đã hết hạn.
 */
const TIN_THU_LAI = "Lần vẽ đầu chưa ra ảnh, mình vẽ lại lần nữa, đợi thêm 1-3 phút nhé...";

/**
 * Trần ký tự prompt. Đây là CHÍNH SÁCH tự đặt, KHÔNG phải giới hạn của provider
 * (chưa đo được giới hạn thật). Mốc tham chiếu: prompt 700 ký tự chép nguyên
 * văn một bài viết cho ra e-magazine đúng ý, nên 4000 là rộng gấp mấy lần nhu
 * cầu thường gặp mà vẫn chặn được model đổ nguyên một tài liệu dài vào.
 * Vượt trần thì schema báo lỗi cho model tự rút gọn, không cắt ngầm.
 */
const MAX_PROMPT_CHARS = 4000;

export function createImageTool(ctx: ToolContext, generate = generateImage) {
  return tool({
    description: CREATE_IMAGE_DESCRIPTION,
    inputSchema: z.object({
      mode: z
        .enum(["ve_moi", "sua_anh_da_gui"])
        .describe(
          'BẮT BUỘC chọn. "ve_moi" = vẽ ảnh hoàn toàn mới từ mô tả (dùng cho hầu hết yêu cầu: poster, banner, ' +
            'e-magazine, minh họa). "sua_anh_da_gui" = CHỈ khi người dùng đã gửi ảnh trong hội thoại và nhờ sửa ' +
            "chính tấm đó (đổi màu, xóa vật thể, đổi phong cách)",
        ),
      prompt: z
        .string()
        .min(1)
        .max(MAX_PROMPT_CHARS)
        .describe("Mô tả chi tiết ảnh cần vẽ, hoặc thay đổi cần thực hiện nếu đang sửa ảnh"),
      imageIndex: z.coerce
        .number()
        .int()
        .min(1)
        .optional()
        .describe(
          'Chỉ có tác dụng khi mode = "sua_anh_da_gui": sửa ảnh thứ mấy tính từ mới nhất. Bỏ trống = ảnh mới nhất',
        ),
      transparentBackground: z
        .boolean()
        .optional()
        .describe("Cần nền trong suốt (logo, sticker, icon để ghép lên nền khác)"),
      caption: z.string().optional().describe("Lời nhắn gửi kèm ảnh"),
    }),
    execute: async ({ mode, prompt, imageIndex, transparentBackground, caption }, { toolCallId }) => {
      const threadKey = `${ctx.account.id}:${ctx.message.threadId}`;

      if (!isImageGenConfigured()) {
        return ketQuaLoi(
          "Tool vẽ ảnh chưa cấu hình (thiếu base URL, model hoặc API key). Nói thật với người dùng là chưa vẽ được.",
        );
      }

      // Nạp ảnh gốc TRƯỚC khi tính vào trần: xin sửa ảnh không tồn tại thì
      // không có gì được vẽ, không có lý do gì trừ suất của người dùng
      let refImage: { base64: string; mediaType: string } | undefined;
      // CHỈ `mode` được quyền quyết định, không phải sự có mặt của imageIndex.
      // Model có thói quen điền đủ mọi tham số (bắt được trên Zalo thật:
      // args {imageIndex: 1} cho một yêu cầu vẽ e-magazine MỚI). Để imageIndex
      // tự quyết thì nó sẽ đi sửa tấm ảnh cũ trong hội thoại và người dùng nhận
      // về ảnh lạ mà không có gì báo sai.
      if (mode === "sua_anh_da_gui") {
        const wantedIndex = imageIndex ?? 1;
        const paths = await collectRecentImagePaths(ctx);

        // Hội thoại CHƯA TỪNG có ảnh -> "sửa ảnh" là ý định bất khả thi (không
        // ai bảo sửa ảnh khi chưa gửi ảnh bao giờ), chắc chắn model chọn nhầm
        // mode. Vẽ mới là việc duy nhất hợp lý. Từ chối thì model loay hoay
        // viết lại prompt rồi bỏ cuộc - đã dính thật: 5 lần gọi, 68k token,
        // người dùng không nhận được gì.
        //
        // Khác hẳn 2 nhánh dưới: ở đó hội thoại CÓ ảnh nên người dùng thật sự
        // đang nhắc tới một tấm ảnh - vẽ mới là làm sai ý họ, phải nói thật.
        if (paths.length > 0) {
          const relPath = paths[wantedIndex - 1];
          if (!relPath) {
            return ketQuaLoi(
              `Hội thoại chỉ còn ${paths.length} ảnh gần đây - imageIndex ${wantedIndex} vượt quá. Dùng imageIndex từ 1 đến ${paths.length}, hoặc đổi mode sang "ve_moi".`,
            );
          }
          const loaded = loadStoredImage(relPath);
          if (!loaded) {
            return ketQuaLoi(
              "Ảnh này đã bị dọn khỏi bộ nhớ (quá hạn lưu trữ) nên không đọc được để sửa. Nhờ người dùng gửi lại ảnh.",
            );
          }
          refImage = loaded;
        }
      }

      const rate = checkImageRateLimit(threadKey);
      if (!rate.ok) return ketQuaLoi(rate.reason);

      // Chỉ báo sau khi chắc chắn sẽ vẽ thật
      await enqueueSend(threadKey, () =>
        zaloOf(ctx).sendMessage(
          {
            // "1-3 phút" chứ không phải "1 phút": đo thật 60 giây cho ảnh
            // thường, 135 giây cho trang nhiều chữ. Hứa 1 phút là hứa hụt.
            msg: refImage
              ? "Đang sửa ảnh, đợi 1-3 phút nhé..."
              : "Đang vẽ ảnh, đợi 1-3 phút nhé...",
          },
          ctx.message.threadId,
          ctx.message.threadType,
        ),
      )
        .then(() => {
          // Câu báo trước cũng là tin THẬT người ta đọc được - vào history như
          // mọi tin khác, không thì dashboard hiện ảnh mà thiếu câu dẫn.
          ctx.ghiNhanDaGui?.(ghiChuDaGuiChu(refImage ? "Đang sửa ảnh, đợi 1-3 phút nhé..." : "Đang vẽ ảnh, đợi 1-3 phút nhé..."));
        })
        .catch(() => {
          // Báo trước hỏng không được làm chết cả lượt vẽ
        });

      try {
        // PHASE-0.85 §Z4.5 (S85-A6): 1 ảnh gửi được = units:1. `provider_cost_usd: null` - endpoint
        // vẽ ảnh không trả giá thật ở đây (khác chat completions), Hub tính theo bảng giá C85-3.
        const image = await meterTool(
          { tenantId: ctx.account.tenantId, accountId: ctx.account.id, threadId: ctx.message.threadId, turnId: ctx.turnId, callId: toolCallId, tool: "create_image", provider: "image_gen", unit: "image" },
          async () => {
            const value = await veVoiMotLanThuLai(
              (p) => generate(p),
              { prompt, refImage, transparentBackground },
              async () => {
                // KHÔNG trừ thêm suất: `checkImageRateLimit` đã chạy ở trên và lần
                // hụt vừa rồi đã tiêu mất một suất rồi. Bắt trả giá hai suất cho
                // một tấm ảnh là phạt người dùng vì lỗi của provider.
                await enqueueSend(threadKey, () =>
                  zaloOf(ctx).sendMessage({ msg: TIN_THU_LAI }, ctx.message.threadId, ctx.message.threadType),
                );
                ctx.ghiNhanDaGui?.(ghiChuDaGuiChu(TIN_THU_LAI));
              },
            );
            return { value, units: 1, providerCostUsd: null };
          },
        );
        const fileName = `anh-${Date.now()}.${image.ext}`;
        let webLink: string | null = null;
        await withNamedTempFile(fileName, image.data, async (filePath) => {
          await guiFileKemCaption(zaloOf(ctx), threadKey, ctx.message.threadId, ctx.message.threadType, filePath, caption);
          // [2026-10-17 15:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — a copy goes to the site's media library too (same road as the photo→video result), so a Facebook photo post can point at a public link
          webLink = await anhLenWeb(ctx, filePath, fileName, image.ext, image.data.length, toolCallId);
          // [2026-10-17 10:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — remember it for this person: a later "đăng bài lên" must still carry the picture
          if (webLink) rememberRecentImage(recentImageKey(ctx.account.tenantId, ctx.axis?.userHash), webLink);
        });
        ctx.ghiNhanDaGui?.(ghiChuDaGuiAnh(1, caption));
        log.info(
          { accountId: ctx.account.id, threadId: ctx.message.threadId, kb: Math.round(image.data.length / 1024), sua: Boolean(refImage) },
          "Đã gửi ảnh tự vẽ",
        );
        return `${DELIVERED_NOTE} (${Math.round(image.data.length / 1024)} KB)${webLink ? ` Link ảnh công khai (dùng làm image_url khi đăng Fanpage bằng connected_apps_draft facebook.create_photo_post): ${webLink}` : ""}`;
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        log.warn({ err }, "Vẽ ảnh thất bại");
        return ketQuaLoi(`Vẽ ảnh thất bại (${reason}). Nói thật với người dùng, đừng hứa gửi ảnh sau.`);
      }
    },
  });
}

// [2026-10-17 15:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6
/** Copy the picture to the site (cell_output_ready → media library / R2) and return its stable public link; never throws, null = no link (the caller says so honestly) */
async function anhLenWeb(ctx: ToolContext, filePath: string, fileName: string, ext: string, bytes: number, callId: string): Promise<string | null> {
  try {
    const tenantId = ctx.account.tenantId;
    if (!(tenantId > 0)) return null;
    const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
    const r = await syncVideoToWeb({ tenantId, accountId: ctx.account.id, userHash: ctx.axis?.userHash ?? "", traceId: ctx.axis?.traceId ?? "", jobId: `img_${callId.replace(/[^A-Za-z0-9]/g, "").slice(-16) || Date.now().toString(36)}`, filePath, fileName, bytes, mime, source: "create_image" });
    if (!r.ok) {
      log.warn({ tenantId, reason: r.reason }, "Ảnh vẽ xong nhưng chưa đưa lên website được nên chưa có link công khai");
      return null;
    }
    log.info({ tenantId, mediaId: r.mediaId, bytes }, "Ảnh vẽ đã xếp lên website (cell_output_ready)");
    return videoLinkOf((await getTenant(tenantId))?.callbackUrl ?? "", r.mediaId);
  } catch (err) {
    log.warn({ err }, "Không đưa được ảnh lên website");
    return null;
  }
}

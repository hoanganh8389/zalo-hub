import { zaloOf } from "../channel-port.js";
import { tool } from "ai";
import { z } from "zod";
import { generateVideo, type VideoGenerateParams } from "../../video/video-generation-client.js";
import { checkVideoRateLimit } from "../../video/video-rate-limit.js";
import { enqueueSend } from "../../middleware/rate-limiter.js";
import { withNamedTempFile } from "../../shared/temp-file-store.js";
import { createLogger } from "../../shared/logger.js";
import { resolveVideo, type ProviderScope } from "../../brain-core/providers/registry.js";
import type { ToolContext } from "./index.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { guiFileKemCaption } from "./send-attachment-with-caption.js";
import { ghiChuDaGuiChu, ghiChuDaGuiVideo } from "./sent-by-tool-note.js";
import { meterTool } from "../../brain-core/usage/tool-usage.js";

const log = createLogger("create-video");

/**
 * Tool tạo video bằng bytedance/seedance-2.0-mini (qua OpenRouter, cấu hình
 * RIÊNG từng agent) rồi gửi vào hội thoại. `sendMessage` tự nhận diện đuôi
 * .mp4 và gửi thành video xem trực tiếp trong chat (xác nhận từ source
 * zca-js thật - KHÔNG cần gọi `sendVideo` riêng, API đó đòi URL công khai +
 * thumbnailUrl bắt buộc, phức tạp hơn hẳn cho use-case này).
 *
 * BẤT ĐỒNG BỘ (submit + poll), thời gian không công bố trước nên câu báo
 * chung chung hơn create_image/create_music. Gửi thẳng qua enqueueSend nên
 * `runsInScheduledTurn:false` và phải `ghiNhanDaGui`.
 *
 * `generate` tiêm được để test không chạm mạng, không tốn tiền thật.
 */

const MAX_PROMPT_CHARS = 2000;
const DELIVERED_NOTE = "Đã tạo và GỬI video cho người dùng rồi. KHÔNG gọi send_file để gửi lại.";
const TIN_DANG_TAO = "Đang tạo video, việc này có thể mất vài phút...";

/**
 * Cấu hình tạo video hiệu lực cho scope này, qua registry (PHASE-0.85 §Z1):
 * chủ cell đọc khoá agent như cũ, tenant chỉ đọc cấu hình NỀN TẢNG.
 */
function videoConfigCua(scope: ProviderScope) {
  const r = resolveVideo(scope);
  return r.ok ? r.settings : undefined;
}

/** Scope này đã cấu hình đủ model + API key để tool vào schema chưa */
export function agentCoVideo(scope: ProviderScope): boolean {
  return resolveVideo(scope).ok;
}

export function createVideoTool(ctx: ToolContext, generate = generateVideo) {
  const agent = ctx.agent;
  return tool({
    description:
      "Tạo một video ngắn bằng AI từ mô tả (cảnh, chuyển động, không khí) rồi gửi vào hội thoại. Dùng khi người dùng yêu cầu 'tạo video', 'làm clip', 'quay video về...'. Việc này chậm (vài phút) và tốn phí.",
    inputSchema: z.object({
      prompt: z.string().min(1).max(MAX_PROMPT_CHARS).describe("Mô tả chi tiết video cần tạo: cảnh, chuyển động, ánh sáng, không khí"),
      duration: z
        .number()
        .int()
        .min(4)
        .max(15)
        .optional()
        .describe("Độ dài video tính bằng giây (4-15). Bỏ trống = nhà cung cấp tự chọn mặc định"),
      aspectRatio: z
        .enum(["1:1", "3:4", "9:16", "4:3", "16:9", "21:9", "9:21"])
        .optional()
        .describe("Tỉ lệ khung hình. 9:16 cho video dọc (story/reels), 16:9 cho video ngang"),
      resolution: z.enum(["480p", "720p"]).optional().describe("Độ phân giải, mặc định do nhà cung cấp chọn"),
      generateAudio: z.boolean().optional().describe("Có tạo kèm âm thanh cho video không"),
      caption: z.string().optional().describe("Lời nhắn gửi kèm file (tùy chọn)"),
    }),
    execute: async ({ prompt, duration, aspectRatio, resolution, generateAudio, caption }, { toolCallId }) => {
      const scope: ProviderScope = { tenantId: ctx.account.tenantId, agent };
      const cfg = videoConfigCua(scope);
      if (!cfg) {
        return ketQuaLoi(
          ctx.account.tenantId > 0
            ? "Chưa có dịch vụ tạo video nền tảng cho tenant. Nói cho người dùng biết tính năng này chưa mở."
            : "Agent này chưa cấu hình tạo video (thiếu model hoặc API key OpenRouter). Nói cho người dùng biết cần vào trang Agents, mở agent này, nhập cấu hình mục Tạo video.",
        );
      }

      const threadKey = `${ctx.account.id}:${ctx.message.threadId}`;
      const rate = checkVideoRateLimit(threadKey);
      if (!rate.ok) return ketQuaLoi(rate.reason);

      // Chỉ báo sau khi chắc chắn sẽ tạo thật (đã qua cửa cấu hình + trần)
      await enqueueSend(threadKey, () =>
        zaloOf(ctx).sendMessage({ msg: TIN_DANG_TAO }, ctx.message.threadId, ctx.message.threadType),
      )
        .then(() => {
          ctx.ghiNhanDaGui?.(ghiChuDaGuiChu(TIN_DANG_TAO));
        })
        .catch(() => {
          // Báo trước hỏng không được làm chết cả lượt tạo video
        });

      const params: VideoGenerateParams = { prompt, duration, aspectRatio, resolution, generateAudio };
      let video;
      try {
        // PHASE-0.85 §Z4.5 (S85-A6, Q85-1 01-CONTRACTS §9 CHƯA CHỐT): units = giây YÊU CẦU
        // (`duration`), không phải giây provider thật sự trả - client hiện không đọc lại độ dài file
        // audio/video ra. Đổi sang số đo thật khi có cách đọc duration từ kết quả.
        video = await meterTool(
          { tenantId: scope.tenantId, accountId: ctx.account.id, threadId: ctx.message.threadId, turnId: ctx.turnId, callId: toolCallId, tool: "create_video", provider: "openrouter", model: cfg.model, unit: "second" },
          async () => ({ value: await generate(params, cfg), units: duration ?? 5, providerCostUsd: null }),
        );
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        log.warn({ err }, "Tạo video thất bại");
        return ketQuaLoi(`Tạo video thất bại (${reason}). Nói thật với người dùng, đừng hứa gửi video sau.`);
      }

      try {
        const fileName = `video-${Date.now()}.${video.ext}`;
        await withNamedTempFile(fileName, video.data, (filePath) =>
          guiFileKemCaption(zaloOf(ctx), threadKey, ctx.message.threadId, ctx.message.threadType, filePath, caption),
        );
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        return ketQuaLoi(`Gửi file video lên Zalo thất bại (${reason}). Nói thật với người dùng.`);
      }

      ctx.ghiNhanDaGui?.(ghiChuDaGuiVideo(prompt, caption));
      log.info(
        {
          accountId: ctx.account.id,
          threadId: ctx.message.threadId,
          kb: Math.round(video.data.length / 1024),
          ext: video.ext,
        },
        "Đã gửi video tự tạo",
      );
      return `${DELIVERED_NOTE} (${Math.round(video.data.length / 1024)} KB)`;
    },
  });
}

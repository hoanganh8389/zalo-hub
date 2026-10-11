import { zaloOf } from "../channel-port.js";
import { tool } from "ai";
import { z } from "zod";
import { generateMusic, type MusicConfig } from "../../music/music-generation-client.js";
import { checkMusicRateLimit } from "../../music/music-rate-limit.js";
import { enqueueSend } from "../../middleware/rate-limiter.js";
import { withNamedTempFile } from "../../shared/temp-file-store.js";
import { createLogger } from "../../shared/logger.js";
import { resolveMusic, type ProviderScope } from "../../brain-core/providers/registry.js";
import type { ToolContext } from "./index.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { guiFileKemCaption } from "./send-attachment-with-caption.js";
import { ghiChuDaGuiChu, ghiChuDaGuiNhac } from "./sent-by-tool-note.js";
import { meterTool } from "../../brain-core/usage/tool-usage.js";

const log = createLogger("create-music");

/**
 * Tool sáng tác nhạc bằng AI (cấu hình RIÊNG từng agent, 2 nhà cung cấp - xem
 * `music-generation-client.ts`) rồi gửi vào hội thoại dạng FILE ĐÍNH KÈM
 * (không phải bong bóng voice - bài hát dài hợp trình phát file hơn).
 *
 * Nhắn báo trước khi tạo: đo thật trên OpenRouter Playground ~40-60 giây/bài
 * (google-ai-studio chưa đo thật, để chung câu báo vì cùng bậc thời gian).
 * Gửi thẳng qua enqueueSend (như create_image) nên `runsInScheduledTurn:false`
 * và phải `ghiNhanDaGui` để tin vào history + trí nhớ của bot.
 *
 * `generate` tiêm được để test không chạm mạng, không tốn tiền thật ($0,08/bài).
 */

const MAX_PROMPT_CHARS = 4000;
const DELIVERED_NOTE = "Đã tạo và GỬI bài hát cho người dùng rồi. KHÔNG gọi send_file để gửi lại.";
const TIN_DANG_TAO = "Đang tạo nhạc, đợi khoảng 1 phút nhé...";

/**
 * Cấu hình tạo nhạc hiệu lực cho scope này, qua registry (PHASE-0.85 §Z1):
 * chủ cell đọc khoá agent như cũ (kể cả quirk "google-ai-studio" dùng chung
 * khoá với TTS), tenant chỉ đọc cấu hình NỀN TẢNG. `undefined` = chưa đủ.
 */
function musicConfigCua(scope: ProviderScope): MusicConfig | undefined {
  const r = resolveMusic(scope);
  return r.ok ? r.settings : undefined;
}

/** Scope này đã cấu hình đủ để tool vào schema chưa - dùng cho `available(scope)` */
export function agentCoMusic(scope: ProviderScope): boolean {
  return resolveMusic(scope).ok;
}

export function createMusicTool(ctx: ToolContext, generate = generateMusic) {
  const agent = ctx.agent;
  return tool({
    description:
      "Sáng tác một bài hát/bản nhạc bằng AI từ mô tả (thể loại, chủ đề, không khí, lời nếu có) rồi gửi vào hội thoại dạng file audio. Có thể tạo bài hát ĐẦY ĐỦ dài vài phút (verse/chorus/bridge, tự viết lời) nếu người dùng mô tả càng chi tiết càng tốt - nêu rõ mốc thời gian nếu muốn kiểm soát cấu trúc bài hát. Dùng khi người dùng yêu cầu 'sáng tác nhạc', 'tạo bài hát', 'làm nhạc nền', 'viết một bài hát về...'.",
    inputSchema: z.object({
      prompt: z
        .string()
        .min(1)
        .max(MAX_PROMPT_CHARS)
        .describe("Mô tả chi tiết bài hát cần tạo: thể loại, chủ đề, không khí, và lời bài hát nếu người dùng có yêu cầu"),
      caption: z.string().optional().describe("Lời nhắn gửi kèm file (tùy chọn)"),
    }),
    execute: async ({ prompt, caption }, { toolCallId }) => {
      const scope: ProviderScope = { tenantId: ctx.account.tenantId, agent };
      const cfg = musicConfigCua(scope);
      if (!cfg) {
        return ketQuaLoi(
          ctx.account.tenantId > 0
            ? "Chưa có dịch vụ tạo nhạc nền tảng cho tenant. Nói cho người dùng biết tính năng này chưa mở."
            : agent.musicProvider === "google-ai-studio"
              ? "Agent này chưa cấu hình tạo nhạc qua Google AI Studio (thiếu API key - mục này DÙNG CHUNG key với Giọng nói/TTS). Nói cho người dùng biết cần vào trang Agents, mở agent này, nhập API key ở mục Giọng nói (TTS)."
              : "Agent này chưa cấu hình tạo nhạc (thiếu model hoặc API key OpenRouter). Nói cho người dùng biết cần vào trang Agents, mở agent này, nhập cấu hình mục Tạo nhạc.",
        );
      }

      const threadKey = `${ctx.account.id}:${ctx.message.threadId}`;
      const rate = checkMusicRateLimit(threadKey);
      if (!rate.ok) return ketQuaLoi(rate.reason);

      // Chỉ báo sau khi chắc chắn sẽ tạo thật (đã qua cửa cấu hình + trần)
      await enqueueSend(threadKey, () =>
        zaloOf(ctx).sendMessage({ msg: TIN_DANG_TAO }, ctx.message.threadId, ctx.message.threadType),
      )
        .then(() => {
          ctx.ghiNhanDaGui?.(ghiChuDaGuiChu(TIN_DANG_TAO));
        })
        .catch(() => {
          // Báo trước hỏng không được làm chết cả lượt tạo nhạc
        });

      let music;
      try {
        // PHASE-0.85 §Z4.5 (S85-A6): 1 bài = units:1 (track)
        music = await meterTool(
          { tenantId: scope.tenantId, accountId: ctx.account.id, threadId: ctx.message.threadId, turnId: ctx.turnId, callId: toolCallId, tool: "create_music", provider: cfg.provider, model: cfg.model, unit: "track" },
          async () => ({ value: await generate(prompt, cfg), units: 1, providerCostUsd: null }),
        );
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        log.warn({ err }, "Tạo nhạc thất bại");
        return ketQuaLoi(`Tạo nhạc thất bại (${reason}). Nói thật với người dùng, đừng hứa gửi nhạc sau.`);
      }

      try {
        const fileName = `nhac-${Date.now()}.${music.ext}`;
        await withNamedTempFile(fileName, music.data, (filePath) =>
          guiFileKemCaption(zaloOf(ctx), threadKey, ctx.message.threadId, ctx.message.threadType, filePath, caption),
        );
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        return ketQuaLoi(`Gửi file nhạc lên Zalo thất bại (${reason}). Nói thật với người dùng.`);
      }

      ctx.ghiNhanDaGui?.(ghiChuDaGuiNhac(prompt, caption));
      log.info(
        {
          accountId: ctx.account.id,
          threadId: ctx.message.threadId,
          kb: Math.round(music.data.length / 1024),
          ext: music.ext,
        },
        "Đã gửi nhạc tự tạo",
      );
      return `${DELIVERED_NOTE} (${Math.round(music.data.length / 1024)} KB)`;
    },
  });
}

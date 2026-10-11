import { zaloOf } from "../channel-port.js";
import { tool } from "ai";
import { z } from "zod";
import { GOOGLE_TTS_VOICES, generateSpeech, type TtsConfig } from "../../voice/tts-client.js";
import { resolveTts, type ProviderScope } from "../../brain-core/providers/registry.js";
import { createLogger } from "../../shared/logger.js";
import { withNamedTempFile } from "../../shared/temp-file-store.js";
import type { ToolContext } from "./index.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { guiFileKemCaption } from "./send-attachment-with-caption.js";
import { ghiChuDaGuiVoice } from "./sent-by-tool-note.js";
import { meterTool } from "../../brain-core/usage/tool-usage.js";

const log = createLogger("create-voice");

/** Trần độ dài văn bản đọc - audio dài vừa chậm vừa nặng, và Zalo giới hạn file */
const MAX_TEXT_CHARS = 3000;

const DELIVERED_NOTE = "Đã tạo và GỬI voice cho người dùng rồi. KHÔNG gọi send_file để gửi lại.";

/**
 * Tính từ mô tả từng giọng - NGUYÊN VĂN từ doc chính thức
 * (`ai.google.dev/gemini-api/docs/speech-generation`), dịch sang tiếng Việt.
 * KHÔNG có nhãn giới tính chính thức nào cho 30 giọng này - cố tình KHÔNG bịa
 * bảng nam/nữ, để model tự suy đoán hợp lý từ chính tên gọi (đa số là tên
 * thần thoại/tên sao, có gợi ý giới tính tự nhiên qua kiến thức nền của model)
 * khi người dùng xin "giọng nam"/"giọng nữ" - xem thêm docstring `tts-client.ts`.
 */
const MO_TA_GIONG_GOOGLE =
  "30 giọng Gemini TTS (tên - phong cách): Zephyr-trong sáng, Puck-vui tươi, Charon-điềm đạm, " +
  "Kore-chắc chắn, Fenrir-sôi nổi, Leda-trẻ trung, Orus-chắc chắn, Aoede-nhẹ nhàng, " +
  "Callirrhoe-thoải mái, Autonoe-trong sáng, Enceladus-hơi thở nhẹ, Iapetus-rõ ràng, " +
  "Umbriel-thoải mái, Algieba-mượt mà, Despina-mượt mà, Erinome-rõ ràng, Algenib-khàn trầm, " +
  "Rasalgethi-điềm đạm, Laomedeia-vui tươi, Achernar-nhẹ êm, Alnilam-chắc chắn, Schedar-đều đặn, " +
  "Gacrux-chín chắn, Pulcherrima-dứt khoát, Achird-thân thiện, Zubenelgenubi-đời thường, " +
  "Vindemiatrix-dịu dàng, Sadachbia-sôi động, Sadaltager-am hiểu, Sulafat-ấm áp. " +
  "KHÔNG có nhãn nam/nữ chính thức - tự suy đoán giới tính hợp lý từ tên gọi khi cần.";

/**
 * Cấu hình TTS hiệu lực cho scope này, qua registry (PHASE-0.85 §Z1): chủ cell
 * đọc khoá của AGENT như cũ, tenant chỉ đọc cấu hình NỀN TẢNG
 * (`runtime-platform-media-settings.ts`) - KHÔNG BAO GIỜ đọc khoá agent
 * (D-L12(a), R-PF-9). `undefined` = chưa cấu hình đủ (thay `agentCoTts` cũ).
 */
export function ttsConfigCua(scope: ProviderScope): TtsConfig | undefined {
  const r = resolveTts(scope);
  return r.ok ? (r.settings as TtsConfig) : undefined;
}

/** Scope này đã cấu hình TTS đủ để tool vào schema chưa - dùng cho `available(scope)` */
export function agentCoTts(scope: ProviderScope): boolean {
  return resolveTts(scope).ok;
}

/**
 * Chuyển văn bản thành giọng nói (voice) rồi gửi vào hội thoại Zalo dạng FILE
 * ĐÍNH KÈM (không phải bong bóng voice native qua `sendVoice`). TTS + giọng
 * cấu hình RIÊNG cho agent này ở trang Agents.
 *
 * Đổi từ `sendVoice` (bong bóng voice, link do Zalo host) sang file đính kèm
 * sau khi đo thật: voice gửi vào cộng đồng lớn (996 người) bị kẹt ở icon
 * loading vĩnh viễn ở máy người khác trong khi cùng nội dung gửi 1-1/nhóm nhỏ
 * nghe được bình thường - nghi do link CDN của `sendVoice` có hạn dùng ngắn,
 * không đủ thời gian đồng bộ tới hết quy mô lớn. File đính kèm dùng lại đúng
 * hạ tầng đã ổn định của `create_video`/`send_file` (`guiFileKemCaption`),
 * đánh đổi mất trải nghiệm bong bóng nghe trực tiếp để đổi lấy độ tin cậy.
 *
 * Gửi thẳng qua enqueueSend (như create_image) nên `runsInScheduledTurn:false`
 * và phải `ghiNhanDaGui` để tin voice vào history + trí nhớ của bot.
 */
export function createVoiceTool(ctx: ToolContext, generate = generateSpeech) {
  const agent = ctx.agent;
  return tool({
    description:
      "Chuyển văn bản thành giọng nói (voice) rồi gửi vào hội thoại. Dùng khi người dùng yêu cầu 'đọc', 'chuyển sang voice', 'gửi voice', 'thu âm giúp'. Giọng đọc cấu hình riêng cho agent này - tham số voice/speakers bên dưới CHỈ có tác dụng khi agent dùng nhà cung cấp Google AI Studio, agent khác thì bỏ qua và luôn dùng giọng đã cấu hình sẵn.",
    inputSchema: z.object({
      text: z
        .string()
        .min(1)
        .max(MAX_TEXT_CHARS)
        .describe(
          "Nội dung cần đọc. Khi dùng `speakers` (hội thoại nhiều người), PHẢI viết theo từng dòng 'TênNgười: câu nói', tên phải khớp CHÍNH XÁC với `speaker` trong `speakers`.",
        ),
      caption: z.string().optional().describe("Lời nhắn chữ gửi kèm (tùy chọn)"),
      voice: z
        .enum(GOOGLE_TTS_VOICES)
        .optional()
        .describe(
          `Đổi giọng CHO ĐÚNG LƯỢT NÀY (vd người dùng xin giọng nam/nữ/phong cách khác) - để trống thì dùng giọng mặc định đã cấu hình sẵn cho agent. Bỏ qua nếu có 'speakers'. ${MO_TA_GIONG_GOOGLE}`,
        ),
      speakers: z
        .array(
          z.object({
            speaker: z.string().min(1).max(50).describe("Tên nhân vật - PHẢI khớp CHÍNH XÁC tên dùng trong `text`"),
            voice: z.enum(GOOGLE_TTS_VOICES),
          }),
        )
        .length(2)
        .optional()
        .describe(
          `Dùng khi cần tạo hội thoại/podcast ĐÚNG 2 người nói (mỗi người 1 giọng riêng) - vd 'tạo podcast 2 người bàn về X', 'làm hội thoại 1 nam 1 nữ nói về Y'. Bỏ trống cho lượt đọc 1 giọng bình thường. ${MO_TA_GIONG_GOOGLE}`,
        ),
    }),
    execute: async ({ text, caption, voice, speakers }, { toolCallId }) => {
      const scope: ProviderScope = { tenantId: ctx.account.tenantId, agent };
      const cfg = ttsConfigCua(scope);
      if (!cfg) {
        return ketQuaLoi(
          ctx.account.tenantId > 0
            ? "Chưa có dịch vụ giọng nói (TTS) nền tảng cho tenant. Nói cho người dùng biết tính năng này chưa mở."
            : "Agent này chưa cấu hình tạo voice (thiếu base URL, model hoặc API key TTS). Nói cho người dùng biết cần vào trang Agents, mở agent này, nhập cấu hình mục Giọng nói (TTS).",
        );
      }
      if ((voice || speakers) && cfg.provider !== "google-ai-studio") {
        return ketQuaLoi(
          "Đổi giọng theo lượt và hội thoại nhiều người (speakers) chỉ dùng được khi agent cấu hình nhà cung cấp TTS là Google AI Studio. Cứ đọc bằng giọng mặc định hiện tại, hoặc nói cho người dùng biết cần đổi nhà cung cấp TTS trước.",
        );
      }

      const threadKey = `${ctx.account.id}:${ctx.message.threadId}`;
      if (voice) cfg.voice = voice;

      let ket;
      try {
        // PHASE-0.85 §Z4.5 (S85-A6): TTS đo bằng char - độ dài văn bản đưa vào, không phải độ dài audio ra.
        ket = await meterTool(
          { tenantId: scope.tenantId, accountId: ctx.account.id, threadId: ctx.message.threadId, turnId: ctx.turnId, callId: toolCallId, tool: "create_voice", provider: cfg.provider, model: cfg.model, unit: "char" },
          async () => ({ value: await generate(text, cfg, undefined, speakers), units: text.length, providerCostUsd: null }),
        );
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        return ketQuaLoi(`Tạo voice thất bại (${reason}). Nói thật với người dùng, đừng hứa gửi voice sau.`);
      }

      try {
        const fileName = `voice-${Date.now()}.${ket.ext}`;
        await withNamedTempFile(fileName, ket.data, (filePath) =>
          guiFileKemCaption(zaloOf(ctx), threadKey, ctx.message.threadId, ctx.message.threadType, filePath, caption),
        );
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        return ketQuaLoi(`Gửi voice lên Zalo thất bại (${reason}). Nói thật với người dùng.`);
      }

      ctx.ghiNhanDaGui?.(ghiChuDaGuiVoice(text, caption));
      log.info(
        { accountId: ctx.account.id, threadId: ctx.message.threadId, kb: Math.round(ket.data.length / 1024), ext: ket.ext, multiSpeaker: Boolean(speakers) },
        "Đã gửi voice",
      );
      return `${DELIVERED_NOTE} (${Math.round(ket.data.length / 1024)} KB)`;
    },
  });
}

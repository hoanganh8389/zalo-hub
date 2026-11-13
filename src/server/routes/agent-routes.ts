import { Hono } from "hono";
import { streamText } from "ai";
import { z } from "zod";
import { LLM_PROVIDER_KINDS } from "../../config/llm-provider-kind.js";
import {
  createAgent,
  deleteAgent,
  ensureDefaultAgent,
  getAgent,
  listAgents,
  updateAgent,
} from "../../config/agent-store.js";
import { TOOL_KEYS } from "../../agent/tools/tool-registry.js";
import { chayStream } from "../../agent/stream-text-result.js";
import { createLogger } from "../../shared/logger.js";
import { getTuning } from "../../config/runtime-tuning-settings.js";
import { maskSecret } from "../../config/secret-cipher.js";
import { tachDsKeyTts, type AgentProfile } from "../../config/agent-store.js";

const log = createLogger("agent-routes");

/**
 * Ô rỗng từ form nghĩa là "chưa nhập", KHÔNG phải "giá trị rỗng hợp lệ" - đúng
 * pattern `oRong` của provider-routes.ts. `modelBaseUrl` chỉ có nghĩa cho
 * openai-compatible nên cũng preprocess qua đây trước khi validate `http`.
 */
const oRong = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/** Gộp định dạng của cả 2 nhà cung cấp TTS - openai-compatible (mp3/aac/opus/wav/flac)
 * và elevenlabs (mp3_44100_128...). Client tự rơi về mặc định nếu lệch provider. */
const TTS_FORMATS = [
  "mp3",
  "aac",
  "opus",
  "wav",
  "flac",
  "mp3_44100_128",
  "opus_48000_64",
  "wav_48000",
  "pcm_16000",
] as const;

/** Định dạng audio hợp lệ cho tạo nhạc - theo đúng tập giá trị chung docs OpenRouter */
const MUSIC_FORMATS = ["wav", "mp3", "flac", "opus", "pcm16"] as const;

/** Ghi âm test STT từ micro trình duyệt chỉ 1 câu ngắn - 10MB là quá dư biên */
const MAX_TEST_STT_AUDIO_BYTES = 10 * 1024 * 1024;

/**
 * Không bao giờ trả secret (plaintext) ra dashboard - thay bằng bản che + cờ
 * boolean, đúng nếp `provider-routes.ts` xuất `apiKeyMasked`/`hasOverride`.
 * Che cả `modelApiKey` (LLM riêng) lẫn `apifyToken` (Apify riêng của agent).
 */
function xuatAgent<T extends AgentProfile>(
  agent: T,
): Omit<
  T,
  | "modelApiKey"
  | "modelApiKeyHong"
  | "apifyToken"
  | "apifyTokenHong"
  | "ttsApiKey"
  | "ttsApiKeyHong"
  | "musicApiKey"
  | "musicApiKeyHong"
  | "videoApiKey"
  | "videoApiKeyHong"
  | "sttApiKey"
  | "sttApiKeyHong"
> & {
  modelApiKeyMasked: string;
  hasModelApiKey: boolean;
  apifyTokenMasked: string;
  hasApifyToken: boolean;
  ttsApiKeyMasked: string;
  hasTtsApiKey: boolean;
  /** Che TỪNG key riêng (không phải che cả chuỗi nhiều dòng dồn lại thành 1
   * khối vô nghĩa) - để người dùng nhìn ra ĐÃ có mấy key, key nào là key nào,
   * tránh dán trùng. Xem "Bẫy đã dính thật" ở `tinhTtsKeyMoi()`. */
  ttsApiKeyMaskedList: string[];
  musicApiKeyMasked: string;
  hasMusicApiKey: boolean;
  videoApiKeyMasked: string;
  hasVideoApiKey: boolean;
  sttApiKeyMasked: string;
  hasSttApiKey: boolean;
} {
  const {
    modelApiKey,
    modelApiKeyHong,
    apifyToken,
    apifyTokenHong,
    ttsApiKey,
    ttsApiKeyHong,
    musicApiKey,
    musicApiKeyHong,
    videoApiKey,
    videoApiKeyHong,
    sttApiKey,
    sttApiKeyHong,
    ...rest
  } = agent;
  return {
    ...rest,
    modelApiKeyMasked: modelApiKeyHong ? "lỗi giải mã - nhập lại" : maskSecret(modelApiKey ?? ""),
    hasModelApiKey: Boolean(modelApiKey),
    apifyTokenMasked: apifyTokenHong ? "lỗi giải mã - nhập lại" : maskSecret(apifyToken ?? ""),
    hasApifyToken: Boolean(apifyToken),
    ttsApiKeyMasked: ttsApiKeyHong ? "lỗi giải mã - nhập lại" : maskSecret(ttsApiKey ?? ""),
    hasTtsApiKey: Boolean(ttsApiKey),
    ttsApiKeyMaskedList: ttsApiKeyHong ? [] : tachDsKeyTts(ttsApiKey ?? null).map(maskSecret),
    musicApiKeyMasked: musicApiKeyHong ? "lỗi giải mã - nhập lại" : maskSecret(musicApiKey ?? ""),
    hasMusicApiKey: Boolean(musicApiKey),
    videoApiKeyMasked: videoApiKeyHong ? "lỗi giải mã - nhập lại" : maskSecret(videoApiKey ?? ""),
    hasVideoApiKey: Boolean(videoApiKey),
    sttApiKeyMasked: sttApiKeyHong ? "lỗi giải mã - nhập lại" : maskSecret(sttApiKey ?? ""),
    hasSttApiKey: Boolean(sttApiKey),
  };
}

const createSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "id phải là kebab-case"),
  name: z.string().min(1).max(100),
  icon: z.string().min(1).max(8).optional(),
  persona: z.string().max(8000).optional(),
});

/**
 * Trần ngữ cảnh riêng của agent phải lớn hơn hẳn trần token model được phép
 * viết ra - cùng bất đẳng thức mà `LUAT_CHEO` áp cho cấu hình chung.
 *
 * `null` nghĩa là "theo cấu hình chung", không cần kiểm.
 */
function kiemTranContextCuaAgent(tran: number | null | undefined): string | null {
  if (tran === undefined || tran === null) return null;
  const tranRa = getTuning("LLM_MAX_OUTPUT_TOKENS");
  if (tran * 0.3 > tranRa) return null;
  return `Trần ngữ cảnh của agent (${tran}) quá thấp so với trần token bot viết ra (${tranRa}): bot chừa 30% trần cho phần viết ra và cho kết quả công cụ, nên trần này phải lớn hơn khoảng 3,4 lần.`;
}

const patchSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  icon: z.string().min(1).max(8).optional(),
  persona: z.string().max(8000).optional(),
  // null = bỏ override, quay về cấu hình Providers chung
  modelProvider: z.enum(LLM_PROVIDER_KINDS).nullable().optional(),
  modelName: z.string().min(1).nullable().optional(),
  // null = xóa base URL riêng (đổi sang provider gọi thẳng hãng). Chỉ có tác
  // dụng khi agent CÓ modelApiKey riêng - xem taiCauHinhRieng ở llm-provider.ts
  modelBaseUrl: z.preprocess(oRong, z.string().startsWith("http", "phải bắt đầu bằng http").nullish()),
  // "" hoặc vắng mặt = giữ nguyên key đang lưu, đúng nếp provider-routes.ts
  modelApiKey: z.string().optional(),
  maxSteps: z.number().int().min(1).max(30).nullable().optional(),
  reasoningEffort: z.enum(["off", "low", "medium", "high", "xhigh"]).nullable().optional(),
  // Tool agent này KHÔNG dùng. Chặn key lạ ngay ở biên bằng chính TOOL_KEYS
  // (đúng nếp account-routes.ts) - key rác lọt vào DB thì im lặng vô hại nhưng
  // đọc log lại tưởng tool đó tồn tại.
  disabledTools: z.array(z.enum(TOOL_KEYS as [string, ...string[]])).optional(),
  // null = theo LLM_CONTEXT_WINDOW ở trang Cấu hình. Biên trùng với schema env.
  contextWindow: z.number().int().min(4_000).max(2_000_000).nullable().optional(),
  // Apify RIÊNG của agent: token che 1 chiều (rỗng/vắng = giữ nguyên), 4 actor
  // là chuỗi định danh công khai nên nhận thẳng (rỗng = xóa actor đó).
  apifyToken: z.string().optional(),
  apifyActorFacebook: z.string().max(200).optional(),
  apifyActorTiktok: z.string().max(200).optional(),
  apifyActorYoutube: z.string().max(200).optional(),
  apifyActorShopee: z.string().max(200).optional(),
  // TTS RIÊNG của agent: key che 1 chiều (rỗng/vắng = giữ nguyên), còn lại thô.
  // ttsBaseUrl chỉ có nghĩa với openai-compatible - ElevenLabs cố định endpoint,
  // không đọc field này (nhận "" hoặc URL http; cột NOT NULL DEFAULT '' nên ""
  // hợp lệ). ttsFormat gộp cả 2 bộ định dạng của 2 nhà cung cấp - client tự
  // rơi về mặc định an toàn nếu giá trị không khớp provider đang chọn.
  ttsProvider: z.enum(["openai-compatible", "elevenlabs", "vbee", "google-ai-studio"]).optional(),
  ttsBaseUrl: z
    .string()
    .max(500)
    .refine((v) => v === "" || v.startsWith("http"), "phải bắt đầu bằng http")
    .optional(),
  ttsModel: z.string().max(200).optional(),
  ttsVoice: z.string().max(200).optional(),
  ttsFormat: z.enum(TTS_FORMATS).optional(),
  // KHÔNG PHẢI toàn bộ danh sách - đây là key MỚI cần THÊM VÀO danh sách đang
  // lưu (mỗi dòng 1 key), xem `tinhTtsKeyMoi()` ở agent-store.ts.
  ttsApiKey: z.string().optional(),
  // true = xóa SẠCH toàn bộ danh sách key TTS - hành động riêng, tách khỏi
  // luồng Lưu chung vì đây là thao tác không hoàn tác được.
  ttsApiKeyClearAll: z.boolean().optional(),
  // Chỉ có nghĩa với vbee (header "App-Id") - không phải secret nên nhận thẳng
  ttsVbeeAppId: z.string().max(200).optional(),
  // Tạo nhạc RIÊNG của agent - "openrouter" (mặc định, key riêng che 1 chiều)
  // hoặc "google-ai-studio" (DÙNG CHUNG bộ key với TTS, không có field key
  // riêng ở đây - xem music-generation-client.ts).
  musicProvider: z.enum(["openrouter", "google-ai-studio"]).optional(),
  musicModel: z.string().max(200).optional(),
  musicVoice: z.string().max(200).optional(),
  musicFormat: z.enum(MUSIC_FORMATS).optional(),
  musicApiKey: z.string().optional(),
  // Tạo video RIÊNG của agent (bytedance/seedance-2.0-mini qua OpenRouter):
  // key che 1 chiều (rỗng/vắng = giữ nguyên). Không có field format/voice -
  // tham số sáng tạo (duration/resolution/aspect_ratio) là input CỦA TOOL.
  videoModel: z.string().max(200).optional(),
  videoApiKey: z.string().optional(),
  // STT RIÊNG của agent (phiên âm tin nhắn thoại ĐẾN, không phải tool agent
  // gọi): key che 1 chiều (rỗng/vắng = giữ nguyên). Chỉ 1 nhà cung cấp
  // openai-compatible nên không có field provider như TTS.
  sttBaseUrl: z
    .string()
    .max(500)
    .refine((v) => v === "" || v.startsWith("http"), "phải bắt đầu bằng http")
    .optional(),
  sttModel: z.string().max(200).optional(),
  sttApiKey: z.string().optional(),
  // Nút gạt bật/tắt RIÊNG - tắt thì KHÔNG xoá base URL/model/key đã lưu
  sttEnabled: z.boolean().optional(),
});

const testSchema = z.object({
  modelProvider: z.enum(LLM_PROVIDER_KINDS).optional(),
  modelName: z.string().optional(),
  modelBaseUrl: z.preprocess(oRong, z.string().startsWith("http").optional()),
  // Rỗng = lấy key đã lưu của agent (qua agentId)
  modelApiKey: z.string().optional(),
  agentId: z.string().optional(),
});

const testTtsSchema = z.object({
  ttsProvider: z.enum(["openai-compatible", "elevenlabs", "vbee", "google-ai-studio"]).optional(),
  ttsBaseUrl: z.preprocess(oRong, z.string().startsWith("http").optional()),
  ttsModel: z.string().optional(),
  ttsVoice: z.string().optional(),
  ttsFormat: z.enum(TTS_FORMATS).optional(),
  // Rỗng = lấy key TTS đã lưu của agent (qua agentId)
  ttsApiKey: z.string().optional(),
  ttsVbeeAppId: z.string().optional(),
  agentId: z.string().optional(),
});

const testMusicSchema = z.object({
  musicProvider: z.enum(["openrouter", "google-ai-studio"]).optional(),
  musicModel: z.string().optional(),
  musicVoice: z.string().optional(),
  musicFormat: z.enum(MUSIC_FORMATS).optional(),
  // openrouter: rỗng = lấy key OpenRouter đã lưu của agent (qua agentId).
  // google-ai-studio: rỗng = lấy key TTS đã lưu của agent (dùng chung).
  musicApiKey: z.string().optional(),
  agentId: z.string().optional(),
});

const testVideoSchema = z.object({
  videoModel: z.string().optional(),
  // Rỗng = lấy key OpenRouter đã lưu của agent (qua agentId)
  videoApiKey: z.string().optional(),
  agentId: z.string().optional(),
});

/** /api/agents - quản lý "não" (persona + model override), gắn vào account */
export const agentRoutes = new Hono()

  .get("/", async (c) => {
    await ensureDefaultAgent(); // UI luôn có ít nhất agent mặc định để gắn account
    return c.json({ items: (await listAgents()).map(xuatAgent) });
  })

  .post("/", async (c) => {
    const parsed = createSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);
    if (await getAgent(parsed.data.id)) return c.json({ error: "Agent id đã tồn tại" }, 409);

    const agent = await createAgent(parsed.data);
    log.info({ agentId: agent.id }, "Tạo agent từ dashboard");
    return c.json({ agent: xuatAgent(agent) }, 201);
  })

  // Test kết nối provider RIÊNG của agent - gọi 1 completion tối thiểu bằng
  // đúng provider/model/baseUrl/key đang gõ trên form (chưa cần lưu). Key rỗng
  // thì lấy key đã lưu của agent (qua agentId) - đúng nếp "ô trống = giữ key".
  // Đặt TRƯỚC "/:id" cho rõ, dù POST không đụng path param nào khác.
  .post("/test", async (c) => {
    const parsed = testSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ok: false, error: "Dữ liệu không hợp lệ" }, 400);
    }
    const { modelProvider, modelName, modelBaseUrl, modelApiKey, agentId } = parsed.data;

    // Key hiệu lực: ô form có gõ thì dùng, để trống thì lấy key đã lưu của agent
    const keyDaLuu = agentId ? (await getAgent(agentId))?.modelApiKey : undefined;
    const apiKey = modelApiKey && modelApiKey !== "" ? modelApiKey : (keyDaLuu ?? "");
    if (!apiKey) {
      return c.json(
        { ok: false, error: "Cần API key riêng để test provider của agent (dán vào ô API key riêng ở trên)." },
        400,
      );
    }
    if (!modelProvider || !modelName) {
      return c.json({ ok: false, error: "Cần chọn Nhà cung cấp và nhập Model để test." }, 400);
    }

    try {
      const { resolveLanguageModel } = await import("../../agent/llm-provider.js");
      const { recordDashboardLlmTest } = await import("./dashboard-test-usage.js"); // [2026-10-13 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B36 (G8) — nút thử tiêu tiền thật ⇒ ghi sổ tenant 0, purpose dashboard_test
      const t0 = Date.now();
      // Đi ĐÚNG đường streaming mà bot dùng (xem provider-routes /test) - test một
      // đằng bot chạy một nẻo thì nút báo xanh trong khi bot chết vì 524.
      const result = await chayStream((onError) =>
        streamText({
          model: resolveLanguageModel({ modelProvider, modelName, modelBaseUrl, modelApiKey: apiKey }),
          prompt: "Trả lời đúng 1 từ: ok",
          maxOutputTokens: 200,
          maxRetries: 0,
          onError,
        }),
      ).catch(async (e: unknown) => {
        await recordDashboardLlmTest({ kind: "agent", model: modelName, startedAt: t0, err: e });
        throw e;
      });
      await recordDashboardLlmTest({ kind: "agent", model: result.response.modelId || modelName, steps: result.steps, startedAt: t0 });
      return c.json({ ok: true, reply: result.text.trim().slice(0, 100) });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 502);
    }
  })

  // Test TTS RIÊNG của agent - sinh thử 1 câu audio bằng đúng cấu hình đang gõ
  // (chưa cần lưu). Không gửi lên Zalo (không có thread), chỉ báo nhận được bao
  // nhiêu KB audio - đủ để biết endpoint/key/model đúng.
  .post("/test-tts", async (c) => {
    const parsed = testTtsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ ok: false, error: "Dữ liệu không hợp lệ" }, 400);
    const { ttsProvider, ttsBaseUrl, ttsModel, ttsVoice, ttsFormat, ttsApiKey, ttsVbeeAppId, agentId } =
      parsed.data;
    const provider = ttsProvider ?? "openai-compatible";

    const agentDaLuu = agentId ? await getAgent(agentId) : undefined;
    const keyDaLuu = agentDaLuu?.ttsApiKey;
    const apiKey = ttsApiKey && ttsApiKey !== "" ? ttsApiKey : (keyDaLuu ?? "");
    if (!apiKey) {
      return c.json({ ok: false, error: "Cần API key TTS để test (để trống thì phải đã lưu trước)." }, 400);
    }
    if (provider === "elevenlabs" && !ttsVoice) {
      return c.json({ ok: false, error: "ElevenLabs cần voice_id (ô Giọng) để test." }, 400);
    }
    if (provider === "openai-compatible" && (!ttsBaseUrl || !ttsModel)) {
      return c.json({ ok: false, error: "Cần đủ Base URL + Model để test." }, 400);
    }
    const appId = ttsVbeeAppId && ttsVbeeAppId !== "" ? ttsVbeeAppId : (agentDaLuu?.ttsVbeeAppId ?? "");
    if (provider === "vbee" && (!ttsVoice || !appId)) {
      return c.json({ ok: false, error: "Vbee cần voiceCode (ô Giọng) + App-Id để test." }, 400);
    }
    if (provider === "google-ai-studio" && !ttsModel) {
      return c.json({ ok: false, error: "Google AI Studio cần Model để test." }, 400);
    }

    try {
      const { generateSpeech } = await import("../../voice/tts-client.js");
      const { meterDashboardTest } = await import("./dashboard-test-usage.js"); // [2026-10-13 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B36 (G8) — nút thử tiêu tiền thật ⇒ ghi sổ tenant 0, purpose dashboard_test
      const voice = await meterDashboardTest("tts", { provider, model: ttsModel ?? "", unit: "char", units: 30 }, () => generateSpeech("Xin chào, đây là giọng nói thử.", {
        provider,
        baseUrl: ttsBaseUrl ?? "",
        model: ttsModel ?? "",
        voice: ttsVoice ?? "",
        format: ttsFormat ?? "mp3",
        apiKey,
        appId,
      }));
      return c.json({ ok: true, kb: Math.round(voice.data.length / 1024), ext: voice.ext });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 502);
    }
  })

  // Test STT RIÊNG của agent - phiên âm THẬT 1 đoạn ghi âm từ micro trình
  // duyệt (chưa cần lưu cấu hình). Khác mọi route /test-* khác: nhận
  // multipart/form-data (file audio) chứ không phải JSON, vì cần audio THẬT
  // để có ý nghĩa - không tự bịa được như câu mẫu cố định của /test-tts.
  .post("/test-stt", async (c) => {
    const body = await c.req.parseBody().catch(() => null);
    if (!body) return c.json({ ok: false, error: "Không đọc được dữ liệu gửi lên" }, 400);

    const audio = body.audio;
    if (!(audio instanceof File) || audio.size === 0) {
      return c.json({ ok: false, error: "Thiếu file audio để test" }, 400);
    }
    if (audio.size > MAX_TEST_STT_AUDIO_BYTES) {
      return c.json({ ok: false, error: "File audio test quá lớn (giới hạn 10MB)" }, 400);
    }

    const layChuoi = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const agentId = layChuoi(body.agentId) || undefined;
    const agentDaLuu = agentId ? await getAgent(agentId) : undefined;

    const baseUrl = layChuoi(body.sttBaseUrl) || agentDaLuu?.sttBaseUrl || "";
    const model = layChuoi(body.sttModel) || agentDaLuu?.sttModel || "";
    const apiKey = layChuoi(body.sttApiKey) || agentDaLuu?.sttApiKey || "";
    if (!baseUrl || !model || !apiKey) {
      return c.json({ ok: false, error: "Cần đủ Base URL + Model + API key để test STT." }, 400);
    }

    try {
      const { transcribeAudio } = await import("../../voice/stt-client.js");
      const buffer = Buffer.from(await audio.arrayBuffer());
      const { meterDashboardTest } = await import("./dashboard-test-usage.js"); // [2026-10-13 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B36 (G8) — nút thử tiêu tiền thật ⇒ ghi sổ tenant 0, purpose dashboard_test
      const text = await meterDashboardTest("stt", { provider: "stt", model, unit: "second", units: 1 }, () => transcribeAudio(buffer, audio.name || "test-stt.webm", { baseUrl, model, apiKey }));
      return c.json({ ok: true, text });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 502);
    }
  })

  // Test tạo nhạc RIÊNG của agent - tạo thử 1 bài hát bằng đúng cấu hình đang
  // gõ (chưa cần lưu). TỐN TIỀN THẬT (~$0,08) và mất 40-60 giây - dashboard
  // phải cảnh báo trước khi gọi. Không gửi lên Zalo, chỉ báo nhận về bao nhiêu KB.
  .post("/test-music", async (c) => {
    const parsed = testMusicSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ ok: false, error: "Dữ liệu không hợp lệ" }, 400);
    const { musicProvider, musicModel, musicVoice, musicFormat, musicApiKey, agentId } = parsed.data;
    const provider = musicProvider ?? "openrouter";

    const agentDaLuu = agentId ? await getAgent(agentId) : undefined;
    // google-ai-studio DÙNG CHUNG bộ key với TTS (không có field key riêng) -
    // openrouter vẫn dùng key riêng của mục Tạo nhạc.
    const keyDaLuu = provider === "google-ai-studio" ? agentDaLuu?.ttsApiKey : agentDaLuu?.musicApiKey;
    const apiKey = musicApiKey && musicApiKey !== "" ? musicApiKey : (keyDaLuu ?? "");
    if (!apiKey) {
      return c.json(
        {
          ok: false,
          error:
            provider === "google-ai-studio"
              ? "Cần API key Google AI Studio để test (dùng chung với mục Giọng nói/TTS - để trống thì phải mục đó đã lưu key trước)."
              : "Cần API key OpenRouter để test (để trống thì phải đã lưu trước).",
        },
        400,
      );
    }
    const model = musicModel && musicModel !== "" ? musicModel : (agentDaLuu?.musicModel ?? "");
    if (provider === "openrouter" && !model) {
      return c.json({ ok: false, error: "Cần nhập Model (vd google/lyria-3-pro-preview) để test." }, 400);
    }

    try {
      const { generateMusic } = await import("../../music/music-generation-client.js");
      const { meterDashboardTest } = await import("./dashboard-test-usage.js"); // [2026-10-13 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B36 (G8) — nút thử tiêu tiền thật ⇒ ghi sổ tenant 0, purpose dashboard_test
      const music = await meterDashboardTest("music", { provider, model, unit: "track", units: 1 }, () => generateMusic("một đoạn nhạc lo-fi thư giãn ngắn", {
        provider,
        model,
        voice: musicVoice ?? "",
        format: musicFormat ?? "wav",
        apiKey,
      }));
      return c.json({ ok: true, kb: Math.round(music.data.length / 1024), ext: music.ext });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 502);
    }
  })

  // Test tạo video RIÊNG của agent - tạo THẬT 1 video ngắn bằng đúng cấu hình
  // đang gõ (chưa cần lưu). TỐN TIỀN THẬT và có thể mất vài phút - dashboard
  // phải cảnh báo trước khi gọi. Không gửi lên Zalo, chỉ báo nhận về bao nhiêu KB.
  .post("/test-video", async (c) => {
    const parsed = testVideoSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ ok: false, error: "Dữ liệu không hợp lệ" }, 400);
    const { videoModel, videoApiKey, agentId } = parsed.data;

    const agentDaLuu = agentId ? await getAgent(agentId) : undefined;
    const keyDaLuu = agentDaLuu?.videoApiKey;
    const apiKey = videoApiKey && videoApiKey !== "" ? videoApiKey : (keyDaLuu ?? "");
    if (!apiKey) {
      return c.json({ ok: false, error: "Cần API key OpenRouter để test (để trống thì phải đã lưu trước)." }, 400);
    }
    const model = videoModel && videoModel !== "" ? videoModel : (agentDaLuu?.videoModel ?? "");
    if (!model) {
      return c.json({ ok: false, error: "Cần nhập Model (vd bytedance/seedance-2.0-mini) để test." }, 400);
    }

    try {
      const { generateVideo } = await import("../../video/video-generation-client.js");
      const { meterDashboardTest } = await import("./dashboard-test-usage.js"); // [2026-10-13 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B36 (G8) — nút thử tiêu tiền thật ⇒ ghi sổ tenant 0, purpose dashboard_test
      const video = await meterDashboardTest("video", { provider: "openrouter", model, unit: "run", units: 1 }, () => generateVideo(
        { prompt: "một đoạn video ngắn quay cảnh biển lúc hoàng hôn", duration: 4 },
        { model, apiKey },
      ));
      return c.json({ ok: true, kb: Math.round(video.data.length / 1024), ext: video.ext });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 502);
    }
  })

  .patch("/:id", async (c) => {
    const parsed = patchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);

    // Ràng buộc chéo GIỐNG trang Cấu hình. Trang đó từ chối lưu khi
    // `LLM_CONTEXT_WINDOW * 0.3 <= LLM_MAX_OUTPUT_TOKENS`, nhưng ô
    // `contextWindow` của agent đi đường này và trước đó không có kiểm nào -
    // tức là đường tài liệu KHUYÊN dùng ("agent chạy model khác đặt riêng được
    // ở trang Agents") lại là đường lách được luật.
    //
    // Ví dụ lọt qua trước đây: contextWindow 4.000 với LLM_MAX_OUTPUT_TOKENS
    // mặc định 16.384 -> ngân sách ngữ cảnh còn 2.800 token trong khi model
    // được phép viết ra 16.384, tức phần chừa đã bị output ăn sạch.
    const loiCheo = kiemTranContextCuaAgent(parsed.data.contextWindow);
    if (loiCheo) return c.json({ error: loiCheo }, 400);

    const agent = await updateAgent(c.req.param("id"), parsed.data);
    if (!agent) return c.json({ error: "Agent không tồn tại" }, 404);
    return c.json({ agent: xuatAgent(agent) });
  })

  .delete("/:id", async (c) => {
    const result = await deleteAgent(c.req.param("id"));
    if (!result.ok) return c.json({ error: result.reason }, 409);
    log.info({ agentId: c.req.param("id") }, "Xóa agent từ dashboard");
    return c.json({ ok: true });
  });

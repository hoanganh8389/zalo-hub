import { createLogger } from "../shared/logger.js";

const log = createLogger("tts-client");

/**
 * TTS (text-to-speech) RIÊNG từng agent, 4 nhà cung cấp hình dạng KHÁC HẲN
 * nhau - không có nhánh nào dùng chung code với nhánh kia:
 *
 * - "openai-compatible": `POST {baseUrl}/v1/audio/speech`, header
 *   `Authorization: Bearer`, body `{model, input, voice?, response_format}`.
 *   Dùng cho router/proxy nói giao thức OpenAI (vd Edge TTS qua 9router).
 * - "elevenlabs": `POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}`,
 *   header `xi-api-key`, body `{text, model_id}`, định dạng qua QUERY PARAM
 *   `output_format` (không phải field trong body). Xác nhận từ tài liệu API
 *   chính thức ElevenLabs (elevenlabs.io/docs/api-reference/text-to-speech/convert)
 *   - không đoán, vì 2 hãng lệch nhau ở mọi chỗ: tên field (`input` vs `text`),
 *   header xác thực, và vị trí `voice`/`format`.
 * - "vbee": `POST https://api.vbee.vn/v1/tts`, header `Authorization: Bearer`
 *   + `App-Id`, body `{text, voiceCode, mode:"async", outputFormat, ...}`.
 *   BẤT ĐỒNG BỘ - trả ngay `{requestId, status:"PROCESSING"}`, phải POLL
 *   `GET /v1/tts/requests/{requestId}` tới khi `status:"COMPLETED"` rồi tải
 *   file ở field `audioLink`. Xác nhận từ Postman docs thật của Vbee (người
 *   dùng gửi trực tiếp), không đoán field nào.
 * - "google-ai-studio" (Gemini TTS): `POST https://generativelanguage.googleapis.com/v1beta/interactions`,
 *   header `x-goog-api-key`, body `{model, input, response_modalities:["audio"],
 *   generation_config:{speech_config:[{voice}]}}`. Đi qua "Interactions API" MỚI
 *   của Gemini (KHÔNG phải `models.generateContent` cũ) - xác nhận field/kiểu
 *   dữ liệu bằng cách đọc THẲNG source code SDK chính thức
 *   (github.com/googleapis/python-genai, thư mục `google/genai/_gaos/types/interactions/`)
 *   vì trang docs narrative (`ai.google.dev/gemini-api/docs/speech-generation`)
 *   và trang API reference (`ai.google.dev/api/interactions-api`) cho 2 ví dụ
 *   JSON body KHÁC NHAU ở cách lồng `speech_config` - grep source xác nhận cả
 *   2 dạng đều hợp lệ (field chấp nhận `SpeakerConfig | List[SpeechConfig]`),
 *   nên dùng dạng mảng đơn giản hơn `[{voice}]`. Audio trả về base64 ở
 *   `steps[].content[]` (item có `type:"audio"`) VÀ/HOẶC tiện ích `output_audio`
 *   ở gốc response - đọc CẢ HAI vị trí vì không chắc server thật sự trả field
 *   nào (SDK Python có thể tự tính `output_audio` phía client, không đảm bảo
 *   nằm trên JSON thô). `mime_type` trả về CÓ THỂ là PCM thô (`audio/l16`,
 *   24kHz/mono/16-bit theo docs) - phải tự bọc WAV header thủ công (44 byte
 *   RIFF chuẩn) vì Zalo không phát được PCM trần không có container.
 *
 * **Multi-speaker (chỉ google-ai-studio, 2026-09-15)**: `speech_config` vẫn là
 * ĐÚNG mảng đó, chỉ thêm field `speaker` vào mỗi phần tử -
 * `[{speaker:"Joe",voice:"Kore"},{speaker:"Jane",voice:"Puck"}]` - xác nhận
 * đúng field `speaker` (không phải `name`) qua doc chính thức
 * (`ai.google.dev/gemini-api/docs/speech-generation`, ví dụ REST). Tên trong
 * `speaker` PHẢI khớp CHÍNH XÁC với nhãn tên dùng trong chính văn bản `input`
 * (vd input `"Joe: ... Jane: ..."` thì speaker phải là `"Joe"`/`"Jane"`) -
 * đây là quy ước của chính Gemini, không phải điều kiện code tự đặt ra. Tối đa
 * 2 speaker theo docs. Danh sách 30 giọng dựng sẵn + tính từ mô tả (Bright,
 * Upbeat, Firm...) lấy nguyên văn từ doc - KHÔNG có nhãn giới tính chính thức
 * nào, nên KHÔNG tự bịa bảng giới tính; để model tự suy đoán giới tính hợp lý
 * từ chính tên gọi (đa số là tên thần thoại/tên sao) khi người dùng xin
 * "giọng nam"/"giọng nữ", đúng tinh thần "để model tự quyết định" đã áp dụng
 * cho nhiều lượt hỏi-lại khác trong persona.
 *
 * **Nhiều key TTS xoay vòng (2026-09-16)**: ô "API key TTS" trên dashboard giờ
 * nhận NHIỀU key, mỗi dòng một key - giải quyết ca thật: key free tier (Google
 * AI Studio) hết hạn mức giữa lúc dùng. `generateSpeech()` thử LẦN LƯỢT từng
 * key, chỉ chuyển sang key kế tiếp khi lỗi mang mã HTTP 401/403/429 (dấu hiệu
 * "đúng KEY NÀY đang hỏng" - sai key, bị chặn, hết hạn mức); lỗi khác (400 nội
 * dung sai, mạng đứt) xảy ra GIỐNG HỆT với mọi key nên ném ngay, không xoay
 * vòng vô ích. Áp dụng đều cho cả 4 provider (không riêng Google) vì đặt ở
 * đúng MỘT điểm vào chung (`generateSpeech`), không cần sửa từng hàm
 * `generate*` riêng - các hàm đó chỉ cần NÉM lỗi có gắn `httpStatus` qua
 * `loiHttp()` là đủ.
 *
 * `fetchImpl` tiêm được để test không chạm mạng.
 */

/**
 * 30 giọng dựng sẵn của Gemini TTS - nguyên văn từ
 * `ai.google.dev/gemini-api/docs/speech-generation`, không đoán. Export để
 * `create-voice-tool.ts` dựng schema Zod cùng một nguồn, không chép lại danh
 * sách lần thứ hai.
 */
export const GOOGLE_TTS_VOICES = [
  "Zephyr",
  "Puck",
  "Charon",
  "Kore",
  "Fenrir",
  "Leda",
  "Orus",
  "Aoede",
  "Callirrhoe",
  "Autonoe",
  "Enceladus",
  "Iapetus",
  "Umbriel",
  "Algieba",
  "Despina",
  "Erinome",
  "Algenib",
  "Rasalgethi",
  "Laomedeia",
  "Achernar",
  "Alnilam",
  "Schedar",
  "Gacrux",
  "Pulcherrima",
  "Achird",
  "Zubenelgenubi",
  "Vindemiatrix",
  "Sadachbia",
  "Sadaltager",
  "Sulafat",
] as const;

/** Tối đa 2 người nói theo docs chính thức Gemini TTS - `speaker` phải khớp tên dùng trong `text` */
export type TtsSpeaker = { speaker: string; voice: string };

/** Cấu hình TTS riêng của agent (đọc từ AgentProfile) */
export type TtsConfig = {
  /** "openai-compatible" | "elevenlabs" | "vbee" | "google-ai-studio" */
  provider: string;
  /** Chỉ dùng cho openai-compatible - các hãng khác cố định domain riêng */
  baseUrl: string;
  /** openai-compatible: tên model. elevenlabs: model_id. vbee: không dùng.
   *  google-ai-studio: tên model TTS (vd gemini-2.5-flash-preview-tts), BẮT BUỘC */
  model: string;
  /** openai-compatible: tên giọng (rỗng = nằm trong model). elevenlabs: voice_id,
   *  BẮT BUỘC. vbee: voiceCode, BẮT BUỘC (vd hn_female_ngochuyen_full_48k-fhg).
   *  google-ai-studio: 1 trong 30 tên giọng dựng sẵn (vd Kore, Puck, Charon...),
   *  rỗng = mặc định "Kore" */
  voice: string;
  format: string;
  /** vbee: access_token (header Authorization: Bearer). google-ai-studio: API key (header x-goog-api-key) */
  apiKey: string;
  /** Chỉ dùng cho vbee - header "App-Id" bắt buộc đi kèm access_token */
  appId: string;
};

export type GeneratedVoice = {
  data: Buffer;
  /** Đuôi file (không có dấu chấm), lấy từ format đã xin */
  ext: string;
};

const TIMEOUT_MS = 60_000;

export function isTtsConfigured(
  cfg: Pick<TtsConfig, "provider" | "baseUrl" | "model" | "voice" | "apiKey" | "appId">,
): boolean {
  if (!cfg.apiKey) return false;
  if (cfg.provider === "elevenlabs") return Boolean(cfg.voice); // voice_id bắt buộc, model_id có default
  if (cfg.provider === "vbee") return Boolean(cfg.voice && cfg.appId); // voiceCode + App-Id bắt buộc
  if (cfg.provider === "google-ai-studio") return Boolean(cfg.model); // voice có default "Kore", model bắt buộc
  return Boolean(cfg.baseUrl && cfg.model); // openai-compatible
}

/**
 * Lấy câu lỗi từ body - router trả 2 dạng (đo thật ở image client):
 *   400 -> {"error":{"message":"..."}}   error là OBJECT
 *   401 -> {"error":"..."}               error là CHUỖI
 */
async function readErrorMessage(response: Response): Promise<string> {
  const raw = await response.text().catch(() => "");
  try {
    const parsed = JSON.parse(raw) as { error?: unknown; detail?: unknown };
    const err = parsed.error ?? parsed.detail;
    if (typeof err === "string" && err) return err;
    if (err && typeof err === "object") {
      const message = (err as { message?: unknown }).message;
      if (typeof message === "string" && message) return message;
    }
  } catch {
    // Không phải JSON (HTML proxy, body rỗng) - dùng mã HTTP
  }
  return `HTTP ${response.status}${raw ? `: ${raw.slice(0, 200)}` : ""}`;
}

/**
 * Gắn mã HTTP vào Error - CHỈ chỗ này tạo lỗi từ response HTTP thật, để
 * `dangChoXoayKeyKhac()` phân biệt được "key này đang không dùng được"
 * (401/403/429) với lỗi khác (400 nội dung sai, mọi key đều hỏng y hệt).
 */
function loiHttp(message: string, httpStatus: number): Error {
  return Object.assign(new Error(message), { httpStatus });
}

async function timeoutHoa<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "AbortError" || name === "TimeoutError") {
      throw new Error(`Tạo voice quá lâu (hơn ${Math.round(TIMEOUT_MS / 1000)} giây) nên đã dừng`);
    }
    throw err;
  }
}

/** mp3 | aac | opus | wav - đuôi file gửi lên Zalo theo đúng cái này */
const OPENAI_FORMAT_HOP_LE = new Set(["mp3", "aac", "opus", "wav", "flac"]);

async function generateOpenAiCompatible(text: string, cfg: TtsConfig, fetchImpl: typeof fetch): Promise<GeneratedVoice> {
  if (!cfg.baseUrl || !cfg.model) {
    throw new Error("Tool tạo voice chưa cấu hình đủ base URL + model + API key");
  }
  const format = OPENAI_FORMAT_HOP_LE.has(cfg.format) ? cfg.format : "mp3";
  const url = `${cfg.baseUrl.replace(/\/+$/, "")}/v1/audio/speech`;

  // CHỈ gửi `voice` khi có giá trị. Có provider (OpenAI) BẮT voice tách riêng,
  // nhưng có provider (Edge TTS trên 9router) NHÉT giọng vào model
  // (`edge-tts/vi-VN-NamMinhNeural`) và không dùng field voice - gửi thừa
  // `voice:"alloy"` cho loại đó dễ nhận lỗi "giọng không tồn tại".
  const body: Record<string, unknown> = { model: cfg.model, input: text, response_format: format };
  if (cfg.voice) body.voice = cfg.voice;

  return timeoutHoa(async () => {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw loiHttp(await readErrorMessage(response), response.status);

    // Một số endpoint trả JSON base64 thay vì binary thô - đọc thử cả hai
    const contentType = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (contentType === "application/json") {
      const parsed = (await response.json().catch(() => null)) as { audio?: string; data?: string } | null;
      const b64 = parsed?.audio ?? parsed?.data;
      if (!b64) throw new Error("Provider trả JSON nhưng thiếu trường audio base64");
      return { data: Buffer.from(b64, "base64"), ext: format };
    }
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length === 0) throw new Error("Provider trả audio rỗng");
    return { data, ext: format };
  });
}

const ELEVENLABS_ENDPOINT = "https://api.elevenlabs.io";
const ELEVENLABS_DEFAULT_MODEL = "eleven_multilingual_v2";
/** output_format hợp lệ theo tài liệu ElevenLabs; giá trị lạ rơi về mp3 mặc định */
const ELEVENLABS_FORMAT_HOP_LE = new Set(["mp3_44100_128", "opus_48000_64", "wav_48000", "pcm_16000"]);

async function generateElevenLabs(text: string, cfg: TtsConfig, fetchImpl: typeof fetch): Promise<GeneratedVoice> {
  if (!cfg.voice) {
    // voice_id KHÔNG có giá trị mặc định hợp lý - phải copy từ Voice Library
    // của chính tài khoản ElevenLabs, không hardcode được (khác actor Apify)
    throw new Error("Tool tạo voice chưa cấu hình voice_id (ElevenLabs) + API key");
  }
  const outputFormat = ELEVENLABS_FORMAT_HOP_LE.has(cfg.format) ? cfg.format : "mp3_44100_128";
  const ext = outputFormat.split("_")[0]!; // "mp3_44100_128" -> "mp3"
  const url = `${ELEVENLABS_ENDPOINT}/v1/text-to-speech/${encodeURIComponent(cfg.voice)}?output_format=${encodeURIComponent(outputFormat)}`;

  return timeoutHoa(async () => {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "xi-api-key": cfg.apiKey },
      body: JSON.stringify({ text, model_id: cfg.model || ELEVENLABS_DEFAULT_MODEL }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw loiHttp(await readErrorMessage(response), response.status);
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length === 0) throw new Error("Provider trả audio rỗng");
    return { data, ext };
  });
}

const VBEE_ENDPOINT = "https://api.vbee.vn";
/** mp3 | wav - theo đúng bảng "outputFormat" trong tài liệu Vbee (KHÔNG hỗ trợ pcm) */
const VBEE_FORMAT_HOP_LE = new Set(["mp3", "wav"]);
const VBEE_POLL_INTERVAL_MS = 1500;
/** Audio dài (gần trần 3000 ký tự của tool) có thể tổng hợp lâu hơn 1 lần gọi HTTP thường */
const VBEE_POLL_TIMEOUT_MS = 90_000;
/**
 * `webhookUrl` là field BẮT BUỘC của Vbee (POST /v1/tts từ chối nếu thiếu -
 * đã đo lỗi thật: "webhookUrl must be defined at path webhookUrl") nhưng bot
 * chạy trên máy cá nhân, không có URL công khai để nhận callback. Giải pháp:
 * điền một URL hợp lệ về CÚ PHÁP nhưng KHÔNG BAO GIỜ gọi tới (không public),
 * rồi tự POLL `GET /v1/tts/requests/{id}` để lấy kết quả thay vì chờ webhook.
 * Vbee gọi callback thất bại (do domain không tồn tại) không ảnh hưởng gì vì
 * bot không phụ thuộc vào nó.
 */
const VBEE_WEBHOOK_KHONG_DUNG = "https://zalo-agent.invalid/vbee-webhook-khong-su-dung";

function cho(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type VbeeCreateResponse = { requestId?: string; status?: string };
type VbeeRequestResponse = {
  requestId?: string;
  status?: string;
  audioLink?: string;
  error_code?: string;
  error_message?: string;
};

async function generateVbee(text: string, cfg: TtsConfig, fetchImpl: typeof fetch): Promise<GeneratedVoice> {
  if (!cfg.voice || !cfg.appId) {
    throw new Error("Tool tạo voice chưa cấu hình voiceCode hoặc App-Id (Vbee)");
  }
  const format = VBEE_FORMAT_HOP_LE.has(cfg.format) ? cfg.format : "mp3";
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${cfg.apiKey}`,
    "App-Id": cfg.appId,
  };

  return timeoutHoa(async () => {
    const createRes = await fetchImpl(`${VBEE_ENDPOINT}/v1/tts`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        text,
        voiceCode: cfg.voice,
        mode: "async",
        outputFormat: format,
        webhookUrl: VBEE_WEBHOOK_KHONG_DUNG,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!createRes.ok) throw loiHttp(await readErrorMessage(createRes), createRes.status);
    const created = (await createRes.json().catch(() => null)) as VbeeCreateResponse | null;
    const requestId = created?.requestId;
    if (!requestId) throw new Error("Vbee không trả requestId cho yêu cầu tạo voice");

    const denHan = Date.now() + VBEE_POLL_TIMEOUT_MS;
    for (;;) {
      await cho(VBEE_POLL_INTERVAL_MS);
      const pollRes = await fetchImpl(`${VBEE_ENDPOINT}/v1/tts/requests/${encodeURIComponent(requestId)}`, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!pollRes.ok) throw loiHttp(await readErrorMessage(pollRes), pollRes.status);
      const polled = (await pollRes.json().catch(() => null)) as VbeeRequestResponse | null;
      if (polled?.status === "COMPLETED") {
        if (!polled.audioLink) throw new Error("Vbee báo COMPLETED nhưng thiếu audioLink");
        const audioRes = await fetchImpl(polled.audioLink, { signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!audioRes.ok) throw new Error(`Tải file audio Vbee thất bại (HTTP ${audioRes.status})`);
        const data = Buffer.from(await audioRes.arrayBuffer());
        if (data.length === 0) throw new Error("File audio Vbee tải về rỗng");
        return { data, ext: format };
      }
      if (polled?.status && polled.status !== "PROCESSING") {
        throw new Error(polled.error_message ?? `Vbee báo trạng thái ${polled.status}`);
      }
      if (Date.now() > denHan) {
        throw new Error(`Vbee tổng hợp voice quá lâu (hơn ${Math.round(VBEE_POLL_TIMEOUT_MS / 1000)} giây)`);
      }
    }
  });
}

const GOOGLE_AI_STUDIO_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";
const GOOGLE_AI_STUDIO_DEFAULT_VOICE = "Kore";

/** mime_type -> đuôi file, cho các container Gemini có thể trả kèm audio thật (không phải PCM trần) */
const GOOGLE_MIME_TO_EXT: Record<string, string> = {
  "audio/wav": "wav",
  "audio/mp3": "mp3",
  "audio/mpeg": "mp3",
  "audio/aac": "aac",
  "audio/m4a": "m4a",
  "audio/flac": "flac",
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "audio/aiff": "aiff",
  "audio/webm": "webm",
};

/**
 * Tách `mime_type` thật Gemini trả về - đo thật qua nút "Test giọng":
 * `"audio/l16; rate=24000; channels=1"`, KHÔNG PHẢI chuỗi trần `"audio/l16"`
 * như suy đoán ban đầu từ docs (kiểu Content-Type chuẩn RFC 2586, tham số
 * rate/channels nhúng NGAY TRONG chuỗi mime, không phải field JSON riêng như
 * `sample_rate`/`channels` ở cấp AudioContent - 2 field đó coi như KHÔNG có
 * giá trị thật với Gemini, giữ lại trong type chỉ để phòng xa provider khác
 * hoặc bản API sau này trả đúng như docs mô tả).
 */
function phanTichMimeAudio(mimeType: string | undefined): { base: string; rate?: number; channels?: number } {
  if (!mimeType) return { base: "" };
  const [base = "", ...params] = mimeType.split(";").map((s) => s.trim());
  const ket: { base: string; rate?: number; channels?: number } = { base: base.toLowerCase() };
  for (const p of params) {
    const [k, v] = p.split("=").map((s) => s.trim());
    if (k === "rate" && v) ket.rate = Number(v);
    if (k === "channels" && v) ket.channels = Number(v);
  }
  return ket;
}

/**
 * Bọc PCM 16-bit thô thành WAV chuẩn (header RIFF 44 byte) - Zalo không phát
 * được file PCM trần không có container. Gemini TTS trả PCM ở `audio/l16`,
 * 24kHz/mono/16-bit theo tài liệu chính thức.
 */
function pcmSangWav(pcm: Buffer, sampleRate: number, channels: number): Buffer {
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * blockAlign, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bytesPerSample * 8, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

type GoogleAudioContent = {
  type?: string;
  data?: string;
  mime_type?: string;
  sample_rate?: number;
  channels?: number;
};
type GoogleStep = { type?: string; content?: GoogleAudioContent[] };
type GoogleInteractionResponse = {
  status?: string;
  output_audio?: GoogleAudioContent;
  steps?: GoogleStep[];
  errors?: { message?: string }[];
};

/** Tìm content item đầu tiên có `type:"audio"` trong toàn bộ `steps[].content[]` */
function timAudioContentTrongSteps(steps: GoogleStep[] | undefined): GoogleAudioContent | undefined {
  for (const step of steps ?? []) {
    const item = step.content?.find((c) => c.type === "audio" && c.data);
    if (item) return item;
  }
  return undefined;
}

async function generateGoogleAiStudio(
  text: string,
  cfg: TtsConfig,
  fetchImpl: typeof fetch,
  speakers?: TtsSpeaker[],
): Promise<GeneratedVoice> {
  if (!cfg.model) {
    throw new Error("Tool tạo voice chưa cấu hình Model (Google AI Studio)");
  }

  // Multi-speaker: mỗi phần tử thêm field `speaker` khớp tên dùng trong `text`.
  // Không có speakers thì về đúng hành vi cũ - 1 giọng duy nhất.
  const speechConfig =
    speakers && speakers.length > 0
      ? speakers.map((s) => ({ speaker: s.speaker, voice: s.voice }))
      : [{ voice: cfg.voice || GOOGLE_AI_STUDIO_DEFAULT_VOICE }];

  return timeoutHoa(async () => {
    const response = await fetchImpl(GOOGLE_AI_STUDIO_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": cfg.apiKey },
      body: JSON.stringify({
        model: cfg.model,
        input: text,
        response_modalities: ["audio"],
        generation_config: { speech_config: speechConfig },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw loiHttp(await readErrorMessage(response), response.status);

    const body = (await response.json().catch(() => null)) as GoogleInteractionResponse | null;
    if (!body) throw new Error("Google AI Studio trả về phản hồi không đọc được");
    if (body.status && body.status !== "completed") {
      const chiTiet = body.errors?.[0]?.message;
      throw new Error(`Google AI Studio báo trạng thái "${body.status}"${chiTiet ? `: ${chiTiet}` : ""}`);
    }

    // Đọc CẢ HAI vị trí có thể chứa audio - xem comment đầu file lý do không chắc server trả field nào
    const audio =
      body.output_audio && body.output_audio.data ? body.output_audio : timAudioContentTrongSteps(body.steps);
    if (!audio?.data) throw new Error("Google AI Studio không trả về audio trong phản hồi");

    const raw = Buffer.from(audio.data, "base64");
    if (raw.length === 0) throw new Error("Provider trả audio rỗng");

    const { base, rate, channels } = phanTichMimeAudio(audio.mime_type);
    const ext = base ? GOOGLE_MIME_TO_EXT[base] : undefined;
    if (ext) return { data: raw, ext };

    if (!base || base === "audio/l16") {
      // PCM trần - bọc WAV. Ưu tiên rate/channels đọc từ chuỗi mime (giá trị
      // thật đo được), sau đó tới field JSON rời, cuối cùng mới về mặc định
      // 24kHz/mono theo docs nếu cả hai đều thiếu.
      return {
        data: pcmSangWav(raw, rate || audio.sample_rate || 24000, channels || audio.channels || 1),
        ext: "wav",
      };
    }
    throw new Error(`Google AI Studio trả audio ở định dạng không hỗ trợ (${audio.mime_type})`);
  });
}

/**
 * Ô "API key TTS" trên dashboard nhận NHIỀU key, mỗi dòng một key - giải quyết
 * ca thật: key free tier (Google AI Studio) hết hạn mức giữa chừng, bot phải
 * tự chuyển key kế tiếp thay vì đứng im. Dòng trắng/toàn khoảng trắng bị bỏ.
 */
function tachDanhSachKey(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((k) => k.trim())
    .filter(Boolean);
}

/**
 * 401 (key sai/bị thu hồi), 403 (bị chặn/tính năng không cho phép), 429 (hết
 * hạn mức) - cả ba đều là dấu hiệu "ĐÚNG KEY NÀY đang không dùng được", đáng
 * thử key kế tiếp. Lỗi khác (400 nội dung sai, mạng đứt, timeout...) xảy ra
 * GIỐNG HỆT với mọi key nên xoay vòng chỉ tổ chờ thêm vô ích - ném luôn.
 */
function dangChoXoayKeyKhac(err: unknown): boolean {
  const status = (err as { httpStatus?: unknown } | null)?.httpStatus;
  return status === 401 || status === 403 || status === 429;
}

async function goiProviderTuongUng(
  text: string,
  cfg: TtsConfig,
  fetchImpl: typeof fetch,
  speakers: TtsSpeaker[] | undefined,
): Promise<GeneratedVoice> {
  if (cfg.provider === "elevenlabs") return generateElevenLabs(text, cfg, fetchImpl);
  if (cfg.provider === "vbee") return generateVbee(text, cfg, fetchImpl);
  if (cfg.provider === "google-ai-studio") return generateGoogleAiStudio(text, cfg, fetchImpl, speakers);
  return generateOpenAiCompatible(text, cfg, fetchImpl);
}

export async function generateSpeech(
  text: string,
  cfg: TtsConfig,
  fetchImpl: typeof fetch = fetch,
  /** Multi-speaker - CHỈ có tác dụng khi `cfg.provider === "google-ai-studio"` */
  speakers?: TtsSpeaker[],
): Promise<GeneratedVoice> {
  if (!isTtsConfigured(cfg)) {
    throw new Error(
      cfg.provider === "elevenlabs"
        ? "Tool tạo voice chưa cấu hình voice_id + API key ElevenLabs"
        : cfg.provider === "vbee"
          ? "Tool tạo voice chưa cấu hình voiceCode + App-Id + API key Vbee"
          : cfg.provider === "google-ai-studio"
            ? "Tool tạo voice chưa cấu hình Model + API key Google AI Studio"
            : "Tool tạo voice chưa cấu hình đủ base URL + model + API key",
    );
  }

  // Bình thường chỉ 1 key - vòng lặp chạy đúng 1 lần, không đổi hành vi cũ.
  const danhSachKey = tachDanhSachKey(cfg.apiKey);
  const keys = danhSachKey.length > 0 ? danhSachKey : [cfg.apiKey];

  let loiCuoi: unknown;
  for (let i = 0; i < keys.length; i++) {
    try {
      return await goiProviderTuongUng(text, { ...cfg, apiKey: keys[i]! }, fetchImpl, speakers);
    } catch (err) {
      loiCuoi = err;
      const conKeyKhac = i < keys.length - 1;
      if (conKeyKhac && dangChoXoayKeyKhac(err)) {
        log.warn(
          { provider: cfg.provider, keyThu: i + 1, tongKey: keys.length, err },
          "Key TTS bị từ chối/hết hạn mức - thử key kế tiếp",
        );
        continue;
      }
      throw err;
    }
  }
  throw loiCuoi;
}

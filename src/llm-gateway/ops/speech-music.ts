/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-14 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-X3 — `POST /wp/llm/v1/audio/speech` (TTS) và `POST /wp/llm/v1/music` (nhạc): cell là nơi DUY NHẤT gọi nhà cung cấp (R-ONE-VERTICAL-CELL)
//
// Dùng ĐÚNG client của tool `create_voice` (voice/tts-client.ts) và `create_music` (music/music-generation-client.ts) + cấu hình "Dịch vụ nền tảng" đã cài ở cell
// (platform_tts_* / platform_music_*). Cả hai client trả BYTE trọn gói (không có tác vụ nền) nên cả hai route ĐỒNG BỘ, trả JSON `{success, audio_b64, mime_type, ext, …, x_bizcity}`
// (không trả byte thô: để mang được `x_bizcity` và đệm idempotency). Tính theo đơn vị: MỘT hàng sổ `tool` mỗi lần gọi thành công - `tts` unit `call` (nhà cung cấp không báo
// độ dài audio), `music` unit `track` (cùng đơn vị tool `create_music` của agent); lỗi nhà cung cấp ⇒ hàng `…-err` units 0. Cell KHÔNG định giá tool (đơn giá ở Hub).
import { getPlatformMusicSettings, getPlatformTtsSettings, isPlatformMusicConfigured, isPlatformTtsConfigured } from "../../config/runtime-platform-media-settings.js";
import { generateMusic, type GeneratedMusic, type MusicConfig } from "../../music/music-generation-client.js";
import { generateSpeech, type GeneratedVoice, type TtsConfig } from "../../voice/tts-client.js";
import { GatewayError, providerFetch, sanitizeProviderMessage, type CallCtx, type JsonResult } from "../gateway.js";
import { asObject, invalid, runOp, str, withSlot, type OpCtx } from "./shared.js";
import { ledgerTool, xTool } from "./tool-ledger.js";

export const TTS_MAX_TEXT_CHARS = 5000;
export const MUSIC_MAX_PROMPT_CHARS = 4000;

export const ttsReady = (): boolean => isPlatformTtsConfigured();
export const musicReady = (): boolean => isPlatformMusicConfigured();

const MIME_OF: Record<string, string> = { mp3: "audio/mpeg", wav: "audio/wav", flac: "audio/flac", opus: "audio/ogg", ogg: "audio/ogg", aac: "audio/aac", pcm: "audio/L16", m4a: "audio/mp4" };
const mimeOf = (ext: string): string => MIME_OF[ext.toLowerCase()] ?? "application/octet-stream";

// ── test seams (không chạm mạng) ───────────────────────────────────────────────────────────────────────────────────────────
type SpeechGen = (text: string, cfg: TtsConfig) => Promise<GeneratedVoice>;
type MusicGen = (prompt: string, cfg: MusicConfig) => Promise<GeneratedMusic>;
const defaultSpeech: SpeechGen = (t, c) => generateSpeech(t, c, providerFetch());
const defaultMusic: MusicGen = (p, c) => generateMusic(p, c, providerFetch());
let speechGen: SpeechGen = defaultSpeech;
let musicGen: MusicGen = defaultMusic;
export function setSpeechGeneratorForTest(g: SpeechGen | undefined): void {
  speechGen = g ?? defaultSpeech;
}
export function setMusicGeneratorForTest(g: MusicGen | undefined): void {
  musicGen = g ?? defaultMusic;
}

// ── TTS ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type SpeechInput = { text: string; voice: string; format: string; model: string };

/** Body: `{text (≤ 5000; `input` là bí danh kiểu OpenAI), voice?, format?, model?}` - `voice` / `format` / `model` đè LÊN cấu hình nền tảng của cell cho riêng lần gọi này */
export function validateSpeech(body: unknown): SpeechInput {
  const b = asObject(body);
  const text = typeof b.text === "string" ? b.text.trim() : typeof b.input === "string" ? b.input.trim() : "";
  if (!text) throw invalid("Thiếu text", "missing_text");
  if (text.length > TTS_MAX_TEXT_CHARS) throw invalid(`text tối đa ${TTS_MAX_TEXT_CHARS} ký tự`, "text_too_long");
  return { text, voice: str(b.voice, 191), format: str(b.format, 32).toLowerCase(), model: str(b.model, 191) };
}

export async function runSpeech(input: SpeechInput, ctx: CallCtx): Promise<JsonResult> {
  return runOp("tts", ctx, async (oc: OpCtx) => {
    const s = getPlatformTtsSettings();
    if (!isPlatformTtsConfigured(s)) throw new GatewayError(503, "tts_not_ready", "Cell chưa cấu hình dịch vụ giọng nói (TTS)");
    const cfg: TtsConfig = { ...s, provider: s.provider || "openai-compatible", voice: input.voice || s.voice, format: input.format || s.format, model: input.model || s.model };
    const t0 = Date.now();
    let out: GeneratedVoice;
    try {
      out = await withSlot(ctx.keyId, () => speechGen(input.text, cfg));
    } catch (err) {
      if (err instanceof GatewayError) throw err;
      await ledgerTool(oc, { tool: "tts", provider: cfg.provider, model: cfg.model, unit: "call", units: 0, ok: false, latencyMs: Date.now() - t0, errorCode: "tts_error" });
      throw new GatewayError(502, "provider_error", `tts: ${sanitizeProviderMessage(err instanceof Error ? err.message : String(err))}`);
    }
    const latency = Date.now() - t0;
    const seq = await ledgerTool(oc, { tool: "tts", provider: cfg.provider, model: cfg.model, unit: "call", units: 1, ok: true, latencyMs: latency });
    return {
      success: true,
      audio_b64: out.data.toString("base64"),
      mime_type: mimeOf(out.ext),
      ext: out.ext,
      bytes: out.data.length,
      provider: cfg.provider,
      model: cfg.model,
      chars: input.text.length,
      latency_ms: latency,
      x_bizcity: xTool(oc, seq, cfg.model, "tts", "call", 1),
    };
  });
}

// ── Nhạc ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type MusicInput = { prompt: string; format: string; model: string };

/** Body: `{prompt (≤ 4000), model?, format?}` */
export function validateMusic(body: unknown): MusicInput {
  const b = asObject(body);
  const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
  if (!prompt) throw invalid("Thiếu prompt", "missing_prompt");
  if (prompt.length > MUSIC_MAX_PROMPT_CHARS) throw invalid(`prompt tối đa ${MUSIC_MAX_PROMPT_CHARS} ký tự`, "prompt_too_long");
  return { prompt, format: str(b.format, 32).toLowerCase(), model: str(b.model, 191) };
}

export async function runMusic(input: MusicInput, ctx: CallCtx): Promise<JsonResult> {
  return runOp("music", ctx, async (oc: OpCtx) => {
    const s = getPlatformMusicSettings();
    if (!isPlatformMusicConfigured(s)) throw new GatewayError(503, "music_not_ready", "Cell chưa cấu hình dịch vụ tạo nhạc");
    const cfg: MusicConfig = { ...s, provider: s.provider || "openrouter", format: input.format || s.format, model: input.model || s.model };
    const t0 = Date.now();
    let out: GeneratedMusic;
    try {
      out = await withSlot(ctx.keyId, () => musicGen(input.prompt, cfg));
    } catch (err) {
      if (err instanceof GatewayError) throw err;
      await ledgerTool(oc, { tool: "music", provider: cfg.provider, model: cfg.model, unit: "track", units: 0, ok: false, latencyMs: Date.now() - t0, errorCode: "music_error" });
      throw new GatewayError(502, "provider_error", `music: ${sanitizeProviderMessage(err instanceof Error ? err.message : String(err))}`);
    }
    const latency = Date.now() - t0;
    const seq = await ledgerTool(oc, { tool: "music", provider: cfg.provider, model: cfg.model, unit: "track", units: 1, ok: true, latencyMs: latency });
    return {
      success: true,
      audio_b64: out.data.toString("base64"),
      mime_type: mimeOf(out.ext),
      ext: out.ext,
      bytes: out.data.length,
      provider: cfg.provider,
      model: cfg.model,
      latency_ms: latency,
      x_bizcity: xTool(oc, seq, cfg.model, "music", "track", 1),
    };
  });
}

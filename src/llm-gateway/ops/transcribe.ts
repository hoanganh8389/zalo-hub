/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B52 — `POST /wp/llm/v1/transcribe`: cell phiên âm audio / video (hình dạng = Hub `/tools/transcribe`)
//
// Đường chính (như Hub): lời gọi chat ĐA PHƯƠNG THỨC với model của mục đích `transcribe` - cell tự tải media (URL công khai, chặn SSRF, ≤ 18 MB, vượt ⇒ 422),
// gửi dạng `file` base64 nội tuyến; token ⇒ MỘT hàng sổ `llm` mỗi lần gọi nhà cung cấp (token bonus của cell). Đường phụ: chưa đặt model `transcribe` mà cell có
// STT nền tảng (platform_stt_*, endpoint /v1/audio/transcriptions) và kind = audio ⇒ dùng nó; KHÔNG có token ⇒ MỘT hàng sổ `tool` (`stt`, unit `second`,
// units = duration_sec client báo, 0 khi không báo). Hai đường loại trừ nhau trong một lời gọi: không bao giờ ghi cả hai.
import { getPlatformSttSettings, isPlatformSttConfigured } from "../../config/runtime-platform-media-settings.js";
import { downloadFromPublicUrl, type RemoteFile } from "../../shared/safe-remote-download.js";
import { transcribeAudio } from "../../voice/stt-client.js";
import { GatewayError, providerFetch, type CallCtx, type JsonResult } from "../gateway.js";
import { chatAttempts, asObject, chatOpReady, clampInt, invalid, messageText, MAX_MEDIA_BYTES, resolveTarget, runOp, str, usageOf, withSlot, xOf, type ChatOpSpec, type OpCtx } from "./shared.js";
import { ledgerTool, xTool } from "./tool-ledger.js";

export const TRANSCRIBE_SPEC: ChatOpSpec = { purposes: ["transcribe"], needsOwnModel: true, sidecar: false };
const AUDIO_MIMES = ["audio/mpeg", "audio/mp3", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/wav", "audio/x-wav", "audio/webm", "audio/ogg", "audio/flac", "audio/aac", "audio/3gpp"];
const VIDEO_MIMES = ["video/mp4", "video/quicktime", "video/webm", "video/x-matroska", "video/x-msvideo", "video/3gpp", "video/mpeg"];

export const transcribeReady = (): boolean => chatOpReady(TRANSCRIBE_SPEC) || isPlatformSttConfigured();

// ── test seam (không chạm mạng) ────────────────────────────────────────────────────────────────────────────────────────────
type Downloader = (url: string, o: { maxBytes: number; timeoutMs: number }) => Promise<RemoteFile>;
let downloader: Downloader = (url, o) => downloadFromPublicUrl(url, o);
export function setTranscribeDownloaderForTest(d: Downloader | undefined): void {
  downloader = d ?? ((url, o) => downloadFromPublicUrl(url, o));
}

export type TranscribeInput = { mediaUrl: string; kind: "audio" | "video"; mime: string; lang: string; promptHint: string; model: string; maxTokens: number; durationSec: number };

/** Body như Hub nhận: `{media_url, kind:'audio'|'video', mime?, lang='auto', prompt_hint?, model?, max_tokens(256..32000, 8000), duration_sec?}` */
export function validateTranscribe(body: unknown): TranscribeInput {
  const b = asObject(body);
  const mediaUrl = str(b.media_url, 2048);
  if (!/^https?:\/\/\S+$/i.test(mediaUrl)) throw invalid("media_url phải là URL http(s) công khai", "missing_media_url");
  const kind = str(b.kind, 8).toLowerCase();
  if (kind !== "audio" && kind !== "video") throw invalid('kind phải là "audio" hoặc "video"', "invalid_kind");
  const mime = str(b.mime, 64).toLowerCase();
  if (mime && !(kind === "audio" ? AUDIO_MIMES : VIDEO_MIMES).includes(mime)) throw invalid(`Mime "${mime}" không được hỗ trợ cho kind=${kind}`, "unsupported_mime");
  return { mediaUrl, kind, mime, lang: str(b.lang, 16) || "auto", promptHint: str(b.prompt_hint, 2000), model: str(b.model, 191), maxTokens: clampInt(b.max_tokens, 8000, 256, 32000), durationSec: clampInt(b.duration_sec, 0, 0, 86_400) };
}

export function transcribeSystemPrompt(kind: string, lang: string, hint: string): string {
  const label = ({ vi: "Vietnamese", en: "English", auto: "auto-detect" } as Record<string, string>)[lang] ?? lang;
  return (
    `You are an expert multilingual transcription engine for ${kind} files.\n\nRules:\n` +
    "- Output PLAIN TEXT only — no markdown fences, no commentary, no JSON.\n" +
    "- Insert a timestamp marker `[mm:ss]` at the START of every new utterance, AND at least once every 30 seconds of playback. Use the actual playback time, NOT word counts.\n" +
    "- When the speaker changes, insert `[speaker:N]` on its own line BEFORE the new utterance, where N is a 1-based ordinal that is consistent across the whole transcript (same voice → same N).\n" +
    "- Preserve numbers, names, and acronyms verbatim.\n" +
    "- If the recording contains music or non-speech audio, transcribe lyrics if intelligible; otherwise note `[music]` briefly.\n" +
    "- If the recording contains no intelligible speech, output exactly: [NO_SPEECH_DETECTED]\n" +
    `- Language hint: ${label}.` +
    (kind === "video" ? "\n- For video: prefix major visual scene changes with `[scene]` on its own line, then continue transcript on the next line." : "") +
    (hint ? `\n\nAdditional context: ${hint}` : "")
  );
}

async function fetchMedia(url: string): Promise<{ file: RemoteFile; fetchMs: number }> {
  const t0 = Date.now();
  try {
    const file = await downloader(url, { maxBytes: MAX_MEDIA_BYTES, timeoutMs: 60_000 });
    return { file, fetchMs: Date.now() - t0 };
  } catch (err) {
    const m = err instanceof Error ? err.message : String(err);
    if (/vượt giới hạn/i.test(m)) throw invalid(`Media vượt ${MAX_MEDIA_BYTES} byte (giới hạn nội tuyến)`, "media_too_large");
    throw new GatewayError(502, "media_fetch_failed", `Không tải được media: ${m.replace(/\s+/g, " ").slice(0, 160)}`);
  }
}

export async function runTranscribe(input: TranscribeInput, ctx: CallCtx): Promise<JsonResult> {
  return runOp("transcribe", ctx, async (oc: OpCtx) => {
    const viaChat = chatOpReady(TRANSCRIBE_SPEC);
    const stt = getPlatformSttSettings();
    const useStt = !viaChat && input.kind === "audio" && isPlatformSttConfigured(stt);
    const target = useStt ? null : resolveTarget(TRANSCRIBE_SPEC, ctx.keyId, input.model, ctx.strict, "transcribe");
    const { file, fetchMs } = await fetchMedia(input.mediaUrl);
    const allowed = input.kind === "audio" ? AUDIO_MIMES : VIDEO_MIMES;
    const mime = input.mime || (allowed.includes(file.mediaType) ? file.mediaType : input.kind === "video" ? "video/mp4" : "audio/mpeg");
    const meta = { kind: input.kind, lang: input.lang, mime, bytes: file.data.byteLength, fetch_ms: fetchMs, mode: "inline" };

    if (useStt) {
      const t0 = Date.now();
      try {
        const text = (await withSlot(ctx.keyId, () => transcribeAudio(file.data, file.fileName || "media.mp3", stt, providerFetch()))).trim();
        const seq = await ledgerTool(oc, { tool: "stt", provider: "openai-compatible", model: stt.model, unit: "second", units: input.durationSec, ok: true, latencyMs: Date.now() - t0 });
        return {
          success: true, text, model: stt.model, fallback_used: false, usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }, latency_ms: Date.now() - t0,
          meta: { ...meta, modality: "av_transcribe", engine: "stt" },
          x_bizcity: xTool(oc, seq, stt.model, "stt", "second", input.durationSec),
        };
      } catch (err) {
        if (err instanceof GatewayError) throw err;
        await ledgerTool(oc, { tool: "stt", provider: "openai-compatible", model: stt.model, unit: "second", units: 0, ok: false, latencyMs: Date.now() - t0, errorCode: "stt_error" });
        throw new GatewayError(502, "provider_error", `stt: ${(err instanceof Error ? err.message : String(err)).replace(/\s+/g, " ").slice(0, 160)}`);
      }
    }

    const dataUrl = `data:${mime};base64,${file.data.toString("base64")}`;
    const out = await chatAttempts(
      oc,
      target!,
      () => ({
        messages: [
          { role: "system", content: transcribeSystemPrompt(input.kind, input.lang, input.promptHint) },
          {
            role: "user",
            content: [
              { type: "text", text: input.kind === "audio" ? "Transcribe every spoken word in this audio. Output plain text only." : "Transcribe every spoken word in this video and describe the on-screen scenes briefly. Output plain text only." },
              { type: "file", file: { filename: `media.${input.kind === "video" ? "mp4" : "mp3"}`, file_data: dataUrl } },
            ],
          },
        ],
        temperature: 0,
      }),
      input.maxTokens,
    );
    return {
      success: true,
      text: messageText(out.json).trim(),
      model: out.served,
      fallback_used: out.attempt > 1,
      usage: usageOf(out.json),
      latency_ms: out.latencyMs,
      meta: { ...meta, modality: "av_transcribe", engine: "vision_llm" },
      x_bizcity: xOf(oc, out.ledgered, out.served),
    };
  });
}

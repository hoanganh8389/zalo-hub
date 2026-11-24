/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B51 — `POST /wp/llm/v1/vision/analyze` + `POST /wp/llm/v1/ocr`: cell đọc ảnh (hình dạng = Hub `/tools/vision-analyze`, `/tools/ocr`)
//
// Model: mục đích `vision` (OCR: `ocr` rồi `vision`) trên khoá LLM của cell; chưa đặt ⇒ dùng SIDECAR đọc ảnh đã cài ở cell (vision_sidecar_*,
// runtime-vision-settings) như một nhà cung cấp một model. Không bao giờ rơi về model `chat` (model chữ không đọc được ảnh). Ảnh vào dạng
// URL http(s) (nhà cung cấp tự tải), data URL hoặc base64 (≤ 8 MB giải mã, vượt ⇒ 422). Một hàng sổ `llm` mỗi lần gọi nhà cung cấp.
import { chatAttempts, asObject, chatOpReady, clampInt, imageRefOf, invalid, messageText, resolveTarget, runOp, str, usageOf, xOf, type ChatOpSpec, type ImageRef, type OpCtx } from "./shared.js";
import type { CallCtx, JsonResult } from "../gateway.js";

export const VISION_MAX_IMAGES = 4;
export const VISION_SPEC: ChatOpSpec = { purposes: ["vision"], needsOwnModel: true, sidecar: true };
export const OCR_SPEC: ChatOpSpec = { purposes: ["ocr", "vision"], needsOwnModel: true, sidecar: true };
export const visionReady = (): boolean => chatOpReady(VISION_SPEC);
export const ocrReady = (): boolean => chatOpReady(OCR_SPEC);

// ── vision/analyze ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export type VisionInput = { prompt: string; images: ImageRef[]; model: string; maxTokens: number };

/** Body như Hub nhận: `{prompt?, media:[{url|image_url|b64, mime_type|mime}], model?, max_tokens(512..8000, 1800)}` hoặc `{image_url, mime}`; tối đa 4 ảnh */
export function validateVision(body: unknown): VisionInput {
  const b = asObject(body);
  let media: unknown[] = Array.isArray(b.media) ? b.media : [];
  if (media.length === 0 && (b.image_url || b.image_b64)) media = [{ url: b.image_url, b64: b.image_b64, mime: b.mime }];
  const images: ImageRef[] = [];
  for (const m of media) {
    if (!m || typeof m !== "object") continue;
    const o = m as Record<string, unknown>;
    const ref = imageRefOf({ url: o.url ?? o.image_url, b64: o.b64 ?? o.image_b64, mime: o.mime_type ?? o.mime });
    if (ref) images.push(ref);
  }
  if (images.length === 0) throw invalid("Cần ít nhất một ảnh (url http(s), data URL hoặc base64)", "missing_image");
  return { prompt: str(b.prompt, 4000), images: images.slice(0, VISION_MAX_IMAGES), model: str(b.model, 191), maxTokens: clampInt(b.max_tokens, 1800, 512, 8000) };
}

const VISION_SYSTEM =
  'You are BizCity Vision Analyze. Analyze attached image(s) for a downstream assistant. Return ONLY valid JSON, no markdown fences. Schema: {"summary": string, "entities": string[], "ocr_text": string[], "layout": object, "style": object, "objects": string[], "confidence": "high"|"medium"|"low"}. Include visible text in ocr_text. Do not identify private people. If unsure, say so in summary and confidence=low.';

const visionUser = (prompt: string): string =>
  `User request: ${prompt.trim() || "Analyze this image for visual facts, OCR text, entities, layout, style, and objects."}\n\nReturn JSON only. Focus on facts visible in the image and details useful for answering the user or generating a similar image.`;

const strList = (v: unknown, limit: number): string[] => {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== "string" && typeof x !== "number") continue;
    const t = String(x).trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, limit);
};

export function parseVisionJson(message: string): { summary: string; entities: string[]; ocr_text: string[]; layout: object; style: object; objects: string[]; confidence: string } {
  let text = message.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let d: Record<string, unknown> | null = null;
  const tryParse = (s: string): Record<string, unknown> | null => {
    try {
      const v = JSON.parse(s) as unknown;
      return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  d = tryParse(text);
  if (!d) {
    const a = text.indexOf("{");
    const z = text.lastIndexOf("}");
    if (a >= 0 && z > a) d = tryParse(text.slice(a, z + 1));
  }
  if (!d) {
    text = message;
    d = { summary: message, confidence: "low" };
  }
  const obj = (v: unknown): object => (v && typeof v === "object" && !Array.isArray(v) ? (v as object) : {});
  const conf = typeof d.confidence === "string" && ["high", "medium", "low"].includes(d.confidence) ? d.confidence : "medium";
  return {
    summary: typeof d.summary === "string" ? d.summary.trim() : "",
    entities: strList(d.entities, 24),
    ocr_text: strList(d.ocr_text ?? d.ocr, 32),
    layout: obj(d.layout),
    style: obj(d.style),
    objects: strList(d.objects, 32),
    confidence: conf,
  };
}

export async function runVision(input: VisionInput, ctx: CallCtx): Promise<JsonResult> {
  return runOp("vision", ctx, async (oc: OpCtx) => {
    const target = resolveTarget(VISION_SPEC, ctx.keyId, input.model, ctx.strict, "vision");
    const out = await chatAttempts(
      oc,
      target,
      () => ({
        messages: [
          { role: "system", content: VISION_SYSTEM },
          { role: "user", content: [{ type: "text", text: visionUser(input.prompt) }, ...input.images.map((i) => ({ type: "image_url", image_url: { url: i.url } }))] },
        ],
        temperature: 0.1,
      }),
      input.maxTokens,
    );
    const raw = messageText(out.json);
    return {
      success: true,
      ...parseVisionJson(raw),
      model: out.served,
      fallback_used: out.attempt > 1,
      usage: usageOf(out.json),
      latency_ms: out.latencyMs,
      meta: { media_count: input.images.length, modality: "vision_analyze", engine: "vision_llm" },
      raw_text: raw,
      x_bizcity: xOf(oc, out.ledgered, out.served),
    };
  });
}

// ── ocr ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type OcrInput = { image: ImageRef; lang: string; promptHint: string; model: string; maxTokens: number };

/** Body như Hub nhận: `{image_b64 | image_url, mime='image/png', lang='auto', prompt_hint?, model?, max_tokens(256..16000, 4000)}` */
export function validateOcr(body: unknown): OcrInput {
  const b = asObject(body);
  const image = imageRefOf({ url: b.image_url, b64: b.image_b64, mime: b.mime });
  if (!image) throw invalid("Cần image_b64 hoặc image_url hợp lệ", "missing_image");
  return { image, lang: str(b.lang, 16) || "auto", promptHint: str(b.prompt_hint, 2000), model: str(b.model, 191), maxTokens: clampInt(b.max_tokens, 4000, 256, 16000) };
}

export function ocrSystemPrompt(lang: string, hint: string): string {
  const label = ({ vi: "Vietnamese", en: "English", auto: "auto-detect" } as Record<string, string>)[lang] ?? lang;
  return (
    "You are a high-accuracy OCR engine. Extract every visible text character from the provided image.\n\nRules:\n" +
    "- Output PLAIN TEXT only (no markdown fences, no code blocks).\n" +
    "- Preserve line breaks and natural reading order (top-to-bottom, left-to-right).\n" +
    "- For tables, separate columns with a tab character (\\t) and rows with newlines.\n" +
    "- Do NOT add commentary, summaries, or interpretation.\n" +
    "- If the image contains no readable text, output exactly: [NO_TEXT_DETECTED]\n" +
    `- Language hint: ${label}.` +
    (hint ? `\n\nAdditional context: ${hint}` : "")
  );
}

export async function runOcr(input: OcrInput, ctx: CallCtx): Promise<JsonResult> {
  return runOp("ocr", ctx, async (oc: OpCtx) => {
    const target = resolveTarget(OCR_SPEC, ctx.keyId, input.model, ctx.strict, "OCR");
    const out = await chatAttempts(
      oc,
      target,
      () => ({
        messages: [
          { role: "system", content: ocrSystemPrompt(input.lang, input.promptHint) },
          {
            role: "user",
            content: [
              { type: "text", text: "Extract all text from this image. Return only the extracted text — no commentary, no markdown fencing." },
              { type: "image_url", image_url: { url: input.image.url } },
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
      meta: { lang: input.lang, modality: "ocr", engine: "vision_llm" },
      x_bizcity: xOf(oc, out.ledgered, out.served),
    };
  });
}

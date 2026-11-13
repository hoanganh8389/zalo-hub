/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B50..B53 — cell-llm@1 W-R2: /wp/llm/v1/{rerank,vision/analyze,ocr,transcribe,images/generations}
import { Hono } from "hono";
import { ctxOf } from "../../llm-gateway/gateway.js";
import { errorResponse } from "../../llm-gateway/stream.js";
import { runImages, validateImages } from "../../llm-gateway/ops/images.js";
import { runRerank, validateRerank } from "../../llm-gateway/ops/rerank.js";
import { runTranscribe, validateTranscribe } from "../../llm-gateway/ops/transcribe.js";
import { runMusic, runSpeech, validateMusic, validateSpeech } from "../../llm-gateway/ops/speech-music.js"; // [2026-10-14 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-X3
import { runOcr, runVision, validateOcr, validateVision } from "../../llm-gateway/ops/vision.js";
import type { WpEnv } from "../middleware.js";

/** Theo tenant (`X-BizCity-Key-Id`, qua requireTenant). Validate (422) TRƯỚC cổng ngân sách; thân lỗi `{error:{code,message,hint?}}` như chat. */
export const llmOpsRoutes = new Hono<WpEnv>();

function mount<I>(path: string, validate: (body: unknown) => I, run: (input: I, ctx: ReturnType<typeof ctxOf>) => Promise<{ status: number; body: unknown; headers: Record<string, string> }>): void {
  llmOpsRoutes.post(path, async (c) => {
    const ctx = ctxOf((n) => c.req.header(n), c.get("tenant").keyId);
    let input: I;
    try {
      input = validate(await c.req.json().catch(() => null));
    } catch (err) {
      return errorResponse(err, ctx);
    }
    const r = await run(input, ctx);
    return c.json(r.body as object, r.status as 200, r.headers);
  });
}

mount("/llm/v1/rerank", validateRerank, runRerank);
mount("/llm/v1/vision/analyze", validateVision, runVision);
mount("/llm/v1/ocr", validateOcr, runOcr);
mount("/llm/v1/transcribe", validateTranscribe, runTranscribe);
mount("/llm/v1/images/generations", validateImages, runImages);
// [2026-10-14 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-X3 — TTS + nhạc (đồng bộ, trả audio_b64)
mount("/llm/v1/audio/speech", validateSpeech, runSpeech);
mount("/llm/v1/music", validateMusic, runMusic);

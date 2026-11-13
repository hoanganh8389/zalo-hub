import { getTuning } from "../config/runtime-tuning-settings.js";

/**
 * Gọi `bytedance/seedance-2.0-mini` qua OpenRouter Video API để tạo video từ
 * mô tả văn bản (+ ảnh khung hình tùy chọn).
 *
 * Nguồn: tài liệu llms.txt CHÍNH THỨC OpenRouter cho model này (người dùng dán
 * nguyên văn, đã đối chiếu lại qua WebFetch openrouter.ai/bytedance/seedance-2.0-mini/llms.txt
 * - khớp 100%, không đoán field nào).
 *
 * BẤT ĐỒNG BỘ giống hệt Vbee TTS: POST /v1/videos -> {id, status:"pending"} ->
 * poll GET /v1/videos/{id} tới khi status "completed"/"failed"/"cancelled"/
 * "expired" -> tải bytes ở GET /v1/videos/{id}/content (docs nói rõ đây là
 * đường tải chính thức, KHÔNG dùng `unsigned_urls` trực tiếp dù response có
 * field đó - làm đúng theo hướng dẫn thay vì đoán field nào đáng tin hơn).
 *
 * `fetchImpl` tiêm được để test không chạm mạng, không tốn tiền thật.
 */

export type VideoConfig = {
  /** Tên model OpenRouter, mặc định "bytedance/seedance-2.0-mini" */
  model: string;
  apiKey: string;
};

/** Tham số tạo video theo ĐÚNG bảng "Request fields" của docs - không field nào bịa thêm */
export type VideoGenerateParams = {
  prompt: string;
  /** giây, 4-15 */
  duration?: number;
  resolution?: "480p" | "720p";
  aspectRatio?: "1:1" | "3:4" | "9:16" | "4:3" | "16:9" | "21:9" | "9:21";
  generateAudio?: boolean;
};

export type GeneratedVideo = {
  data: Buffer;
  /** Đuôi file (không dấu chấm) */
  ext: string;
};

export const OPENROUTER_VIDEOS_ENDPOINT ="https://openrouter.ai/api/v1/videos";
/** Theo đúng ví dụ chính thức (`time.sleep(5)` trong code mẫu Python) */
const POLL_INTERVAL_MS = 5000;
const TERMINAL_STATUSES = new Set(["completed", "failed", "cancelled", "expired"]);

export function isVideoConfigured(cfg: Pick<VideoConfig, "model" | "apiKey">): boolean {
  return Boolean(cfg.model && cfg.apiKey);
}

// [2026-10-13 06:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B55 — thân yêu cầu dùng chung với cổng video của cell (submit rồi trả task_id, Hub tự poll)
export function buildVideoRequestBody(params: VideoGenerateParams, cfg: Pick<VideoConfig, "model">): Record<string, unknown> {
  const body: Record<string, unknown> = { model: cfg.model, prompt: params.prompt };
  if (params.duration !== undefined) body.duration = params.duration;
  if (params.resolution) body.resolution = params.resolution;
  if (params.aspectRatio) body.aspect_ratio = params.aspectRatio;
  if (params.generateAudio !== undefined) body.generate_audio = params.generateAudio;
  return body;
}

/** Đọc câu lỗi - cùng hình dạng `{"error":{"code":...,"message":...}}` đã xác nhận với Lyria (cùng nhà OpenRouter) */
export async function readErrorMessage(response: Response): Promise<string> {
  const raw = await response.text().catch(() => "");
  try {
    const parsed = JSON.parse(raw) as { error?: unknown };
    const err = parsed.error;
    if (typeof err === "string" && err) return err;
    if (err && typeof err === "object") {
      const message = (err as { message?: unknown }).message;
      if (typeof message === "string" && message) return message;
    }
  } catch {
    // Không phải JSON - rơi xuống dùng mã HTTP
  }
  return `HTTP ${response.status}${raw ? `: ${raw.slice(0, 200)}` : ""}`;
}

type SubmitResponse = { id?: string; status?: string };
type PollResponse = { id?: string; status?: string; error?: { message?: string } | string };

function cho(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function generateVideo(
  params: VideoGenerateParams,
  cfg: VideoConfig,
  fetchImpl: typeof fetch = fetch,
  /** Tiêm được để test không phải chờ thật 5 giây mỗi vòng poll */
  pollIntervalMs: number = POLL_INTERVAL_MS,
): Promise<GeneratedVideo> {
  if (!isVideoConfigured(cfg)) {
    throw new Error("Tool tạo video chưa cấu hình đủ model + API key OpenRouter");
  }
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` };
  const timeoutMs = getTuning("VIDEO_GEN_TIMEOUT_MS");

  const body = buildVideoRequestBody(params, cfg);

  try {
    const createRes = await fetchImpl(OPENROUTER_VIDEOS_ENDPOINT, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!createRes.ok) throw new Error(await readErrorMessage(createRes));
    const created = (await createRes.json().catch(() => null)) as SubmitResponse | null;
    const jobId = created?.id;
    if (!jobId) throw new Error("OpenRouter không trả về id cho yêu cầu tạo video");

    const denHan = Date.now() + timeoutMs;
    for (;;) {
      await cho(pollIntervalMs);
      const pollRes = await fetchImpl(`${OPENROUTER_VIDEOS_ENDPOINT}/${encodeURIComponent(jobId)}`, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!pollRes.ok) throw new Error(await readErrorMessage(pollRes));
      const polled = (await pollRes.json().catch(() => null)) as PollResponse | null;

      if (polled?.status === "completed") {
        const contentRes = await fetchImpl(`${OPENROUTER_VIDEOS_ENDPOINT}/${encodeURIComponent(jobId)}/content`, {
          method: "GET",
          headers,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!contentRes.ok) throw new Error(await readErrorMessage(contentRes));
        const data = Buffer.from(await contentRes.arrayBuffer());
        if (data.length === 0) throw new Error("File video tải về rỗng");
        return { data, ext: "mp4" };
      }
      if (polled?.status && TERMINAL_STATUSES.has(polled.status) && polled.status !== "completed") {
        const err = polled.error;
        const msg = typeof err === "string" ? err : err?.message;
        throw new Error(msg ?? `OpenRouter báo trạng thái ${polled.status}`);
      }
      if (Date.now() > denHan) {
        throw new Error(`Tạo video quá lâu (hơn ${Math.round(timeoutMs / 1000)} giây) nên đã dừng`);
      }
    }
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "AbortError" || name === "TimeoutError") {
      throw new Error(`Tạo video quá lâu (hơn ${Math.round(timeoutMs / 1000)} giây) nên đã dừng`);
    }
    throw err;
  }
}

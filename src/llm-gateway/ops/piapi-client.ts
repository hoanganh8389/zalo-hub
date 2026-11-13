/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B55/B56 — máy khách PiAPI của cell: khoá `platform_piapi_api_key` (mã hoá AES-GCM trong runtime_settings, cùng cơ chế các khoá
// media nền tảng) + tạo tác vụ + đọc trạng thái. Chuyển từ mu-plugin `class-video-api.php` / `class-piapi-proxy.php` của Hub (cell là nơi duy nhất giữ khoá từ vòng 6).
// Nhà cung cấp sở hữu tác vụ; cell không giữ kết quả. Không log khoá / prompt / URL ảnh.
import { decryptSecret, encryptSecret } from "../../config/secret-cipher.js";
import { deleteSetting, readSetting, writeSetting } from "../../config/settings-cache.js";
import { OpsError, netFail, opsFetch, providerFail, safeMsg } from "./common.js";

export const PIAPI_BASE = "https://api.piapi.ai/api/v1";
export const PIAPI_KEY_SETTING = "platform_piapi_api_key";

/** Khoá PiAPI của cell ("" nếu chưa đặt hoặc giải mã hỏng - không bao giờ ném, không bao giờ log) */
export function piapiKey(): string {
  const stored = readSetting(PIAPI_KEY_SETTING);
  if (!stored) return "";
  try {
    return decryptSecret(stored).trim();
  } catch {
    return "";
  }
}

export const piapiReady = (): boolean => piapiKey() !== "";

/** Đặt / xoá (chuỗi rỗng) khoá PiAPI của cell - gọi từ màn "Khoá & nhà cung cấp" (H42) hoặc CLI */
export async function setPiapiApiKey(value: string): Promise<void> {
  const v = value.trim();
  if (v === "") await deleteSetting(PIAPI_KEY_SETTING);
  else await writeSetting(PIAPI_KEY_SETTING, encryptSecret(v));
}

export type PiapiTaskBody = { model?: string; task_type: string; input: Record<string, unknown> };

/** Tạo tác vụ: trả `{task_id, status}`; lỗi → OpsError (503 piapi_not_ready · 429 · 502) */
export async function piapiCreate(body: PiapiTaskBody, timeoutMs = 30_000): Promise<{ task_id: string; status: string }> {
  const key = piapiKey();
  if (!key) throw new OpsError(503, "piapi_not_ready", "Cell chưa cấu hình khoá PiAPI");
  let res: Response;
  let text: string;
  try {
    res = await opsFetch()(`${PIAPI_BASE}/task`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    text = await res.text();
  } catch (err) {
    throw netFail("piapi", err);
  }
  if (!res.ok) throw providerFail("piapi", res.status, text);
  let j: { data?: { task_id?: unknown; status?: unknown }; task_id?: unknown; code?: unknown; message?: unknown } | null = null;
  try {
    j = JSON.parse(text);
  } catch {
    /* rơi xuống */
  }
  // PiAPI có thể trả HTTP 200 kèm `code` != 200 trong thân
  if (j && typeof j.code === "number" && j.code >= 400) throw providerFail("piapi", j.code, JSON.stringify({ message: j.message }));
  const id = String(j?.data?.task_id ?? j?.task_id ?? "").trim();
  if (!/^[A-Za-z0-9._:-]{1,120}$/.test(id)) throw new OpsError(502, "provider_error", "piapi: không trả task_id");
  return { task_id: id, status: String(j?.data?.status ?? "pending").toLowerCase() || "pending" };
}

export type NormalizedStatus = {
  success: true;
  task_id: string;
  status: string;
  progress: number;
  video_url: string;
  image_url: string;
  output: unknown;
  error: string;
};

const pickUrl = (...c: unknown[]): string => {
  for (const x of c) if (typeof x === "string" && /^https?:\/\//i.test(x)) return x;
  return "";
};

/** Đọc trạng thái một tác vụ PiAPI, chuẩn hoá thành hình chung cho video và piapi */
export async function piapiGet(taskId: string, timeoutMs = 15_000): Promise<NormalizedStatus> {
  const key = piapiKey();
  if (!key) throw new OpsError(503, "piapi_not_ready", "Cell chưa cấu hình khoá PiAPI");
  let res: Response;
  let text: string;
  try {
    res = await opsFetch()(`${PIAPI_BASE}/task/${encodeURIComponent(taskId)}`, { headers: { "x-api-key": key }, signal: AbortSignal.timeout(timeoutMs) });
    text = await res.text();
  } catch (err) {
    throw netFail("piapi", err);
  }
  if (!res.ok) throw providerFail("piapi", res.status, text);
  let j: { data?: Record<string, any> } | null = null;
  try {
    j = JSON.parse(text);
  } catch {
    /* rơi xuống */
  }
  const d = j?.data;
  if (!d || typeof d !== "object") throw new OpsError(502, "provider_error", "piapi: phản hồi trạng thái không hợp lệ");
  const status = String(d.status ?? "unknown").toLowerCase();
  const out = (d.output && typeof d.output === "object" ? d.output : {}) as Record<string, any>;
  const errMsg = status === "failed" ? safeMsg(d.error?.message ?? d.error ?? d.message ?? "Tác vụ thất bại") : "";
  return {
    success: true,
    task_id: taskId,
    status,
    progress: Math.max(0, Math.min(100, Math.trunc(Number(d.progress ?? out.progress ?? 0)) || 0)),
    video_url: status === "completed" ? pickUrl(out.video_url, out.works?.[0]?.video?.url, out.video) : "",
    image_url: status === "completed" ? pickUrl(out.image_url, out.result_url, out.image) : "",
    output: status === "completed" ? out : null,
    error: errMsg,
  };
}

// ── bản đồ model video → tác vụ PiAPI (chuyển nguyên từ BizCity_Video_API::MODEL_MAP) ─────────────────────────────────────
type ModelInfo = { task_type: string; model?: string; version?: string; mode?: string; task_type_i2v?: string };
export const PIAPI_VIDEO_MODELS: Record<string, ModelInfo> = {
  "kling/v1-5/pro": { task_type: "kling_video_pro_1.5" },
  "kling/v1-5/standard": { task_type: "kling_video_standard_1.5" },
  "kling/v1/pro": { task_type: "kling_video_pro" },
  "kling/v1-5/i2v-pro": { task_type: "kling_i2v_pro_1.5" },
  "kling/v1-5/i2v-standard": { task_type: "kling_i2v_standard_1.5" },
  "kling/v2-1/pro": { model: "kling", task_type: "video_generation", version: "2.1", mode: "pro" },
  "kling/v2-1/standard": { model: "kling", task_type: "video_generation", version: "2.1", mode: "std" },
  "kling/v2-5/pro": { model: "kling", task_type: "video_generation", version: "2.5", mode: "pro" },
  "kling/v2-5/standard": { model: "kling", task_type: "video_generation", version: "2.5", mode: "std" },
  "kling/v2-6/pro": { model: "kling", task_type: "video_generation", version: "2.6", mode: "pro" },
  "kling/v2-6/standard": { model: "kling", task_type: "video_generation", version: "2.6", mode: "std" },
  "runway/gen3-turbo": { task_type: "runway_gen3_turbo" },
  "runway/gen3-alpha": { task_type: "runway_gen3_alpha" },
  "runway/gen3-i2v": { task_type: "runway_gen3_i2v" },
  "luma/dream-machine": { task_type: "luma_dream_machine" },
  "luma/ray2": { task_type: "luma_ray2" },
  "luma/dream-machine-i2v": { task_type: "luma_dream_machine_i2v" },
  "minimax/video-01": { task_type: "minimax_video_01" },
  "hailuo/video-01": { model: "hailuo", task_type: "hailuo_video_2.3" },
  "hailuo/video-2.3": { model: "hailuo", task_type: "hailuo_video_2.3" },
  "hailuo/video-2.3-fast": { model: "hailuo", task_type: "hailuo_video_2.3_fast" },
  "hailuo/video-02": { model: "hailuo", task_type: "hailuo_video_02" },
  "pika/v2": { task_type: "pika_v2" },
  "pixverse/v3.5": { task_type: "pixverse_v3_5" },
  "wan/v2.1": { model: "Wan", task_type: "wan26-txt2video", task_type_i2v: "wan26-img2video" },
};
export const DEFAULT_PIAPI_VIDEO_MODEL = "kling/v1-5/pro";

const HAILUO = new Set(["hailuo/video-01", "hailuo/video-2.3", "hailuo/video-2.3-fast", "hailuo/video-02"]);

export type VideoInput = { prompt: string; model: string; image_url?: string; duration?: number; aspect_ratio?: string; negative_prompt?: string; motion_reference_url?: string; with_audio?: boolean };

/** Thân tác vụ PiAPI cho video; null + lý do khi model không hỗ trợ ảnh→video (422) */
export function buildPiapiVideoBody(v: VideoInput): PiapiTaskBody {
  const info = PIAPI_VIDEO_MODELS[v.model];
  if (!info) throw new OpsError(422, "unknown_model", `Model video không hỗ trợ: ${v.model}`);
  const input: Record<string, unknown> = { prompt: v.prompt };
  if (v.image_url) {
    const supports = !!info.task_type_i2v || info.task_type === "video_generation" || v.model.includes("i2v") || v.model.includes("image-to-video") || info.task_type.includes("i2v") || HAILUO.has(v.model);
    if (!supports) throw new OpsError(422, "invalid_request", `Model '${v.model}' không hỗ trợ ảnh→video; dùng biến thể i2v hoặc bỏ image_url`);
    input[info.task_type_i2v ? "image" : "image_url"] = v.image_url;
  }
  if (v.negative_prompt) input.negative_prompt = v.negative_prompt;
  if (v.duration) input.duration = v.duration;
  if (v.aspect_ratio) input.aspect_ratio = v.aspect_ratio;
  if (v.motion_reference_url) input.motion_video = v.motion_reference_url;
  if (v.with_audio) input.with_audio = true;
  if (info.version) input.version = info.version;
  if (info.mode) input.mode = info.mode;
  return { ...(info.model ? { model: info.model } : {}), task_type: v.image_url && info.task_type_i2v ? info.task_type_i2v : info.task_type, input };
}

// [2026-10-15 02:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B6 (Q111-3): PiAPI nhận ảnh qua URL công khai; ảnh Zalo nằm trên đĩa cell ⇒ đưa lên kho tạm của chính PiAPI ("ephemeral resource", hết hạn sau ~24 giờ).
// CHƯA kiểm với tài khoản thật: lỗi bất kỳ ⇒ ném OpsError, phía gọi cho ảnh đó rơi về chế độ zoom (không làm hỏng việc).
export const PIAPI_UPLOAD_URL = "https://upload.theapi.app/api/ephemeral_resource";

/** Đưa một ảnh lên kho tạm PiAPI, trả URL công khai. Không log khoá / nội dung ảnh. */
export async function piapiUploadEphemeral(fileName: string, data: Uint8Array, timeoutMs = 60_000): Promise<string> {
  const key = piapiKey();
  if (!key) throw new OpsError(503, "piapi_not_ready", "Cell chưa cấu hình khoá PiAPI");
  let res: Response;
  let text: string;
  try {
    res = await opsFetch()(PIAPI_UPLOAD_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key },
      body: JSON.stringify({ file_name: fileName, file_data: Buffer.from(data).toString("base64") }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    text = await res.text();
  } catch (err) {
    throw netFail("piapi", err);
  }
  if (!res.ok) throw providerFail("piapi", res.status, text);
  let j: { data?: { url?: unknown }; url?: unknown } | null = null;
  try {
    j = JSON.parse(text);
  } catch {
    /* rơi xuống */
  }
  const url = pickUrl(j?.data?.url, j?.url);
  if (!url) throw new OpsError(502, "provider_error", "piapi: upload ảnh không trả URL");
  return url;
}

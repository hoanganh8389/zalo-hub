/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B55 — cổng video của cell (cell-llm@1): generate · faceswap · kling-vto + status
//
// Giữ ngữ nghĩa Hub `video/router/v1`: `generate` {prompt, model?, image_url?, duration?, aspect_ratio?, negative_prompt?, motion_reference_url?, with_audio?} → tác vụ BẤT ĐỒNG BỘ
// (202 + task_id); Hub poll bằng `GET video/status/:task_id`. Hai nhà cung cấp, chọn theo `model`: (1) PiAPI (Kling · Runway · Luma · Hailuo · Pika · PixVerse · Wan) khi model
// nằm trong PIAPI_VIDEO_MODELS - khoá `platform_piapi_api_key`; (2) OpenRouter video (cấu hình `platform_video_*` đang dùng cho tool create_video) khi model == model đã cấu hình.
// Tính tiền: video_generate = ceil(duration / 5) đoạn 5 giây (mặc định 5 s ⇒ 1 đoạn; Hub định giá theo đoạn như `estimate_video_cost`) - MỘT hàng sổ lúc gửi THÀNH CÔNG;
// faceswap / kling-vto = 1 task (dùng chung hàm với vùng piapi). Poll không tính tiền.
import { getPlatformVideoSettings } from "../../config/runtime-platform-media-settings.js";
import { OPENROUTER_VIDEOS_ENDPOINT, buildVideoRequestBody, isVideoConfigured, readErrorMessage, type VideoGenerateParams } from "../../video/video-generation-client.js";
import type { CallCtx } from "../gateway.js";
import { OpsError, hashOf, httpUrl, netFail, objectBody, opsCtxOf, opsFetch, providerFail, str, toResult, type OpResult } from "./common.js";
import { DEFAULT_PIAPI_VIDEO_MODEL, PIAPI_VIDEO_MODELS, buildPiapiVideoBody, piapiCreate, piapiGet, piapiReady, type NormalizedStatus } from "./piapi-client.js";
import { piapiTaskSpec } from "./piapi.js";
import { runCreate, runStatus, type CreateSpec } from "./tasks.js";
import type { TaskRow } from "./tasks-store.js";

export const VIDEO_OPS = ["generate", "faceswap", "kling-vto"] as const;
const SEGMENT_S = 5;
const ASPECTS = ["1:1", "3:4", "9:16", "4:3", "16:9", "21:9", "9:21"] as const;

const orSettings = () => getPlatformVideoSettings();
export const openrouterVideoReady = (): boolean => isVideoConfigured(orSettings());
/** vùng `video` sẵn sàng khi có PiAPI HOẶC OpenRouter video */
export const videoReady = (): boolean => piapiReady() || openrouterVideoReady();

type Provider = "piapi" | "openrouter";

function pickProvider(requested: string): { provider: Provider; model: string } {
  const or = orSettings();
  const model = requested || (piapiReady() ? DEFAULT_PIAPI_VIDEO_MODEL : or.model);
  if (PIAPI_VIDEO_MODELS[model]) return { provider: "piapi", model };
  if (model && model === or.model) return { provider: "openrouter", model };
  throw new OpsError(422, "unknown_model", `Model video không hỗ trợ: ${model || "(trống)"}`);
}

// ── OpenRouter video (tác vụ bất đồng bộ: POST /videos → id; GET /videos/:id) ──────────────────────────────────────────────
async function orCreate(params: VideoGenerateParams): Promise<{ task_id: string; status: string }> {
  const s = orSettings();
  if (!isVideoConfigured(s)) throw new OpsError(503, "video_not_ready", "Cell chưa cấu hình video");
  let res: Response;
  try {
    res = await opsFetch()(OPENROUTER_VIDEOS_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${s.apiKey}` },
      body: JSON.stringify(buildVideoRequestBody(params, s)),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw netFail("openrouter", err);
  }
  if (!res.ok) throw providerFail("openrouter", res.status, await readErrorMessage(res));
  const j = (await res.json().catch(() => null)) as { id?: unknown; status?: unknown } | null;
  const id = String(j?.id ?? "").trim();
  if (!/^[A-Za-z0-9._:-]{1,120}$/.test(id)) throw new OpsError(502, "provider_error", "openrouter: không trả id tác vụ video");
  return { task_id: id, status: "pending" };
}

async function orGet(taskId: string): Promise<NormalizedStatus> {
  const s = orSettings();
  if (!isVideoConfigured(s)) throw new OpsError(503, "video_not_ready", "Cell chưa cấu hình video");
  let res: Response;
  try {
    res = await opsFetch()(`${OPENROUTER_VIDEOS_ENDPOINT}/${encodeURIComponent(taskId)}`, { headers: { authorization: `Bearer ${s.apiKey}` }, signal: AbortSignal.timeout(15_000) });
  } catch (err) {
    throw netFail("openrouter", err);
  }
  if (!res.ok) throw providerFail("openrouter", res.status, await readErrorMessage(res));
  const j = (await res.json().catch(() => null)) as { status?: unknown; unsigned_urls?: unknown; error?: unknown } | null;
  if (!j) throw new OpsError(502, "provider_error", "openrouter: phản hồi trạng thái không hợp lệ");
  const raw = String(j.status ?? "unknown").toLowerCase();
  const status = raw === "completed" ? "completed" : raw === "failed" || raw === "cancelled" || raw === "expired" ? "failed" : raw === "pending" ? "pending" : "processing";
  const url = Array.isArray(j.unsigned_urls) ? j.unsigned_urls.find((x): x is string => typeof x === "string" && /^https?:\/\//i.test(x)) : undefined;
  const err = typeof j.error === "string" ? j.error : (j.error as { message?: unknown } | undefined)?.message;
  return {
    success: true, task_id: taskId, status, progress: status === "completed" ? 100 : 0, video_url: status === "completed" ? (url ?? "") : "", image_url: "",
    output: null, error: status === "failed" ? String(err ?? `OpenRouter báo trạng thái ${raw}`).slice(0, 200) : "",
  };
}

/** poll theo nhà cung cấp đã tạo tác vụ (dùng chung cho `video/status` và `piapi/status`) */
export const pollTask = (row: TaskRow): Promise<NormalizedStatus> => (row.provider === "openrouter" ? orGet(row.task_id) : piapiGet(row.task_id));

// ── generate ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
function generateSpec(body: Record<string, unknown>): CreateSpec {
  const prompt = str(body.prompt, 4000);
  const image = httpUrl(body.image_url);
  if (!prompt && !image) throw new OpsError(422, "invalid_request", "Thiếu prompt hoặc image_url");
  if (body.image_url && !image) throw new OpsError(422, "invalid_request", "image_url không hợp lệ");
  const { provider, model } = pickProvider(str(body.model, 96));
  const duration = Number.isFinite(Number(body.duration)) && Number(body.duration) > 0 ? Math.min(120, Math.trunc(Number(body.duration))) : undefined;
  const aspect = str(body.aspect_ratio, 8);
  const motion = httpUrl(body.motion_reference_url);
  const common = { prompt, ...(duration ? { duration } : {}), ...(aspect ? { aspect_ratio: aspect } : {}) };
  let submit: CreateSpec["submit"];
  if (provider === "piapi") {
    const pb = buildPiapiVideoBody({ ...common, model, ...(image ? { image_url: image } : {}), ...(str(body.negative_prompt, 2000) ? { negative_prompt: str(body.negative_prompt, 2000) } : {}), ...(motion ? { motion_reference_url: motion } : {}), ...(body.with_audio === true ? { with_audio: true } : {}) });
    submit = () => piapiCreate(pb);
  } else {
    if (!prompt) throw new OpsError(422, "invalid_request", "Model này cần prompt");
    const resolution = body.resolution === "480p" || body.resolution === "720p" ? body.resolution : undefined;
    const p: VideoGenerateParams = {
      prompt,
      ...(duration ? { duration: Math.min(15, Math.max(4, duration)) } : {}),
      ...(resolution ? { resolution } : {}),
      ...((ASPECTS as readonly string[]).includes(aspect) ? { aspectRatio: aspect as VideoGenerateParams["aspectRatio"] } : {}),
      ...(body.with_audio !== undefined ? { generateAudio: body.with_audio === true } : {}),
    };
    submit = () => orCreate(p);
  }
  return {
    area: "video", op: "video.generate", tool: "video_generate", unit: "segment", units: Math.max(1, Math.ceil((duration ?? SEGMENT_S) / SEGMENT_S)), provider, model,
    requestHash: hashOf(["generate", provider, model, prompt, image, duration ?? 0, aspect, body.negative_prompt ?? "", motion, body.with_audio === true, body.resolution ?? ""]),
    notReadyCode: "video_not_ready", ready: () => (provider === "piapi" ? piapiReady() : openrouterVideoReady()), submit, extra: { model, provider },
  };
}

export async function runVideoCreate(op: (typeof VIDEO_OPS)[number], rawBody: unknown, ctx: CallCtx, h: (n: string) => string | undefined): Promise<OpResult> {
  try {
    const body = objectBody(rawBody);
    const c = opsCtxOf(ctx, h);
    if (op === "generate") return await runCreate(generateSpec(body), c);
    return await runCreate(piapiTaskSpec("video", op === "faceswap" ? "faceswap" : "kling-vto", body), c);
  } catch (err) {
    return toResult(err, ctx.keyId, `video.${op}`);
  }
}

export const runVideoStatus = (taskId: string, ctx: CallCtx): Promise<OpResult> => runStatus(taskId, ctx, pollTask);

/** `GET video/models` - các model cell chạy được (PiAPI nếu có khoá PiAPI; model OpenRouter đã cấu hình nếu có) */
export function videoModels(): { models: Record<string, { label: string; provider: Provider }> } {
  const models: Record<string, { label: string; provider: Provider }> = {};
  if (piapiReady()) for (const id of Object.keys(PIAPI_VIDEO_MODELS)) models[id] = { label: id, provider: "piapi" };
  if (openrouterVideoReady()) models[orSettings().model] = { label: orSettings().model, provider: "openrouter" };
  return { models };
}

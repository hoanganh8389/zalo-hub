/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B53 — `POST /wp/llm/v1/images/generations`: cell vẽ / sửa ảnh (Hub `/images/generations`)
//
// Dùng ĐÚNG client vẽ ảnh của tool `create_image` (images/image-generation-client.ts) + cấu hình tool ảnh đã cài ở cell (image_gen_*; mục đích `image`
// có `primary` thì thắng riêng TÊN model). Tính theo đơn vị: MỘT hàng sổ `tool` (create_image, unit `image`, units = số ảnh vẽ được, tool_kind builtin) -
// không có hàng `llm` (không token); giá tool ở bảng đơn giá của Hub. Vẽ hụt ⇒ hàng lỗi `units 0`. Cell chỉ dùng ẢNH ĐẦU TIÊN trong input_images làm ảnh gốc.
import { getImageSettings, isImageGenConfigured, type ImageGenSettings } from "../../config/runtime-image-settings.js";
import { generateImage, type GenerateImageParams, type GeneratedImage } from "../../images/image-generation-client.js";
import { veVoiMotLanThuLai } from "../../agent/tools/draw-image-with-one-retry.js";
import { isAllowed } from "../../brain-core/llm/model-allowed.js";
import { peekSnapshot } from "../../brain-core/entitlement/store.js";
import { purposeConfig } from "../../brain-core/platform/config-store.js";
import { downloadFromPublicUrl, type RemoteFile } from "../../shared/safe-remote-download.js";
import { GatewayError, sanitizeProviderMessage, type CallCtx, type JsonResult } from "../gateway.js";
import { asObject, clampInt, imageRefOf, invalid, MAX_IMAGE_BYTES, runOp, str, withSlot, type OpCtx } from "./shared.js";
import { ledgerTool, xTool } from "./tool-ledger.js";

export const IMAGES_MAX_N = 4;
export const IMAGES_MAX_PROMPT_CHARS = 4000;
export const IMAGES_MAX_INPUT_IMAGES = 4;

/** Cấu hình hiệu lực: tool ảnh của cell, tên model theo mục đích `image` nếu đặt */
export function imageSettings(): ImageGenSettings {
  const s = getImageSettings();
  const primary = (purposeConfig("image")?.primary ?? "").trim();
  return primary ? { ...s, model: primary } : s;
}
export const imagesReady = (): boolean => isImageGenConfigured(imageSettings());

// ── test seams ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
type Generate = (params: GenerateImageParams, settings: ImageGenSettings) => Promise<GeneratedImage>;
let generator: Generate = (p, s) => generateImage(p, s);
export function setImageGeneratorForTest(g: Generate | undefined): void {
  generator = g ?? ((p, s) => generateImage(p, s));
}
let refDownloader: (url: string) => Promise<RemoteFile> = (url) => downloadFromPublicUrl(url, { maxBytes: MAX_IMAGE_BYTES, timeoutMs: 30_000 });
export function setImageRefDownloaderForTest(d: ((url: string) => Promise<RemoteFile>) | undefined): void {
  refDownloader = d ?? ((url) => downloadFromPublicUrl(url, { maxBytes: MAX_IMAGE_BYTES, timeoutMs: 30_000 }));
}

export type ImagesInput = { prompt: string; n: number; model: string; inputImages: string[]; transparent: boolean };

/** Body như Hub nhận: `{prompt, model?, size?, n(1..4)=1, input_images?:[https URL | data:image URI], stream?, timeout?}`; `size` bị bỏ qua (model quyết định khổ ảnh) */
export function validateImages(body: unknown): ImagesInput {
  const b = asObject(body);
  const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
  if (!prompt) throw invalid("Thiếu prompt", "missing_prompt");
  if (prompt.length > IMAGES_MAX_PROMPT_CHARS) throw invalid(`prompt tối đa ${IMAGES_MAX_PROMPT_CHARS} ký tự`, "prompt_too_long");
  if (b.input_images !== undefined && !Array.isArray(b.input_images)) throw invalid("input_images phải là mảng");
  const refs = (Array.isArray(b.input_images) ? b.input_images : []).filter((x): x is string => typeof x === "string" && x !== "");
  if (refs.length > IMAGES_MAX_INPUT_IMAGES) throw invalid(`Tối đa ${IMAGES_MAX_INPUT_IMAGES} ảnh tham chiếu`, "too_many_input_images");
  for (const r of refs) {
    if (!r.startsWith("data:image/") && !/^https?:\/\/\S+$/i.test(r)) throw invalid("input_images chỉ nhận URL http(s) hoặc data:image/…;base64", "invalid_input_image");
    if (r.startsWith("data:")) imageRefOf({ url: r }); // 422 sớm khi quá 8 MB / mime lạ
  }
  return { prompt, n: clampInt(b.n, 1, 1, IMAGES_MAX_N), model: str(b.model, 191), inputImages: refs, transparent: b.transparent_background === true };
}

async function referenceImage(first: string | undefined): Promise<{ base64: string; mediaType: string } | undefined> {
  if (!first) return undefined;
  if (first.startsWith("data:")) {
    const ref = imageRefOf({ url: first })!;
    const comma = ref.url.indexOf(",");
    return { base64: ref.url.slice(comma + 1), mediaType: ref.mime };
  }
  let f: RemoteFile;
  try {
    f = await refDownloader(first);
  } catch (err) {
    const m = err instanceof Error ? err.message : String(err);
    if (/vượt giới hạn/i.test(m)) throw invalid(`Ảnh tham chiếu vượt ${MAX_IMAGE_BYTES} byte`, "image_too_large");
    throw new GatewayError(502, "media_fetch_failed", `Không tải được ảnh tham chiếu: ${sanitizeProviderMessage(m)}`);
  }
  if (!/^image\//i.test(f.mediaType)) throw invalid("Ảnh tham chiếu không phải ảnh", "unsupported_mime");
  return { base64: f.data.toString("base64"), mediaType: f.mediaType.toLowerCase() };
}

const MIME_OF: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

export async function runImages(input: ImagesInput, ctx: CallCtx): Promise<JsonResult> {
  return runOp("images", ctx, async (oc: OpCtx) => {
    const settings = imageSettings();
    if (!isImageGenConfigured(settings)) throw new GatewayError(503, "llm_not_ready", "Cell chưa cấu hình tool vẽ ảnh");
    const policy = peekSnapshot(ctx.keyId)?.model_policy ?? null;
    if (!isAllowed(settings.model, policy)) throw new GatewayError(403, "model_not_allowed", "Model không nằm trong danh sách cho phép của gói");
    const refImage = await referenceImage(input.inputImages[0]);
    const t0 = Date.now();
    const images: GeneratedImage[] = [];
    let lastErr = "";
    await withSlot(ctx.keyId, async () => {
      for (let i = 0; i < input.n; i++) {
        try {
          images.push(await veVoiMotLanThuLai((p) => generator(p, settings), { prompt: input.prompt, refImage, transparentBackground: input.transparent }, () => undefined));
        } catch (err) {
          lastErr = sanitizeProviderMessage(err instanceof Error ? err.message : String(err));
          break; // lỗi giữa chừng: giữ những ảnh đã vẽ được, ngừng vẽ tiếp
        }
      }
    });
    const latency = Date.now() - t0;
    if (images.length === 0) {
      await ledgerTool(oc, { tool: "create_image", provider: "image_gen", model: settings.model, unit: "image", units: 0, ok: false, latencyMs: latency, errorCode: "image_error" });
      throw new GatewayError(502, "provider_error", `image: ${lastErr || "provider không trả về ảnh"}`);
    }
    const seq = await ledgerTool(oc, { tool: "create_image", provider: "image_gen", model: settings.model, unit: "image", units: images.length, ok: true, latencyMs: latency });
    const data = images.map((im) => ({ b64_json: im.data.toString("base64"), mime_type: MIME_OF[im.ext] ?? "image/jpeg" }));
    return {
      success: true,
      image_url: "",
      b64_json: data[0]!.b64_json,
      data,
      model: settings.model,
      count: data.length,
      requested: input.n,
      latency_ms: latency,
      x_bizcity: xTool(oc, seq, settings.model, "create_image", "image", images.length),
    };
  });
}

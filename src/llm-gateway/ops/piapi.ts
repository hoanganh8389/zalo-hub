/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B56 — cổng PiAPI của cell (cell-llm@1): faceswap · kling-vto · image-task + status
//
// Giữ ngữ nghĩa Hub `piapi/router/v1`: faceswap {swap_image, target_image}; kling-vto {human_image, cloth_image}; image-task {operation:'remove_background', input:{image_url},
// options:{rmbg_model?}} → tác vụ BẤT ĐỒNG BỘ (202 + task_id); Hub poll `GET piapi/status/:task_id`. Cùng một lõi với `video/faceswap` và `video/kling-vto` (một hàm, hai vùng).
// Cell KHÔNG tự tải ảnh (PiAPI tải) ⇒ không có SSRF phía cell; chỉ kiểm URL https công khai (không user:pass, không localhost / IP riêng) cho image-task như Hub. Kiểm MIME / kích thước ảnh
// của Hub (tải thử ≤ 10 MB) KHÔNG nhân bản: ảnh hỏng thì tác vụ `failed` ở nhà cung cấp (đã tính tiền lúc gửi - xem tasks.ts, không hoàn).
// Tính tiền: MỘT hàng sổ `tool` (1 task) lúc gửi THÀNH CÔNG: piapi_faceswap · piapi_kling_vto · piapi_image_task; model ghi = thao tác (face-swap · kling-vto · remove_background).
import type { CallCtx } from "../gateway.js";
import { OpsError, hashOf, httpUrl, objectBody, opsCtxOf, str, toResult, type OpResult } from "./common.js";
import { piapiCreate, piapiReady } from "./piapi-client.js";
import { runCreate, runStatus, type CreateSpec } from "./tasks.js";
import { pollTask } from "./video.js";

export const PIAPI_OPS = ["faceswap", "kling-vto", "image-task"] as const;
export type PiapiOp = (typeof PIAPI_OPS)[number];
export const IMAGE_OPERATIONS = ["remove_background"] as const;

/** vùng `piapi` sẵn sàng khi có khoá PiAPI */
export const piapiAreaReady = (): boolean => piapiReady();

/** https công khai: không user:pass, không localhost, không IP literal thuộc dải riêng / loopback / link-local */
export function isPublicHttps(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const h = u.hostname.toLowerCase().replace(/\.$/, "");
  if (h === "" || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return false;
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return !(a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224);
  }
  if (h.startsWith("[") || h.includes(":")) return false; // IPv6 literal: không nhận
  return true;
}

/**
 * Đặc tả tạo tác vụ PiAPI. `area` chỉ quyết định tên vùng ghi ở gateway_tasks + không gian idempotency (`video.faceswap` ≠ `piapi.faceswap`), còn tool / đơn vị giống nhau.
 */
export function piapiTaskSpec(area: "video" | "piapi", op: "faceswap" | "kling-vto" | "image-task", body: Record<string, unknown>): CreateSpec {
  const base = { area, provider: "piapi", unit: "task" as const, units: 1, notReadyCode: "piapi_not_ready", ready: piapiReady };
  if (op === "faceswap") {
    const swap = httpUrl(body.swap_image);
    const target = httpUrl(body.target_image);
    if (!swap || !target) throw new OpsError(422, "invalid_request", "Cần swap_image và target_image (URL)");
    return { ...base, op: `${area}.faceswap`, tool: "piapi_faceswap", model: "face-swap", requestHash: hashOf(["faceswap", swap, target]), extra: { operation: "faceswap" },
      submit: () => piapiCreate({ model: "Qubico/image-toolkit", task_type: "face-swap", input: { swap_image: swap, target_image: target } }) };
  }
  if (op === "kling-vto") {
    const human = httpUrl(body.human_image);
    const cloth = httpUrl(body.cloth_image);
    if (!human || !cloth) throw new OpsError(422, "invalid_request", "Cần human_image và cloth_image (URL)");
    return { ...base, op: `${area}.kling_vto`, tool: "piapi_kling_vto", model: "kling-vto", requestHash: hashOf(["vto", human, cloth]), extra: { operation: "kling-vto" },
      submit: () => piapiCreate({ model: "kling", task_type: "kolors-virtual-try-on", input: { human_image: human, cloth_image: cloth } }) };
  }
  const operation = str(body.operation, 40).toLowerCase();
  if (!(IMAGE_OPERATIONS as readonly string[]).includes(operation)) throw new OpsError(422, "unsupported_operation", "Tác vụ ảnh chưa được hỗ trợ", { hint: `Hỗ trợ: ${IMAGE_OPERATIONS.join(", ")}` });
  const input = body.input && typeof body.input === "object" ? (body.input as Record<string, unknown>) : {};
  const image = str(input.image_url, 2048);
  if (!isPublicHttps(image)) throw new OpsError(422, "invalid_input_image", "input.image_url phải là URL https công khai");
  const opts = body.options && typeof body.options === "object" ? (body.options as Record<string, unknown>) : {};
  const rmbg = /^[A-Za-z0-9._-]{1,40}$/.test(str(opts.rmbg_model, 40)) ? str(opts.rmbg_model, 40) : "RMBG-2.0";
  return { ...base, area: "piapi", op: "piapi.image_task", tool: "piapi_image_task", model: operation, requestHash: hashOf(["image", operation, image, rmbg]), extra: { operation },
    submit: () => piapiCreate({ model: "Qubico/image-toolkit", task_type: "background-remove", input: { image, rmbg_model: rmbg } }) };
}

export async function runPiapiCreate(op: PiapiOp, rawBody: unknown, ctx: CallCtx, h: (n: string) => string | undefined): Promise<OpResult> {
  try {
    return await runCreate(piapiTaskSpec("piapi", op, objectBody(rawBody)), opsCtxOf(ctx, h));
  } catch (err) {
    return toResult(err, ctx.keyId, `piapi.${op}`);
  }
}

export const runPiapiStatus = (taskId: string, ctx: CallCtx): Promise<OpResult> => runStatus(taskId, ctx, pollTask);

import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { isOpenAiDirect, openAiBodyCompat, openAiModelId } from "../brain-core/llm/openai-direct.js"; // [2026-11-26 Johnny Chu - Chu Hoàng Anh] OpenAI trực tiếp
import { streamText } from "ai";
import { chayStream } from "./stream-text-result.js";
import {
  getVisionSettings,
  isSidecarConfigured,
  type VisionSidecarSettings,
} from "../config/runtime-vision-settings.js";
import {
  getImageDescription,
  saveImageDescription,
} from "../conversation/image-description-store.js";
import { createLogger } from "../shared/logger.js";
import { sumUsage, usageMetadataExtractor, type UsageReading } from "../brain-core/usage/read-usage.js";
import { recordSideCallUsage } from "../brain-core/usage/record.js";

/**
 * "Mắt thuê" cho model chính không đọc được ảnh: gọi model vision phụ (thường
 * Gemini free qua endpoint OpenAI-compatible) mô tả ảnh thành text MỘT lần,
 * cache vào DB - model chính và mọi lượt sau chỉ đọc text.
 *
 * Học text-mode của Hermes (agent/image_routing.py): mô tả ngay lúc dùng, cache
 * theo ảnh, prompt ép chép nguyên văn chữ + số vì use case chính của bot là đọc
 * vé số/hóa đơn/chứng từ - mô tả chung chung là vô dụng với việc dính tiền.
 */

const log = createLogger("vision-sidecar");

/** Prompt cố định - đổi là mô tả cache cũ vẫn dùng được nên không cần version */
const DESCRIBE_PROMPT =
  "Mô tả chi tiết ảnh này bằng tiếng Việt cho một AI khác không xem được ảnh. " +
  "BẮT BUỘC: chép NGUYÊN VĂN mọi chữ và con số nhìn thấy trong ảnh (số vé, mã, " +
  "ngày tháng, tên, giá tiền, biển số...), tách phần chữ và phần số đúng như in. " +
  "Sau đó tả bố cục, vật thể, người, màu sắc. Không suy diễn thông tin không có trong ảnh.";

/**
 * Trần token cho một lượt mô tả ảnh. 1024 (số cũ) đủ cho ảnh thường nhưng
 * KHÔNG đủ với ảnh nhiều chữ - menu, bảng giá, danh sách, ảnh chụp màn hình -
 * vì prompt bắt chép nguyên văn mọi chữ và số. Tiếng Việt có dấu ~2.7 ký tự
 * mỗi token nên 2048 tương đương ~5.500 ký tự mô tả, đủ cho ảnh dày chữ.
 */
const DESCRIBE_MAX_TOKENS = 2048;

export type SidecarImage = {
  base64: string;
  mediaType: string;
  /** Đường dẫn media làm khóa cache; không có (ảnh chưa persist được) thì mô tả không cache */
  cacheKey?: string;
};

/**
 * Kết quả một lượt gọi sidecar. `truncated` là thứ bắt buộc phải có: mô tả bị
 * cắt giữa chừng mà đem cache thì bản cụt sống VĨNH VIỄN, mọi lượt sau đều đọc
 * nó và không ai biết vì sao bot trả lời thiếu.
 *
 * `usage` (PHASE-0.85 §Z4.7b) - tuỳ chọn: chỉ `defaultCaller` điền (đọc qua
 * `usageMetadataExtractor`); caller test tiêm vào không cần biết field này,
 * thiếu nó chỉ có nghĩa "không ghi usage" chứ không vỡ test cũ.
 */
export type SidecarResult = { text: string; truncated: boolean; usage?: UsageReading | null };

export type SidecarCaller = (
  settings: VisionSidecarSettings,
  image: SidecarImage,
  prompt: string,
) => Promise<SidecarResult>;

/**
 * Định danh để ghi usage (PHASE-0.85 §Z4.7b, S85-A6) - KHÔNG phải cổng quyền
 * (cổng quyền đã chạy TRƯỚC ở nơi gọi: Z2 cho tool `read_image`, gate riêng
 * cho đường tự động mô tả ảnh trong tài liệu). `tenantId <= 0` (chủ cell) thì
 * `recordSideCallUsage` tự bỏ qua, không cần kiểm ở đây.
 */
export type VisionIdentity = { tenantId: number; accountId: string; turnId?: number };

async function ghiUsageSidecar(identity: VisionIdentity | undefined, model: string, usage: UsageReading | null | undefined, startedAt: number, err?: unknown): Promise<void> {
  if (!identity) return;
  await recordSideCallUsage({
    tenantId: identity.tenantId,
    accountId: identity.accountId,
    purpose: "vision",
    model,
    usage: usage ?? null,
    startedAt,
    turnId: identity.turnId,
    provider: "vision_sidecar",
    isError: !!err,
    errorCode: err instanceof Error ? err.constructor.name || "error" : err ? "error" : undefined,
  });
}

/** Đường gọi thật - tách ra để test tiêm caller giả, không chạm mạng */
const defaultCaller: SidecarCaller = async (settings, image, prompt) => {
  const provider = createOpenAICompatible({
    name: "vision-sidecar",
    baseURL: settings.baseUrl,
    apiKey: settings.apiKey,
    // [2026-11-26 Johnny Chu - Chu Hoàng Anh] OpenAI trực tiếp: model mới từ chối max_tokens (openai-direct.ts)
    ...(isOpenAiDirect(settings.baseUrl) ? { transformRequestBody: openAiBodyCompat } : {}),
    // PHASE-0.85 §Z4.7b (S85-A6): cùng cách đọc `usage.cost` của OpenRouter mà
    // `tenant-model.ts` dùng cho lượt agent chính - sidecar cũng qua OpenRouter
    // nên cùng hình dạng `usage` ở chunk SSE cuối.
    metadataExtractor: usageMetadataExtractor,
  });
  // Streaming như mọi lời gọi LLM khác trong dự án. Sidecar hiện trỏ thẳng
  // Gemini nên không dính 524 của Cloudflare, NHƯNG base URL là thứ chỉnh được
  // từ dashboard - trỏ nó về router là dính ngay. Giữ một bất biến "không còn
  // lời gọi LLM non-stream nào" rẻ hơn việc nhớ chỗ nào đang được miễn và vì sao.
  const result = await chayStream((onError) =>
    streamText({
      model: provider(isOpenAiDirect(settings.baseUrl) ? openAiModelId(settings.model) : settings.model),
      messages: [
        {
          role: "user",
          content: [
            { type: "file", data: image.base64, mediaType: image.mediaType },
            { type: "text", text: prompt },
          ],
        },
      ],
      maxOutputTokens: DESCRIBE_MAX_TOKENS,
      maxRetries: 1,
      onError,
    }),
  );
  // finishReason "length" = model đang viết dở thì chạm trần token
  return { text: result.text.trim(), truncated: result.finishReason === "length", usage: sumUsage(result.steps) };
};

/**
 * Mô tả 1 ảnh, ưu tiên cache. Lỗi (sidecar chết, hết quota, ảnh hỏng) trả null -
 * caller tự quyết nói gì với model chính; KHÔNG throw để một ảnh hỏng không
 * giết cả lượt trả lời.
 */
export async function describeImage(
  image: SidecarImage,
  call: SidecarCaller = defaultCaller,
  identity?: VisionIdentity,
): Promise<string | null> {
  if (image.cacheKey) {
    const cached = await getImageDescription(image.cacheKey);
    if (cached) return cached; // cache hit = không gọi provider, không có gì để ghi usage
  }

  const settings = getVisionSettings();
  if (!isSidecarConfigured(settings)) return null;

  const startedAt = Date.now();
  try {
    const { text: description, truncated, usage } = await call(settings.sidecar, image, DESCRIBE_PROMPT);
    await ghiUsageSidecar(identity, settings.sidecar.model, usage, startedAt);
    if (!description) return null;
    // Mô tả cụt vẫn DÙNG được cho lượt này (có còn hơn không), nhưng TUYỆT ĐỐI
    // không cache: bản cụt sẽ sống mãi và mọi lượt sau đều đọc phải nó
    if (image.cacheKey && !truncated) {
      await saveImageDescription(image.cacheKey, description, settings.sidecar.model);
    }
    if (truncated) {
      log.warn(
        { cacheKey: image.cacheKey, chars: description.length },
        "Mô tả ảnh bị cắt vì chạm trần token - dùng tạm, KHÔNG cache. Cân nhắc nâng DESCRIBE_MAX_TOKENS",
      );
    } else {
      log.info(
        { cacheKey: image.cacheKey, model: settings.sidecar.model, chars: description.length },
        "Sidecar đã mô tả ảnh",
      );
    }
    return description;
  } catch (err) {
    await ghiUsageSidecar(identity, settings.sidecar.model, null, startedAt, err);
    log.warn({ cacheKey: image.cacheKey, err }, "Sidecar mô tả ảnh thất bại - bỏ qua ảnh này");
    return null;
  }
}

/**
 * Mô tả trước (và cache) các ảnh đã lưu trong data/media - dùng cho ảnh history
 * sắp được nạp lại vào context. Ảnh load không được (file đã dọn) bỏ qua êm.
 */
export async function ensureDescriptionsFor(
  relPaths: string[],
  loadImage: (relPath: string) => { base64: string; mediaType: string } | null,
  call: SidecarCaller = defaultCaller,
  identity?: VisionIdentity,
): Promise<void> {
  for (const relPath of relPaths) {
    if (await getImageDescription(relPath)) continue;
    const stored = loadImage(relPath);
    if (!stored) continue;
    await describeImage({ ...stored, cacheKey: relPath }, call, identity);
  }
}

/**
 * Hỏi sidecar MỘT CÂU CỤ THỂ về ảnh (tool read_image) - khác describeImage:
 * prompt là chính câu hỏi của agent, KHÔNG cache (mỗi câu mỗi khác, mô tả
 * chung đã có cache riêng). Ném lỗi để tool tự diễn giải cho model.
 */
export async function askAboutImage(
  image: SidecarImage,
  question: string,
  call: SidecarCaller = defaultCaller,
  identity?: VisionIdentity,
): Promise<string> {
  const settings = getVisionSettings();
  if (!isSidecarConfigured(settings)) {
    throw new Error("Chưa cấu hình đủ base URL + model + API key cho sidecar");
  }
  const prompt =
    "Trả lời câu hỏi sau về ảnh bằng tiếng Việt, chính xác theo những gì nhìn thấy, " +
    `không suy diễn thông tin không có trong ảnh: ${question}`;
  const startedAt = Date.now();
  let truncated: boolean;
  let answer: string;
  try {
    const r = await call(settings.sidecar, image, prompt);
    await ghiUsageSidecar(identity, settings.sidecar.model, r.usage, startedAt);
    answer = r.text;
    truncated = r.truncated;
  } catch (err) {
    await ghiUsageSidecar(identity, settings.sidecar.model, null, startedAt, err);
    throw err;
  }
  log.info(
    { model: settings.sidecar.model, question: question.slice(0, 100), chars: answer.length, truncated },
    "Sidecar trả lời câu hỏi về ảnh",
  );
  // Câu trả lời không cache nên cụt chỉ hại lượt này - nói thật để model biết
  // phần sau còn thiếu, đừng kết luận chắc nịch từ dữ liệu dở dang
  return truncated ? `${answer}\n\n(Phần mô tả bị cắt vì quá dài - có thể còn chi tiết chưa liệt kê.)` : answer;
}

/** 1x1 PNG trắng - đủ để nút "Test sidecar" chứng minh đường vision chạy thật */
const TEST_PIXEL_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** Gọi sidecar với ảnh test tí hon - trả lỗi nguyên văn cho UI hiển thị */
export async function testSidecar(call: SidecarCaller = defaultCaller): Promise<string> {
  return (await testSidecarMeasured(call)).text;
}

/** [2026-10-13 09:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B36 (G8): như `testSidecar` nhưng trả thêm model + usage để route ghi sổ cái (tenant 0, dashboard_test) */
export async function testSidecarMeasured(call: SidecarCaller = defaultCaller): Promise<{ text: string; model: string; usage: UsageReading | null }> {
  const settings = getVisionSettings();
  if (!isSidecarConfigured(settings)) {
    throw new Error("Chưa cấu hình đủ base URL + model + API key cho sidecar");
  }
  const { text, usage } = await call(
    settings.sidecar,
    { base64: TEST_PIXEL_PNG_BASE64, mediaType: "image/png" },
    DESCRIBE_PROMPT,
  );
  return { text, model: settings.sidecar.model, usage: usage ?? null };
}

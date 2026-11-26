/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-11-26 Johnny Chu - Chu Hoàng Anh] Nút "Thử" của TỪNG mục đích trên trang "Mô hình theo mục đích": gọi THẬT một lần đúng kiểu mục đích đó cần, bằng khoá của chế độ đang xem,
// rồi nói ĐẠT / KHÔNG ĐẠT kèm lý do cụ thể. Kiểm được điều mà "Test kết nối" chung không kiểm:
//   chữ (chat, fast, router, summary, bot_zalo…)  một lượt ngắn, kèm đúng mức suy nghĩ của hàng (bắt lỗi 400 vì reasoning_effort / max_tokens như ca 25/11)
//   json                                           trả JSON đọc được
//   vision / ocr                                   gửi ảnh có dãy số 4217 và KIỂM model đọc ra đúng dãy đó (nhận ảnh chưa đủ, phải đọc được)
//   embedding                                      /embeddings, báo số chiều vector
//   transcribe                                     STT riêng (platform_stt_*) với WAV im lặng: kiểm endpoint + model + khoá, không tốn đáng kể
//   image                                          vẽ một ảnh nhỏ chất lượng thấp (TỐN TIỀN ~0.01-0.05 USD) nên đòi xác nhận
//   rerank                                         không có API tương ứng ⇒ nói rõ
// Gọi không-stream (khác bot, vốn stream) để kết quả gọn; thân yêu cầu dùng cùng bộ chuyển đổi OpenAI trực tiếp của bot (openai-direct.ts).
import { isOpenAiDirect, openAiBodyCompat, openAiModelId, openAiReasoningEffort, openAiSupportsReasoning } from "../brain-core/llm/openai-direct.js";
import { makeDigitsPng, makeSilentWav } from "./test-media.js";

export type Reasoning = "off" | "low" | "medium" | "high";

export type PurposeTestInput = {
  purpose: string;
  /** model của hàng (đang gõ, có thể chưa lưu); rỗng = model mặc định của chế độ */
  model: string;
  reasoning: Reasoning;
  /** khoá + địa chỉ của chế độ đang xem (chữ / json / vision / ocr / embedding) */
  creds: { baseUrl: string; apiKey: string } | null;
  /** đồng ý tốn tiền (chỉ `image`) */
  confirm: boolean;
};

export type PurposeTestResult = {
  ok: boolean;
  purpose: string;
  via: "chat" | "embeddings" | "stt" | "image" | "none";
  model: string;
  ms: number;
  /** một câu cho người dùng: ĐẠT thì nói đã thấy gì, KHÔNG ĐẠT thì nói vì sao và làm gì */
  detail: string;
  /** cần xác nhận tốn tiền trước khi chạy (chưa gọi nhà cung cấp) */
  needs_confirm?: boolean;
};

export type PurposeTestDeps = {
  fetchImpl?: typeof fetch;
  /** STT riêng: trả null nếu chưa cấu hình */
  stt?: () => { baseUrl: string; model: string; apiKey: string } | null;
  transcribe?: (audio: Buffer, name: string, cfg: { baseUrl: string; model: string; apiKey: string }) => Promise<string>;
  /** vẽ ảnh nhỏ bằng cấu hình tool ảnh; trả null nếu chưa cấu hình */
  image?: (model: string) => Promise<{ bytes: number; ext: string; model: string } | { error: string } | null>;
};

export const TEST_DIGITS = "4217";

/** Cắt câu lỗi nhà cung cấp cho gọn và không lộ khoá */
function clean(s: string, max = 220): string {
  return s.replace(/(sk-[A-Za-z0-9_-]{6,}|Bearer\s+\S+)/g, "***").replace(/\s+/g, " ").trim().slice(0, max);
}

async function errorOf(res: Response): Promise<string> {
  const raw = await res.text().catch(() => "");
  try {
    const j = JSON.parse(raw) as { error?: { message?: unknown } | string; message?: unknown };
    const m = typeof j.error === "object" && j.error ? j.error.message : j.error ?? j.message;
    if (m) return `HTTP ${res.status}: ${clean(String(m))}`;
  } catch {
    /* không phải JSON */
  }
  return `HTTP ${res.status}${raw ? `: ${clean(raw)}` : ""}`;
}

const root = (baseUrl: string): string => baseUrl.trim().replace(/\/+$/, "");

type ChatOut = { ok: true; text: string; usage: string } | { ok: false; error: string };

async function chat(creds: { baseUrl: string; apiKey: string }, model: string, reasoning: Reasoning, messages: unknown[], fetchImpl: typeof fetch, maxTokens: number): Promise<ChatOut> {
  const direct = isOpenAiDirect(creds.baseUrl);
  const id = direct ? openAiModelId(model) : model;
  let body: Record<string, unknown> = { model: id, messages, max_tokens: maxTokens, stream: false };
  // mức suy nghĩ của hàng: cùng luật với bot (OpenAI trực tiếp chỉ gửi cho model suy nghĩ, xhigh ⇒ high; OpenRouter gửi nguyên)
  const effort = direct ? (openAiSupportsReasoning(id) ? openAiReasoningEffort(reasoning) : undefined) : reasoning === "off" ? undefined : reasoning;
  if (effort) body.reasoning_effort = effort;
  if (direct) body = openAiBodyCompat(body);
  try {
    const res = await fetchImpl(`${root(creds.baseUrl)}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${creds.apiKey}`, ...(direct ? {} : { "X-Title": "BizCity zalo-hub" }) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) return { ok: false, error: await errorOf(res) };
    const j = (await res.json().catch(() => null)) as { choices?: { message?: { content?: unknown } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } } | null;
    const c = j?.choices?.[0]?.message?.content;
    const text = typeof c === "string" ? c : Array.isArray(c) ? c.map((p: { text?: string }) => p?.text ?? "").join("") : "";
    const u = j?.usage;
    return { ok: true, text: text.trim(), usage: u ? `${u.prompt_tokens ?? "?"}→${u.completion_tokens ?? "?"} token` : "" };
  } catch (err) {
    const n = err instanceof Error ? err.name : "";
    return { ok: false, error: n === "TimeoutError" || n === "AbortError" ? "quá 60 giây không trả lời" : clean(err instanceof Error ? err.message : String(err)) };
  }
}

export async function runPurposeTest(input: PurposeTestInput, deps: PurposeTestDeps = {}): Promise<PurposeTestResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const t0 = Date.now();
  const base = { purpose: input.purpose, model: input.model };
  const done = (ok: boolean, via: PurposeTestResult["via"], detail: string, extra: Partial<PurposeTestResult> = {}): PurposeTestResult => ({ ok, ...base, via, ms: Date.now() - t0, detail, ...extra });
  const p = input.purpose;

  if (p === "rerank") return done(false, "none", "Không có API xếp hạng lại của OpenAI. Để trống: Cell tự dùng cách khác.");

  if (p === "transcribe") {
    const stt = deps.stt?.() ?? null;
    if (!stt) return done(false, "stt", "Chưa cấu hình STT riêng. Vào trang Khoá công cụ ▸ giọng (STT): Base URL https://api.openai.com, model gpt-4o-mini-transcribe, khoá OpenAI.", { model: "" });
    try {
      const text = await (deps.transcribe ?? (() => Promise.reject(new Error("thiếu bộ phiên âm"))))(makeSilentWav(), "silence.wav", stt);
      return done(true, "stt", `STT ${stt.model} trả lời được (file im lặng nên văn bản rỗng${text ? `, nhưng nhận được "${clean(text, 40)}"` : ""} là bình thường).`, { model: stt.model });
    } catch (err) {
      return done(false, "stt", `STT ${stt.model} lỗi: ${clean(err instanceof Error ? err.message : String(err))}`, { model: stt.model });
    }
  }

  if (p === "image") {
    if (!input.confirm) return done(false, "image", "Thử vẽ một ảnh nhỏ chất lượng thấp tốn khoảng 0.01–0.05 USD. Bấm xác nhận để chạy.", { needs_confirm: true });
    const r = (await deps.image?.(input.model)) ?? null;
    if (!r) return done(false, "image", "Chưa cấu hình tool vẽ ảnh. Vào trang Khoá công cụ ▸ ảnh (Vẽ ảnh): Base URL https://api.openai.com, model gpt-image-1, khoá OpenAI.");
    if ("error" in r) return done(false, "image", `Vẽ ảnh lỗi: ${clean(r.error)}`);
    return done(true, "image", `Vẽ được ảnh ${r.ext.toUpperCase()} ${Math.round(r.bytes / 1024)} KB bằng ${r.model}.`, { model: r.model });
  }

  // các mục đích còn lại cần khoá + địa chỉ của chế độ đang xem
  if (!input.creds) return done(false, "none", "Chưa có khoá API cho chế độ này. Nhập khoá ở thẻ khoá phía trên rồi bấm Lưu khoá.");
  if (!input.model.trim()) return done(false, "none", "Hàng này chưa có model (ô trống). Điền model rồi thử lại, hoặc bấm Đặt về bộ mặc định.");

  if (p === "embedding") {
    const direct = isOpenAiDirect(input.creds.baseUrl);
    try {
      const res = await fetchImpl(`${root(input.creds.baseUrl)}/embeddings`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${input.creds.apiKey}` },
        body: JSON.stringify({ model: direct ? openAiModelId(input.model) : input.model, input: "xin chào" }),
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) return done(false, "embeddings", `Embedding lỗi: ${await errorOf(res)}`);
      const j = (await res.json().catch(() => null)) as { data?: { embedding?: number[] }[] } | null;
      const dim = j?.data?.[0]?.embedding?.length ?? 0;
      return dim > 0 ? done(true, "embeddings", `Embedding ${direct ? openAiModelId(input.model) : input.model} cho vector ${dim} chiều.`) : done(false, "embeddings", "Embedding trả 200 nhưng không có vector.");
    } catch (err) {
      return done(false, "embeddings", `Embedding lỗi: ${clean(err instanceof Error ? err.message : String(err))}`);
    }
  }

  if (p === "vision" || p === "ocr") {
    const png = makeDigitsPng(TEST_DIGITS).toString("base64");
    const r = await chat(
      input.creds,
      input.model,
      input.reasoning,
      [{ role: "user", content: [{ type: "text", text: "Trong ảnh có dãy chữ số nào? Chỉ trả lời đúng dãy số, không thêm gì." }, { type: "image_url", image_url: { url: `data:image/png;base64,${png}` } }] }],
      fetchImpl,
      800,
    );
    if (!r.ok) return done(false, "chat", `Gửi ảnh lỗi: ${r.error}`);
    const got = r.text.replace(/\D/g, "");
    return got.includes(TEST_DIGITS)
      ? done(true, "chat", `Đọc đúng ảnh: dãy "${TEST_DIGITS}" (${r.usage}).`)
      : done(false, "chat", `Nhận ảnh nhưng đọc sai: trả "${clean(r.text, 60) || "(rỗng)"}", đáng lẽ "${TEST_DIGITS}". Model này có thể không nhìn được ảnh.`);
  }

  if (p === "json") {
    const r = await chat(input.creds, input.model, input.reasoning, [{ role: "user", content: 'Trả về DUY NHẤT một đối tượng JSON {"ok":true,"n":7}, không thêm chữ nào khác, không dùng ```.' }], fetchImpl, 800);
    if (!r.ok) return done(false, "chat", `Lỗi: ${r.error}`);
    try {
      const j = JSON.parse(r.text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")) as { ok?: unknown };
      return j && j.ok === true ? done(true, "chat", `Trả JSON đọc được (${r.usage}).`) : done(false, "chat", `Trả JSON nhưng sai nội dung: ${clean(r.text, 80)}`);
    } catch {
      return done(false, "chat", `Không trả JSON đọc được: ${clean(r.text, 80) || "(rỗng)"}`);
    }
  }

  // chữ (mọi mục đích còn lại, kể cả mục đích lạ)
  const r = await chat(input.creds, input.model, input.reasoning, [{ role: "user", content: "Trả lời đúng 1 từ: ok" }], fetchImpl, 800);
  if (!r.ok) return done(false, "chat", `Lỗi: ${r.error}`);
  return r.text
    ? done(true, "chat", `Trả lời "${clean(r.text, 40)}"${input.reasoning !== "off" ? ` (suy nghĩ ${input.reasoning})` : ""}${r.usage ? `, ${r.usage}` : ""}.`)
    : done(false, "chat", "Nhà cung cấp trả 200 nhưng không có chữ nào (model dùng hết token vào suy nghĩ ẩn?). Giảm mức suy nghĩ hoặc đổi model.");
}

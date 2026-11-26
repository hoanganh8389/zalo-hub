import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inflateSync } from "node:zlib";
import { makeDigitsPng, makeSilentWav } from "./test-media.js";
import { runPurposeTest, TEST_DIGITS, type PurposeTestInput } from "./purpose-test.js";

/**
 * [2026-11-26 Johnny Chu - Chu Hoàng Anh] Nút "Thử" từng mục đích: dữ liệu thử đúng định dạng, và mỗi loại thử gọi đúng endpoint / đúng dạng body,
 * báo ĐẠT / KHÔNG ĐẠT bằng một câu hiểu được. Nhà cung cấp giả (fetch giả), không gọi mạng.
 */

const OA = { baseUrl: "https://api.openai.com/v1", apiKey: "sk-test-123456789" };
const input = (over: Partial<PurposeTestInput>): PurposeTestInput => ({ purpose: "chat", model: "gpt-4.1-mini", reasoning: "off", creds: OA, confirm: false, ...over });

type Call = { url: string; body: Record<string, unknown> };
function fake(reply: (call: Call) => Response): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> };
    calls.push(call);
    return reply(call);
  }) as typeof fetch;
  return { fetchImpl, calls };
}
const chatOk = (text: string) => new Response(JSON.stringify({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 10, completion_tokens: 3 } }), { status: 200 });

describe("test-media", () => {
  it("PNG hợp lệ: chữ ký, IHDR đúng kích thước, IDAT giải nén ra đúng số byte", () => {
    const png = makeDigitsPng("4217");
    assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const w = png.readUInt32BE(16);
    const h = png.readUInt32BE(20);
    assert.equal(w, 8 * 2 + (4 * 3 + 3) * 8);
    assert.equal(h, 8 * 2 + 5 * 8);
    const idatAt = png.indexOf("IDAT");
    const len = png.readUInt32BE(idatAt - 4);
    assert.equal(inflateSync(png.subarray(idatAt + 4, idatAt + 4 + len)).length, h * (1 + w));
  });
  it("PNG chỉ nhận chữ số", () => assert.throws(() => makeDigitsPng("abc")));
  it("WAV 16 bit mono: đầu RIFF, kích thước khớp", () => {
    const wav = makeSilentWav(1, 16000);
    assert.equal(wav.subarray(0, 4).toString(), "RIFF");
    assert.equal(wav.subarray(8, 12).toString(), "WAVE");
    assert.equal(wav.length, 44 + 32000);
    assert.equal(wav.readUInt32LE(40), 32000);
  });
});

describe("runPurposeTest", () => {
  it("chữ: gọi chat/completions OpenAI trực tiếp với max_completion_tokens khi model gpt-5/6", async () => {
    const f = fake(() => chatOk("ok"));
    const r = await runPurposeTest(input({ model: "gpt-6-luna", reasoning: "low" }), { fetchImpl: f.fetchImpl });
    assert.equal(r.ok, true);
    assert.match(f.calls[0]!.url, /api\.openai\.com\/v1\/chat\/completions$/);
    assert.ok("max_completion_tokens" in f.calls[0]!.body);
    assert.ok(!("max_tokens" in f.calls[0]!.body));
    assert.equal(f.calls[0]!.body.reasoning_effort, "low");
  });
  it("chữ: model cũ (gpt-4o-mini) vẫn dùng max_completion_tokens (OpenAI nhận cho mọi model chat) và không có reasoning_effort", async () => {
    const f = fake(() => chatOk("ok"));
    await runPurposeTest(input({ model: "gpt-4o-mini", reasoning: "high" }), { fetchImpl: f.fetchImpl });
    assert.ok("max_completion_tokens" in f.calls[0]!.body);
    assert.ok(!("reasoning_effort" in f.calls[0]!.body));
  });
  it("chữ: nhà cung cấp lỗi 401 ⇒ KHÔNG ĐẠT, không lộ khoá", async () => {
    const f = fake(() => new Response(JSON.stringify({ error: { message: "Incorrect API key provided: sk-test-123456789" } }), { status: 401 }));
    const r = await runPurposeTest(input({}), { fetchImpl: f.fetchImpl });
    assert.equal(r.ok, false);
    assert.ok(!r.detail.includes("sk-test-123456789"));
  });
  it("chữ: 200 nhưng rỗng ⇒ KHÔNG ĐẠT, nói về suy nghĩ ẩn", async () => {
    const f = fake(() => chatOk(""));
    const r = await runPurposeTest(input({ model: "gpt-6-luna" }), { fetchImpl: f.fetchImpl });
    assert.equal(r.ok, false);
    assert.match(r.detail, /suy nghĩ/);
  });
  it("không có khoá ⇒ KHÔNG ĐẠT, không gọi mạng", async () => {
    const f = fake(() => chatOk("ok"));
    const r = await runPurposeTest(input({ creds: null }), { fetchImpl: f.fetchImpl });
    assert.equal(r.ok, false);
    assert.equal(f.calls.length, 0);
  });
  it("ô model trống ⇒ KHÔNG ĐẠT, không gọi mạng", async () => {
    const f = fake(() => chatOk("ok"));
    const r = await runPurposeTest(input({ model: "  " }), { fetchImpl: f.fetchImpl });
    assert.equal(r.ok, false);
    assert.equal(f.calls.length, 0);
  });
  it("vision: gửi ảnh PNG data URL, ĐẠT khi model đọc đúng dãy số", async () => {
    const f = fake(() => chatOk(TEST_DIGITS));
    const r = await runPurposeTest(input({ purpose: "vision" }), { fetchImpl: f.fetchImpl });
    assert.equal(r.ok, true);
    const content = (f.calls[0]!.body.messages as { content: { type: string; image_url?: { url: string } }[] }[])[0]!.content;
    assert.ok(content.some((p) => p.type === "image_url" && p.image_url?.url.startsWith("data:image/png;base64,")));
  });
  it("ocr: nhận ảnh nhưng đọc sai ⇒ KHÔNG ĐẠT", async () => {
    const f = fake(() => chatOk("9999"));
    const r = await runPurposeTest(input({ purpose: "ocr" }), { fetchImpl: f.fetchImpl });
    assert.equal(r.ok, false);
    assert.match(r.detail, /đọc sai/);
  });
  it("json: ĐẠT khi trả JSON đúng, kể cả bọc ```json", async () => {
    const f = fake(() => chatOk('```json\n{"ok":true,"n":7}\n```'));
    assert.equal((await runPurposeTest(input({ purpose: "json" }), { fetchImpl: f.fetchImpl })).ok, true);
    const g = fake(() => chatOk("không phải json"));
    assert.equal((await runPurposeTest(input({ purpose: "json" }), { fetchImpl: g.fetchImpl })).ok, false);
  });
  it("embedding: gọi /embeddings, báo số chiều; id OpenRouter được bỏ tiền tố khi gọi OpenAI trực tiếp", async () => {
    const f = fake(() => new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2, 0.3] }] }), { status: 200 }));
    const r = await runPurposeTest(input({ purpose: "embedding", model: "openai/text-embedding-3-small" }), { fetchImpl: f.fetchImpl });
    assert.equal(r.ok, true);
    assert.match(f.calls[0]!.url, /\/v1\/embeddings$/);
    assert.equal(f.calls[0]!.body.model, "text-embedding-3-small");
    assert.match(r.detail, /3 chiều/);
  });
  it("embedding: model không có trong tài khoản (404) ⇒ KHÔNG ĐẠT", async () => {
    const f = fake(() => new Response(JSON.stringify({ error: { message: "The model `x` does not exist" } }), { status: 404 }));
    const r = await runPurposeTest(input({ purpose: "embedding", model: "x" }), { fetchImpl: f.fetchImpl });
    assert.equal(r.ok, false);
    assert.match(r.detail, /does not exist/);
  });
  it("rerank: OpenAI không có ⇒ KHÔNG ĐẠT có lời giải thích, không gọi mạng", async () => {
    const f = fake(() => chatOk("ok"));
    const r = await runPurposeTest(input({ purpose: "rerank" }), { fetchImpl: f.fetchImpl });
    assert.equal(r.ok, false);
    assert.equal(f.calls.length, 0);
  });
  it("transcribe: chưa cấu hình STT ⇒ chỉ đường tới trang Khoá công cụ", async () => {
    const r = await runPurposeTest(input({ purpose: "transcribe" }), { stt: () => null });
    assert.equal(r.ok, false);
    assert.match(r.detail, /Khoá công cụ/);
  });
  it("transcribe: gửi WAV im lặng tới bộ phiên âm; ĐẠT khi không lỗi, lỗi thì nói rõ", async () => {
    let got = 0;
    const okRun = await runPurposeTest(input({ purpose: "transcribe" }), {
      stt: () => ({ baseUrl: "https://api.openai.com", model: "gpt-4o-mini-transcribe", apiKey: "k" }),
      transcribe: async (audio) => {
        got = audio.length;
        return "";
      },
    });
    assert.equal(okRun.ok, true);
    assert.ok(got > 44);
    const bad = await runPurposeTest(input({ purpose: "transcribe" }), {
      stt: () => ({ baseUrl: "https://api.openai.com", model: "gpt-4o-mini-transcribe", apiKey: "k" }),
      transcribe: async () => {
        throw new Error("HTTP 404 model_not_found");
      },
    });
    assert.equal(bad.ok, false);
    assert.match(bad.detail, /model_not_found/);
  });
  it("image: chưa xác nhận ⇒ hỏi xác nhận, KHÔNG vẽ; xác nhận rồi mới gọi", async () => {
    let calls = 0;
    const deps = {
      image: async (m: string) => {
        calls++;
        return { bytes: 2048, ext: "png", model: m || "gpt-image-1" };
      },
    };
    const a = await runPurposeTest(input({ purpose: "image", model: "" }), deps);
    assert.equal(a.needs_confirm, true);
    assert.equal(calls, 0);
    const b = await runPurposeTest(input({ purpose: "image", model: "", confirm: true }), deps);
    assert.equal(b.ok, true);
    assert.equal(calls, 1);
  });
  it("image: tool ảnh lỗi hoặc chưa cấu hình ⇒ KHÔNG ĐẠT", async () => {
    const e = await runPurposeTest(input({ purpose: "image", confirm: true }), { image: async () => ({ error: "HTTP 403 verification required" }) });
    assert.equal(e.ok, false);
    assert.match(e.detail, /403/);
    const n = await runPurposeTest(input({ purpose: "image", confirm: true }), { image: async () => null });
    assert.equal(n.ok, false);
    assert.match(n.detail, /Khoá công cụ/);
  });
});

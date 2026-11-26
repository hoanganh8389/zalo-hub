import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isSttConfigured, transcribeAudio, type SttConfig } from "./stt-client.js";

const CFG: SttConfig = {
  baseUrl: "https://router.test",
  model: "gemini-3.5-flash",
  apiKey: "sk-stt",
};

describe("isSttConfigured", () => {
  it("đủ base URL + model + key -> true", () => {
    assert.equal(isSttConfigured(CFG), true);
  });
  it("thiếu base URL -> false", () => {
    assert.equal(isSttConfigured({ ...CFG, baseUrl: "" }), false);
  });
  it("thiếu model -> false", () => {
    assert.equal(isSttConfigured({ ...CFG, model: "" }), false);
  });
  it("thiếu key -> false", () => {
    assert.equal(isSttConfigured({ ...CFG, apiKey: "" }), false);
  });
});

describe("transcribeAudio", () => {
  it("POST đúng /v1/audio/transcriptions với multipart file+model, header chỉ Authorization, đọc {text}", async () => {
    let capturedUrl = "";
    let capturedForm: unknown;
    let capturedHeaders: Record<string, string> = {};
    const fetchFn = (async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      capturedUrl = String(url);
      capturedForm = init?.body;
      capturedHeaders = init?.headers as Record<string, string>;
      return new Response(JSON.stringify({ text: "xin chào bạn" }), {
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const text = await transcribeAudio(Buffer.from([1, 2, 3]), "voice.m4a", CFG, fetchFn);
    assert.equal(capturedUrl, "https://router.test/v1/audio/transcriptions");
    assert.ok(capturedForm instanceof FormData, "body phải là FormData (multipart)");
    const form = capturedForm as FormData;
    assert.equal(form.get("model"), "gemini-3.5-flash");
    const file = form.get("file") as unknown as Blob;
    assert.equal(file.size, 3);
    assert.deepEqual(Object.keys(capturedHeaders), ["Authorization"], "KHÔNG tự set Content-Type - để fetch tự sinh boundary");
    assert.equal(capturedHeaders.Authorization, "Bearer sk-stt");
    assert.equal(text, "xin chào bạn");
  });

  it("transcript rỗng -> trả chuỗi rỗng, KHÔNG ném lỗi (không nghe rõ là kết quả hợp lệ)", async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ text: "" }), {
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    const text = await transcribeAudio(Buffer.from([1]), "voice.m4a", CFG, fetchFn);
    assert.equal(text, "");
  });

  it("lỗi 401 (error là CHUỖI) -> ném kèm thông điệp", async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ error: "API key required" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    await assert.rejects(transcribeAudio(Buffer.from([1]), "voice.m4a", CFG, fetchFn), /API key required/);
  });

  it("lỗi 400 (error là OBJECT) -> ném kèm message", async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ error: { message: "model không tồn tại" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    await assert.rejects(transcribeAudio(Buffer.from([1]), "voice.m4a", CFG, fetchFn), /model không tồn tại/);
  });

  it("chưa cấu hình đủ -> ném trước khi gọi mạng", async () => {
    let goi = false;
    const fetchFn = (async () => {
      goi = true;
      return new Response("");
    }) as unknown as typeof fetch;
    await assert.rejects(transcribeAudio(Buffer.from([1]), "voice.m4a", { ...CFG, apiKey: "" }, fetchFn));
    assert.equal(goi, false);
  });
});

describe("transcribeAudio - gợi ý ngôn ngữ", () => {
  const cfgNgonNgu = { baseUrl: "http://stt", model: "m", apiKey: "k" };
  const doc = async (env: string | undefined) => {
    const truoc = process.env.STT_LANGUAGE;
    if (env === undefined) delete process.env.STT_LANGUAGE;
    else process.env.STT_LANGUAGE = env;
    let lang: unknown = "chua-goi";
    try {
      const mod = await import("./stt-client.js");
      await mod.transcribeAudio(Buffer.from("x"), "a.m4a", cfgNgonNgu, (async (_u: unknown, init: { body: FormData }) => {
        lang = init.body.get("language");
        return new Response(JSON.stringify({ text: "ok" }), { status: 200 });
      }) as never);
    } finally {
      if (truoc === undefined) delete process.env.STT_LANGUAGE;
      else process.env.STT_LANGUAGE = truoc;
    }
    return lang;
  };
  it("mặc định gửi language=vi", async () => assert.equal(await doc(undefined), "vi"));
  it("STT_LANGUAGE=auto -> không gửi language", async () => assert.equal(await doc("auto"), null));
  it("STT_LANGUAGE=en -> gửi en", async () => assert.equal(await doc("en"), "en"));
});

describe("transcribeAudio - base URL", () => {
  it("base URL nhập kèm /v1 (https://api.openai.com/v1) vẫn gọi đúng một /v1/audio/transcriptions", async () => {
    for (const base of ["https://api.openai.com/v1", "https://api.openai.com/v1/", "https://api.openai.com"]) {
      let url = "";
      const fetchFn = (async (u: Parameters<typeof fetch>[0]) => {
        url = String(u);
        return new Response(JSON.stringify({ text: "ok" }), { headers: { "content-type": "application/json" } });
      }) as unknown as typeof fetch;
      await transcribeAudio(Buffer.from([1]), "v.m4a", { ...CFG, baseUrl: base, model: "gpt-4o-mini-transcribe" }, fetchFn);
      assert.equal(url, "https://api.openai.com/v1/audio/transcriptions", base);
    }
  });
});

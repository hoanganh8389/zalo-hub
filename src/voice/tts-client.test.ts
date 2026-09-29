import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateSpeech, isTtsConfigured, type TtsConfig } from "./tts-client.js";

const OPENAI_CFG: TtsConfig = {
  provider: "openai-compatible",
  baseUrl: "https://router.test",
  model: "tts-1",
  voice: "nova",
  format: "mp3",
  apiKey: "sk-tts",
  appId: "",
};

const ELEVEN_CFG: TtsConfig = {
  provider: "elevenlabs",
  baseUrl: "",
  model: "",
  voice: "pNInz6obpgDQGcFmaJgB",
  format: "mp3_44100_128",
  apiKey: "el-key",
  appId: "",
};

const VBEE_CFG: TtsConfig = {
  provider: "vbee",
  baseUrl: "",
  model: "",
  voice: "hn_female_ngochuyen_full_48k-fhg",
  format: "mp3",
  apiKey: "vbee-token",
  appId: "vbee-app-id",
};

const GOOGLE_CFG: TtsConfig = {
  provider: "google-ai-studio",
  baseUrl: "",
  model: "gemini-2.5-flash-preview-tts",
  voice: "Kore",
  format: "",
  apiKey: "gai-key",
  appId: "",
};

describe("isTtsConfigured", () => {
  it("openai-compatible: đủ base URL + model + key -> true", () => {
    assert.equal(isTtsConfigured(OPENAI_CFG), true);
  });
  it("openai-compatible: thiếu key -> false", () => {
    assert.equal(isTtsConfigured({ ...OPENAI_CFG, apiKey: "" }), false);
  });
  it("elevenlabs: có voice_id + key -> true, KHÔNG cần base URL/model", () => {
    assert.equal(isTtsConfigured(ELEVEN_CFG), true);
  });
  it("elevenlabs: thiếu voice_id -> false dù có key", () => {
    assert.equal(isTtsConfigured({ ...ELEVEN_CFG, voice: "" }), false);
  });
  it("vbee: có voiceCode + App-Id + key -> true, KHÔNG cần base URL/model", () => {
    assert.equal(isTtsConfigured(VBEE_CFG), true);
  });
  it("vbee: thiếu App-Id -> false dù có voiceCode + key", () => {
    assert.equal(isTtsConfigured({ ...VBEE_CFG, appId: "" }), false);
  });
  it("vbee: thiếu voiceCode -> false dù có App-Id + key", () => {
    assert.equal(isTtsConfigured({ ...VBEE_CFG, voice: "" }), false);
  });
  it("google-ai-studio: có model + key -> true, KHÔNG cần voice (có default)", () => {
    assert.equal(isTtsConfigured({ ...GOOGLE_CFG, voice: "" }), true);
  });
  it("google-ai-studio: thiếu model -> false dù có key", () => {
    assert.equal(isTtsConfigured({ ...GOOGLE_CFG, model: "" }), false);
  });
});

describe("generateSpeech - openai-compatible", () => {
  it("POST đúng /v1/audio/speech với model/input/voice/format, đọc binary", async () => {
    let capturedUrl = "";
    let capturedBody: Record<string, unknown> = {};
    let capturedAuth = "";
    const fetchFn = (async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      capturedUrl = String(url);
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      capturedAuth = String((init?.headers as Record<string, string>).Authorization);
      return new Response(Buffer.from([1, 2, 3, 4]), { headers: { "content-type": "audio/mpeg" } });
    }) as unknown as typeof fetch;

    const out = await generateSpeech("Xin chào", OPENAI_CFG, fetchFn);
    assert.equal(capturedUrl, "https://router.test/v1/audio/speech");
    assert.equal(capturedBody.model, "tts-1");
    assert.equal(capturedBody.input, "Xin chào");
    assert.equal(capturedBody.voice, "nova");
    assert.equal(capturedBody.response_format, "mp3");
    assert.equal(capturedAuth, "Bearer sk-tts");
    assert.equal(out.ext, "mp3");
    assert.equal(out.data.length, 4);
  });

  it("voice để TRỐNG -> KHÔNG gửi field voice (Edge TTS nhét giọng vào model)", async () => {
    let body: Record<string, unknown> = {};
    const fetchFn = (async (_u: unknown, init?: Parameters<typeof fetch>[1]) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(Buffer.from([1]), { headers: { "content-type": "audio/mpeg" } });
    }) as unknown as typeof fetch;
    await generateSpeech("Chào bạn", { ...OPENAI_CFG, model: "edge-tts/vi-VN-NamMinhNeural", voice: "" }, fetchFn);
    assert.ok(!("voice" in body), "không được gửi field voice khi ô Giọng để trống");
    assert.equal(body.model, "edge-tts/vi-VN-NamMinhNeural");
    assert.equal(body.input, "Chào bạn");
  });

  it("format lạ rơi về mp3 (không gửi đuôi rác lên Zalo)", async () => {
    let fmt = "";
    const fetchFn = (async (_u: unknown, init?: Parameters<typeof fetch>[1]) => {
      fmt = (JSON.parse(String(init?.body)) as { response_format: string }).response_format;
      return new Response(Buffer.from([1]), { headers: { "content-type": "audio/mpeg" } });
    }) as unknown as typeof fetch;
    const out = await generateSpeech("x", { ...OPENAI_CFG, format: "xyz" }, fetchFn);
    assert.equal(fmt, "mp3");
    assert.equal(out.ext, "mp3");
  });

  it("đọc được JSON base64 (endpoint trả audio dạng {audio})", async () => {
    const b64 = Buffer.from([9, 8, 7]).toString("base64");
    const fetchFn = (async () =>
      new Response(JSON.stringify({ audio: b64 }), {
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    const out = await generateSpeech("x", OPENAI_CFG, fetchFn);
    assert.deepEqual([...out.data], [9, 8, 7]);
  });

  it("lỗi 401 (error là CHUỖI) -> ném kèm thông điệp", async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ error: "API key required" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    await assert.rejects(generateSpeech("x", OPENAI_CFG, fetchFn), /API key required/);
  });

  it("lỗi 400 (error là OBJECT) -> ném kèm message", async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ error: { message: "model không tồn tại" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    await assert.rejects(generateSpeech("x", OPENAI_CFG, fetchFn), /model không tồn tại/);
  });

  it("audio rỗng -> ném, không trả buffer 0 byte làm hỏng voice", async () => {
    const fetchFn = (async () =>
      new Response(Buffer.from([]), { headers: { "content-type": "audio/mpeg" } })) as unknown as typeof fetch;
    await assert.rejects(generateSpeech("x", OPENAI_CFG, fetchFn), /rỗng/);
  });

  it("chưa cấu hình đủ -> ném trước khi gọi mạng", async () => {
    let goi = false;
    const fetchFn = (async () => {
      goi = true;
      return new Response("");
    }) as unknown as typeof fetch;
    await assert.rejects(generateSpeech("x", { ...OPENAI_CFG, apiKey: "" }, fetchFn));
    assert.equal(goi, false);
  });
});

describe("generateSpeech - elevenlabs", () => {
  it("POST đúng /v1/text-to-speech/{voice_id}?output_format=..., header xi-api-key, body {text, model_id}", async () => {
    let capturedUrl = "";
    let capturedBody: Record<string, unknown> = {};
    let capturedHeaders: Record<string, string> = {};
    const fetchFn = (async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      capturedUrl = String(url);
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      capturedHeaders = init?.headers as Record<string, string>;
      return new Response(Buffer.from([1, 2, 3]), { headers: { "content-type": "audio/mpeg" } });
    }) as unknown as typeof fetch;

    const out = await generateSpeech("Xin chào", ELEVEN_CFG, fetchFn);
    assert.equal(
      capturedUrl,
      "https://api.elevenlabs.io/v1/text-to-speech/pNInz6obpgDQGcFmaJgB?output_format=mp3_44100_128",
    );
    assert.equal(capturedBody.text, "Xin chào");
    assert.equal(capturedBody.model_id, "eleven_multilingual_v2"); // ELEVEN_CFG.model rỗng -> client tự thế mặc định
    assert.equal(capturedHeaders["xi-api-key"], "el-key");
    assert.equal(capturedHeaders.Authorization, undefined, "KHÔNG được dùng header Authorization của OpenAI");
    assert.equal(out.ext, "mp3");
  });

  it("model rỗng -> tự điền model_id mặc định eleven_multilingual_v2", async () => {
    let body: Record<string, unknown> = {};
    const fetchFn = (async (_u: unknown, init?: Parameters<typeof fetch>[1]) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(Buffer.from([1]), { headers: { "content-type": "audio/mpeg" } });
    }) as unknown as typeof fetch;
    await generateSpeech("x", { ...ELEVEN_CFG, model: "" }, fetchFn);
    assert.equal(body.model_id, "eleven_multilingual_v2");
  });

  it("thiếu voice_id -> ném TRƯỚC khi gọi mạng, không đoán voice mặc định", async () => {
    let goi = false;
    const fetchFn = (async () => {
      goi = true;
      return new Response("");
    }) as unknown as typeof fetch;
    await assert.rejects(generateSpeech("x", { ...ELEVEN_CFG, voice: "" }, fetchFn), /voice_id/);
    assert.equal(goi, false);
  });

  it("format khác wav_48000 -> đuôi file đúng 'wav'", async () => {
    const fetchFn = (async () =>
      new Response(Buffer.from([1]), { headers: { "content-type": "audio/mpeg" } })) as unknown as typeof fetch;
    const out = await generateSpeech("x", { ...ELEVEN_CFG, format: "wav_48000" }, fetchFn);
    assert.equal(out.ext, "wav");
  });

  it("format lạ rơi về mp3_44100_128 mặc định", async () => {
    let url = "";
    const fetchFn = (async (u: Parameters<typeof fetch>[0]) => {
      url = String(u);
      return new Response(Buffer.from([1]), { headers: { "content-type": "audio/mpeg" } });
    }) as unknown as typeof fetch;
    await generateSpeech("x", { ...ELEVEN_CFG, format: "xyz" }, fetchFn);
    assert.match(url, /output_format=mp3_44100_128/);
  });

  it("lỗi HTTP -> ném kèm thông điệp, KHÔNG chạm nhánh error object của OpenAI", async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ detail: { message: "invalid voice_id" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    await assert.rejects(generateSpeech("x", ELEVEN_CFG, fetchFn), /invalid voice_id/);
  });
});

/**
 * vbee: BẤT ĐỒNG BỘ - submit (POST /v1/tts) rồi poll (GET /v1/tts/requests/{id})
 * tới khi COMPLETED. Field/URL xác nhận từ Postman docs thật Vbee gửi trực tiếp
 * (không đoán) - xem tts-client.ts. Mỗi test có ít nhất 1 vòng poll thật (chờ
 * VBEE_POLL_INTERVAL_MS = 1500ms) nên chạy chậm hơn 2 provider kia - chấp nhận
 * được vì chỉ vài test chạm mạng thật của nhánh này.
 */
describe("generateSpeech - vbee", () => {
  function fetchTuHang(responses: (() => Response)[]): typeof fetch {
    let i = 0;
    return (async () => {
      const r = responses[Math.min(i, responses.length - 1)]!;
      i++;
      return r();
    }) as unknown as typeof fetch;
  }

  it("POST tạo request đúng URL/header/body, rồi poll tới COMPLETED và tải audioLink", async () => {
    const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
    const fetchFn = (async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      calls.push({
        url: String(url),
        method: String(init?.method ?? "GET"),
        headers: init?.headers as Record<string, string>,
        body: init?.body as string | undefined,
      });
      if (calls.length === 1) {
        return new Response(JSON.stringify({ requestId: "req-1", status: "PROCESSING" }), {
          headers: { "content-type": "application/json" },
        });
      }
      if (calls.length === 2) {
        return new Response(
          JSON.stringify({ requestId: "req-1", status: "COMPLETED", audioLink: "https://cdn.vbee/req-1.mp3" }),
          { headers: { "content-type": "application/json" } },
        );
      }
      return new Response(Buffer.from([1, 2, 3, 4, 5]), { headers: { "content-type": "audio/mpeg" } });
    }) as unknown as typeof fetch;

    const out = await generateSpeech("Xin chào từ Vbee", VBEE_CFG, fetchFn);

    assert.equal(calls[0]!.url, "https://api.vbee.vn/v1/tts");
    assert.equal(calls[0]!.method, "POST");
    assert.equal(calls[0]!.headers.Authorization, "Bearer vbee-token");
    assert.equal(calls[0]!.headers["App-Id"], "vbee-app-id");
    const body = JSON.parse(calls[0]!.body!) as Record<string, unknown>;
    assert.equal(body.text, "Xin chào từ Vbee");
    assert.equal(body.voiceCode, "hn_female_ngochuyen_full_48k-fhg");
    assert.equal(body.mode, "async");
    assert.equal(body.outputFormat, "mp3");
    assert.ok(typeof body.webhookUrl === "string" && body.webhookUrl, "webhookUrl là field bắt buộc, phải gửi kèm");

    assert.equal(calls[1]!.url, "https://api.vbee.vn/v1/tts/requests/req-1");
    assert.equal(calls[1]!.method, "GET");
    assert.equal(calls[1]!.headers["App-Id"], "vbee-app-id");

    assert.equal(calls[2]!.url, "https://cdn.vbee/req-1.mp3");
    assert.deepEqual([...out.data], [1, 2, 3, 4, 5]);
    assert.equal(out.ext, "mp3");
  });

  it("thiếu voiceCode hoặc App-Id -> ném TRƯỚC khi gọi mạng", async () => {
    let goi = false;
    const fetchFn = (async () => {
      goi = true;
      return new Response("");
    }) as unknown as typeof fetch;
    await assert.rejects(generateSpeech("x", { ...VBEE_CFG, appId: "" }, fetchFn), /App-Id/);
    assert.equal(goi, false);
  });

  it("tạo request lỗi (400, error object) -> ném kèm message, không poll", async () => {
    const fetchFn = fetchTuHang([
      () =>
        new Response(JSON.stringify({ error: { code: "BAD_REQUEST", message: "webhookUrl must be defined" } }), {
          status: 400,
          headers: { "content-type": "application/json" },
        }),
    ]);
    await assert.rejects(generateSpeech("x", VBEE_CFG, fetchFn), /webhookUrl must be defined/);
  });

  it("status khác COMPLETED/PROCESSING (vd FAILED) -> ném kèm error_message", async () => {
    const fetchFn = fetchTuHang([
      () =>
        new Response(JSON.stringify({ requestId: "req-2", status: "PROCESSING" }), {
          headers: { "content-type": "application/json" },
        }),
      () =>
        new Response(
          JSON.stringify({ requestId: "req-2", status: "FAILED", error_code: "TTS_FAILED", error_message: "Giọng không hỗ trợ ký tự đặc biệt" }),
          { headers: { "content-type": "application/json" } },
        ),
    ]);
    await assert.rejects(generateSpeech("x", VBEE_CFG, fetchFn), /Giọng không hỗ trợ ký tự đặc biệt/);
  });

  it("COMPLETED nhưng thiếu audioLink -> ném", async () => {
    const fetchFn = fetchTuHang([
      () =>
        new Response(JSON.stringify({ requestId: "req-3", status: "PROCESSING" }), {
          headers: { "content-type": "application/json" },
        }),
      () =>
        new Response(JSON.stringify({ requestId: "req-3", status: "COMPLETED" }), {
          headers: { "content-type": "application/json" },
        }),
    ]);
    await assert.rejects(generateSpeech("x", VBEE_CFG, fetchFn), /audioLink/);
  });

  it("format lạ rơi về mp3 mặc định", async () => {
    const fetchFn = fetchTuHang([
      () =>
        new Response(JSON.stringify({ requestId: "req-4", status: "PROCESSING" }), {
          headers: { "content-type": "application/json" },
        }),
      () =>
        new Response(
          JSON.stringify({ requestId: "req-4", status: "COMPLETED", audioLink: "https://cdn.vbee/req-4.mp3" }),
          { headers: { "content-type": "application/json" } },
        ),
      () => new Response(Buffer.from([1]), { headers: { "content-type": "audio/mpeg" } }),
    ]);
    const out = await generateSpeech("x", { ...VBEE_CFG, format: "xyz" }, fetchFn);
    assert.equal(out.ext, "mp3");
  });
});

/**
 * google-ai-studio (Gemini TTS): "Interactions API" MỚI của Google, KHÁC hẳn
 * `models.generateContent` cũ - field/kiểu dữ liệu xác nhận bằng cách đọc
 * THẲNG source SDK chính thức (github.com/googleapis/python-genai,
 * `google/genai/_gaos/types/interactions/`), không đoán qua docs narrative
 * (2 trang docs cho 2 ví dụ JSON body khác nhau). Xem comment đầu `tts-client.ts`.
 */
describe("generateSpeech - google-ai-studio", () => {
  const b64Pcm = Buffer.from([10, 20, 30, 40]).toString("base64");

  it("POST đúng URL/header/body, voice mặc định Kore khi để trống", async () => {
    let capturedUrl = "";
    let capturedBody: Record<string, unknown> = {};
    let capturedHeaders: Record<string, string> = {};
    const fetchFn = (async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      capturedUrl = String(url);
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      capturedHeaders = init?.headers as Record<string, string>;
      return new Response(
        JSON.stringify({
          status: "completed",
          output_audio: { type: "audio", data: b64Pcm, mime_type: "audio/l16; rate=24000; channels=1" },
        }),
        { headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    await generateSpeech("Xin chào", { ...GOOGLE_CFG, voice: "" }, fetchFn);
    assert.equal(capturedUrl, "https://generativelanguage.googleapis.com/v1beta/interactions");
    assert.equal(capturedHeaders["x-goog-api-key"], "gai-key");
    assert.equal(capturedHeaders.Authorization, undefined, "KHÔNG dùng header Authorization như 3 provider kia");
    assert.equal(capturedBody.model, "gemini-2.5-flash-preview-tts");
    assert.equal(capturedBody.input, "Xin chào");
    assert.deepEqual(capturedBody.response_modalities, ["audio"]);
    assert.deepEqual(capturedBody.generation_config, { speech_config: [{ voice: "Kore" }] });
  });

  it("multi-speaker: speech_config thành mảng {speaker,voice} theo ĐÚNG thứ tự, bỏ qua cfg.voice", async () => {
    let capturedBody: Record<string, unknown> = {};
    const fetchFn = (async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          status: "completed",
          output_audio: { type: "audio", data: b64Pcm, mime_type: "audio/l16; rate=24000; channels=1" },
        }),
        { headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    await generateSpeech(
      "Joe: Hows it going today Jane? Jane: Not too bad, how about you?",
      { ...GOOGLE_CFG, voice: "Kore" },
      fetchFn,
      [
        { speaker: "Joe", voice: "Kore" },
        { speaker: "Jane", voice: "Puck" },
      ],
    );

    assert.deepEqual(capturedBody.generation_config, {
      speech_config: [
        { speaker: "Joe", voice: "Kore" },
        { speaker: "Jane", voice: "Puck" },
      ],
    });
  });

  it("truyền mảng speakers RỖNG -> coi như không có, rơi về 1 giọng đơn cfg.voice", async () => {
    let capturedBody: Record<string, unknown> = {};
    const fetchFn = (async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          status: "completed",
          output_audio: { type: "audio", data: b64Pcm, mime_type: "audio/l16; rate=24000; channels=1" },
        }),
        { headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    await generateSpeech("x", { ...GOOGLE_CFG, voice: "Puck" }, fetchFn, []);
    assert.deepEqual(capturedBody.generation_config, { speech_config: [{ voice: "Puck" }] });
  });

  it("output_audio là PCM trần, mime_type ĐÚNG DẠNG THẬT đo qua Test giọng (\"audio/l16; rate=...; channels=...\", KHÔNG có field sample_rate/channels rời) -> tự bọc WAV đúng header, giữ nguyên byte PCM", async () => {
    const fetchFn = (async () =>
      new Response(
        JSON.stringify({
          status: "completed",
          output_audio: { type: "audio", data: b64Pcm, mime_type: "audio/l16; rate=24000; channels=1" },
        }),
        { headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;

    const out = await generateSpeech("x", GOOGLE_CFG, fetchFn);
    assert.equal(out.ext, "wav");
    assert.equal(out.data.subarray(0, 4).toString("ascii"), "RIFF");
    assert.equal(out.data.subarray(8, 12).toString("ascii"), "WAVE");
    assert.equal(out.data.readUInt16LE(22), 1, "channels phải đọc đúng từ tham số trong chuỗi mime");
    assert.equal(out.data.readUInt32LE(24), 24000, "sample rate phải đọc đúng từ tham số trong chuỗi mime");
    assert.equal(out.data.readUInt16LE(34), 16, "bits per sample phải là 16 (l16)");
    assert.deepEqual([...out.data.subarray(44)], [10, 20, 30, 40], "PCM gốc phải giữ nguyên, chỉ thêm header");
  });

  it("mime_type bare 'audio/l16' không tham số -> rơi về field sample_rate/channels rời nếu response có", async () => {
    const fetchFn = (async () =>
      new Response(
        JSON.stringify({
          status: "completed",
          output_audio: { type: "audio", data: b64Pcm, mime_type: "audio/l16", sample_rate: 16000, channels: 2 },
        }),
        { headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;

    const out = await generateSpeech("x", GOOGLE_CFG, fetchFn);
    assert.equal(out.data.readUInt32LE(24), 16000);
    assert.equal(out.data.readUInt16LE(22), 2);
  });

  it("thiếu mime_type -> vẫn coi là PCM trần, mặc định 24000Hz/mono khi response thiếu field", async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ status: "completed", output_audio: { type: "audio", data: b64Pcm } }), {
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;

    const out = await generateSpeech("x", GOOGLE_CFG, fetchFn);
    assert.equal(out.ext, "wav");
    assert.equal(out.data.readUInt32LE(24), 24000);
    assert.equal(out.data.readUInt16LE(22), 1);
  });

  it("mime_type là container thật (audio/mp3) -> dùng thẳng bytes, KHÔNG bọc WAV", async () => {
    const fetchFn = (async () =>
      new Response(
        JSON.stringify({
          status: "completed",
          output_audio: { type: "audio", data: b64Pcm, mime_type: "audio/mp3" },
        }),
        { headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;

    const out = await generateSpeech("x", GOOGLE_CFG, fetchFn);
    assert.equal(out.ext, "mp3");
    assert.deepEqual([...out.data], [10, 20, 30, 40], "không được chèn header WAV vào file đã có container thật");
  });

  it("không có output_audio ở gốc -> dò tiếp trong steps[].content[]", async () => {
    const fetchFn = (async () =>
      new Response(
        JSON.stringify({
          status: "completed",
          steps: [
            { type: "user_input", content: [{ type: "text", text: "..." }] },
            {
              type: "model_output",
              content: [
                { type: "text", text: "Xin chào" },
                { type: "audio", data: b64Pcm, mime_type: "audio/mp3" },
              ],
            },
          ],
        }),
        { headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;

    const out = await generateSpeech("x", GOOGLE_CFG, fetchFn);
    assert.equal(out.ext, "mp3");
    assert.deepEqual([...out.data], [10, 20, 30, 40]);
  });

  it("status khác completed -> ném kèm status + lỗi chi tiết nếu có", async () => {
    const fetchFn = (async () =>
      new Response(
        JSON.stringify({ status: "failed", errors: [{ message: "model không hỗ trợ audio" }] }),
        { headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;

    await assert.rejects(generateSpeech("x", GOOGLE_CFG, fetchFn), /failed.*model không hỗ trợ audio/s);
  });

  it("completed nhưng không có audio ở đâu cả -> ném rõ ràng, không trả buffer rỗng", async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ status: "completed", steps: [] }), {
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;

    await assert.rejects(generateSpeech("x", GOOGLE_CFG, fetchFn), /không trả về audio/);
  });

  it("mime_type lạ không nhận diện được -> ném rõ ràng thay vì đoán mò", async () => {
    const fetchFn = (async () =>
      new Response(
        JSON.stringify({
          status: "completed",
          output_audio: { type: "audio", data: b64Pcm, mime_type: "audio/alaw" },
        }),
        { headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;

    await assert.rejects(generateSpeech("x", GOOGLE_CFG, fetchFn), /không hỗ trợ/);
  });

  it("lỗi HTTP (400, error object) -> ném kèm message", async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ error: { message: "API key không hợp lệ" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    await assert.rejects(generateSpeech("x", GOOGLE_CFG, fetchFn), /API key không hợp lệ/);
  });

  it("thiếu model -> ném TRƯỚC khi gọi mạng", async () => {
    let goi = false;
    const fetchFn = (async () => {
      goi = true;
      return new Response("");
    }) as unknown as typeof fetch;
    await assert.rejects(generateSpeech("x", { ...GOOGLE_CFG, model: "" }, fetchFn));
    assert.equal(goi, false);
  });
});

describe("generateSpeech - nhiều key TTS xoay vòng (mỗi dòng 1 key)", () => {
  const jsonAudio = (mime: string) =>
    new Response(
      JSON.stringify({ status: "completed", output_audio: { type: "audio", data: "AQID", mime_type: mime } }),
      { headers: { "content-type": "application/json" } },
    );

  it("key đầu 429 (hết hạn mức) -> tự chuyển key kế tiếp, THÀNH CÔNG", async () => {
    const keyDaDung: string[] = [];
    const fetchFn = (async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const key = (init?.headers as Record<string, string>)["x-goog-api-key"]!;
      keyDaDung.push(key);
      if (key === "key-1") return new Response(JSON.stringify({ error: "hết hạn mức" }), { status: 429 });
      return jsonAudio("audio/mp3");
    }) as unknown as typeof fetch;

    const out = await generateSpeech("x", { ...GOOGLE_CFG, apiKey: "key-1\nkey-2" }, fetchFn);
    assert.deepEqual(keyDaDung, ["key-1", "key-2"], "phải thử ĐÚNG THỨ TỰ, dừng ngay khi key sau thành công");
    assert.ok(out.data.length > 0);
  });

  it("key đầu 401 (sai/bị thu hồi) -> cũng tự chuyển key kế tiếp", async () => {
    const fetchFn = (async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const key = (init?.headers as Record<string, string>)["x-goog-api-key"]!;
      if (key === "key-1") return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
      return jsonAudio("audio/mp3");
    }) as unknown as typeof fetch;

    await generateSpeech("x", { ...GOOGLE_CFG, apiKey: "key-1\nkey-2" }, fetchFn);
  });

  it("key đầu lỗi 400 (nội dung sai, KHÔNG phải lỗi key) -> ném ngay, KHÔNG thử key kế tiếp", async () => {
    let soLanGoi = 0;
    const fetchFn = (async () => {
      soLanGoi++;
      return new Response(JSON.stringify({ error: "nội dung không hợp lệ" }), { status: 400 });
    }) as unknown as typeof fetch;

    await assert.rejects(generateSpeech("x", { ...GOOGLE_CFG, apiKey: "key-1\nkey-2" }, fetchFn));
    assert.equal(soLanGoi, 1, "lỗi 400 xảy ra giống hệt với mọi key - xoay vòng chỉ tổ chờ vô ích");
  });

  it("TẤT CẢ key đều hết hạn mức -> ném đúng lỗi của LẦN THỬ CUỐI, không phải lần đầu", async () => {
    const fetchFn = (async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const key = (init?.headers as Record<string, string>)["x-goog-api-key"]!;
      return new Response(JSON.stringify({ error: `key ${key} hết hạn mức` }), { status: 429 });
    }) as unknown as typeof fetch;

    await assert.rejects(generateSpeech("x", { ...GOOGLE_CFG, apiKey: "key-1\nkey-2\nkey-3" }, fetchFn), /key-3/);
  });

  it("chỉ 1 key (không có xuống dòng) -> hành vi y hệt trước đây, không đổi gì", async () => {
    const out = await generateSpeech("x", { ...GOOGLE_CFG, apiKey: "chi-1-key" }, (async () =>
      jsonAudio("audio/mp3")) as unknown as typeof fetch);
    assert.ok(out.data.length > 0);
  });

  it("danh sách key có dòng trắng/khoảng trắng xen giữa -> bỏ qua, không coi là 1 key rỗng", async () => {
    const keyDaDung: string[] = [];
    const fetchFn = (async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const key = (init?.headers as Record<string, string>)["x-goog-api-key"]!;
      keyDaDung.push(key);
      return jsonAudio("audio/mp3");
    }) as unknown as typeof fetch;

    await generateSpeech("x", { ...GOOGLE_CFG, apiKey: "  key-1  \n\n   \nkey-2\n" }, fetchFn);
    assert.deepEqual(keyDaDung, ["key-1"], "key đầu đã thành công thì không đụng tới key-2, và key-1 phải được trim");
  });
});

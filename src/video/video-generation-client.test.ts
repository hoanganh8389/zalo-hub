import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let client: typeof import("./video-generation-client.js");

before(async () => {
  dataDir = setupTestEnv();
  client = await import("./video-generation-client.js");
});

after(async () => {
  (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const CFG = { model: "bytedance/seedance-2.0-mini", apiKey: "sk-or-x" };

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Trả lần lượt các Response theo thứ tự gọi, giữ nguyên Response cuối cho các lần gọi thừa */
function fetchTuHang(responses: (() => Response)[]): typeof fetch {
  let i = 0;
  return (async () => {
    const r = responses[Math.min(i, responses.length - 1)]!;
    i++;
    return r();
  }) as unknown as typeof fetch;
}

describe("isVideoConfigured", () => {
  it("đủ model + key -> true", () => assert.equal(client.isVideoConfigured(CFG), true));
  it("thiếu key -> false", () => assert.equal(client.isVideoConfigured({ ...CFG, apiKey: "" }), false));
  it("thiếu model -> false", () => assert.equal(client.isVideoConfigured({ ...CFG, model: "" }), false));
});

describe("generateVideo", () => {
  it("POST tạo job đúng URL/header/body, poll tới completed rồi tải bytes ở endpoint /content", async () => {
    const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
    const fetchFn = (async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      calls.push({
        url: String(url),
        method: String(init?.method ?? "GET"),
        headers: init?.headers as Record<string, string>,
        body: init?.body as string | undefined,
      });
      if (calls.length === 1) return jsonRes({ id: "job-1", status: "pending" }, 202);
      if (calls.length === 2) return jsonRes({ id: "job-1", status: "completed" });
      return new Response(Buffer.from([1, 2, 3, 4]), { headers: { "content-type": "video/mp4" } });
    }) as unknown as typeof fetch;

    const out = await client.generateVideo(
      { prompt: "cảnh biển hoàng hôn", duration: 5, aspectRatio: "16:9", resolution: "720p", generateAudio: true },
      CFG,
      fetchFn,
      5,
    );

    assert.equal(calls[0]!.url, "https://openrouter.ai/api/v1/videos");
    assert.equal(calls[0]!.method, "POST");
    assert.equal(calls[0]!.headers.Authorization, "Bearer sk-or-x");
    const body = JSON.parse(calls[0]!.body!) as Record<string, unknown>;
    assert.equal(body.model, "bytedance/seedance-2.0-mini");
    assert.equal(body.prompt, "cảnh biển hoàng hôn");
    assert.equal(body.duration, 5);
    assert.equal(body.aspect_ratio, "16:9");
    assert.equal(body.resolution, "720p");
    assert.equal(body.generate_audio, true);

    assert.equal(calls[1]!.url, "https://openrouter.ai/api/v1/videos/job-1");
    assert.equal(calls[1]!.method, "GET");

    assert.equal(calls[2]!.url, "https://openrouter.ai/api/v1/videos/job-1/content");
    assert.deepEqual([...out.data], [1, 2, 3, 4]);
    assert.equal(out.ext, "mp4");
  });

  it("tham số tùy chọn KHÔNG gửi khi không truyền - không đoán mặc định thay nhà cung cấp", async () => {
    let body: Record<string, unknown> = {};
    const fetchFn = fetchTuHang([
      () => {
        return new Response("", { status: 500 });
      },
    ]);
    const captureFetch = (async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonRes({ error: "stop" }, 500);
    }) as unknown as typeof fetch;
    await assert.rejects(client.generateVideo({ prompt: "x" }, CFG, captureFetch));
    assert.deepEqual(Object.keys(body), ["model", "prompt"]);
    void fetchFn;
  });

  it("tạo job lỗi (400, error object) -> ném kèm message, không poll", async () => {
    const fetchFn = fetchTuHang([() => jsonRes({ error: { code: "BAD_REQUEST", message: "prompt is required" } }, 400)]);
    await assert.rejects(client.generateVideo({ prompt: "x" }, CFG, fetchFn), /prompt is required/);
  });

  it("status failed -> ném kèm error.message", async () => {
    const fetchFn = fetchTuHang([
      () => jsonRes({ id: "job-2", status: "pending" }, 202),
      () => jsonRes({ id: "job-2", status: "failed", error: { message: "content policy violation" } }),
    ]);
    await assert.rejects(client.generateVideo({ prompt: "x" }, CFG, fetchFn, 5), /content policy violation/);
  });

  it("status expired -> ném kèm trạng thái khi thiếu error.message", async () => {
    const fetchFn = fetchTuHang([
      () => jsonRes({ id: "job-3", status: "pending" }, 202),
      () => jsonRes({ id: "job-3", status: "expired" }),
    ]);
    await assert.rejects(client.generateVideo({ prompt: "x" }, CFG, fetchFn, 5), /expired/);
  });

  it("tải content rỗng -> ném lỗi", async () => {
    const fetchFn = fetchTuHang([
      () => jsonRes({ id: "job-4", status: "pending" }, 202),
      () => jsonRes({ id: "job-4", status: "completed" }),
      () => new Response(Buffer.from([]), { headers: { "content-type": "video/mp4" } }),
    ]);
    await assert.rejects(client.generateVideo({ prompt: "x" }, CFG, fetchFn, 5), /rỗng/);
  });

  it("chưa cấu hình đủ -> ném trước khi gọi mạng", async () => {
    let goi = false;
    const fetchFn = (async () => {
      goi = true;
      return jsonRes({});
    }) as unknown as typeof fetch;
    await assert.rejects(client.generateVideo({ prompt: "x" }, { ...CFG, apiKey: "" }, fetchFn));
    assert.equal(goi, false);
  });
});

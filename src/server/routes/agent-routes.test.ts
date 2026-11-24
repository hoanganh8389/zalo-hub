import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

/**
 * API /api/agents - đặc biệt phần MỚI: key riêng của agent (modelApiKey)
 * không bao giờ được rò ra dashboard. Đúng nếp `image-routes.test.ts`.
 */

let dataDir: string;
let app: Hono;
let sessionCookie: string;

const PASSWORD = "mat-khau-agent-routes-123";

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();

  const login = await app.request("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ password: PASSWORD }),
    headers: { "content-type": "application/json" },
  });
  sessionCookie = login.headers.get("set-cookie")!.split(";")[0]!;
});

after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

const authed = (path: string, init: RequestInit = {}) =>
  app.request(path, { ...init, headers: { ...init.headers, cookie: sessionCookie } });

const KHOA_THAT = "sk-ant-that-bi-mat-123";

describe("/api/agents - modelApiKey không bao giờ rò plaintext", () => {
  it("tạo agent, PATCH modelApiKey -> response chỉ có modelApiKeyMasked + hasModelApiKey", async () => {
    await authed("/api/agents", {
      method: "POST",
      body: JSON.stringify({ id: "ag-test", name: "Agent test" }),
      headers: { "content-type": "application/json" },
    });

    const res = await authed("/api/agents/ag-test", {
      method: "PATCH",
      body: JSON.stringify({ modelProvider: "anthropic", modelName: "claude-opus-5", modelApiKey: KHOA_THAT }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 200);

    const raw = await res.text();
    assert.ok(!raw.includes(KHOA_THAT), "key thật lọt ra response PATCH là lỗi bảo mật");

    const body = JSON.parse(raw) as { agent: { modelApiKeyMasked: string; hasModelApiKey: boolean } };
    assert.equal(body.agent.hasModelApiKey, true);
    assert.notEqual(body.agent.modelApiKeyMasked, KHOA_THAT);
  });

  it("GET /api/agents (list) cũng không rò key ở bất kỳ agent nào", async () => {
    const raw = await (await authed("/api/agents")).text();
    assert.ok(!raw.includes(KHOA_THAT), "key thật lọt ra GET list là lỗi bảo mật");
    const body = JSON.parse(raw) as { items: { id: string; hasModelApiKey: boolean }[] };
    const agent = body.items.find((a) => a.id === "ag-test");
    assert.equal(agent?.hasModelApiKey, true);
  });

  it("PATCH modelApiKey rỗng thì GIỮ key cũ, không xóa mất", async () => {
    await authed("/api/agents/ag-test", {
      method: "PATCH",
      body: JSON.stringify({ modelApiKey: "", modelName: "claude-opus-5-2" }),
      headers: { "content-type": "application/json" },
    });
    const body = (await (await authed("/api/agents")).json()) as { items: { id: string; hasModelApiKey: boolean; modelName: string }[] };
    const agent = body.items.find((a) => a.id === "ag-test");
    assert.equal(agent?.hasModelApiKey, true, "key rỗng không được xóa key cũ");
    assert.equal(agent?.modelName, "claude-opus-5-2");
  });

  it("agent chưa từng cấu hình key -> hasModelApiKey false, masked = chưa cấu hình", async () => {
    await authed("/api/agents", {
      method: "POST",
      body: JSON.stringify({ id: "ag-khong-key", name: "Không key" }),
      headers: { "content-type": "application/json" },
    });
    const body = (await (await authed("/api/agents")).json()) as {
      items: { id: string; hasModelApiKey: boolean; modelApiKeyMasked: string }[];
    };
    const agent = body.items.find((a) => a.id === "ag-khong-key");
    assert.equal(agent?.hasModelApiKey, false);
    assert.match(agent!.modelApiKeyMasked, /chưa cấu hình/);
  });
});

const APIFY_TOKEN = "apify_api_token_bi_mat_456";

describe("/api/agents - apifyToken RIÊNG của agent không bao giờ rò plaintext", () => {
  it("PATCH apifyToken + actor -> response che token, actor thô hiện đúng", async () => {
    await authed("/api/agents", {
      method: "POST",
      body: JSON.stringify({ id: "ag-apify", name: "Agent Apify" }),
      headers: { "content-type": "application/json" },
    });
    const res = await authed("/api/agents/ag-apify", {
      method: "PATCH",
      body: JSON.stringify({ apifyToken: APIFY_TOKEN, apifyActorTiktok: "clockworks/tiktok-scraper" }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 200);
    const raw = await res.text();
    assert.ok(!raw.includes(APIFY_TOKEN), "token Apify lọt ra response là lỗi bảo mật");
    const body = JSON.parse(raw) as { agent: { hasApifyToken: boolean; apifyActorTiktok: string } };
    assert.equal(body.agent.hasApifyToken, true);
    assert.equal(body.agent.apifyActorTiktok, "clockworks/tiktok-scraper");
  });

  it("PATCH apifyToken rỗng thì GIỮ token cũ", async () => {
    await authed("/api/agents/ag-apify", {
      method: "PATCH",
      body: JSON.stringify({ apifyToken: "", apifyActorYoutube: "streamers/youtube-scraper" }),
      headers: { "content-type": "application/json" },
    });
    const body = (await (await authed("/api/agents")).json()) as {
      items: { id: string; hasApifyToken: boolean; apifyActorYoutube: string }[];
    };
    const agent = body.items.find((a) => a.id === "ag-apify");
    assert.equal(agent?.hasApifyToken, true, "token rỗng không được xóa token cũ");
    assert.equal(agent?.apifyActorYoutube, "streamers/youtube-scraper");
  });
});

describe("POST /api/agents/test - nhánh validation (không gọi mạng)", () => {
  const test = (body: unknown) =>
    authed("/api/agents/test", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    });

  it("chưa login -> 401", async () => {
    const res = await app.request("/api/agents/test", {
      method: "POST",
      body: JSON.stringify({}),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 401);
  });

  it("không có key (form rỗng + agent không có key) -> 400 báo cần API key", async () => {
    const res = await test({ modelProvider: "anthropic", modelName: "claude-opus-5" });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /API key/i);
  });

  it("có key nhưng thiếu provider/model -> 400 báo cần provider + model", async () => {
    const res = await test({ modelApiKey: "sk-test" });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /Nhà cung cấp|Model/i);
  });
});

const TTS_KEY = "sk-tts-bi-mat-789";

describe("/api/agents - ttsApiKey RIÊNG không rò plaintext + /test-tts validation", () => {
  it("PATCH TTS -> response che key, các field TTS thô hiện đúng", async () => {
    await authed("/api/agents", {
      method: "POST",
      body: JSON.stringify({ id: "ag-tts", name: "Agent TTS" }),
      headers: { "content-type": "application/json" },
    });
    const res = await authed("/api/agents/ag-tts", {
      method: "PATCH",
      body: JSON.stringify({ ttsBaseUrl: "https://router.test", ttsModel: "tts-1", ttsVoice: "nova", ttsFormat: "aac", ttsApiKey: TTS_KEY }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 200);
    const raw = await res.text();
    assert.ok(!raw.includes(TTS_KEY), "key TTS lọt ra response là lỗi bảo mật");
    const body = JSON.parse(raw) as {
      agent: { hasTtsApiKey: boolean; ttsModel: string; ttsVoice: string; ttsFormat: string };
    };
    assert.equal(body.agent.hasTtsApiKey, true);
    assert.equal(body.agent.ttsModel, "tts-1");
    assert.equal(body.agent.ttsVoice, "nova");
    assert.equal(body.agent.ttsFormat, "aac");
  });

  it("PATCH ttsApiKey rỗng thì GIỮ key cũ", async () => {
    await authed("/api/agents/ag-tts", {
      method: "PATCH",
      body: JSON.stringify({ ttsApiKey: "", ttsVoice: "shimmer" }),
      headers: { "content-type": "application/json" },
    });
    const body = (await (await authed("/api/agents")).json()) as {
      items: { id: string; hasTtsApiKey: boolean; ttsVoice: string }[];
    };
    const agent = body.items.find((a) => a.id === "ag-tts");
    assert.equal(agent?.hasTtsApiKey, true, "key rỗng không được xóa key cũ");
    assert.equal(agent?.ttsVoice, "shimmer");
  });

  it("POST /test-tts thiếu base URL/model/key -> 400", async () => {
    const res = await authed("/api/agents/test-tts", {
      method: "POST",
      body: JSON.stringify({ ttsModel: "tts-1" }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /Base URL|Model|key/i);
  });

  it("PATCH ttsProvider vbee + ttsVbeeAppId -> lưu đúng, key vẫn che", async () => {
    await authed("/api/agents", {
      method: "POST",
      body: JSON.stringify({ id: "ag-vbee", name: "Agent Vbee" }),
      headers: { "content-type": "application/json" },
    });
    const res = await authed("/api/agents/ag-vbee", {
      method: "PATCH",
      body: JSON.stringify({
        ttsProvider: "vbee",
        ttsVoice: "hn_female_ngochuyen_full_48k-fhg",
        ttsVbeeAppId: "app-abc",
        ttsApiKey: TTS_KEY,
      }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 200);
    const raw = await res.text();
    assert.ok(!raw.includes(TTS_KEY), "key TTS lọt ra response là lỗi bảo mật");
    const body = JSON.parse(raw) as {
      agent: { ttsProvider: string; ttsVoice: string; ttsVbeeAppId: string; hasTtsApiKey: boolean };
    };
    assert.equal(body.agent.ttsProvider, "vbee");
    assert.equal(body.agent.ttsVoice, "hn_female_ngochuyen_full_48k-fhg");
    assert.equal(body.agent.ttsVbeeAppId, "app-abc");
    assert.equal(body.agent.hasTtsApiKey, true);
  });

  it("POST /test-tts provider vbee thiếu voiceCode/App-Id -> 400", async () => {
    const res = await authed("/api/agents/test-tts", {
      method: "POST",
      body: JSON.stringify({ ttsProvider: "vbee", ttsApiKey: TTS_KEY }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /voiceCode|App-Id/i);
  });
});

describe("/api/agents - nhiều key TTS: THÊM chứ không THAY THẾ (bẫy đã dính thật 2026-09-16)", () => {
  const TTS_KEY_1 = "AIzaS-key-mot-111";
  const TTS_KEY_2 = "AIzaS-key-hai-222";
  const TTS_KEY_3 = "AIzaS-key-ba-333";

  it("tạo agent, PATCH key đầu tiên -> đúng 1 key trong ttsApiKeyMaskedList", async () => {
    await authed("/api/agents", {
      method: "POST",
      body: JSON.stringify({ id: "ag-tts-multi", name: "Agent TTS nhiều key" }),
      headers: { "content-type": "application/json" },
    });
    const res = await authed("/api/agents/ag-tts-multi", {
      method: "PATCH",
      body: JSON.stringify({ ttsProvider: "google-ai-studio", ttsModel: "gemini-2.5-flash-preview-tts", ttsApiKey: TTS_KEY_1 }),
      headers: { "content-type": "application/json" },
    });
    const body = (await res.json()) as { agent: { ttsApiKeyMaskedList: string[]; hasTtsApiKey: boolean } };
    assert.equal(body.agent.ttsApiKeyMaskedList.length, 1);
    assert.equal(body.agent.hasTtsApiKey, true);
  });

  it("PATCH thêm key thứ 2 -> CẢ HAI key cùng tồn tại (KHÔNG mất key 1)", async () => {
    const res = await authed("/api/agents/ag-tts-multi", {
      method: "PATCH",
      body: JSON.stringify({ ttsApiKey: TTS_KEY_2 }),
      headers: { "content-type": "application/json" },
    });
    const body = (await res.json()) as { agent: { ttsApiKeyMaskedList: string[] } };
    assert.equal(body.agent.ttsApiKeyMaskedList.length, 2, "phải còn ĐỦ 2 key - đây đúng là bug đã dính thật");
  });

  it("PATCH nhiều dòng cùng lúc (2 key mới trong 1 lần gửi) -> cộng dồn thành 4", async () => {
    const res = await authed("/api/agents/ag-tts-multi", {
      method: "PATCH",
      body: JSON.stringify({ ttsApiKey: `${TTS_KEY_3}\nAIzaS-key-bon-444` }),
      headers: { "content-type": "application/json" },
    });
    const body = (await res.json()) as { agent: { ttsApiKeyMaskedList: string[] } };
    assert.equal(body.agent.ttsApiKeyMaskedList.length, 4);
  });

  it("PATCH lại ĐÚNG key đã có -> KHÔNG tăng số lượng (bỏ trùng)", async () => {
    const res = await authed("/api/agents/ag-tts-multi", {
      method: "PATCH",
      body: JSON.stringify({ ttsApiKey: TTS_KEY_1 }),
      headers: { "content-type": "application/json" },
    });
    const body = (await res.json()) as { agent: { ttsApiKeyMaskedList: string[] } };
    assert.equal(body.agent.ttsApiKeyMaskedList.length, 4, "dán trùng key cũ không được đẻ thêm dòng");
  });

  it("không key TTS nào lọt plaintext ra response ở bất kỳ bước nào trên", async () => {
    const res = await authed("/api/agents");
    const raw = await res.text();
    for (const k of [TTS_KEY_1, TTS_KEY_2, TTS_KEY_3, "AIzaS-key-bon-444"]) {
      assert.ok(!raw.includes(k), `key "${k}" lọt ra response là lỗi bảo mật`);
    }
  });

  it("ttsApiKeyClearAll -> xóa sạch về 0, hasTtsApiKey false", async () => {
    const res = await authed("/api/agents/ag-tts-multi", {
      method: "PATCH",
      body: JSON.stringify({ ttsApiKeyClearAll: true }),
      headers: { "content-type": "application/json" },
    });
    const body = (await res.json()) as { agent: { ttsApiKeyMaskedList: string[]; hasTtsApiKey: boolean } };
    assert.deepEqual(body.agent.ttsApiKeyMaskedList, []);
    assert.equal(body.agent.hasTtsApiKey, false);
  });

  it("sau khi clear, PATCH key mới -> chỉ có đúng 1 key (không hồi sinh key cũ)", async () => {
    const res = await authed("/api/agents/ag-tts-multi", {
      method: "PATCH",
      body: JSON.stringify({ ttsApiKey: "AIzaS-key-sau-clear" }),
      headers: { "content-type": "application/json" },
    });
    const body = (await res.json()) as { agent: { ttsApiKeyMaskedList: string[] } };
    assert.equal(body.agent.ttsApiKeyMaskedList.length, 1);
  });
});

const MUSIC_KEY = "sk-or-v1-bi-mat-456";

describe("/api/agents - musicApiKey RIÊNG không rò plaintext + /test-music validation", () => {
  it("PATCH tạo nhạc -> response che key, các field thô hiện đúng", async () => {
    await authed("/api/agents", {
      method: "POST",
      body: JSON.stringify({ id: "ag-music", name: "Agent Nhạc" }),
      headers: { "content-type": "application/json" },
    });
    const res = await authed("/api/agents/ag-music", {
      method: "PATCH",
      body: JSON.stringify({
        musicModel: "google/lyria-3-pro-preview",
        musicVoice: "nova",
        musicFormat: "mp3",
        musicApiKey: MUSIC_KEY,
      }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 200);
    const raw = await res.text();
    assert.ok(!raw.includes(MUSIC_KEY), "key OpenRouter lọt ra response là lỗi bảo mật");
    const body = JSON.parse(raw) as {
      agent: { musicModel: string; musicVoice: string; musicFormat: string; hasMusicApiKey: boolean };
    };
    assert.equal(body.agent.musicModel, "google/lyria-3-pro-preview");
    assert.equal(body.agent.musicVoice, "nova");
    assert.equal(body.agent.musicFormat, "mp3");
    assert.equal(body.agent.hasMusicApiKey, true);
  });

  it("PATCH musicApiKey rỗng thì GIỮ key cũ", async () => {
    await authed("/api/agents/ag-music", {
      method: "PATCH",
      body: JSON.stringify({ musicApiKey: "", musicVoice: "shimmer" }),
      headers: { "content-type": "application/json" },
    });
    const body = (await (await authed("/api/agents")).json()) as {
      items: { id: string; hasMusicApiKey: boolean; musicVoice: string }[];
    };
    const agent = body.items.find((a) => a.id === "ag-music");
    assert.equal(agent?.hasMusicApiKey, true, "key rỗng không được xóa key cũ");
    assert.equal(agent?.musicVoice, "shimmer");
  });

  it("POST /test-music thiếu key -> 400", async () => {
    const res = await authed("/api/agents/test-music", {
      method: "POST",
      body: JSON.stringify({ musicModel: "google/lyria-3-pro-preview" }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /key/i);
  });

  it("POST /test-music thiếu model -> 400", async () => {
    const res = await authed("/api/agents/test-music", {
      method: "POST",
      body: JSON.stringify({ musicApiKey: MUSIC_KEY }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /Model/i);
  });
});

const VIDEO_KEY = "sk-or-v1-bi-mat-789";
const STT_KEY = "sk-stt-bi-mat-321";

describe("/api/agents - videoApiKey RIÊNG không rò plaintext + /test-video validation", () => {
  it("PATCH tạo video -> response che key, các field thô hiện đúng", async () => {
    await authed("/api/agents", {
      method: "POST",
      body: JSON.stringify({ id: "ag-video", name: "Agent Video" }),
      headers: { "content-type": "application/json" },
    });
    const res = await authed("/api/agents/ag-video", {
      method: "PATCH",
      body: JSON.stringify({
        videoModel: "bytedance/seedance-2.0-mini",
        videoApiKey: VIDEO_KEY,
      }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 200);
    const raw = await res.text();
    assert.ok(!raw.includes(VIDEO_KEY), "key OpenRouter lọt ra response là lỗi bảo mật");
    const body = JSON.parse(raw) as {
      agent: { videoModel: string; hasVideoApiKey: boolean };
    };
    assert.equal(body.agent.videoModel, "bytedance/seedance-2.0-mini");
    assert.equal(body.agent.hasVideoApiKey, true);
  });

  it("PATCH videoApiKey rỗng thì GIỮ key cũ", async () => {
    await authed("/api/agents/ag-video", {
      method: "PATCH",
      body: JSON.stringify({ videoApiKey: "", videoModel: "bytedance/seedance-2.0-mini-v2" }),
      headers: { "content-type": "application/json" },
    });
    const body = (await (await authed("/api/agents")).json()) as {
      items: { id: string; hasVideoApiKey: boolean; videoModel: string }[];
    };
    const agent = body.items.find((a) => a.id === "ag-video");
    assert.equal(agent?.hasVideoApiKey, true, "key rỗng không được xóa key cũ");
    assert.equal(agent?.videoModel, "bytedance/seedance-2.0-mini-v2");
  });

  it("POST /test-video thiếu key -> 400", async () => {
    const res = await authed("/api/agents/test-video", {
      method: "POST",
      body: JSON.stringify({ videoModel: "bytedance/seedance-2.0-mini" }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /key/i);
  });

  it("POST /test-video thiếu model -> 400", async () => {
    const res = await authed("/api/agents/test-video", {
      method: "POST",
      body: JSON.stringify({ videoApiKey: VIDEO_KEY }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /Model/i);
  });
});

describe("/api/agents - sttApiKey RIÊNG không rò plaintext + /test-stt validation", () => {
  it("PATCH STT -> response che key, base URL/model thô hiện đúng", async () => {
    await authed("/api/agents", {
      method: "POST",
      body: JSON.stringify({ id: "ag-stt", name: "Agent STT" }),
      headers: { "content-type": "application/json" },
    });
    const res = await authed("/api/agents/ag-stt", {
      method: "PATCH",
      body: JSON.stringify({ sttBaseUrl: "https://router.test", sttModel: "gemini-3.5-flash", sttApiKey: STT_KEY }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 200);
    const raw = await res.text();
    assert.ok(!raw.includes(STT_KEY), "key STT lọt ra response là lỗi bảo mật");
    const body = JSON.parse(raw) as {
      agent: { hasSttApiKey: boolean; sttBaseUrl: string; sttModel: string };
    };
    assert.equal(body.agent.hasSttApiKey, true);
    assert.equal(body.agent.sttBaseUrl, "https://router.test");
    assert.equal(body.agent.sttModel, "gemini-3.5-flash");
  });

  it("agent mới tạo mặc định sttEnabled=true; PATCH sttEnabled=false rồi true đều lưu đúng, KHÔNG đụng base URL/model/key", async () => {
    const list = (await (await authed("/api/agents")).json()) as {
      items: { id: string; sttEnabled: boolean }[];
    };
    assert.equal(list.items.find((a) => a.id === "ag-stt")?.sttEnabled, true);

    const off = await authed("/api/agents/ag-stt", {
      method: "PATCH",
      body: JSON.stringify({ sttEnabled: false }),
      headers: { "content-type": "application/json" },
    });
    const offBody = (await off.json()) as {
      agent: { sttEnabled: boolean; sttBaseUrl: string; hasSttApiKey: boolean };
    };
    assert.equal(offBody.agent.sttEnabled, false);
    assert.equal(offBody.agent.sttBaseUrl, "https://router.test", "tắt không được xoá base URL đã lưu");
    assert.equal(offBody.agent.hasSttApiKey, true, "tắt không được xoá key đã lưu");

    const on = await authed("/api/agents/ag-stt", {
      method: "PATCH",
      body: JSON.stringify({ sttEnabled: true }),
      headers: { "content-type": "application/json" },
    });
    const onBody = (await on.json()) as { agent: { sttEnabled: boolean } };
    assert.equal(onBody.agent.sttEnabled, true);
  });

  it("PATCH sttApiKey rỗng thì GIỮ key cũ", async () => {
    await authed("/api/agents/ag-stt", {
      method: "PATCH",
      body: JSON.stringify({ sttApiKey: "", sttModel: "gemini-3.5-pro" }),
      headers: { "content-type": "application/json" },
    });
    const body = (await (await authed("/api/agents")).json()) as {
      items: { id: string; hasSttApiKey: boolean; sttModel: string }[];
    };
    const agent = body.items.find((a) => a.id === "ag-stt");
    assert.equal(agent?.hasSttApiKey, true, "key rỗng không được xóa key cũ");
    assert.equal(agent?.sttModel, "gemini-3.5-pro");
  });

  it("agent chưa từng cấu hình STT -> hasSttApiKey false, masked = chưa cấu hình", async () => {
    await authed("/api/agents", {
      method: "POST",
      body: JSON.stringify({ id: "ag-stt-khong", name: "Không STT" }),
      headers: { "content-type": "application/json" },
    });
    const body = (await (await authed("/api/agents")).json()) as {
      items: { id: string; hasSttApiKey: boolean; sttApiKeyMasked: string }[];
    };
    const agent = body.items.find((a) => a.id === "ag-stt-khong");
    assert.equal(agent?.hasSttApiKey, false);
    assert.match(agent!.sttApiKeyMasked, /chưa cấu hình/);
  });

  it("POST /test-stt thiếu file audio -> 400 (không gọi mạng)", async () => {
    const form = new FormData();
    form.set("sttBaseUrl", "https://router.test");
    form.set("sttModel", "gemini-3.5-flash");
    form.set("sttApiKey", STT_KEY);
    const res = await authed("/api/agents/test-stt", { method: "POST", body: form });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /audio/i);
  });

  it("POST /test-stt có file nhưng thiếu Base URL/Model/key -> 400 (không gọi mạng)", async () => {
    const form = new FormData();
    form.set("audio", new Blob([new Uint8Array([1, 2, 3])], { type: "audio/webm" }), "test.webm");
    const res = await authed("/api/agents/test-stt", { method: "POST", body: form });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /Base URL|Model|key/i);
  });

  it("POST /test-stt: agentId chưa từng cấu hình -> vẫn 400 rõ ràng, không throw 500", async () => {
    const form = new FormData();
    form.set("audio", new Blob([new Uint8Array([1, 2, 3])], { type: "audio/webm" }), "test.webm");
    form.set("agentId", "agent-khong-ton-tai");
    const res = await authed("/api/agents/test-stt", { method: "POST", body: form });
    assert.equal(res.status, 400);
  });
});

/**
 * D85-10 Z8-1 - trang Agents cần biết agent thuộc TENANT hay CELL để thay các
 * mục Tạo nhạc/Tạo video/Giọng nói (TTS) bằng ghi chú "dùng cấu hình nền
 * tảng". Nguồn là field `tenantId` của API (không đoán theo tiền tố id).
 */
describe("/api/agents - tenantId cho trang Agents (D85-10)", () => {
  it("agent của cell -> tenantId 0; agent của tenant -> tenantId đúng key", async () => {
    const { createAgent, tenantAgentId } = await import("../../config/agent-store.js");
    const idTenant = tenantAgentId(4560, "guru:0");
    await createAgent({ id: idTenant, name: "Guru tenant", tenantId: 4560, agentRef: "guru:0" });
    await authed("/api/agents", {
      method: "POST",
      body: JSON.stringify({ id: "ag-cell-local", name: "Agent cell" }),
      headers: { "content-type": "application/json" },
    });

    const body = (await (await authed("/api/agents")).json()) as { items: { id: string; tenantId: number }[] };
    assert.equal(body.items.find((a) => a.id === idTenant)?.tenantId, 4560);
    assert.equal(body.items.find((a) => a.id === "ag-cell-local")?.tenantId, 0);
  });

  it("PATCH agent tenant -> response vẫn mang tenantId (trang Sửa dùng response để render lại)", async () => {
    const { tenantAgentId } = await import("../../config/agent-store.js");
    const res = await authed(`/api/agents/${encodeURIComponent(tenantAgentId(4560, "guru:0"))}`, {
      method: "PATCH",
      body: JSON.stringify({ name: "Guru tenant 2" }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { agent: { tenantId: number } };
    assert.equal(body.agent.tenantId, 4560);
  });
});

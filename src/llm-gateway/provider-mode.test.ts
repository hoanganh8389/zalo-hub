import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import { s81Body } from "../brain-core/s81-fixture.js";
import { OPENAI_DEFAULT_PURPOSES } from "./openai-defaults.js";
// (không import tĩnh module có trạng thái - settings-cache - trước setupTestEnv; schema lấy từ `cfg` nạp trong before)
import { openAiPolicyForm, openAiSupportsReasoning } from "../brain-core/llm/openai-direct.js";

/**
 * [2026-11-26 Johnny Chu - Chu Hoàng Anh] Trang "Mô hình theo mục đích" có HAI bảng chọn bằng `provider_mode`:
 *   openrouter (bảng cũ, id kiểu OpenRouter) | openai (bảng riêng, id của OpenAI Platform).
 * Chọn chế độ nào thì Cell dùng bảng đó; đổi qua lại không mất bảng kia. Cell trỏ OpenAI trực tiếp trong test này.
 */

const KEY_ID = 123;
let dataDir: string;
let cfg: typeof import("./cell-llm-config.js");
let platform: typeof import("../brain-core/platform/config-store.js");
let routes: typeof import("../server/routes/llm-purposes-routes.js");
let provider: typeof import("../agent/llm-provider.js");
let store: typeof import("../brain-core/entitlement/store.js");
let schema: typeof import("../brain-core/entitlement/schema.js");

const OR_SET = {
  chat: { primary: "openai/gpt-6-luna" },
  fast: { primary: "deepseek/deepseek-v4.1-flash" },
  bot_zalo: { primary: "openai/gpt-6-luna-pro", fallback: ["openai/gpt-6-luna"] },
};
const OA_SET = {
  chat: { primary: "gpt-4o" },
  bot_zalo: { primary: "gpt-5.6-luna", fallback: ["gpt-4o-mini"], reasoning: "low" },
};

async function post(body: unknown) {
  const res = await routes.llmPurposesRoutes.request("/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}
async function get() {
  const res = await routes.llmPurposesRoutes.request("/", { method: "GET" });
  return (await res.json()) as Record<string, unknown> & { provider_mode: string; profiles: { openrouter: { id: string; primary: string }[]; openai: { id: string; primary: string }[] }; purposes: { id: string; primary: string }[] };
}
const primaryOf = (rows: { id: string; primary: string }[], id: string) => rows.find((r) => r.id === id)?.primary;

before(async () => {
  dataDir = setupTestEnv({
    LLM_PROVIDER: "openai-compatible",
    LLM_BASE_URL: "https://api.openai.com/v1",
    LLM_API_KEY: "sk-proj-test",
    LLM_MODEL: "gpt-4.1-mini",
    CELL_SECRET: "s",
    HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1",
    CELL_ID: "zh-test-1",
  });
  cfg = await import("./cell-llm-config.js");
  // khoá OpenRouter đã lưu sẵn (chế độ chạy là OpenAI qua LLM_*): đổi chế độ cần có khoá bên đích
  const prof = await import("./llm-profiles.js");
  await prof.saveCredentials("openrouter", "openai", { apiKey: "sk-or-v1-testtesttesttesttest" });
  platform = await import("../brain-core/platform/config-store.js");
  routes = await import("../server/routes/llm-purposes-routes.js");
  provider = await import("../agent/llm-provider.js");
  store = await import("../brain-core/entitlement/store.js");
  schema = await import("../brain-core/entitlement/schema.js");
});

after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  await store.deleteSnapshot(KEY_ID);
  await store.putSnapshot(schema.tenantSnapshotSchema.parse(s81Body<Record<string, unknown>>("tenant-snapshot.put")));
  await store.getSnapshot(KEY_ID);
});

describe("bộ mặc định tối ưu của bảng OpenAI", () => {
  it("hợp lệ: id TRẦN của OpenAI, đúng schema, chỉ ba model đã chọn; vision / ocr / json / việc nhẹ dùng model KHÔNG suy nghĩ và mức suy nghĩ tắt", () => {
    const allowed = new Set(["gpt-6-luna", "gpt-4.1-mini", "gpt-4o-mini", "text-embedding-3-small"]);
    for (const [id, p] of Object.entries(OPENAI_DEFAULT_PURPOSES)) {
      assert.doesNotThrow(() => cfg.cellPurposeSchema.parse(p), id);
      for (const m of [p.primary, ...p.fallback]) {
        assert.ok(allowed.has(m), `${id}: ${m}`);
        assert.ok(!m.includes("/") && openAiPolicyForm(m) === `openai/${m}`, `${id}: id trần`);
      }
      // model không suy nghĩ thì mức suy nghĩ phải tắt (Cell cũng tự bỏ tham số, nhưng bảng không được hứa điều không có)
      if (!openAiSupportsReasoning(p.primary)) assert.equal(p.reasoning, "off", id);
    }
    for (const id of ["vision", "ocr", "json"]) assert.equal(OPENAI_DEFAULT_PURPOSES[id]!.primary, "gpt-4.1-mini", id);
    for (const id of ["fast", "router", "summary", "slot_extract"]) assert.equal(OPENAI_DEFAULT_PURPOSES[id]!.primary, "gpt-4o-mini", id);
    for (const id of ["chat", "bot_zalo", "answer", "agent", "executor", "plan", "review", "reasoning"]) assert.equal(OPENAI_DEFAULT_PURPOSES[id]!.primary, "gpt-6-luna", id);
    for (const id of ["image", "rerank", "transcribe"]) assert.ok(!(id in OPENAI_DEFAULT_PURPOSES), `${id} để trống (cấu hình riêng / không có API tương ứng)`);
    assert.equal(OPENAI_DEFAULT_PURPOSES.embedding!.primary, "text-embedding-3-small");
    assert.deepEqual(OPENAI_DEFAULT_PURPOSES.embedding!.fallback, [], "embedding không có dự phòng (vector khác model không so được)");
    assert.equal(OPENAI_DEFAULT_PURPOSES.bot_zalo!.reasoning, "low", "bot trả lời khách: suy nghĩ thấp cho nhanh");
    assert.equal(OPENAI_DEFAULT_PURPOSES.reasoning!.reasoning, "high");
  });
});

describe("provider_mode: hai bảng mục đích", () => {
  it("mặc định openrouter; lưu hai bảng; bảng hiệu lực theo chế độ; đổi qua lại không mất bảng nào", async () => {
    let r = await post({ purposes: OR_SET, openai_purposes: OA_SET });
    assert.equal(r.status, 200);
    assert.equal(r.json.provider_mode, "openrouter", "chưa chọn ⇒ giữ như cũ");
    assert.equal(platform.purposeConfig("bot_zalo")?.primary, "openai/gpt-6-luna-pro");
    assert.equal(platform.purposeConfig("fast")?.primary, "deepseek/deepseek-v4.1-flash");

    r = await post({ provider_mode: "openai" });
    assert.equal(r.status, 200, "chỉ đổi chế độ, không gửi bảng");
    assert.equal(r.json.provider_mode, "openai");
    assert.equal(cfg.providerMode(), "openai");
    assert.equal(platform.purposeConfig("bot_zalo")?.primary, "gpt-5.6-luna", "Cell dùng bảng OpenAI");
    assert.equal(platform.purposeConfig("bot_zalo")?.reasoning, "low");
    assert.equal(platform.purposeConfig("fast")?.primary ?? "", "", "mục đích chỉ có ở bảng OpenRouter không lọt sang");

    const v = await get();
    assert.equal(primaryOf(v.profiles.openrouter, "bot_zalo"), "openai/gpt-6-luna-pro", "bảng OpenRouter còn nguyên");
    assert.equal(primaryOf(v.profiles.openai, "bot_zalo"), "gpt-5.6-luna");
    assert.equal(primaryOf(v.purposes, "bot_zalo"), "gpt-5.6-luna", "`purposes` = bảng đang hiệu lực (tương thích giao diện cũ)");

    r = await post({ provider_mode: "openrouter" });
    assert.equal(platform.purposeConfig("bot_zalo")?.primary, "openai/gpt-6-luna-pro", "quay lại bảng OpenRouter như cũ");
    assert.equal(platform.purposeConfig("fast")?.primary, "deepseek/deepseek-v4.1-flash");
  });

  it("lưu riêng một bảng không đụng bảng kia; version tăng mỗi lần lưu", async () => {
    await post({ provider_mode: "openai", openai_purposes: OA_SET });
    const before = cfg.cellConfigVersion();
    const r = await post({ openai_purposes: { ...OA_SET, summary: { primary: "gpt-4o-mini" } } });
    assert.equal(r.status, 200);
    assert.equal(cfg.cellConfigVersion(), before + 1);
    assert.equal(platform.purposeConfig("summary")?.primary, "gpt-4o-mini");
    assert.equal(cfg.readCellLlmConfig()?.purposes.bot_zalo?.primary, "openai/gpt-6-luna-pro", "bảng OpenRouter không bị đụng");
  });

  it("bảng OpenAI chưa từng lưu: GET hiện bộ MẶC ĐỊNH (openai_is_default); đổi sang openai lần đầu ⇒ gieo bộ mặc định; sau đó là bản đã lưu", async () => {
    // một Cell mới: chưa có bản cell nào
    await cfg.saveCellLlmConfig({ purposes: OR_SET, openai_purposes: {}, provider_mode: "openrouter" });
    let v = await get();
    assert.equal(v.openai_is_default, true);
    assert.equal(primaryOf(v.profiles.openai, "bot_zalo"), "gpt-6-luna", "hiện mặc định dù chưa lưu");
    assert.equal(primaryOf(v.profiles.openai, "vision"), "gpt-4.1-mini");
    assert.deepEqual((v.defaults as { openai: { id: string }[] }).openai.map((r) => r.id).includes("vision"), true);
    assert.equal(platform.purposeConfig("bot_zalo")?.primary, "openai/gpt-6-luna-pro", "chế độ vẫn là OpenRouter: chưa đụng gì");
    const r = await post({ provider_mode: "openai" });
    assert.equal(r.status, 200);
    assert.equal(cfg.readCellLlmConfig()?.openai_purposes.vision?.primary, "gpt-4.1-mini", "đã gieo bản mặc định vào cấu hình");
    assert.equal(platform.purposeConfig("vision")?.primary, "gpt-4.1-mini", "Cell dùng ngay bộ mặc định");
    assert.equal(platform.purposeConfig("fast")?.primary, "gpt-4o-mini");
    v = await get();
    assert.equal(v.openai_is_default, false, "đã lưu");
    // sửa một ô rồi lưu: giữ phần còn lại
    await post({ openai_purposes: { ...Object.fromEntries(v.profiles.openai.filter((x) => x.primary).map((x) => [x.id, { primary: x.id === "summary" ? "gpt-4.1-mini" : x.primary }])) } });
    assert.equal(platform.purposeConfig("summary")?.primary, "gpt-4.1-mini");
    assert.equal(platform.purposeConfig("bot_zalo")?.primary, "gpt-6-luna");
  });

  it("provider_mode lạ ⇒ 400; hàng trống không được lưu", async () => {
    assert.equal((await post({ provider_mode: "gemini" })).status, 400);
    await post({ openai_purposes: { chat: { primary: "gpt-4o" }, code: { primary: "" } } });
    assert.ok(!("code" in (cfg.readCellLlmConfig()?.openai_purposes ?? {})), "hàng trống bị bỏ");
  });

  it("bản cấu hình cũ (chưa có provider_mode / openai_purposes) đọc được và mặc định openrouter", async () => {
    const parsed = cfg.cellLlmConfigSchema.parse({ version: 5, purposes: { chat: { primary: "openai/gpt-5-mini" } } });
    assert.equal(parsed.provider_mode, "openrouter");
    assert.deepEqual(parsed.openai_purposes, {});
    assert.equal(cfg.activeCellPurposes(parsed).chat?.primary, "openai/gpt-5-mini");
  });

  it("lượt khách ở chế độ OpenAI chọn model của BẢNG OPENAI theo từng mục đích (bot_zalo ⇒ gpt-5.6-luna, summary ⇒ gpt-4o-mini, mục đích lạ ⇒ bot_zalo)", async () => {
    await post({ provider_mode: "openai", openai_purposes: { ...OA_SET, summary: { primary: "gpt-4o-mini" } } });
    assert.equal(provider.modelHieuLuc({ tenantId: KEY_ID, purpose: "bot_zalo" }).model, "gpt-5.6-luna");
    assert.equal(provider.modelHieuLuc({ tenantId: KEY_ID, purpose: "summary" }).model, "gpt-4o-mini");
    assert.equal(provider.modelHieuLuc({ tenantId: KEY_ID, purpose: "khong_co" }).model, "gpt-5.6-luna", "mục đích lạ ⇒ mục đích mặc định của lượt tenant (bot_zalo), như chế độ OpenRouter");
  });

  it("chế độ OpenAI nhưng bảng OpenAI trống ⇒ rơi về model của trang Providers; chế độ OpenRouter + Base URL OpenAI ⇒ chỉ nhận id openai/…", async () => {
    await post({ provider_mode: "openai", openai_purposes: {} });
    assert.equal(provider.modelHieuLuc({ tenantId: KEY_ID, purpose: "bot_zalo" }).model, "gpt-4.1-mini");
    // đặt thẳng bảng OpenRouter mà KHÔNG đổi Base URL (đường route sẽ đổi cả khoá + địa chỉ): trường hợp người dùng sửa Providers tay
    await cfg.saveCellLlmConfig({ provider_mode: "openrouter" });
    assert.equal(provider.modelHieuLuc({ tenantId: KEY_ID, purpose: "bot_zalo" }).model, "gpt-6-luna-pro", "bảng OpenRouter: openai/gpt-6-luna-pro ⇒ id trần");
    assert.equal(provider.modelHieuLuc({ tenantId: KEY_ID, purpose: "fast" }).model, "gpt-4.1-mini", "deepseek/… bị bỏ, không còn gì ⇒ model của trang Providers");
  });
});

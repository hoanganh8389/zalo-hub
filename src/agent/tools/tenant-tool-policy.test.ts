import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { fakeAgentProfile } from "../../shared/fake-agent-profile.js";
import { s85Body } from "../../brain-core/s85-fixture.js";
import type { TenantSnapshot } from "../../brain-core/entitlement/schema.js";

/**
 * PHASE-0.85 §Z2 (S85-A2) - `toolDecisionForTenant` gộp cổng capability (snapshot C85-1) + registry
 * nhà cung cấp (Z1), dùng snapshot THẬT qua `putSnapshot`/cache đồng bộ (`peekSnapshot`) đúng như lúc
 * chạy thật (không mock).
 */

let dataDir: string;
let policy: typeof import("./tenant-tool-policy.js");
let store: typeof import("../../brain-core/entitlement/store.js");
let schema: typeof import("../../brain-core/entitlement/schema.js");
let platform: typeof import("../../config/runtime-platform-media-settings.js");
let database: typeof import("../../conversation/database.js");

const KEY_ID = 123;
const NOW = new Date("2026-09-30T09:00:00Z");
const AGENT = fakeAgentProfile();

function v11(patch: Record<string, unknown> = {}): TenantSnapshot {
  return schema.tenantSnapshotSchema.parse({ ...s85Body<Record<string, unknown>>("tenant-snapshot.v11"), ...patch });
}

before(async () => {
  dataDir = setupTestEnv();
  policy = await import("./tenant-tool-policy.js");
  store = await import("../../brain-core/entitlement/store.js");
  schema = await import("../../brain-core/entitlement/schema.js");
  platform = await import("../../config/runtime-platform-media-settings.js");
  database = await import("../../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  await store.deleteSnapshot(KEY_ID);
  store.resetSnapshotCache();
});

describe("toolDecisionForTenant (Z2)", () => {
  it("chủ cell (tenantId 0) luôn ok, không đọc snapshot", () => {
    const r = policy.toolDecisionForTenant("create_image", 0, AGENT, NOW);
    assert.deepEqual(r, { ok: true, cap: null });
  });

  it("chưa put snapshot nào ⇒ snapshot_missing", () => {
    const r = policy.toolDecisionForTenant("create_image", KEY_ID, AGENT, NOW);
    assert.deepEqual(r, { ok: false, reason: "snapshot_missing" });
  });

  it("gói cho phép create_image NHƯNG chưa cấu hình provider nền tảng ⇒ provider_not_configured", async () => {
    await store.putSnapshot(v11(), NOW.getTime());
    const r = policy.toolDecisionForTenant("create_image", KEY_ID, AGENT, NOW);
    // create_image (vẽ ảnh) luôn cell-wide qua registry - test env chưa cấu hình IMAGE_GEN_* nào.
    assert.deepEqual(r, { ok: false, reason: "provider_not_configured" });
  });

  it("gói KHÔNG cho create_image (v11.no-image) ⇒ plan_excludes_tool, không cần xét provider", async () => {
    const noImage = schema.tenantSnapshotSchema.parse(s85Body<Record<string, unknown>>("tenant-snapshot.v11.no-image"));
    await store.putSnapshot(noImage, NOW.getTime());
    const r = policy.toolDecisionForTenant("create_image", KEY_ID, AGENT, NOW);
    assert.deepEqual(r, { ok: false, reason: "plan_excludes_tool" });
  });

  it("gói cho phép create_voice (TTS) + đã cấu hình platform_tts_* ⇒ ok, trả đúng cap", async () => {
    await store.putSnapshot(v11(), NOW.getTime());
    await platform.updatePlatformTtsSettings({ provider: "openai-compatible", baseUrl: "https://tts.test", model: "tts-1", apiKey: "sk-tts" });
    const r = policy.toolDecisionForTenant("create_voice", KEY_ID, AGENT, NOW);
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.cap?.per_day, 20000);
  });

  it("gói cho phép stt + có platform_stt_* ⇒ ok (cổng dùng chung cho cả tool STT lẫn tin thoại đến)", async () => {
    await store.putSnapshot(v11(), NOW.getTime());
    await platform.updatePlatformSttSettings({ baseUrl: "https://stt.test", model: "whisper-1", apiKey: "sk-stt" });
    assert.equal(policy.toolDecisionForTenant("stt", KEY_ID, AGENT, NOW).ok, true);
  });

  it("gói không cho stt (v11.no-image) dù đã cấu hình platform_stt_* ⇒ vẫn plan_excludes_tool (capability chặn trước registry)", async () => {
    const noImage = schema.tenantSnapshotSchema.parse(s85Body<Record<string, unknown>>("tenant-snapshot.v11.no-image"));
    await store.putSnapshot(noImage, NOW.getTime());
    await platform.updatePlatformSttSettings({ baseUrl: "https://stt.test", model: "whisper-1", apiKey: "sk-stt" });
    assert.deepEqual(policy.toolDecisionForTenant("stt", KEY_ID, AGENT, NOW), { ok: false, reason: "plan_excludes_tool" });
  });

  it("tool đọc thường (get_datetime, save_memory) không có capability ⇒ luôn ok dù chưa có snapshot nào", () => {
    assert.deepEqual(policy.toolDecisionForTenant("get_datetime", KEY_ID, AGENT, NOW), { ok: true, cap: null });
    assert.deepEqual(policy.toolDecisionForTenant("save_memory", KEY_ID, AGENT, NOW), { ok: true, cap: null });
  });

  it("ngân sách cạn ⇒ budget_exhausted dù gói cho phép", async () => {
    await store.putSnapshot(v11({ budget: { state: "exhausted", remaining_usd: 0 } }), NOW.getTime());
    assert.deepEqual(policy.toolDecisionForTenant("create_image", KEY_ID, AGENT, NOW), { ok: false, reason: "budget_exhausted" });
  });
});

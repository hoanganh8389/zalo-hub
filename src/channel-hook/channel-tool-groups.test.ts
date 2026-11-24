import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { setupTestEnv } from "../shared/test-env-setup.js";

// [2026-10-14 08:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B14/B15 (62 §2) — tool theo page: preset "Chăm khách", nhóm nặng khoá, key lạ mặc định TẮT
let G: typeof import("./channel-tool-groups.js");
let KEYS: readonly string[];

before(async () => {
  setupTestEnv();
  G = await import("./channel-tool-groups.js");
  KEYS = (await import("../agent/tools/tool-catalog.js")).TOOL_KEYS;
});

describe("nhóm tool của kênh", () => {
  it("bảng nhóm khớp 62 §2.2: chăm khách / tìm ngoài / nặng / nền", () => {
    for (const k of ["product_lookup", "notebook_search", "read_image", "get_datetime"]) assert.equal(G.bizcityChannelToolGroupOf(k), "care", k);
    for (const k of ["web_search", "web_fetch", "search_wikipedia"]) assert.equal(G.bizcityChannelToolGroupOf(k), "web", k);
    for (const k of ["create_image", "create_music", "create_video", "create_voice", "create_word_document", "create_excel_file", "create_powerpoint_file", "send_file"]) assert.equal(G.bizcityChannelToolGroupOf(k), "heavy", k);
    for (const k of ["scrape_social_data", "search_scholar", "request_deep_analysis", "request_harness", "schedule_task", "tool_chua_ton_tai"]) assert.equal(G.bizcityChannelToolGroupOf(k), "bg", k);
  });

  it("preset = MỌI tool trừ nhóm chăm khách; tool mới thêm sau mặc định TẮT", () => {
    const off = G.bizcityPresetToolsOff(KEYS);
    for (const k of KEYS) assert.equal(off.includes(k), G.bizcityChannelToolGroupOf(k) !== "care", k);
    assert.ok(off.includes("create_image") && off.includes("web_search"));
    assert.equal(off.includes("product_lookup"), false);
    assert.ok(G.bizcityPresetToolsOff([...KEYS, "tool_moi_2027"]).includes("tool_moi_2027"));
  });

  it("chưa cấu hình ⇒ preset; đã cấu hình ⇒ đúng danh sách của chủ page (kể cả rỗng)", () => {
    const preset = G.bizcityEffectiveToolsOff({ toolsOff: [], toolsConfigured: false }, "messenger", KEYS);
    assert.ok(preset.includes("web_search"));
    const own = G.bizcityEffectiveToolsOff({ toolsOff: ["product_lookup"], toolsConfigured: true }, "messenger", KEYS);
    assert.ok(own.includes("product_lookup"));
    assert.equal(own.includes("web_search"), false, "chủ page đã chọn: web_search không bị tắt hộ");
    const allOn = G.bizcityEffectiveToolsOff({ toolsOff: [], toolsConfigured: true }, "messenger", KEYS);
    assert.equal(allOn.includes("web_search"), false);
  });

  it("nhóm nặng KHOÁ ở Messenger: chủ page bật hết cũng không lọt tool tạo ảnh / nhạc / video", () => {
    const allOn = G.bizcityEffectiveToolsOff({ toolsOff: [], toolsConfigured: true }, "messenger", KEYS);
    for (const k of KEYS.filter((x) => G.bizcityChannelToolGroupOf(x) === "heavy")) assert.ok(allOn.includes(k), `${k} phải bị tắt`);
    // khoá RIÊNG của nhóm nặng chỉ ở Messenger (PHASE-0.111 SW-1: nhưng khách ở kênh ngoài nào cũng không có tool vẽ ảnh — do channel-audience@1, test ở channel-audience.test.ts)
    assert.equal(G.bizcityHeavyLocked("web_guest"), false);
  });

  it("kết quả ổn định, không trùng, sắp xếp", () => {
    const off = G.bizcityEffectiveToolsOff({ toolsOff: ["web_search", "web_search", "create_image"], toolsConfigured: true }, "messenger", KEYS);
    assert.deepEqual(off, [...new Set(off)].sort());
  });

  it("danh sách cho màn hình: chỉ tool vào được lượt khách, đánh dấu bật / tắt / khoá", () => {
    const avail = ["product_lookup", "web_search", "create_image", "get_datetime"];
    const rows = G.bizcityChannelToolRows(avail, { toolsOff: [], toolsConfigured: false }, "messenger", KEYS);
    assert.deepEqual(rows.map((r) => r.key), ["create_image", "get_datetime", "product_lookup", "web_search"]);
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    assert.deepEqual([by.product_lookup.on, by.product_lookup.locked], [true, false]);
    assert.deepEqual([by.web_search.on, by.web_search.locked], [false, false]);
    assert.deepEqual([by.create_image.on, by.create_image.locked], [false, true]);
    assert.match(by.create_image.lock_reason ?? "", /tệp/);
    // không có tool nào ngoài danh sách vào được
    assert.equal(rows.some((r) => r.key === "scrape_social_data"), false);
  });
});

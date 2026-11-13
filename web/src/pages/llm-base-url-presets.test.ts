import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BASE_URL_PRESETS, canBangGiaTay, laUrlGemini, timPreset, TU_NHAP } from "./llm-base-url-presets";

describe("BASE_URL_PRESETS", () => {
  it("mọi URL đều bắt đầu bằng http - server chặn dạng khác", () => {
    // `updateSchema` ở provider-routes.ts dùng `.startsWith("http")`. Một mục
    // sai dạng ở đây là chọn xong bấm Lưu thì ăn 400, không hiểu vì sao.
    for (const p of BASE_URL_PRESETS) {
      assert.ok(p.baseUrl.startsWith("http"), `${p.label}: "${p.baseUrl}"`);
    }
  });

  it("KHÔNG có dấu gạch cuối - SDK nối thẳng '/chat/completions' vào sau", () => {
    for (const p of BASE_URL_PRESETS) {
      assert.ok(!p.baseUrl.endsWith("/"), `${p.label} thừa dấu gạch cuối`);
    }
  });

  it("không có URL hay tên hãng trùng nhau", () => {
    const urls = BASE_URL_PRESETS.map((p) => p.baseUrl);
    const nhan = BASE_URL_PRESETS.map((p) => p.label);
    assert.equal(new Set(urls).size, urls.length, "có base URL trùng");
    assert.equal(new Set(nhan).size, nhan.length, "có tên hãng trùng");
  });

  // [2026-10-13 07:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C12 — hãng mới: https trừ máy nhà, khớp ngược
  it("mọi URL là https, chỉ máy nhà (localhost) được dùng http", () => {
    for (const p of BASE_URL_PRESETS) {
      const local = /^http:\/\/localhost(:\d+)?\//.test(p.baseUrl);
      assert.ok(p.baseUrl.startsWith("https://") || local, `${p.label}: "${p.baseUrl}"`);
    }
  });

  it("hãng thêm ở S107-C12 có mặt và timPreset khớp ngược, kể cả kèm gạch cuối", () => {
    const moi = [
      "https://api.together.ai/v1",
      "https://api.fireworks.ai/inference/v1",
      "https://api.cerebras.ai/v1",
      "https://api.sambanova.ai/v1",
      "https://integrate.api.nvidia.com/v1",
      "https://api.deepinfra.com/v1/openai",
      "https://router.huggingface.co/v1",
      "https://api.tokenfactory.nebius.com/v1",
      "https://api.siliconflow.com/v1",
      "https://api.minimax.io/v1",
      "https://api.stepfun.ai/v1",
      "http://localhost:1234/v1",
    ];
    for (const u of moi) {
      assert.ok(BASE_URL_PRESETS.some((p) => p.baseUrl === u), `thiếu ${u}`);
      assert.equal(timPreset(u), u);
      assert.equal(timPreset(u + "/"), u);
    }
  });

  it("không mục nào trùng giá trị 'Tự nhập' - trùng là chọn xong không có tác dụng", () => {
    assert.ok(!BASE_URL_PRESETS.some((p) => p.baseUrl === TU_NHAP));
  });
});

// [2026-10-13 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B57 — gợi ý "nhập bảng giá" chỉ khi base URL không phải OpenRouter
describe("canBangGiaTay", () => {
  it("OpenRouter (kể cả tên miền con) ⇒ không nhắc; hãng khác / máy nhà / router riêng ⇒ nhắc; rỗng hoặc sai dạng ⇒ không", () => {
    assert.equal(canBangGiaTay("https://openrouter.ai/api/v1"), false);
    assert.equal(canBangGiaTay("https://eu.openrouter.ai/api/v1/"), false);
    assert.equal(canBangGiaTay("https://api.deepseek.com"), true);
    assert.equal(canBangGiaTay("http://localhost:1234/v1"), true);
    assert.equal(canBangGiaTay("https://notopenrouter.ai/v1"), true);
    assert.equal(canBangGiaTay(""), false);
    assert.equal(canBangGiaTay("khong phai url"), false);
  });
});

describe("timPreset", () => {
  it("khớp đúng URL trong danh sách", () => {
    assert.equal(timPreset("https://api.deepseek.com"), "https://api.deepseek.com");
    assert.equal(timPreset("https://api.moonshot.ai/v1"), "https://api.moonshot.ai/v1");
  });

  it("bỏ qua dấu gạch cuối - tài liệu các hãng hay ghi URL kèm gạch cuối", () => {
    const url = "https://openrouter.ai/api/v1";
    assert.equal(timPreset(url + "/"), url);
    assert.equal(timPreset(url + "///"), url);
  });

  it("bỏ qua hoa thường và khoảng trắng thừa khi dán từ tài liệu", () => {
    assert.equal(timPreset("  https://API.X.AI/v1  "), "https://api.x.ai/v1");
  });

  it("URL lạ (router riêng) thì về Tự nhập, KHÔNG đoán bừa mục gần giống", () => {
    assert.equal(timPreset("https://9router.example.io.vn/v1"), TU_NHAP);
    // Tiền tố trùng nhưng không phải cùng một endpoint
    assert.equal(timPreset("https://api.deepseek.com/beta"), TU_NHAP);
  });

  it("chuỗi rỗng thì về Tự nhập", () => {
    assert.equal(timPreset(""), TU_NHAP);
    assert.equal(timPreset("   "), TU_NHAP);
  });
});

/**
 * Lớp giả OpenAI của Google chạy được chat chay nhưng hỏng mọi lượt gọi tool
 * (mất `thought_signature`). Preset đã bị bỏ, nhưng cấu hình cũ vẫn nằm trong
 * DB nên phải nhận ra được để cảnh báo.
 */
describe("laUrlGemini", () => {
  it("nhận ra lớp giả OpenAI của Google, kể cả khi dán kèm gạch cuối hay chữ hoa", () => {
    assert.ok(laUrlGemini("https://generativelanguage.googleapis.com/v1beta/openai"));
    assert.ok(laUrlGemini("  https://generativelanguage.googleapis.com/v1beta/openai/  "));
    assert.ok(laUrlGemini("https://GenerativeLanguage.GoogleAPIs.com/v1beta/openai"));
  });

  it("KHÔNG bắt nhầm nhà cung cấp khác - cảnh báo sai chỗ còn tệ hơn không cảnh báo", () => {
    assert.ok(!laUrlGemini("https://openrouter.ai/api/v1"));
    assert.ok(!laUrlGemini("https://api.openai.com/v1"));
    assert.ok(!laUrlGemini(""));
  });

  it("KHÔNG mục nào trong danh sách chọn nhanh còn trỏ vào lớp giả đó", () => {
    // Đưa lại vào danh sách là đẩy người dùng vào đúng cái bẫy vừa gỡ
    for (const p of BASE_URL_PRESETS) {
      assert.ok(!laUrlGemini(p.baseUrl), `${p.label} trỏ vào lớp giả OpenAI của Google`);
    }
  });
});

/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-15 03:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B3/B4 — thang đo kênh + công cụ "việc" (thuần, không DB)
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { DECLARED_PLATFORMS } from "../channels/declarations.js";
import { activityClassOfTool, eventKindOf, meterOf, METER_CHANNELS, TASK_TOOLS, threadKindOf } from "./meter-registry.js";

afterEach(() => {
  delete process.env.ACTIVITY_TASK_TOOLS_EXTRA;
});

describe("meter-registry: kênh", () => {
  it("T112-C2: mọi nền tảng đã khai báo ở channel-declaration@1 có một dòng đo (trừ tên nội bộ khác của sổ cái)", () => {
    // sổ cái dùng `zalo_personal` cho Zalo cá nhân, khai báo kênh dùng `zalo`; `wp`/`web_guest` là web ⇒ `web`
    const alias: Record<string, string> = { zalo: "zalo_personal", wp: "web", web_guest: "web" };
    for (const p of DECLARED_PLATFORMS) assert.ok(meterOf(alias[p] ?? p), `thiếu dòng đo cho ${p}`);
  });

  it("mỗi dòng có nhãn, ≥ 1 loại thread, ≥ 1 loại sự kiện", () => {
    for (const [p, m] of Object.entries(METER_CHANNELS)) {
      assert.ok(m.label.length > 0, p);
      assert.ok(m.thread_kinds.length > 0, p);
      assert.ok(m.event_kinds.length > 0, p);
    }
  });

  it("threadKindOf: gợi ý hợp lệ thắng; ngoài khai báo ⇒ mặc định nền tảng; nhóm Zalo phải nói rõ", () => {
    assert.equal(threadKindOf("zalo_personal"), "direct", "không đoán nhóm");
    assert.equal(threadKindOf("zalo_personal", "group"), "group");
    assert.equal(threadKindOf("messenger", "group"), "direct", "Messenger không có nhóm ⇒ mặc định");
    assert.equal(threadKindOf("fb"), "comment");
    assert.equal(threadKindOf("web"), "web");
    assert.equal(threadKindOf("scheduler"), "internal");
    assert.equal(threadKindOf("chua_khai_bao"), "direct");
    assert.equal(threadKindOf("zalo_personal", "bậy"), "direct", "sai từ vựng không ném");
  });

  it("eventKindOf: bình luận Fanpage là comment, Messenger là message; postback chỉ khi khai", () => {
    assert.equal(eventKindOf("fb"), "comment");
    assert.equal(eventKindOf("messenger"), "message");
    assert.equal(eventKindOf("messenger", "postback"), "postback");
    assert.equal(eventKindOf("zalo_personal", "postback"), "message", "Zalo không khai postback");
    assert.equal(eventKindOf("scheduler"), "system");
  });
});

describe("meter-registry: công cụ là việc (A9)", () => {
  it("bảng dựng sẵn: tạo nội dung, nhắc việc, gửi tệp là task; tra cứu / nhớ / bước trung gian là none", () => {
    for (const t of ["schedule_task", "send_file", "create_image", "create_video", "create_word_document", "create_poll"]) assert.equal(activityClassOfTool(t), "task", t);
    for (const t of ["web_search", "get_datetime", "save_memory", "read_image", "embeddings", "rerank", "ocr", "", null, undefined]) assert.equal(activityClassOfTool(t as never), "none", String(t));
  });

  it("KHÔNG đoán theo tên: create_* lạ ngoài bảng vẫn là none", () => {
    assert.equal(activityClassOfTool("create_something_new"), "none");
    assert.equal(TASK_TOOLS.has("create_something_new"), false);
  });

  it("ACTIVITY_TASK_TOOLS_EXTRA mở rộng cho công cụ MCP của site, đọc mỗi lần gọi", () => {
    assert.equal(activityClassOfTool("woo_create_order"), "none");
    process.env.ACTIVITY_TASK_TOOLS_EXTRA = " woo_create_order , book_slot ";
    assert.equal(activityClassOfTool("woo_create_order"), "task");
    assert.equal(activityClassOfTool("book_slot"), "task");
    assert.equal(activityClassOfTool("woo_list_orders"), "none");
  });
});

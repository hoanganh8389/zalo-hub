import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * Inbox CRM của WP chỉ hiển thị `message_type` ∈ {image, file} (mọi giá trị khác bị đổi thành
 * text và BỎ attachment - class-zalo-inbound-emitter.php). zalo-hub phải phát đúng những giá trị
 * đó và không bao giờ gửi tin trống, nếu không nhân viên thấy khung rỗng trong inbox.
 */
let dataDir: string;
let fwd: typeof import("./inbound-forward.js");

before(async () => {
  dataDir = setupTestEnv();
  fwd = await import("./inbound-forward.js");
});

after(() => cleanupTestEnv(dataDir));

const base = {
  accountId: "1001",
  threadId: "8123456789",
  threadType: 0,
  isGroup: false,
  senderId: "8123456789",
  senderName: "Khách",
  text: "",
  images: [],
  msgId: "zm-1",
  cliMsgId: "c-1",
  isSelf: false,
  mentionsMe: false,
  rawData: {},
};
const acc = { id: "1001", label: "Bot" };

describe("inbound_forward giữ inbox CRM đầy đủ", () => {
  it("tin thoại ⇒ file đính kèm nghe được + nhãn chữ, không trống", () => {
    const ev = fwd.buildInboundForward(acc, { ...base, voiceUrl: "https://cdn.example/v.aac" } as never, "customer", "");
    assert.equal(ev.message_type, "file");
    assert.equal(ev.file_url, "https://cdn.example/v.aac");
    assert.equal(ev.file_name, "tin-nhan-thoai");
    assert.equal(ev.message_text, "[Tin nhắn thoại]");
  });

  it("nhãn dán ⇒ text kèm nhãn, không phải image rỗng", () => {
    const ev = fwd.buildInboundForward(acc, { ...base, stickerRef: { id: 1, cateId: 2, type: 3 } } as never, "customer", "");
    assert.equal(ev.message_type, "text");
    assert.equal(ev.message_text, "[Nhãn dán]");
    assert.equal(ev.image_url, "");
  });

  it("file tài liệu giữ tên file; có chữ kèm theo thì chữ được giữ nguyên", () => {
    const ev = fwd.buildInboundForward(
      acc,
      { ...base, text: "gửi báo giá", documentUrl: "https://cdn.example/bg.pdf", documentFileName: "bao-gia.pdf" } as never,
      "customer",
      "",
    );
    assert.equal(ev.message_type, "file");
    assert.equal(ev.file_name, "bao-gia.pdf");
    assert.equal(ev.message_text, "gửi báo giá");
  });

  it("ảnh giữ image_url; tin chữ thường không đổi", () => {
    const ev = fwd.buildInboundForward(acc, { ...base, images: [{ url: "https://cdn.example/a.jpg" }] } as never, "customer", "");
    assert.equal(ev.message_type, "image");
    assert.equal(ev.image_url, "https://cdn.example/a.jpg");
    const t = fwd.buildInboundForward(acc, { ...base, text: "xin chào" } as never, "customer", "");
    assert.equal(t.message_type, "text");
    assert.equal(t.message_text, "xin chào");
  });
});

// [2026-10-20 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 — tên nhóm thật đi kèm tin forward để CRM site hiện đúng tên nhóm
describe("inbound_forward mang tên nhóm", () => {
  it("nhóm có tên ⇒ group_name; chưa có tên / chat riêng ⇒ không có trường (site giữ tên cũ)", () => {
    const g = { ...base, isGroup: true, threadId: "900000001" } as never;
    assert.equal(fwd.buildInboundForward(acc, g, "customer", "", "Kế toán ABC").group_name, "Kế toán ABC");
    assert.equal("group_name" in fwd.buildInboundForward(acc, g, "customer", ""), false);
    assert.equal("group_name" in fwd.buildInboundForward(acc, base as never, "customer", "", "Kế toán ABC"), false, "chat riêng không bao giờ có group_name");
  });
});

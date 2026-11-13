import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isNewSessionCommand, newSessionReply } from "./new-session.js";

// [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — lệnh "phiên mới"
describe("isNewSessionCommand", () => {
  it("N1 short whole-message commands are recognised", () => {
    for (const t of ["phiên mới", "Phiên mới.", "chat mới", "cuộc trò chuyện mới", "đoạn chat mới", "bắt đầu phiên mới", "làm mới", "/new", "/reset", "reset", "new chat", "quên hết đi", "quên đi", "bỏ qua đi", "bỏ qua hết đi", "thôi bỏ đi", "nói chuyện khác đi", "chuyện khác đi", "sang việc khác", "đổi chủ đề", "chuyển chủ đề đi", "quên đoạn vừa rồi đi", "quên đoạn chat vừa rồi", "quên những gì vừa nói nhé"]) {
      assert.equal(isNewSessionCommand(t), true, t);
    }
  });
  it("N2 a normal request that merely contains the words is NOT a reset", () => {
    for (const t of ["quên chị Trang đi, nhắn anh Nam", "bỏ qua chị Trang, nhắn anh Nam đi", "nói chuyện khác với khách giúp em", "soạn hợp đồng mới cho công ty ABC", "tạo chat mới với khách và gửi báo giá", "nhắc em họp mới lúc 9h", "mới"]) {
      assert.equal(isNewSessionCommand(t), false, t);
    }
  });
  it("N3 the reply says what is kept", () => {
    assert.match(newSessionReply(), /Zalo Second Brain/);
  });
});

// [2026-10-19 05:40 PM Johnny Chu - Chu Hoàng Anh] ca thật 17:17 — "nói chuyện khác nhé" không được nhận vì đuôi "nhé"
describe("lệnh phiên mới — đuôi lịch sự", () => {
  it("NS-tail polite endings are accepted ('nhé', 'đi', 'ạ', 'em'); a real request is still not a command", () => {
    for (const t of ["nói chuyện khác nhé", "sang chuyện khác đi em", "chuyện khác nhé anh", "phiên mới nhé", "chat mới ạ", "đổi chủ đề nhé"]) assert.equal(isNewSessionCommand(t), true, t);
    for (const t of ["nói chuyện khác với khách hàng giúp anh", "tạo phiên họp mới lúc 9h", "khác gì nhau"]) assert.equal(isNewSessionCommand(t), false, t);
  });
});

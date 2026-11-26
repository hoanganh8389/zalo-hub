// [2026-11-26 Johnny Chu - Chu Hoàng Anh] Tên người gửi tin Facebook đến: lấy `threadName` của bridge (chat 1-1), không lấy cho tin mình gửi / tin E2EE.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFbInboundForward } from "./fb-message-parser.js";

const ACC = { id: "100051", label: "Nick phụ", fbUid: "100000000000001" };
const base = (data: Record<string, unknown>, type = "message") => buildFbInboundForward(ACC, { type, data } as never, "zh-test-1", "");

test("tin đến 1-1 có threadName ⇒ from_user_name = tên đó", () => {
  const ev = base({ id: "mid.1", threadId: 100000000000777, threadName: "  Nguyễn Văn A  ", threadType: 1, senderId: 100000000000777, text: "good", timestampMs: 1764000000123 });
  assert.equal(ev?.from_user_name, "Nguyễn Văn A");
});

test("chưa có threadName ⇒ rỗng (site tự đặt nhãn dự phòng)", () => {
  const ev = base({ id: "mid.2", threadId: 100000000000777, threadType: 1, senderId: 100000000000777, text: "good", timestampMs: 1764000000123 });
  assert.equal(ev?.from_user_name, "");
});

test("tin do chính nick gửi (is_self) ⇒ KHÔNG gán tên thread cho người gửi", () => {
  const ev = base({ id: "mid.3", threadId: 100000000000777, threadName: "Nguyễn Văn A", threadType: 1, senderId: 100000000000001, text: "ok", timestampMs: 1764000000123 });
  assert.equal(ev?.is_self, 1);
  assert.equal(ev?.from_user_name, "");
});

test("tin E2EE ⇒ không dùng threadName", () => {
  const ev = base({ id: "mid.4", chatJid: "100000000000777@msgr", threadName: "Nguyễn Văn A", senderId: 100000000000777, text: "bí mật", timestampMs: 1764000000123 }, "e2eeMessage");
  assert.equal(ev?.from_user_name, "");
});

test("tên quá dài bị cắt 120 ký tự", () => {
  const ev = base({ id: "mid.5", threadId: 100000000000777, threadName: "x".repeat(300), threadType: 1, senderId: 100000000000777, text: "a", timestampMs: 1764000000123 });
  assert.equal(ev?.from_user_name.length, 120);
});

import { chuanHoaDinhDanh } from "./fb-login-flow.js";
test("email / SĐT: bỏ khoảng trắng và ký tự vô hình hai đầu, giữ nguyên phần giữa", () => {
  assert.equal(chuanHoaDinhDanh("  abc@gmail.com ​"), "abc@gmail.com");
  assert.equal(chuanHoaDinhDanh("﻿0912 345 678"), "0912 345 678");
  assert.equal(chuanHoaDinhDanh("a.b@x.vn"), "a.b@x.vn");
});

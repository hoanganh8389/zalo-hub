// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z3/Z7 — client JSON-RPC của bridge FB + luồng đăng nhập, chạy với bridge giả.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { FbRpcError, FbRpcProcess, type FbBridgeEvent } from "./fb-rpc-process.js";
import { FbLoginFlow, chuanHoaLuaChon, lyDoTuFacebook, trangThaiTuBuoc } from "./fb-login-flow.js";
import { cheDong, cheGiaTri } from "./fb-redact.js";
import { docJson, ghiJson } from "./fb-json-bigint.js";

const FAKE = fileURLToPath(new URL("./fb-fake-bridge.fixture.mjs", import.meta.url));
const fake = (mode: string, extra: Partial<ConstructorParameters<typeof FbRpcProcess>[0]> = {}) =>
  new FbRpcProcess({ bin: process.execPath, args: [FAKE, mode], ...extra });
const loginGia = (mode: string, onLog?: (l: string) => void) => new FbLoginFlow(process.execPath, { args: [FAKE, mode], onLog });

test("hello + gọi method + sự kiện đi riêng khỏi trả lời", async () => {
  const events: FbBridgeEvent[] = [];
  const p = fake("events", { onEvent: (e) => events.push(e), requireCapabilities: ["connect"] });
  const hello = await p.start();
  assert.equal(hello.protocolVersion, 1);
  const r = await p.call<{ user: { id: string } }>("connect");
  assert.equal(r.user.id, "100001");
  assert.deepEqual(events.map((e) => e.type), ["message"]);
  await assert.rejects(p.call("khongco"), (e: FbRpcError) => e.code === "REMOTE");
  await p.stop();
  assert.equal(p.alive, false);
});

test("lệch protocol hoặc thiếu năng lực ⇒ PROTOCOL, tiến trình bị giết", async () => {
  await assert.rejects(fake("bad-proto").start(), (e: FbRpcError) => e.code === "PROTOCOL");
  await assert.rejects(fake("events", { requireCapabilities: ["sendE2EEMessage"] }).start(), (e: FbRpcError) => e.code === "PROTOCOL");
});

test("hết giờ ⇒ TIMEOUT, không gửi lại; bridge chết ⇒ BRIDGE_EXITED cho lệnh đang chờ", async () => {
  const p = fake("silent");
  await p.start();
  await assert.rejects(p.call("connect", undefined, 150), (e: FbRpcError) => e.code === "TIMEOUT");
  const dangCho = p.call("connect", undefined, 5000);
  p.kill();
  await assert.rejects(dangCho, (e: FbRpcError) => e.code === "BRIDGE_EXITED");
});

test("binary không có ⇒ BRIDGE_EXITED, không treo", async () => {
  const p = new FbRpcProcess({ bin: "khong-co-binary-nay-xyz" });
  await assert.rejects(p.start(), (e: FbRpcError) => e.code === "BRIDGE_EXITED");
});

test("đăng nhập: tự điền email + mật khẩu, rồi hỏi mã 2FA, xong trả uid (không trả cookie ra view)", async () => {
  const logs: string[] = [];
  const flow = loginGia("login-2fa", (l) => logs.push(l));
  const v1 = await flow.start({ identifier: "a@b.c", password: "matkhau" });
  assert.equal(v1.status, "need_code");
  assert.deepEqual(v1.fields?.map((f) => f.id), ["code"]);
  const v2 = await flow.submit({ code: "123456" });
  assert.deepEqual(v2, { status: "success", uid: "100001" });
  assert.equal(flow.result?.cookies.xs, "SECRETXS");
  assert.ok(logs.some((l) => l.includes("xs=***")) && !logs.some((l) => l.includes("SECRETXS")));
});

test("đăng nhập: duyệt trên điện thoại ⇒ waiting_approval rồi success", async () => {
  const flow = loginGia("login-approve");
  assert.equal((await flow.start({ identifier: "a@b.c", password: "x" })).status, "waiting_approval");
  assert.equal((await flow.wait()).status, "success");
});

test("đăng nhập: checkpoint là lỗi cuối", async () => {
  const flow = loginGia("login-checkpoint");
  const v = await flow.start({ identifier: "a@b.c", password: "x" });
  assert.equal(v.status, "checkpoint");
});

test("chạy thật 2026-11-24: chọn cách xác minh gõ chữ thường / số thứ tự vẫn khớp đúng lựa chọn; chữ lạ ⇒ hỏi lại, KHÔNG gửi Facebook", async () => {
  const f = [{ type: "select", id: "mfatype", options: ["Text message", "Email", "Re-enter password"] }];
  assert.deepEqual(chuanHoaLuaChon(f, { mfatype: "text message" }).input, { mfatype: "Text message" });
  assert.deepEqual(chuanHoaLuaChon(f, { mfatype: " TEXT   message " }).input, { mfatype: "Text message" });
  assert.deepEqual(chuanHoaLuaChon(f, { mfatype: "2" }).input, { mfatype: "Email" });
  assert.equal(chuanHoaLuaChon(f, { mfatype: "sms" }).sai.length, 1);

  const flow = loginGia("login-select");
  const v1 = await flow.start({ identifier: "a@b.c", password: "x" });
  assert.equal(v1.status, "need_code");
  const sai = await flow.submit({ mfatype: "sms" });
  assert.equal(sai.status, "need_code", "vẫn ở bước chọn, lượt đăng nhập còn sống");
  assert.match(sai.message ?? "", /Text message/);
  const v2 = await flow.submit({ mfatype: "text message" });
  assert.equal(v2.status, "need_code");
  assert.deepEqual(v2.fields?.map((x) => x.id), ["code"]);
  assert.equal((await flow.submit({ code: "123456" })).status, "success");
});

test("Facebook hỏi lại email / mật khẩu ⇒ error (không vòng lặp gửi lại mật khẩu)", () => {
  const v = trangThaiTuBuoc({ type: "user_input", fields: [{ type: "password", id: "pass" }] });
  assert.equal(v.status, "error");
});

test("Facebook hỏi lại kèm lý do ⇒ thông báo mang lý do (che email / số điện thoại / cookie, tối đa 200 ký tự)", () => {
  const v = trangThaiTuBuoc({ type: "user_input", instructions: "The password you entered for someone@example.com is incorrect. Call +84 912 345 678. xs=abc123", fields: [{ type: "password", id: "pass" }] });
  assert.equal(v.status, "error");
  assert.match(v.message ?? "", /Facebook nói: “The password you entered for \*\*\*@\*\*\* is incorrect\. Call \*\*\*\. xs=\*\*\*”/);
  assert.ok(!(v.message ?? "").includes("example.com"));
  assert.equal(lyDoTuFacebook("a".repeat(500)).length, 200);
  assert.equal(lyDoTuFacebook(undefined), "");
});

test("int64 của bridge: đọc không làm tròn, gửi lại đúng số trần", () => {
  const line = '{"event":{"type":"message","data":{"threadId":9007199254740993123,"senderId":100001,"text":"so 12345678901234567 trong chu \\"x\\"","ts":1.5e3}}}';
  const v = docJson<{ event: { data: { threadId: string; senderId: number; text: string; ts: number } } }>(line);
  assert.equal(v.event.data.threadId, "9007199254740993123");
  assert.equal(v.event.data.senderId, 100001);
  assert.equal(v.event.data.text, 'so 12345678901234567 trong chu "x"');
  assert.equal(v.event.data.ts, 1500);
  assert.equal(ghiJson({ threadId: BigInt("9007199254740993123"), text: "a" }), '{"threadId":9007199254740993123,"text":"a"}');
});

test("che bí mật trong log và object", () => {
  assert.equal(cheDong("cookie xs=abc123; c_user=1000 ok"), "cookie xs=***; c_user=*** ok");
  assert.equal(cheDong('{"password":"p@ss","x":1}'), '{"password":"***","x":1}');
  assert.equal(cheDong("token EAAB" + "x".repeat(30)), "token EAA***");
  assert.deepEqual(cheGiaTri({ cookies: { xs: "1" }, data: { text: "hi", nativeSession: { a: 1 } } }), { cookies: "***", data: { text: "hi", nativeSession: "***" } });
});

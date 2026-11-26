// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 — bridge giả cho test (cùng khuôn JSON-RPC theo dòng của fbchat-bridge-e2ee / fbchat-login).
// Chế độ qua argv[2]: login-2fa | login-approve | login-checkpoint | bad-proto | events | silent
import { createInterface } from "node:readline";

const mode = process.argv[2] ?? "events";
const out = (v) => process.stdout.write(JSON.stringify(v) + "\n");
const caps = ["loginStart", "loginSubmit", "loginWait", "newClient", "connect", "events"];
let submits = 0;

createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "hello") {
    return out({ id, ok: true, data: { protocolVersion: mode === "bad-proto" ? 2 : 1, bridgeVersion: "fake", capabilities: caps } });
  }
  if (mode === "silent") return; // không bao giờ trả lời ⇒ TIMEOUT
  if (method === "loginStart") {
    if (mode === "login-checkpoint") return out({ id, ok: false, error: "checkpoint", errorCode: "CHECKPOINT" });
    return out({ id, ok: true, data: { done: false, step: { type: "user_input", fields: [{ type: "username", id: "email" }, { type: "password", id: "pass" }] } } });
  }
  if (method === "loginSubmit" && mode === "login-select") {
    // Chạy thật 2026-11-24: bước chọn cách xác minh; Facebook so CHÍNH XÁC chữ, sai là lỗi chốt
    submits++;
    if (submits === 1) return out({ id, ok: true, data: { done: false, step: { type: "user_input", instructions: "Choose how to finish signing in", fields: [{ type: "select", id: "mfatype", name: "Login method", options: ["Text message", "Email", "Re-enter password"] }] } } });
    if (submits === 2) {
      if (params.input.mfatype !== "Text message") return out({ id, ok: false, error: `not a valid mfa method: ${params.input.mfatype}` });
      return out({ id, ok: true, data: { done: false, step: { type: "user_input", fields: [{ type: "2fa_code", id: "code" }] } } });
    }
    return out({ id, ok: true, data: { done: true, uid: "100001", cookies: { c_user: "100001" } } });
  }
  if (method === "loginSubmit") {
    submits++;
    process.stderr.write(`got input keys=${Object.keys(params.input).join(",")} xs=SECRETXS\n`);
    if (submits === 1 && mode === "login-approve") return out({ id, ok: true, data: { done: false, step: { type: "display_and_wait", instructions: "Duyệt trên điện thoại" } } });
    if (submits === 1) return out({ id, ok: true, data: { done: false, step: { type: "user_input", instructions: "Nhập mã", fields: [{ type: "2fa_code", id: "code" }] } } });
    return out({ id, ok: true, data: { done: true, uid: "100001", cookies: { c_user: "100001", xs: "SECRETXS" } } });
  }
  if (method === "loginWait") return out({ id, ok: true, data: { done: true, uid: "100001", cookies: { c_user: "100001", xs: "SECRETXS" } } });
  if (method === "connect") {
    out({ event: { type: "message", data: { text: "chào" }, timestamp: 1 } });
    return out({ id, ok: true, data: { user: { id: "100001" } } });
  }
  out({ id, ok: false, error: `method lạ: ${method}` });
});

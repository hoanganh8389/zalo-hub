// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z6 — tin ra Messenger qua `POST /wp/outbound` (route thật, DB thật, bridge giả trong bộ nhớ):
// thường / E2EE theo fb_threads, threadId gửi đúng int64, idempotency, hết giờ ⇒ delivery unknown + không gửi lại (D017-6), P1 chỉ chữ.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, hdr, json, type WpTestContext } from "../wp-surface/wp-test-harness.js";
import type { WpEnv } from "../wp-surface/middleware.js";
import { FbRpcError } from "./fb-rpc-process.js";

const KEY = 512;
const ACC = "1711111111401";
const PEER = "100089000000777123"; // > 2^53: phải tới bridge nguyên vẹn
let ctx: WpTestContext;
let app: Hono<WpEnv>;
const calls: { method: string; params: unknown }[] = [];
let mode: "ok" | "timeout" | "unknown" = "ok";

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  const { env } = await import("../config/env.js");
  env.FB_PERSONAL_ENABLED = true;
  await app.request("/wp/config", { method: "PUT", headers: hdr(KEY), body: JSON.stringify({ contract: "zalo-hub-bridge/1.3", version: 1, key_id: KEY, accounts: [], accepts_platforms: ["facebook_personal"] }) });
  const r = await app.request("/wp/accounts", { method: "POST", headers: hdr(KEY), body: JSON.stringify({ label: "FB", account_id: ACC, platform: "facebook_personal" }) });
  assert.equal(r.status, 200);
  const mgr = await import("./fb-account-manager.js");
  mgr.setFbManagerDeps({
    enabled: () => true,
    loadSession: () => ({ uid: "100089000000001", cookies: { c_user: "1" }, savedAt: "" }),
    loadDevice: () => null,
    setStatus: async () => undefined,
    spawnBridge: () => ({
      pid: 1,
      start: async () => ({}),
      stop: async () => undefined,
      kill: () => undefined,
      call: async <T>(method: string, params?: unknown) => {
        calls.push({ method, params });
        if (method.startsWith("send")) {
          if (mode === "timeout") throw new FbRpcError("sendMessage quá 30000 ms", "TIMEOUT");
          return (mode === "unknown" ? { messageId: "", deliveryStatus: "unknown" } : { messageId: `mid.${calls.length}`, deliveryStatus: "acknowledged" }) as T;
        }
        return {} as T;
      },
    }),
  });
  await mgr.startFbAccount(ACC);
});
after(async () => { await ctx.close(); });

const send = (key: string, extra: Record<string, unknown> = {}) =>
  app.request("/wp/outbound", { method: "POST", headers: hdr(KEY), body: JSON.stringify({ account_id: ACC, recipient: PEER, text: "Dạ shop còn ạ", idempotency_key: key, ...extra }) });

describe("POST /wp/outbound — nick Facebook", () => {
  it("thread chưa biết ⇒ sendMessage, threadId là int64 nguyên vẹn; delivery sent", async () => {
    calls.length = 0;
    const r = await json<{ ok: boolean; delivery: string; e2ee: boolean; message_id: string }>(await send("k1"));
    assert.deepEqual([r.ok, r.delivery, r.e2ee], [true, "sent", false]);
    const c = calls.find((x) => x.method === "sendMessage")!;
    assert.equal(typeof (c.params as { threadId: unknown }).threadId, "bigint");
    assert.equal(String((c.params as { threadId: bigint }).threadId), PEER);
  });

  it("thread E2EE (ghi từ tin vào) ⇒ sendE2EEMessage với chatJid", async () => {
    const { rememberFbThread } = await import("./fb-threads.js");
    await rememberFbThread(KEY, ACC, PEER, true, `${PEER}@msgr`);
    calls.length = 0;
    const r = await json<{ e2ee: boolean }>(await send("k2"));
    assert.equal(r.e2ee, true);
    assert.deepEqual(calls.find((x) => x.method === "sendE2EEMessage")!.params, { chatJid: `${PEER}@msgr`, text: "Dạ shop còn ạ" });
  });

  it("cùng khoá idempotency ⇒ trả lại kết quả cũ, không gửi lần hai", async () => {
    calls.length = 0;
    const r = await json<{ idempotency_replayed: boolean }>(await send("k2"));
    assert.equal(r.idempotency_replayed, true);
    assert.equal(calls.filter((x) => x.method.startsWith("send")).length, 0);
  });

  it("D017-6: hết giờ chờ ⇒ delivery unknown; gửi lại cùng khoá KHÔNG gửi thêm", async () => {
    mode = "timeout";
    calls.length = 0;
    const r1 = await json<{ ok: boolean; delivery: string }>(await send("k3"));
    assert.deepEqual([r1.ok, r1.delivery], [true, "unknown"]);
    mode = "ok";
    const r2 = await json<{ delivery: string; idempotency_replayed: boolean }>(await send("k3"));
    assert.deepEqual([r2.delivery, r2.idempotency_replayed], ["unknown", true]);
    assert.equal(calls.filter((x) => x.method.startsWith("send")).length, 1);
  });

  it("bridge báo deliveryStatus unknown ⇒ delivery unknown", async () => {
    mode = "unknown";
    const r = await json<{ delivery: string }>(await send("k4"));
    assert.equal(r.delivery, "unknown");
    mode = "ok";
  });

  it("P1: tệp đính kèm / nhóm ⇒ 422; người nhận không phải số ⇒ 400", async () => {
    const a = await send("k5", { attachments: [{ url: "https://x/a.jpg", name: "a.jpg" }] });
    assert.equal(a.status, 422);
    assert.equal((await json(a)).code, "attachments_unsupported_facebook");
    assert.equal((await send("k6", { thread_kind: "group" })).status, 422);
    const b = await app.request("/wp/outbound", { method: "POST", headers: hdr(KEY), body: JSON.stringify({ account_id: ACC, recipient: "abc", text: "x", idempotency_key: "k7" }) });
    assert.equal(b.status, 400);
  });
});

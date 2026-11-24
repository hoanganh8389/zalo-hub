// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-L27 — relay of Page feed events (comments) back to the site (test, not shipped logic)
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { afterEach, describe, it } from "node:test";
import { bizcityBuildCommentRelay, bizcityRelayComments, bizcityRelayUrlOk, bizcitySetRelayFetch } from "./fb-comment-relay.js";

const SECRET = "shared-app-secret-123";
const mixed = {
  object: "page",
  entry: [
    { id: "109638961896174", time: 1, messaging: [{ sender: { id: "24681357" }, message: { mid: "m_1", text: "alo" } }], changes: [{ field: "feed", value: { item: "comment", comment_id: "c_1", message: "giá bao nhiêu" } }] },
    { id: "109638961899999", time: 2, messaging: [{ sender: { id: "99" }, message: { mid: "m_2", text: "hi" } }] },
    { id: "109638961897777", time: 3, changes: [] },
  ],
};

afterEach(() => bizcitySetRelayFetch(null));

describe("bizcityBuildCommentRelay", () => {
  it("giữ CHỈ changes, bỏ hết messaging (không bao giờ trả lời tin nhắn lần hai, không vòng lặp)", () => {
    const r = bizcityBuildCommentRelay(mixed, SECRET);
    assert.ok(r);
    const out = JSON.parse(r.body) as { object: string; entry: { id: string; changes: unknown[]; messaging?: unknown }[] };
    assert.equal(out.object, "page");
    assert.equal(out.entry.length, 1, "entry chỉ có messaging hoặc changes rỗng bị bỏ");
    assert.equal(out.entry[0]?.id, "109638961896174");
    assert.equal("messaging" in (out.entry[0] ?? {}), false);
    assert.equal(r.body.includes("m_1"), false, "không còn tin nhắn trong body relay");
  });

  it("ký lại bằng ĐÚNG App Secret đã xác thực: người nhận kiểm X-Hub-Signature-256 như với Meta", () => {
    const r = bizcityBuildCommentRelay(mixed, SECRET);
    assert.equal(r?.signature, `sha256=${createHmac("sha256", SECRET).update(r?.body ?? "").digest("hex")}`);
    assert.notEqual(bizcityBuildCommentRelay(mixed, "another-secret-9999")?.signature, r?.signature);
  });

  it("không có gì để relay ⇒ null (chỉ tin nhắn, payload lạ, không secret)", () => {
    assert.equal(bizcityBuildCommentRelay({ object: "page", entry: [{ id: "1", messaging: [{}] }] }, SECRET), null);
    assert.equal(bizcityBuildCommentRelay({ object: "instagram", entry: [] }, SECRET), null);
    assert.equal(bizcityBuildCommentRelay(null, SECRET), null);
    assert.equal(bizcityBuildCommentRelay(mixed, ""), null);
  });
});

describe("bizcityRelayUrlOk", () => {
  it("chỉ https công khai; chặn http, localhost, mạng nội bộ, thông tin đăng nhập trong URL", () => {
    assert.equal(bizcityRelayUrlOk("https://bonbonvietnam.twinclaw.vn/?fbhook=1"), true);
    assert.equal(bizcityRelayUrlOk("https://bizcity.vn/?facehook=1"), true);
    for (const bad of ["", "http://bizcity.vn/?facehook=1", "https://localhost/x", "https://127.0.0.1/x", "https://10.0.0.5/x", "https://192.168.1.2/x", "https://172.16.0.9/x", "https://169.254.169.254/latest", "https://[::1]/x", "https://user:pw@bizcity.vn/x", "ftp://bizcity.vn", "not a url", "https://db.internal/x"]) {
      assert.equal(bizcityRelayUrlOk(bad), false, bad);
    }
  });
});

describe("bizcityRelayComments", () => {
  it("POST body feed + chữ ký + dấu x-bizcity-relay; trả relayed", async () => {
    const seen: { url: string; headers: Record<string, string>; body: string }[] = [];
    bizcitySetRelayFetch(async (url, init) => {
      seen.push({ url, headers: init.headers, body: init.body });
      return { ok: true, status: 200 };
    });
    assert.equal(await bizcityRelayComments("https://bizcity.vn/?facehook=1", mixed, SECRET), "relayed");
    assert.equal(seen.length, 1);
    assert.equal(seen[0]?.headers["x-bizcity-relay"], "cell");
    assert.equal(seen[0]?.headers["x-hub-signature-256"], `sha256=${createHmac("sha256", SECRET).update(seen[0]?.body ?? "").digest("hex")}`);
  });

  it("URL không hợp lệ ⇒ refused, KHÔNG gọi mạng; site lỗi / mạng lỗi ⇒ failed, không ném", async () => {
    let calls = 0;
    bizcitySetRelayFetch(async () => {
      calls++;
      return { ok: false, status: 500 };
    });
    assert.equal(await bizcityRelayComments("http://10.0.0.1/x", mixed, SECRET), "refused");
    assert.equal(calls, 0);
    assert.equal(await bizcityRelayComments("https://bizcity.vn/?facehook=1", mixed, SECRET), "failed");
    bizcitySetRelayFetch(async () => {
      throw new Error("boom");
    });
    assert.equal(await bizcityRelayComments("https://bizcity.vn/?facehook=1", mixed, SECRET), "failed");
    assert.equal(await bizcityRelayComments("https://bizcity.vn/?facehook=1", { object: "page", entry: [] }, SECRET), "nothing");
  });
});

/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 11:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F5 — nháp meta tư vấn: hàm thuần + route /wp/consult/advice-draft
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { Hono } from "hono";
import { bizcityAdviceDraftPrompt, bizcityCleanAdviceProduct, bizcityParseAdviceDraft } from "../../agent/consult/advice-draft.js";
import type { WpEnv } from "../middleware.js";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-test-harness.js";

const KEY = 123;
let ctx: WpTestContext;
let app: Hono<WpEnv>;
let accountId: string;
let mod: typeof import("./consult-advice-draft.js");
let lastPrompt = "";

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  accountId = await createTenantAccount(app, KEY, "Số thử", "1711111111112");
  mod = await import("./consult-advice-draft.js");
});
after(async () => {
  mod.bizcitySetAdviceDraftComposerForTest(null);
  await ctx.close();
});
beforeEach(() => {
  mod.bizcityResetAdviceDraftRateForTest();
  mod.bizcitySetAdviceDraftComposerForTest(async (p) => {
    lastPrompt = p;
    return 'Đây là nháp: {"audience":["trẻ 1-3 tuổi","trẻ 1-3 tuổi"],"goals":["dễ tiêu"],"avoid_for":[],"key_questions":["Bé có hay táo bón không?"],"pitch":"Có GOS."}';
  });
});
const post = (b: unknown, key: number = KEY) => app.request("/wp/consult/advice-draft", { method: "POST", headers: hdr(key), body: JSON.stringify(b) });

describe("advice-draft (thuần)", () => {
  it("làm sạch sản phẩm: bắt buộc tên, cắt trần, thuộc tính ≤ 8", () => {
    assert.equal(bizcityCleanAdviceProduct({ short: "x" }), null);
    const p = bizcityCleanAdviceProduct({ name: "  Sữa A ", short: "a".repeat(900), categories: ["Sữa", "Sữa", 3], attrs: { "độ tuổi": "1-3 tuổi", x: "" } });
    assert.equal(p?.name, "Sữa A");
    assert.equal(p?.short?.length, 500);
    assert.deepEqual(p?.categories, ["Sữa"]);
    assert.deepEqual(p?.attrs, { "độ tuổi": "1-3 tuổi" });
  });
  it("câu lệnh bọc dữ liệu sản phẩm, dặn không bịa công dụng", () => {
    const t = bizcityAdviceDraftPrompt({ name: "Sữa A", short: "Có GOS", categories: ["Sữa bột"], attrs: { "độ tuổi": "1-3 tuổi" } });
    assert.match(t, /\[DỮ LIỆU SẢN PHẨM\][\s\S]*Tên: Sữa A[\s\S]*\[\/DỮ LIỆU SẢN PHẨM\]/);
    assert.match(t, /không bịa công dụng/);
  });
  it("đọc nháp theo trần, bỏ trùng; rỗng ⇒ null", () => {
    const d = bizcityParseAdviceDraft('{"audience":["a","a","b"],"goals":[],"pitch":"' + "x".repeat(400) + '"}');
    assert.deepEqual(d?.audience, ["a", "b"]);
    assert.equal(d?.pitch.length, 300);
    assert.equal(bizcityParseAdviceDraft("không có json"), null);
    assert.equal(bizcityParseAdviceDraft('{"audience":[]}'), null);
  });
});

describe("POST /wp/consult/advice-draft", () => {
  it("trả nháp sạch, đúng số của tenant", async () => {
    const r = await post({ account_id: accountId, product: { name: "Sữa A", short: "Có GOS" } });
    assert.equal(r.status, 200);
    const b = await json<{ ok: boolean; draft: { audience: string[]; key_questions: string[] } }>(r);
    assert.equal(b.ok, true);
    assert.deepEqual(b.draft.audience, ["trẻ 1-3 tuổi"]);
    assert.deepEqual(b.draft.key_questions, ["Bé có hay táo bón không?"]);
    assert.match(lastPrompt, /Tên: Sữa A/);
  });
  it("thiếu tên ⇒ 400; số không thuộc tenant ⇒ 404; model hỏng ⇒ 502", async () => {
    assert.equal((await post({ account_id: accountId, product: { short: "x" } })).status, 400);
    assert.equal((await post({ account_id: "9999", product: { name: "Sữa A" } })).status, 404);
    mod.bizcitySetAdviceDraftComposerForTest(async () => "xin lỗi");
    assert.equal((await post({ account_id: accountId, product: { name: "Sữa A" } })).status, 502);
  });
  it("trần 10 lần/phút/khoá", async () => {
    for (let i = 0; i < 10; i++) assert.equal((await post({ account_id: accountId, product: { name: "Sữa A" } })).status, 200);
    assert.equal((await post({ account_id: accountId, product: { name: "Sữa A" } })).status, 429);
  });
});

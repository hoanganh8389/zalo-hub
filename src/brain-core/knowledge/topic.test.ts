import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

/**
 * [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.136 S136-M5b — the topic words a customer question may send to the site (no name, no number,
 * no sentence) and the measurement-only context_scope of knowledge.search.
 *
 * MUTATION CHECK (private mirror only): drop the digit filter ⇒ the phone test goes red; drop skipNext after a form of address ⇒ the name test
 * goes red; send `topic` for an owner ⇒ the measureScopeOf test goes red.
 */
let dataDir: string;
let t: typeof import("./topic.js");
let r: typeof import("./retrieve.js");

before(async () => {
  dataDir = setupTestEnv({});
  t = await import("./topic.js");
  r = await import("./retrieve.js");
});
after(() => cleanupTestEnv(dataDir));

describe("customerTopicOf", () => {
  it("keeps ≤ 5 content words, lower case", () => {
    assert.equal(t.customerTopicOf("Cho em hỏi máy lọc nước bảo hành bao lâu ạ?"), "máy lọc nước bảo hành");
    assert.equal(t.customerTopicOf("shop ơi đổi trả hàng thế nào"), "đổi trả hàng");
  });
  it("never a name, a number, a phone, a mail or a link", () => {
    assert.equal(t.customerTopicOf("chị Lan 0905123456 hỏi bảo hành máy lọc"), "bảo hành máy lọc");
    assert.equal(t.customerTopicOf("Đơn của Nguyễn Văn An giao chưa"), "đơn giao chưa");
    assert.equal(t.customerTopicOf("gửi về a@b.vn hoặc https://x.vn/p?id=9 nhé"), "gửi hoặc");
    assert.equal(t.customerTopicOf("mã DH12345 tới đâu rồi"), "mã tới đâu");
  });
  it("nothing left ⇒ empty (the site then only counts)", () => {
    assert.equal(t.customerTopicOf("dạ vâng ạ"), "");
    assert.equal(t.customerTopicOf(""), "");
  });
});

describe("measureScopeOf", () => {
  it("owner / staff ⇒ asker; customer ⇒ topic only; other / unknown ⇒ nothing", () => {
    assert.deepEqual(r.measureScopeOf("owner", "bảng giá sỉ"), { context_scope: { asker: "owner" } });
    assert.deepEqual(r.measureScopeOf("staff", "x"), { context_scope: { asker: "staff" } });
    assert.deepEqual(r.measureScopeOf("customer", "chị Lan hỏi bảo hành máy lọc"), { context_scope: { topic: "bảo hành máy lọc" } });
    assert.deepEqual(r.measureScopeOf("customer", "dạ"), {});
    assert.deepEqual(r.measureScopeOf(undefined, "x"), {});
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bizcityFbSignatureOk, bizcitySignFbBody, bizcityTokenEquals } from "./fb-signature.js";

// [2026-10-14 07:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B8 / T109-12 — chữ ký Meta kiểm trên body THÔ, hằng thời gian, secret rỗng không bao giờ khớp
describe("fb-signature", () => {
  const body = JSON.stringify({ object: "page", entry: [] });
  it("chữ ký đúng ⇒ khớp (định dạng sha256=<hex>)", () => {
    const sig = bizcitySignFbBody("s3cret-app", body);
    assert.match(sig, /^sha256=[0-9a-f]{64}$/);
    assert.equal(bizcityFbSignatureOk("s3cret-app", body, sig), true);
  });
  it("body đổi một byte, hoặc secret khác ⇒ không khớp", () => {
    const sig = bizcitySignFbBody("s3cret-app", body);
    assert.equal(bizcityFbSignatureOk("s3cret-app", body + " ", sig), false);
    assert.equal(bizcityFbSignatureOk("other-secret", body, sig), false);
  });
  it("thiếu header, header sai dạng, secret rỗng ⇒ không khớp (không throw)", () => {
    const sig = bizcitySignFbBody("s3cret-app", body);
    assert.equal(bizcityFbSignatureOk("s3cret-app", body, undefined), false);
    assert.equal(bizcityFbSignatureOk("s3cret-app", body, ""), false);
    assert.equal(bizcityFbSignatureOk("s3cret-app", body, "sha256=zz"), false);
    assert.equal(bizcityFbSignatureOk("s3cret-app", body, sig.slice(0, -1)), false);
    // an EMPTY secret signs to a real hex - it must still be refused
    assert.equal(bizcityFbSignatureOk("", body, bizcitySignFbBody("", body)), false);
  });
  it("body là Buffer cho cùng kết quả như chuỗi", () => {
    const sig = bizcitySignFbBody("k-k-k-k-k-k", Buffer.from(body, "utf8"));
    assert.equal(bizcityFbSignatureOk("k-k-k-k-k-k", body, sig), true);
  });
  it("verify token: bằng nhau hằng thời gian, rỗng không bao giờ khớp", () => {
    assert.equal(bizcityTokenEquals("abc12345", "abc12345"), true);
    assert.equal(bizcityTokenEquals("abc12345", "abc12346"), false);
    assert.equal(bizcityTokenEquals("abc12345", "abc1234"), false);
    assert.equal(bizcityTokenEquals("", ""), false);
  });
});

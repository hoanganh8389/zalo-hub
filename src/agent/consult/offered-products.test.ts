// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.115 — offered-products memory (test, not shipped logic)
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { bizcityOfferedOf, bizcityRememberOffered, bizcityResetOffered, bizcityResolveOffered, offeredKey } from "./offered-products.js";

const A = { ref: "product:412", title: "Kem Bôi Hăm Tã, Rôm Sảy Cho Bé Từ 0M+ | Kem Da Bon Bon" };
const B = { ref: "product:500", title: "Sữa Tắm Gội Bon Bon 2in1" };
beforeEach(() => bizcityResetOffered());

describe("offered products", () => {
  it("key needs the channel AND the customer; two customers never share", () => {
    assert.equal(offeredKey({ channelRef: "messenger:1" }), "");
    const k1 = offeredKey({ channelRef: "messenger:109638961896174", channelCustomerUid: "111" });
    const k2 = offeredKey({ channelRef: "messenger:109638961896174", channelCustomerUid: "222" });
    bizcityRememberOffered(k1, [A]);
    assert.deepEqual(bizcityOfferedOf(k1), [A]);
    assert.deepEqual(bizcityOfferedOf(k2), []);
  });
  it("forgets after the TTL; newest first, no duplicates, at most 10", () => {
    const k = "c|1";
    bizcityRememberOffered(k, [A], 1000);
    assert.deepEqual(bizcityOfferedOf(k, 1000 + 6 * 3600_000 + 1), []);
    bizcityRememberOffered(k, [B], 2000);
    bizcityRememberOffered(k, [A], 3000);
    assert.deepEqual(bizcityOfferedOf(k, 3000).map((p) => p.ref), ["product:412", "product:500"]);
  });
  it("resolves by name (accents ignored); the only offered product answers an unnamed line; ambiguous ⇒ null", () => {
    assert.equal(bizcityResolveOffered([A, B], "kem da bon bon")?.ref, "product:412");
    assert.equal(bizcityResolveOffered([A, B], "sữa tắm")?.ref, "product:500");
    assert.equal(bizcityResolveOffered([A], "")?.ref, "product:412");
    assert.equal(bizcityResolveOffered([A, B], ""), null);
    assert.equal(bizcityResolveOffered([], "kem"), null);
  });
});

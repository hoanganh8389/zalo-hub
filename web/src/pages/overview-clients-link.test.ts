// [2026-10-07 01:38 PM Johnny Chu - Chu Hoàng Anh] CELL-CLIENT-DOMAIN — Overview client row ⇒ Sessions filtered to that client
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bizcitySessionsLinkOf } from "./overview-clients-link";

describe("bizcitySessionsLinkOf", () => {
  it("lọc Sessions theo k-key, khoảng hôm nay, xem tất cả", () => {
    assert.equal(bizcitySessionsLinkOf(37), "/sessions?q=k-37&range=today&view=all");
    assert.equal(bizcitySessionsLinkOf(0), "/sessions?q=k-0&range=today&view=all");
  });
});

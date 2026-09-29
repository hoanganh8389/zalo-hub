import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tenantOfTurn } from "./tenant-of-turn.js";

describe("tenantOfTurn (A1.2)", () => {
  it("account 123 + agent 0 ⇒ 123", () => assert.equal(tenantOfTurn({ tenantId: 123 }, { tenantId: 0 }), 123));
  it("account 123 + agent 999 ⇒ 123 (cảnh báo, không lấy tenant agent)", () =>
    assert.equal(tenantOfTurn({ tenantId: 123 }, { tenantId: 999, id: "t999:guru:1" }), 123));
  it("account 0 + agent 0 ⇒ 0", () => assert.equal(tenantOfTurn({ tenantId: 0 }, { tenantId: 0 }), 0));
  it("account 0 + agent 55 ⇒ 0 (agent tenant không nâng quyền cho số cell-local)", () =>
    assert.equal(tenantOfTurn({ tenantId: 0 }, { tenantId: 55 }), 0));
});

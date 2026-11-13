import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { READ_OPS, READ_OP_NAMES } from "./composio-catalog.js";

// [2026-10-16 05:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B7 (T113-6) — executor fb.page.permissions: the read-only allowlist has the permissions op
describe("PHASE-0.116 S116-B7 facebook.permissions", () => {
  const def = READ_OPS["facebook.permissions"];

  it("P1 it is in the allowlist with the Composio slug, on the facebook toolkit, account-level", () => {
    assert.ok(READ_OP_NAMES.includes("facebook.permissions"));
    assert.equal(def.slug, "FACEBOOK_LIST_PERMISSIONS");
    assert.equal(def.toolkit, "facebook");
    assert.equal(def.pageOf, null);
  });

  it("P2 it takes no input: anything extra is refused (nothing the model writes reaches Composio)", () => {
    assert.ok(def.input.safeParse({}).success);
    assert.ok(!def.input.safeParse({ page_id: "123" }).success);
    assert.deepEqual(def.args(), {});
  });

  it("P3 every allowlisted slug is a read: no SEND / POST / CREATE / DELETE verb in READ_OPS", () => {
    for (const [name, d] of Object.entries(READ_OPS)) assert.ok(!/SEND|POST_|CREATE|DELETE|UPDATE|REPLY/.test(d.slug.replace("GET_PAGE_POSTS", "GET_PAGE_X")), `${name} → ${d.slug}`);
  });
});

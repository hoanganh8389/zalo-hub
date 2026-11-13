import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, hdr, type WpTestContext } from "../wp-surface/wp-test-harness.js";
import type { ComposioAction, ComposioConnection } from "./composio-store.js";
import { bizcityAdminRollup, isFailing } from "./composio-admin-rollup.js";

/**
 * PHASE-0.117 S117-M6 — admin "Người dùng" rollup: per person logins + pending drafts, metadata only. Pure cases first, then the route
 * (bootWpTest sets the test env BEFORE any store import — never the dev DB).
 */
// [2026-10-17 12:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-M6

const A = "a".repeat(64);
const B = "b".repeat(64);
const conn = (o: Partial<ComposioConnection>): ComposioConnection => ({
  connectedAccountId: "ca_x", tenantId: 7, toolkit: "gmail", status: "ACTIVE", label: "chu.nam@gmail.com", createdBy: "", createdAt: "", updatedAt: "",
  ownerUserRef: A, scope: "user", composioUserId: "bzc_t7_uaaaa", defaultSlot: null, ...o,
});
const act = (o: Partial<ComposioAction>): ComposioAction => ({
  id: "act_1", tenantId: 7, kind: "gmail.send", toolSlug: "GMAIL_SEND_EMAIL", connectedAccountId: "ca_x", pageId: "", targetRef: "", context: "hello body",
  args: { to: "khach@x.vn" }, argsHash: "h", status: "pending", requestedBy: "", decidedBy: "", resultRef: "", errorCode: "", createdAt: "", decidedAt: "",
  ownerUserRef: A, actorUserRef: A, decidedByRef: "", ...o,
});

describe("bizcityAdminRollup (pure)", () => {
  const r = bizcityAdminRollup(
    [
      conn({ connectedAccountId: "ca_1", toolkit: "gmail", defaultSlot: "gmail" }),
      conn({ connectedAccountId: "ca_2", toolkit: "googlesheets", label: "chu.nam@gmail.com" }),
      conn({ connectedAccountId: "ca_3", toolkit: "gmail", ownerUserRef: B, status: "EXPIRED", label: "lan@shop.vn" }),
      conn({ connectedAccountId: "ca_4", toolkit: "facebook", ownerUserRef: A, scope: "shop", label: "Fanpage BizCoach" }),
      conn({ connectedAccountId: "ca_5", toolkit: "gmail", ownerUserRef: "", label: "old@x.vn" }),
    ],
    [act({ id: "act_a" }), act({ id: "act_b", ownerUserRef: B }), act({ id: "act_c", ownerUserRef: "" }), act({ id: "act_d", status: "sent" })],
  );
  const pa = r.people.find((p) => p.user_ref === A)!;
  const pb = r.people.find((p) => p.user_ref === B)!;

  it("R1 groups logins per person; shop + unowned rows go to `shop`", () => {
    assert.equal(pa.connections.length, 2);
    assert.equal(pb.connections.length, 1);
    assert.equal(r.shop.connections.length, 2);
    assert.equal(r.shop.unassigned, 1);
  });
  it("R2 default flag + upper-case status", () => {
    assert.equal(pa.connections.find((c) => c.toolkit === "gmail")!.default, true);
    assert.equal(pb.connections[0].status, "EXPIRED");
  });
  it("R3 pending drafts counted per owner; sent drafts ignored; ownerless drafts are the shop's", () => {
    assert.equal(pa.pending_approval, 1);
    assert.equal(pb.pending_approval, 1);
    assert.equal(r.shop.pending_approval, 1);
  });
  it("R4 failing = not ACTIVE / INITIATED", () => {
    assert.equal(r.connections_failing, 1);
    assert.equal(isFailing("ACTIVE"), false);
    assert.equal(isFailing("initiated"), false);
    assert.equal(isFailing("FAILED"), true);
  });
  it("R5 nothing private leaves: no account id, no composio user id, no full e-mail, no draft text / args", () => {
    const s = JSON.stringify(r);
    for (const bad of ["ca_1", "ca_3", "bzc_t7", "chu.nam@", "lan@shop", "khach@x.vn", "hello body", "GMAIL_SEND_EMAIL"]) assert.equal(s.includes(bad), false, bad);
    assert.equal(pa.connections[0].label, "c••@gmail.com");
  });
});

describe("GET /wp/composio/admin/rollup (route)", () => {
  let ctx: WpTestContext;
  before(async () => {
    ctx = await bootWpTest({});
    const { bizcityPutComposioConnection } = await import("./composio-store.js");
    await bizcityPutComposioConnection({ connectedAccountId: "ca_r1", tenantId: 7, toolkit: "gmail", status: "ACTIVE", label: "chu.nam@gmail.com", ownerUserRef: A, scope: "user" });
    await bizcityPutComposioConnection({ connectedAccountId: "ca_r2", tenantId: 8, toolkit: "gmail", status: "ACTIVE", label: "other@tenant.vn", ownerUserRef: B, scope: "user" });
  });
  after(async () => ctx.close());

  const get = async (keyId: number, extra: Record<string, string>) => {
    const res = await ctx.app.request("/wp/composio/admin/rollup", { method: "GET", headers: hdr(keyId, extra) });
    const text = await res.text();
    return { status: res.status, text, json: JSON.parse(text) as Record<string, any> };
  };

  it("R6 without the admin mark ⇒ 403 admin_only", async () => {
    const r = await get(7, { "x-bizcity-user-ref": A });
    assert.equal(r.status, 403, r.text);
    assert.equal(r.json.code, "admin_only");
  });
  it("R7 admin sees ITS tenant only, masked, with the contract", async () => {
    const r = await get(7, { "x-bizcity-user-ref": A, "x-bizcity-admin": "1" });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.contract, "admin-users-rollup@1.0.0");
    assert.equal(r.json.people.length, 1);
    assert.equal(r.json.people[0].user_ref, A);
    assert.equal(r.text.includes("other@tenant"), false);
    assert.equal(r.text.includes("ca_r1"), false);
    assert.equal(r.text.includes("chu.nam@"), false);
  });
});

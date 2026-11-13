import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { bootWpTest, hdr, type WpTestContext } from "../wp-test-harness.js";

/** PHASE-0.116 T116-I5 — the cell keeps each person's workspace bundle; a higher rev replaces, an older one never widens; executors are computed. */
// [2026-10-16 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I5

let ctx: WpTestContext;
const fixture = (): Record<string, any> => JSON.parse(readFileSync(new URL("../../../contracts/fixtures/s116/user-workspace.v1.json", import.meta.url), "utf8")).valid as Record<string, any>;

before(async () => {
  ctx = await bootWpTest({});
});
after(async () => ctx.close());

async function put(keyId: number, body: unknown) {
  const res = await ctx.app.request("/wp/user-workspace", { method: "PUT", headers: hdr(keyId), body: JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}
async function get(keyId: number, ref: string) {
  const res = await ctx.app.request(`/wp/user-workspace?user_ref=${ref}`, { method: "GET", headers: hdr(keyId) });
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

describe("PHASE-0.116 S116-I5 — user-workspace on the cell", () => {
  it("W1 stores a valid bundle, then a higher rev replaces it", async () => {
    const ws = fixture();
    assert.equal((await put(101, { ...ws, rev: 3 })).status, 201);
    const again = await put(101, { ...ws, rev: 3 });
    assert.equal(again.json.outcome, "same");
    const up = await put(101, { ...ws, rev: 4 });
    assert.equal(up.status, 201);
    assert.equal((await get(101, ws.user_ref)).json.rev, 4);
  });

  it("W2 an OLDER rev never replaces, so it cannot widen permissions", async () => {
    const ws = fixture();
    await put(102, { ...ws, rev: 5, plan: { ...ws.plan, max_risk: "R1" }, assistants: [], connections: [] });
    const old = await put(102, { ...ws, rev: 2 });
    assert.equal(old.json.outcome, "stale");
    const got = await get(102, ws.user_ref);
    assert.equal(got.json.rev, 5);
    assert.equal(got.json.max_risk, "R1");
  });

  it("W3 a bundle with a raw phone / email / token key is refused", async () => {
    const ws = fixture();
    const r = await put(103, { ...ws, profile: { ...ws.profile, phone: "0901234567" } });
    assert.equal(r.status, 400);
    assert.equal(r.json.code, "personal_key");
  });

  it("W4 executors are computed: ceiling, mode and off[] cut the list; planned ones never appear", async () => {
    const ws = fixture();
    await put(104, { ...ws, rev: 1, plan: { ...ws.plan, max_risk: "R1" }, assistants: [], connections: [], modes: [], off: ["fb.comment.list"] });
    const got = await get(104, ws.user_ref);
    const ids = (got.json.executors as { id: string; risk: string; status: string }[]);
    assert.ok(ids.length > 0);
    assert.ok(ids.every((e) => e.risk === "R0" || e.risk === "R1"), "trần R1");
    assert.ok(!ids.some((e) => e.id === "fb.comment.list"), "off[] bớt");
    assert.ok(!ids.some((e) => e.status === "planned"), "planned không chạy");
    assert.ok(!ids.some((e) => e.id === "gmail.send"), "R2 vượt trần");
  });

  it("W5 tenants are separate: another key sees nothing of this person (404); a bad ref is 400", async () => {
    const ws = fixture();
    await put(105, { ...ws, rev: 1 });
    assert.equal((await get(106, ws.user_ref)).status, 404);
    assert.equal((await get(105, "xyz")).status, 400);
  });

  // [2026-10-17 08:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K3 — found live: an empty `plan.limits` arrives as [] after a PHP round trip
  it("W5 an EMPTY plan.limits array is read as no limits; a non-empty array is still refused", async () => {
    const ws = fixture();
    const ok = await put(110, { ...ws, rev: 1, plan: { ...ws.plan, limits: [] } });
    assert.equal(ok.status, 201, JSON.stringify(ok.json));
    const bad = await put(111, { ...ws, rev: 1, plan: { ...ws.plan, limits: [1, 2] } });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.code, "invalid_workspace");
  });
});

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let store: typeof import("./outbound-idempotency-store.js");

before(async () => {
  dataDir = setupTestEnv();
  store = await import("./outbound-idempotency-store.js");
  // outbound_idempotency chỉ nhận account THẬT của đúng tenant (migration 004); account id
  // duy nhất toàn cell nên "cùng key ở tenant khác" phải dùng account khác
  const accounts = await import("../config/account-store.js");
  await accounts.createAccount({ id: "acc", label: "acc", tenantId: 111 });
  await accounts.createAccount({ id: "acc-2", label: "acc-2", tenantId: 111 });
  await accounts.createAccount({ id: "acc-3", label: "acc-3", tenantId: 222 });
});

after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("outbound-idempotency-store", () => {
  it("claim mới ⇒ claimed với id; cùng key đang xử lý ⇒ in_progress", async () => {
    const a = await store.claimOutbound(111, "acc", "k1", "h1");
    assert.equal(a.status, "claimed");
    assert.ok(a.status === "claimed" && a.id > 0);
    assert.deepEqual(await store.claimOutbound(111, "acc", "k1", "h1"), { status: "in_progress" });
  });

  it("hoàn tất ⇒ lần sau replayed đúng response cũ", async () => {
    const a = await store.claimOutbound(111, "acc", "k2", "h2");
    assert.equal(a.status, "claimed");
    if (a.status !== "claimed") return;
    await store.completeOutbound(a.id, { ok: true, message_id: "m2" });
    const b = await store.claimOutbound(111, "acc", "k2", "h2");
    assert.deepEqual(b, { status: "replayed", response: { ok: true, message_id: "m2" } });
  });

  it("cùng key khác body ⇒ conflict (đang xử lý lẫn đã xong)", async () => {
    await store.claimOutbound(111, "acc", "k3", "h3");
    assert.deepEqual(await store.claimOutbound(111, "acc", "k3", "KHAC"), { status: "conflict" });
    assert.deepEqual(await store.claimOutbound(111, "acc", "k2", "KHAC"), { status: "conflict" });
  });

  it("thất bại ⇒ claim lại cùng request được (cùng id), khác request thì conflict", async () => {
    const a = await store.claimOutbound(111, "acc", "k4", "h4");
    assert.equal(a.status, "claimed");
    if (a.status !== "claimed") return;
    await store.failOutbound(a.id);
    assert.deepEqual(await store.claimOutbound(111, "acc", "k4", "h5"), { status: "conflict" });
    const b = await store.claimOutbound(111, "acc", "k4", "h4");
    assert.deepEqual(b, { status: "claimed", id: a.id });
  });

  it("failOutbound chỉ tác động dòng đang processing", async () => {
    const a = await store.claimOutbound(111, "acc", "k6", "h6");
    if (a.status !== "claimed") throw new Error("claimed expected");
    await store.completeOutbound(a.id, { ok: true });
    await store.failOutbound(a.id);
    assert.equal((await store.claimOutbound(111, "acc", "k6", "h6")).status, "replayed");
  });

  it("khoá theo TENANT + account: cùng key ở tenant/account khác là claim riêng", async () => {
    await store.claimOutbound(111, "acc", "k7", "h7");
    assert.equal((await store.claimOutbound(222, "acc-3", "k7", "h7")).status, "claimed");
    assert.equal((await store.claimOutbound(111, "acc-2", "k7", "h7")).status, "claimed");
  });

  it("response hỏng trong DB ⇒ conflict thay vì ném", async () => {
    const a = await store.claimOutbound(111, "acc", "k8", "h8");
    if (a.status !== "claimed") throw new Error("claimed expected");
    const { getDb } = await import("../db/index.js");
    await getDb().run("UPDATE outbound_idempotency SET status = 'completed', response = '{hong' WHERE id = ?", [a.id]);
    assert.deepEqual(await store.claimOutbound(111, "acc", "k8", "h8"), { status: "conflict" });
  });

  it("prune xoá khoá cũ hơn N ngày", async () => {
    assert.equal(await store.pruneOutboundIdempotency(7), 0);
    const n = await store.pruneOutboundIdempotency(-1); // cutoff ở tương lai ⇒ xoá hết
    assert.ok(n >= 8);
    assert.equal((await store.claimOutbound(111, "acc", "k1", "h1")).status, "claimed");
  });
});

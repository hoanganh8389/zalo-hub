// @axis twin-agent-axis@1 block owner_agent
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { taaDir } from "../../contracts/checksum.js";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "./wp-test-harness.js";
import type { WpEnv } from "./middleware.js";

/**
 * PHASE-0.87 BC-2 - `PUT /wp/config` with the optional `accounts[].owner_agent` block (fixture
 * `taa/bundle.owner_agent.json`). Old bundles (no block) keep applying and leave the number customer-only; the block is
 * persisted on the account; a bad field never rejects the bundle; the UID/user_hash never appear in the response.
 */

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let accounts: typeof import("../config/account-store.js");
const KEY = 311;
const ACC = "100001";

const fx = JSON.parse(fs.readFileSync(path.join(taaDir(), "bundle.owner_agent.json"), "utf8")) as {
  account: Record<string, unknown> & { owner_agent: Record<string, unknown> };
  account_without_owner: Record<string, unknown>;
};

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  await createTenantAccount(app, KEY, "Số chủ", ACC);
  await createTenantAccount(app, KEY, "Số 2", "100002");
  accounts = await import("../config/account-store.js");
});

after(async () => {
  await ctx.close();
});

let version = 0;
const put = (acs: unknown[], agents: unknown[] = []) =>
  app.request("/wp/config", {
    method: "PUT",
    headers: hdr(KEY),
    body: JSON.stringify({ contract: "zalo-hub-bridge/1.1", version: ++version, key_id: KEY, accounts: acs, agents }),
  });

describe("PUT /wp/config · owner_agent (BC-2)", () => {
  it("bundle cũ (không có owner_agent) vẫn áp, số không có khối chủ", async () => {
    const res = await put([{ account_id: ACC, policy: { owner_uid: "1234567890123456789" } }]);
    assert.equal(res.status, 200);
    const acc = (await accounts.getAccount(ACC))!;
    assert.equal(acc.ownerUserId, "1234567890123456789");
    assert.equal(acc.ownerAgent ?? null, null);
  });

  it("bundle mới: khối lưu trên account (principal, modes, capture); response không lộ UID/hash", async () => {
    const res = await put([fx.account, fx.account_without_owner]);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(!text.includes("1234567890123456789"), "response không được chứa UID chủ");
    assert.ok(!text.includes(String((fx.account.owner_agent.principal as { user_hash: string }).user_hash)), "response không chứa user_hash");
    const acc = (await accounts.getAccount(ACC))!;
    assert.equal(acc.ownerAgent?.enabled, true);
    assert.deepEqual(acc.ownerAgent?.principal?.modes, ["notebook", "astro_self"]);
    assert.equal(acc.ownerAgent?.capture.files, true);
    const acc2 = (await accounts.getAccount("100002"))!;
    assert.equal(acc2.ownerAgent?.enabled, false);
    assert.equal(acc2.ownerAgent?.principal, null);
  });

  it("mode lạ ⇒ ignored (không lỗi); user_hash sai dạng ⇒ principal bỏ, bundle vẫn áp", async () => {
    const oa = { enabled: true, principal: { user_hash: "5f1c3a0b9e2d4c7a8b6e1f0d3c2b1a09", modes: ["notebook", "time_travel"] }, capture: { files: false } };
    const r1 = (await json<{ ignored: string[] }>(await put([{ account_id: ACC, owner_agent: oa }])));
    assert.ok(r1.ignored.includes(`accounts.${ACC}.owner_agent.modes.time_travel`));
    const acc = (await accounts.getAccount(ACC))!;
    assert.deepEqual(acc.ownerAgent?.principal?.modes, ["notebook"]);
    assert.equal(acc.ownerAgent?.capture.files, false);
    assert.equal(acc.ownerAgent?.capture.remember, true);

    const bad = { enabled: true, principal: { user_hash: "không-phải-hex", modes: ["notebook"] } };
    const res = await put([{ account_id: ACC, owner_agent: bad }]);
    assert.equal(res.status, 200);
    const r2 = await json<{ ignored: string[] }>(res);
    assert.ok(r2.ignored.includes(`accounts.${ACC}.owner_agent.principal.user_hash`));
    assert.equal((await accounts.getAccount(ACC))!.ownerAgent?.enabled, false);
  });

  it("owner_agent:null gỡ khối; bundle chỉ chỉnh ô khác thì giữ nguyên khối", async () => {
    await put([fx.account]);
    await put([{ account_id: ACC, label: "Đổi tên" }]);
    assert.equal((await accounts.getAccount(ACC))!.ownerAgent?.enabled, true, "không gửi owner_agent = giữ nguyên");
    await put([{ account_id: ACC, owner_agent: null }]);
    assert.equal((await accounts.getAccount(ACC))!.ownerAgent ?? null, null);
  });

  it("tools_enabled của Guru KHÔNG tắt tool của khối chủ (mode quyết, không phải danh sách tool)", async () => {
    const res = await put([], [{ ref: "guru:5", tools_enabled: ["datetime"] }]);
    assert.equal(res.status, 200);
    const { getAgent, tenantAgentId } = await import("../config/agent-store.js");
    const ag = (await getAgent(tenantAgentId(KEY, "guru:5")))!;
    assert.ok(ag.disabledTools.includes("web_search"));
    assert.ok(!ag.disabledTools.includes("notebook_search"));
    assert.ok(!ag.disabledTools.includes("notebook_remember"));
  });

  it("BC-2: contract zalo-hub-bridge/1.2 (bundle mang owner_agent) được nhận; phiên bản lạ hơn ⇒ 400 invalid_bundle rõ ràng", async () => {
    const send = (contract: string) =>
      app.request("/wp/config", { method: "PUT", headers: hdr(KEY), body: JSON.stringify({ contract, version: ++version, key_id: KEY, accounts: [fx.account] }) });
    const ok = await send("zalo-hub-bridge/1.2");
    assert.equal(ok.status, 200);
    assert.equal((await accounts.getAccount(ACC))!.ownerAgent?.enabled, true);
    const newer = await send("zalo-hub-bridge/1.4");
    assert.equal(newer.status, 400);
    const body = (await newer.json()) as { code: string; hint?: string };
    assert.equal(body.code, "invalid_bundle");
    assert.match(JSON.stringify(body), /zalo-hub-bridge\/1\.2/, "lỗi nêu các phiên bản cell biết");
  });

  it("/wp/brain/overview báo owner_agent (enabled, modes) - không UID, không hash", async () => {
    await put([fx.account]);
    const res = await app.request(`/wp/brain/overview?account_id=${ACC}`, { headers: hdr(KEY) });
    const text = await res.text();
    const body = JSON.parse(text) as { accounts: { owner_agent: { enabled: boolean; modes: string[]; owner_uid_set: boolean } }[] };
    assert.equal(body.accounts[0]!.owner_agent.enabled, true);
    assert.deepEqual(body.accounts[0]!.owner_agent.modes, ["notebook", "astro_self"]);
    assert.equal(body.accounts[0]!.owner_agent.owner_uid_set, true);
    // PHASE-0.88 L3-3: `mcp` = one capability manifest per number (array; route is per key); never a site call
    const mcp = (JSON.parse(text) as { mcp: { contract: string; account_id: string; site: { tools: unknown; reachable: unknown }; principals: { role: string; principal_ref: string; tools: unknown; labels_vi: string[] }[] }[] }).mcp;
    assert.ok(Array.isArray(mcp) && mcp.length === 1);
    assert.equal(mcp[0]!.contract, "bizcity-mcp-capabilities@1.0.0");
    assert.equal(mcp[0]!.account_id, ACC);
    assert.deepEqual([mcp[0]!.site.reachable, mcp[0]!.site.tools], [null, null], "chưa từng list ⇒ null, không ép gọi website");
    assert.equal(mcp[0]!.principals[0]!.role, "owner");
    assert.match(mcp[0]!.principals[0]!.principal_ref, /^[0-9a-f]{8}$/);
    assert.equal(mcp[0]!.principals[0]!.tools, null);
    assert.deepEqual(mcp[0]!.principals[0]!.labels_vi, ["Sổ ghi chú", "Lá số"]);
    assert.ok(!text.includes(String((fx.account.owner_agent.principal as { user_hash: string }).user_hash)), "không có user_hash đầy đủ");
    assert.ok(!text.includes("1234567890123456789"));
    assert.ok(!text.includes("5f1c3a0b9e2d4c7a8b6e"));
  });
});

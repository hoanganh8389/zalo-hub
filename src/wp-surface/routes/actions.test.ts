import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let id: string;
const calls: [string, unknown[]][] = [];
let fail: Error | null = null;

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  id = await createTenantAccount(app, 111, "Actions", "acc-act");
  ctx.fake.setApi(
    id,
    new Proxy({} as Record<string, unknown>, {
      get: (_, prop: string) => async (...args: unknown[]) => {
        calls.push([prop, args]);
        if (fail) throw fail;
        switch (prop) {
          case "addReaction":
            return { msgIds: ["r1"] };
          case "createPoll":
            return { poll_id: 42 };
          case "removeUserFromGroup":
            return { errorMembers: args[0] === "666666" ? ["666666"] : [] };
          default:
            return {};
        }
      },
    }),
  );
});

after(async () => {
  await ctx.close();
});

const act = (name: string, body: unknown, keyId = 111, accountId = id) =>
  app.request(`/wp/accounts/${accountId}/actions/${name}`, { method: "POST", headers: hdr(keyId), body: JSON.stringify(body) });

describe("GET /wp/actions", () => {
  it("quảng bá bảng hành động + reactions + version", async () => {
    const res = await app.request("/wp/actions", { headers: hdr(111) });
    assert.equal(res.status, 200);
    const body = await json<{ ok: boolean; version: string; actions: { name: string; scope: string; destructive: boolean }[]; reactions: string[] }>(res);
    assert.equal(body.ok, true);
    assert.match(body.version, /^zalo-hub\//);
    const { ACTION_SPECS, REACTION_KEYS } = await import("../zalo-actions.js");
    assert.deepEqual(
      body.actions,
      Object.entries(ACTION_SPECS).map(([name, s]) => ({ name, scope: s.scope, destructive: s.destructive })),
    );
    assert.deepEqual(body.reactions, REACTION_KEYS);
  });
});

describe("POST /wp/accounts/:id/actions/:action", () => {
  it("action lạ ⇒ 404 unknown_action (trước cả kiểm account)", async () => {
    const res = await act("hack", {});
    assert.equal(res.status, 404);
    const body = await json(res);
    assert.equal(body.code, "unknown_action");
    assert.match(String(body.hint), /GET \/wp\/actions/);
    assert.equal((await act("__proto__", {})).status, 404);
    assert.equal((await act("constructor", {})).status, 404);
  });

  it("account tenant khác ⇒ 404 account_not_found", async () => {
    const res = await act("react", { thread_id: "123456", reaction: "like", msg_id: "1" }, 222);
    assert.equal(res.status, 404);
    assert.equal((await json(res)).code, "account_not_found");
  });

  it("thiếu thread_id/group_id hoặc tham số sai ⇒ 400 invalid_param", async () => {
    const cases: [string, Record<string, unknown>, RegExp][] = [
      ["react", { reaction: "like", msg_id: "1" }, /thread_id is required/],
      ["react", { thread_id: "ab", reaction: "like", msg_id: "1" }, /thread_id is required/],
      ["react", { thread_id: "123456", reaction: "nope", msg_id: "1" }, /reaction must be one of/],
      ["create_poll", { question: "q", options: ["a", "b"] }, /group_id is required/],
      ["create_poll", { group_id: "123456", question: "q", options: ["a"] }, /options needs/],
      ["kick_member", { group_id: "123456" }, /user_id must be a Zalo uid/],
      ["lock_poll", {}, /poll_id is required/],
    ];
    for (const [name, body, re] of cases) {
      const res = await act(name, body);
      assert.equal(res.status, 400, `${name} ${JSON.stringify(body)}`);
      const j = await json(res);
      assert.equal(j.code, "invalid_param");
      assert.equal(j.help_code, "invalid_param_generic");
      assert.match(String(j.message), re);
    }
    assert.equal((await app.request(`/wp/accounts/${id}/actions/react`, { method: "POST", headers: hdr(111), body: "hong" })).status, 400);
  });

  it("không phiên ⇒ 409 no_session (sau khi tham số hợp lệ)", async () => {
    const idle = await createTenantAccount(app, 111, "idle", "acc-act-idle");
    const res = await act("react", { thread_id: "123456", reaction: "like", msg_id: "1" }, 111, idle);
    assert.equal(res.status, 409);
    const body = await json(res);
    assert.equal(body.code, "no_session");
    assert.match(String(body.hint), /QR/);
  });

  it("react thành công: thread_kind user/group → type, msg_ids trả về, metric ok", async () => {
    calls.length = 0;
    const res = await act("react", { thread_id: "123456", reaction: "like", msg_id: "m1", cli_msg_id: "c1" });
    assert.equal(res.status, 200);
    assert.deepEqual(await json(res), { ok: true, success: true, action: "react", msg_ids: ["r1"] });
    assert.equal(calls[0]![0], "addReaction");
    assert.deepEqual((calls[0]![1] as unknown[])[1], { data: { msgId: "m1", cliMsgId: "c1" }, threadId: "123456", type: 0 });
    await act("react", { thread_id: "123456", thread_kind: "group", reaction: "haha", msg_id: "m2" });
    assert.equal(((calls[1]![1] as unknown[])[1] as { type: number }).type, 1);
    const { metricsSnapshot } = await import("../../shared/metrics.js");
    assert.ok((metricsSnapshot().counters['zalohub_actions_total{tenant="111",action="react",result="ok"}'] ?? 0) >= 2);
  });

  it("create_poll (scope group) nhận group_id hoặc thread_id, luôn gửi vào nhóm", async () => {
    calls.length = 0;
    const res = await act("create_poll", { thread_id: "123456", question: "Ăn gì?", options: ["Phở", "Bún"], allow_multi_choices: true });
    assert.equal(res.status, 200);
    assert.deepEqual(await json(res), { ok: true, success: true, action: "create_poll", poll_id: 42 });
    assert.equal(calls[0]![0], "createPoll");
    assert.equal((calls[0]![1] as unknown[])[1], "123456");
    const r2 = await act("create_poll", { group_id: "654321", question: "q", options: ["a", "b"] });
    assert.equal(r2.status, 200);
    assert.equal((calls[1]![1] as unknown[])[1], "654321");
  });

  it("kick_member: thành công ⇒ audit (destructive); Zalo từ chối im lặng ⇒ 502 provider_rejected", async () => {
    calls.length = 0;
    const ok = await act("kick_member", { group_id: "123456", user_id: "555555" });
    assert.equal(ok.status, 200);
    assert.deepEqual(await json(ok), { ok: true, success: true, action: "kick_member", error_members: [] });
    assert.deepEqual(calls[0], ["removeUserFromGroup", ["555555", "123456"]]);
    const { listAudit } = await import("../../tenant/audit-log.js");
    const au = (await listAudit(111)).find((e) => e.action === "zalo.kick_member");
    assert.ok(au);
    assert.equal(au!.accountId, id);
    assert.deepEqual(JSON.parse(au!.detail), { target: "123456" });

    const rejected = await act("kick_member", { group_id: "123456", user_id: "666666" });
    assert.equal(rejected.status, 502);
    const body = await json(rejected);
    assert.equal(body.code, "provider_rejected");
    assert.equal(body.help_code, "gateway_degraded");
    // react không destructive ⇒ không audit
    assert.ok(!(await listAudit(111)).some((e) => e.action === "zalo.react"));
  });

  it("provider ném ⇒ 502 theo bucket: permission_denied (kèm hint), timeout, invalid_request, provider_exception", async () => {
    const cases: [string, string, boolean][] = [
      ["Not admin of group", "permission_denied", true],
      ["Request timed out", "timeout", false],
      ["Invalid params", "invalid_request", false],
      ["Something else", "provider_exception", false],
    ];
    for (const [msg, bucket, hint] of cases) {
      fail = new Error(msg);
      const res = await act("rename_group", { group_id: "123456", name: "Tên" });
      assert.equal(res.status, 502, msg);
      const body = await json(res);
      assert.equal(body.code, bucket);
      assert.match(String(body.message), /Zalo rejected the action/);
      assert.equal(Boolean(body.hint), hint);
    }
    fail = null;
    const { metricsSnapshot } = await import("../../shared/metrics.js");
    const c = metricsSnapshot().counters;
    assert.equal(c['zalohub_actions_total{tenant="111",action="rename_group",result="timeout"}'], 1);
    assert.equal(c['zalohub_zalo_errors_total{tenant="111",op="rename_group"}'], 4);
    // Lỗi ⇒ không audit dù destructive
    const { listAudit } = await import("../../tenant/audit-log.js");
    assert.ok(!(await listAudit(111)).some((e) => e.action === "zalo.rename_group"));
  });

  it("scope account (create_group) không cần thread_id", async () => {
    calls.length = 0;
    const res = await act("create_group", { name: "Nhóm", member_ids: ["123456"] });
    assert.equal(res.status, 200);
    assert.deepEqual(calls[0], ["createGroup", [{ name: "Nhóm", members: ["123456"] }]]);
  });
});

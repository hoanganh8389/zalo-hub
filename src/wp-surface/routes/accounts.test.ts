import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

let ctx: WpTestContext;
let app: Hono<WpEnv>;

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
});

after(async () => {
  await ctx.close();
});

const post = (path: string, body: unknown, keyId = 111) => app.request(path, { method: "POST", headers: hdr(keyId), body: JSON.stringify(body) });

describe("POST /wp/accounts", () => {
  it("tạo account: id tự sinh dạng số, hình dạng response parity zca", async () => {
    const res = await post("/wp/accounts", { label: "Số bán hàng" });
    assert.equal(res.status, 200);
    const body = await json<{ ok: boolean; account: Record<string, unknown> }>(res);
    assert.equal(body.ok, true);
    assert.match(String(body.account.id), /^\d+$/);
    assert.equal(body.account.label, "Số bán hàng");
    assert.equal(body.account.type, "personal");
    assert.equal(body.account.status, "logged_out");
    assert.equal(body.account.zaloUid, null);
    assert.equal(body.account.zaloOaId, null);
    assert.equal(body.account.provider, "zalo_hub");
    assert.equal(body.account.ai_enabled, true);
    assert.equal(body.account.mode, "auto");
    assert.equal(body.account.draining, false);

    // Gắn tenant + agent mặc định RIÊNG của tenant, và có audit
    const { getAccount } = await import("../../config/account-store.js");
    const acc = await getAccount(String(body.account.id));
    assert.equal(acc?.tenantId, 111);
    assert.equal(acc?.agentId, "t111:default");
    const { listAudit } = await import("../../tenant/audit-log.js");
    const audit = await listAudit(111);
    assert.ok(audit.some((e) => e.action === "account.create" && e.accountId === body.account.id && e.requestId === "req-111"));
  });

  it("account_id nhận chuỗi lẫn JSON number (Hub gửi bridge id số ≥ 100000) + contract tuỳ chọn", async () => {
    const s = await post("/wp/accounts", { label: "chuỗi", account_id: "acc-chuoi-1" });
    assert.equal(s.status, 200);
    assert.equal((await json<{ account: { id: string } }>(s)).account.id, "acc-chuoi-1");

    const n = await post("/wp/accounts", { label: "số", account_id: 100123, contract: "zalo-hub-bridge/1.0" });
    assert.equal(n.status, 200);
    assert.equal((await json<{ account: { id: string } }>(n)).account.id, "100123");
    const { getAccount } = await import("../../config/account-store.js");
    assert.equal((await getAccount("100123"))?.tenantId, 111);
  });

  it("id sai định dạng / label thiếu ⇒ 400 label_required kèm issues", async () => {
    for (const body of [{}, { label: "" }, { label: "x".repeat(101) }, { label: "ok", account_id: "Hoa-Thuong" }, { label: "ok", account_id: "-bat-dau" }, { label: "ok", account_id: 0 }, { label: "ok", account_id: 1.5 }, { label: "ok", account_id: -7 }]) {
      const res = await post("/wp/accounts", body);
      assert.equal(res.status, 400, JSON.stringify(body));
      const j = await json(res);
      assert.equal(j.error, "label_required");
      assert.ok(Array.isArray(j.issues));
    }
    assert.equal((await app.request("/wp/accounts", { method: "POST", headers: hdr(111), body: "khong phai json" })).status, 400);
  });

  it("id trùng (kể cả của tenant khác) ⇒ 409 account_exists, không lộ tenant", async () => {
    await post("/wp/accounts", { label: "a", account_id: "trung-1" });
    const cung = await post("/wp/accounts", { label: "b", account_id: "trung-1" });
    assert.equal(cung.status, 409);
    assert.equal((await json(cung)).code, "account_exists");
    const khac = await post("/wp/accounts", { label: "c", account_id: "trung-1" }, 222);
    assert.equal(khac.status, 409);
    assert.deepEqual(await json(khac), await json(await post("/wp/accounts", { label: "b", account_id: "trung-1" })));
  });

  it("agent_ref có trong tenant ⇒ gán; không có ⇒ agent mặc định của tenant", async () => {
    const agents = await import("../../config/agent-store.js");
    await agents.createAgent({ id: agents.tenantAgentId(111, "sales"), name: "Sales", tenantId: 111, agentRef: "sales" });
    const { getAccount } = await import("../../config/account-store.js");

    await post("/wp/accounts", { label: "có ref", account_id: "ref-co", agent_ref: "sales" });
    assert.equal((await getAccount("ref-co"))?.agentId, "t111:sales");

    await post("/wp/accounts", { label: "ref lạ", account_id: "ref-la", agent_ref: "khong-co" });
    assert.equal((await getAccount("ref-la"))?.agentId, "t111:default");

    // agent "sales" của 111 không dùng được cho 222 (id khác prefix)
    await post("/wp/accounts", { label: "222", account_id: "ref-222", agent_ref: "sales" }, 222);
    assert.equal((await getAccount("ref-222"))?.agentId, "t222:default");
  });
});

describe("GET /wp/accounts", () => {
  it("chỉ trả account của tenant, status connected khi runtime đang chạy", async () => {
    const id = await createTenantAccount(app, 333, "chạy", "acc-333-run");
    await createTenantAccount(app, 333, "nghỉ", "acc-333-idle");
    ctx.fake.setApi(id, {});
    const res = await app.request("/wp/accounts", { headers: hdr(333) });
    const body = await json<{ accounts: { id: string; status: string }[] }>(res);
    assert.deepEqual(
      body.accounts.map((a) => [a.id, a.status]),
      [
        ["acc-333-idle", "logged_out"],
        ["acc-333-run", "connected"],
      ],
    );
  });
});

describe("DELETE /wp/accounts/:id", () => {
  it("dừng runtime, xoá account + settings + credentials, audit; xoá lần hai ⇒ 404", async () => {
    const id = await createTenantAccount(app, 111, "xoá", "acc-xoa");
    const { writeAccountSetting, listAccountSettings } = await import("../../config/settings-cache.js");
    await writeAccountSetting(id, 111, "tuning_X", "1");
    const res = await app.request(`/wp/accounts/${id}`, { method: "DELETE", headers: hdr(111) });
    assert.equal(res.status, 200);
    assert.deepEqual(await json(res), { ok: true });
    assert.deepEqual(ctx.fake.callsOf("stopAccount").map((c) => c.args[0]).filter((a) => a === id), [id]);
    assert.deepEqual(ctx.fake.callsOf("deleteCredentials").map((c) => c.args[0]).filter((a) => a === id), [id]);
    assert.deepEqual(listAccountSettings(id), {});
    const { getAccount } = await import("../../config/account-store.js");
    assert.equal(await getAccount(id), null);
    const { tenantIdOf } = await import("../../tenant/tenant-registry.js");
    assert.equal(tenantIdOf(id), 0);
    assert.equal((await app.request(`/wp/accounts/${id}`, { method: "DELETE", headers: hdr(111) })).status, 404);
    const { listAudit } = await import("../../tenant/audit-log.js");
    assert.ok((await listAudit(111)).some((e) => e.action === "account.delete" && e.accountId === id));
  });
});

describe("PUT /wp/accounts/:id/ai-enabled", () => {
  it("bật/tắt AI theo Hub (D-L36), sai kiểu ⇒ 400 invalid_param", async () => {
    const id = await createTenantAccount(app, 111, "ai", "acc-ai");
    const off = await app.request(`/wp/accounts/${id}/ai-enabled`, { method: "PUT", headers: hdr(111), body: JSON.stringify({ enabled: false }) });
    assert.equal(off.status, 200);
    assert.deepEqual(await json(off), { ok: true, account_id: id, ai_enabled: false });
    const { getAccount } = await import("../../config/account-store.js");
    assert.equal((await getAccount(id))?.aiEnabled, false);
    const list = await json<{ accounts: { id: string; ai_enabled: boolean }[] }>(await app.request("/wp/accounts", { headers: hdr(111) }));
    assert.equal(list.accounts.find((a) => a.id === id)?.ai_enabled, false);

    for (const body of [{ enabled: "false" }, { enabled: 0 }, {}, null]) {
      const bad = await app.request(`/wp/accounts/${id}/ai-enabled`, { method: "PUT", headers: hdr(111), body: JSON.stringify(body) });
      assert.equal(bad.status, 400, JSON.stringify(body));
      assert.equal((await json(bad)).code, "invalid_param");
    }
    const on = await app.request(`/wp/accounts/${id}/ai-enabled`, { method: "PUT", headers: hdr(111), body: JSON.stringify({ enabled: true }) });
    assert.equal(on.status, 200);
    assert.equal((await getAccount(id))?.aiEnabled, true);
    const { listAudit } = await import("../../tenant/audit-log.js");
    const rows = (await listAudit(111)).filter((e) => e.action === "account.ai_enabled" && e.accountId === id);
    assert.equal(rows.length, 2);
    assert.deepEqual(JSON.parse(rows[0]!.detail), { enabled: true });
  });
});

describe("group-members / group-info / user-profile / history", () => {
  let id: string;
  const groupInfo = {
    gridInfoMap: {
      "123456": { name: "Nhóm Dev", avt: "http://a/avt.png", totalMember: 3, creatorId: "1", adminIds: ["2"], memVerList: ["1_0", "2_5", "3_1"] },
    },
  };
  before(async () => {
    id = await createTenantAccount(app, 111, "nhóm", "acc-nhom");
  });

  it("chưa có phiên ⇒ 200 _degraded *_session_unavailable", async () => {
    const gm = await json(await app.request(`/wp/accounts/${id}/group-members?groupId=123456`, { headers: hdr(111) }));
    assert.equal(gm.code, "group_members_session_unavailable");
    assert.equal(gm._degraded, true);
    const gi = await json(await app.request(`/wp/accounts/${id}/group-info?groupId=123456`, { headers: hdr(111) }));
    assert.equal(gi.code, "group_info_session_unavailable");
    const up = await json(await app.request(`/wp/accounts/${id}/user-profile?userId=123456`, { headers: hdr(111) }));
    assert.equal(up.code, "user_profile_session_unavailable");
    const hg = await json(await app.request(`/wp/accounts/${id}/history/groups`, { headers: hdr(111) }));
    assert.equal(hg.code, "history_session_unavailable");
    const h1 = await json(await app.request(`/wp/accounts/${id}/history/group?groupId=123456`, { headers: hdr(111) }));
    assert.equal(h1.code, "history_session_unavailable");
  });

  it("thiếu/sai tham số ⇒ 400 mã parity zca", async () => {
    const cases: [string, string][] = [
      [`/wp/accounts/${id}/group-members`, "invalid_group_members_request"],
      [`/wp/accounts/${id}/group-members?groupId=%20`, "invalid_group_members_request"],
      [`/wp/accounts/${id}/group-info`, "invalid_group_info_request"],
      [`/wp/accounts/${id}/user-profile?userId=abc`, "invalid_user_profile_request"],
      [`/wp/accounts/${id}/user-profile?userId=12`, "invalid_user_profile_request"],
      [`/wp/accounts/${id}/history/group`, "invalid_group_history_request"],
      [`/wp/accounts/${id}/history/group?groupId=ab`, "invalid_group_history_request"],
    ];
    for (const [path, code] of cases) {
      const res = await app.request(path, { headers: hdr(111) });
      assert.equal(res.status, 400, path);
      assert.equal((await json(res)).error, code);
    }
  });

  it("có phiên: group-members map hồ sơ + cờ admin/creator", async () => {
    const calls: unknown[] = [];
    ctx.fake.setApi(id, {
      getGroupInfo: async (g: string) => {
        calls.push(["getGroupInfo", g]);
        return groupInfo;
      },
      getGroupMembersInfo: async (ids: string[]) => {
        calls.push(["getGroupMembersInfo", ids]);
        return {
          profiles: {
            "1": { id: "1", displayName: "Chủ", zaloName: "chu", avatar: "a1" },
            "2": { id: "2", displayName: "Phó", zaloName: "pho", avatar: "a2" },
            "3": { id: "3", displayName: "Thành viên", zaloName: "tv", avatar: "a3" },
          },
        };
      },
    });
    const res = await app.request(`/wp/accounts/${id}/group-members?groupId=123456`, { headers: hdr(111) });
    assert.equal(res.status, 200);
    const body = await json<{ ok: boolean; members: Record<string, unknown>[]; provider_method: string; group_id: string }>(res);
    assert.equal(body.ok, true);
    assert.equal(body.group_id, "123456");
    assert.equal(body.provider_method, "getGroupInfo|getGroupMembersInfo");
    assert.deepEqual(calls[1], ["getGroupMembersInfo", ["1", "2", "3"]]);
    assert.deepEqual(body.members, [
      { id: "1", display_name: "Chủ", zalo_name: "chu", avatar: "a1", is_admin: false, is_creator: true },
      { id: "2", display_name: "Phó", zalo_name: "pho", avatar: "a2", is_admin: true, is_creator: false },
      { id: "3", display_name: "Thành viên", zalo_name: "tv", avatar: "a3", is_admin: false, is_creator: false },
    ]);
  });

  it("group-members: memberIds thay memVerList, nhóm rỗng, provider ném ⇒ _degraded", async () => {
    ctx.fake.setApi(id, {
      getGroupInfo: async () => ({ gridInfoMap: { "123456": { memberIds: [7, 8] } } }),
      getGroupMembersInfo: async () => ({ profiles: { "7": { id: "7", displayName: "Bảy" } } }),
    });
    const r1 = await json<{ members: { id: string }[] }>(await app.request(`/wp/accounts/${id}/group-members?groupId=123456`, { headers: hdr(111) }));
    assert.deepEqual(r1.members.map((m) => m.id), ["7"]);

    ctx.fake.setApi(id, { getGroupInfo: async () => ({ gridInfoMap: {} }) });
    const r2 = await json<{ ok: boolean; members: unknown[] }>(await app.request(`/wp/accounts/${id}/group-members?groupId=123456`, { headers: hdr(111) }));
    assert.equal(r2.ok, true);
    assert.deepEqual(r2.members, []);

    ctx.fake.setApi(id, {
      getGroupInfo: async () => {
        throw new Error("zalo down");
      },
    });
    const r3 = await json(await app.request(`/wp/accounts/${id}/group-members?groupId=123456`, { headers: hdr(111) }));
    assert.equal(r3.code, "group_members_unavailable");
    assert.equal(r3._degraded, true);
  });

  it("group-info trả tên/ảnh/số thành viên; lỗi ⇒ group_info_unavailable", async () => {
    ctx.fake.setApi(id, { getGroupInfo: async () => groupInfo });
    const ok = await json(await app.request(`/wp/accounts/${id}/group-info?groupId=123456`, { headers: hdr(111) }));
    assert.equal(ok.ok, true);
    assert.equal(ok.group_name, "Nhóm Dev");
    assert.equal(ok.avatar_url, "http://a/avt.png");
    assert.equal(ok.total_member, 3);
    assert.equal(ok.provider_method, "getGroupInfo");

    ctx.fake.setApi(id, { getGroupInfo: async () => ({ gridInfoMap: { "123456": { fullAvt: "http://a/full.png" } } }) });
    const thieu = await json(await app.request(`/wp/accounts/${id}/group-info?groupId=123456`, { headers: hdr(111) }));
    assert.equal(thieu.group_name, "");
    assert.equal(thieu.avatar_url, "http://a/full.png");
    assert.equal(thieu.total_member, null);

    ctx.fake.setApi(id, {
      getGroupInfo: async () => {
        throw new Error("x");
      },
    });
    assert.equal((await json(await app.request(`/wp/accounts/${id}/group-info?groupId=123456`, { headers: hdr(111) }))).code, "group_info_unavailable");
  });

  it("user-profile lấy displayName/avatar, rơi về zaloName, rồi hồ sơ đầu tiên", async () => {
    ctx.fake.setApi(id, { getUserInfo: async (uid: string) => ({ changed_profiles: { [uid]: { displayName: "Hải", avatar: "http://a/h.png" } } }) });
    const r1 = await json(await app.request(`/wp/accounts/${id}/user-profile?userId=123456`, { headers: hdr(111) }));
    assert.equal(r1.display_name, "Hải");
    assert.equal(r1.avatar_url, "http://a/h.png");
    assert.equal(r1.provider_method, "getUserInfo");

    ctx.fake.setApi(id, { getUserInfo: async () => ({ changed_profiles: { khac: { zaloName: "hai_zalo" } } }) });
    const r2 = await json(await app.request(`/wp/accounts/${id}/user-profile?userId=123456`, { headers: hdr(111) }));
    assert.equal(r2.display_name, "hai_zalo");
    assert.equal(r2.avatar_url, "");

    ctx.fake.setApi(id, {
      getUserInfo: async () => {
        throw new Error("x");
      },
    });
    assert.equal((await json(await app.request(`/wp/accounts/${id}/user-profile?userId=123456`, { headers: hdr(111) }))).code, "user_profile_unavailable");
  });

  it("history/groups trả group_id + threadRef/thread_ref; history/group phân trang count 1..50", async () => {
    const calls: unknown[] = [];
    ctx.fake.setApi(id, {
      getAllGroups: async () => ({ gridVerMap: { "111": 1, "222": 2 } }),
      getGroupChatHistory: async (g: string, n: number) => {
        calls.push([g, n]);
        return { messages: [{ id: 1 }] };
      },
    });
    const groups = await json<{ groups: Record<string, string>[]; scope: Record<string, string> }>(await app.request(`/wp/accounts/${id}/history/groups`, { headers: hdr(111) }));
    assert.deepEqual(groups.groups, [
      { group_id: "111", threadRef: "111", thread_ref: "111" },
      { group_id: "222", threadRef: "222", thread_ref: "222" },
    ]);
    assert.deepEqual(groups.scope, { account_id: id, thread_kind: "group" });

    const h = await json(await app.request(`/wp/accounts/${id}/history/group?threadRef=111&count=500`, { headers: hdr(111) }));
    assert.equal(h.ok, true);
    assert.deepEqual(h.page, { messages: [{ id: 1 }] });
    assert.equal(h.has_more, false);
    await app.request(`/wp/accounts/${id}/history/group?groupId=222&count=abc`, { headers: hdr(111) });
    await app.request(`/wp/accounts/${id}/history/group?groupId=222&count=0`, { headers: hdr(111) });
    assert.deepEqual(calls, [
      ["111", 50],
      ["222", 20],
      ["222", 1],
    ]);

    ctx.fake.setApi(id, {
      getAllGroups: async () => {
        throw new Error("x");
      },
      getGroupChatHistory: async () => {
        throw new Error("x");
      },
    });
    assert.equal((await json(await app.request(`/wp/accounts/${id}/history/groups`, { headers: hdr(111) }))).code, "history_unavailable");
    assert.equal((await json(await app.request(`/wp/accounts/${id}/history/group?groupId=111`, { headers: hdr(111) }))).code, "history_unavailable");
  });
});

describe("OA ở lại zca", () => {
  it("POST /wp/accounts/oa và /wp/oa/* ⇒ 400 not_supported", async () => {
    const r1 = await post("/wp/accounts/oa", { label: "oa" });
    assert.equal(r1.status, 400);
    assert.equal((await json(r1)).code, "not_supported");
    for (const [path, method] of [
      ["/wp/oa/webhook", "POST"],
      ["/wp/oa/x/y", "GET"],
    ]) {
      const res = await app.request(path!, { method, headers: hdr(111) });
      assert.equal(res.status, 400, path);
      assert.equal((await json(res)).error, "not_supported");
    }
  });
});

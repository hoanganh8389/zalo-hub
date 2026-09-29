import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "./wp-test-harness.js";
import type { WpEnv } from "./middleware.js";

/**
 * G-1a · Fuzz đối kháng chéo tenant (10 §8, T-1′): tenant 222 gửi account id
 * của tenant 111 (và id ngẫu nhiên) vào MỌI route nhận account id ⇒ 100% 404,
 * không bao giờ 200/403/500. Route liệt kê không có account_id chỉ trả dữ liệu
 * của chính tenant.
 */

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let acc111: string;
let acc222: string;
let turn111: number;

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  acc111 = await createTenantAccount(app, 111, "Số của 111", "acc-111");
  acc222 = await createTenantAccount(app, 222, "Số của 222", "acc-222");
  // Cả hai đều "chạy" để route không dừng ở no_session trước khi kiểm tenant
  ctx.fake.setApi(acc111, { sendMessage: async () => ({ message: { msgId: "1" } }) });
  ctx.fake.setApi(acc222, { sendMessage: async () => ({ message: { msgId: "2" } }) });

  const threads = await import("../conversation/thread-store.js");
  const history = await import("../conversation/history-store.js");
  const usage = await import("../conversation/usage-store.js");
  const memory = await import("../conversation/memory-store.js");
  const contacts = await import("../conversation/contact-store.js");
  for (const [acc, t] of [
    [acc111, "t-111"],
    [acc222, "t-222"],
  ] as const) {
    await threads.recordThreadActivity({ accountId: acc, threadId: t, threadType: 0, displayName: `Khách ${t}`, lastSenderName: "Khách" });
    await history.appendMessage(acc, t, { role: "user", content: `xin chào ${t}` });
    await memory.saveMemoryFact({ accountId: acc, subjectId: t, content: `fact ${t}`, learnedInThreadId: t, learnedInGroup: false });
    await contacts.recordContactActivity(acc, t, `Khách ${t}`);
  }
  turn111 = await usage.openAgentTurn(acc111, "t-111");
});

after(async () => {
  await ctx.close();
});

type Req = { name: string; path: string; init: RequestInit };

/** Mọi route nhận account id, tham số hoá theo id */
function routesFor(id: string): Req[] {
  const enc = encodeURIComponent(id);
  const j = (body: unknown) => JSON.stringify(body);
  const sched = { conversation_id: "t-111", name: "job", kind: "message", payload: "hi", schedule: { kind: "every", minutes: 60 } };
  return [
    { name: "DELETE accounts/:id", path: `/wp/accounts/${enc}`, init: { method: "DELETE" } },
    { name: "PUT ai-enabled", path: `/wp/accounts/${enc}/ai-enabled`, init: { method: "PUT", body: j({ enabled: false }) } },
    { name: "GET group-members", path: `/wp/accounts/${enc}/group-members?groupId=123456`, init: {} },
    { name: "GET group-info", path: `/wp/accounts/${enc}/group-info?groupId=123456`, init: {} },
    { name: "GET user-profile", path: `/wp/accounts/${enc}/user-profile?userId=123456`, init: {} },
    { name: "GET history/groups", path: `/wp/accounts/${enc}/history/groups`, init: {} },
    { name: "GET history/group", path: `/wp/accounts/${enc}/history/group?groupId=123456`, init: {} },
    { name: "POST qr", path: `/wp/accounts/${enc}/qr`, init: { method: "POST" } },
    { name: "POST qr/reset", path: `/wp/accounts/${enc}/qr/reset`, init: { method: "POST" } },
    { name: "GET qr-status", path: `/wp/accounts/${enc}/qr-status`, init: {} },
    { name: "POST outbound", path: "/wp/outbound", init: { method: "POST", body: j({ account_id: id, recipient: "999", text: "hi", idempotency_key: `k-${id}` }) } },
    { name: "POST friend-request", path: "/wp/friend-request", init: { method: "POST", body: j({ account_id: id, user_id: "999" }) } },
    { name: "POST group-invite", path: "/wp/group-invite", init: { method: "POST", body: j({ account_id: id, group_id: "999", user_id: "888" }) } },
    { name: "POST actions/react", path: `/wp/accounts/${enc}/actions/react`, init: { method: "POST", body: j({ thread_id: "123456", reaction: "like", msg_id: "1" }) } },
    { name: "POST actions/kick_member", path: `/wp/accounts/${enc}/actions/kick_member`, init: { method: "POST", body: j({ group_id: "123456", user_id: "123456" }) } },
    { name: "POST actions/create_group", path: `/wp/accounts/${enc}/actions/create_group`, init: { method: "POST", body: j({ member_ids: ["123456"] }) } },
    { name: "GET brain/threads", path: `/wp/brain/threads?account_id=${enc}`, init: {} },
    { name: "GET brain/threads/:t/messages", path: `/wp/brain/threads/t-111/messages?account_id=${enc}`, init: {} },
    { name: "GET brain/threads/:t/traces", path: `/wp/brain/threads/t-111/traces?account_id=${enc}`, init: {} },
    { name: "GET brain/traces", path: `/wp/brain/traces?account_id=${enc}`, init: {} },
    { name: "GET brain/memories", path: `/wp/brain/memories?account_id=${enc}`, init: {} },
    { name: "GET brain/contacts", path: `/wp/brain/contacts?account_id=${enc}`, init: {} },
    { name: "GET brain/schedule", path: `/wp/brain/schedule?account_id=${enc}`, init: {} },
    { name: "GET brain/schedule/:id/runs", path: `/wp/brain/schedule/j1/runs?account_id=${enc}&conversation_id=t-111`, init: {} },
    { name: "GET brain/overview", path: `/wp/brain/overview?account_id=${enc}`, init: {} },
    { name: "GET brain/tools", path: `/wp/brain/tools?account_id=${enc}`, init: {} },
    { name: "GET brain/tuning-registry", path: `/wp/brain/tuning-registry?account_id=${enc}`, init: {} },
    { name: "POST brain pause", path: "/wp/brain/threads/t-111/pause", init: { method: "POST", body: j({ account_id: id, minutes: 5 }) } },
    { name: "POST brain resume", path: "/wp/brain/threads/t-111/resume", init: { method: "POST", body: j({ account_id: id }) } },
    { name: "PUT brain bot", path: "/wp/brain/threads/t-111/bot", init: { method: "PUT", body: j({ account_id: id, enabled: false }) } },
    { name: "POST brain wipe", path: "/wp/brain/threads/t-111/wipe", init: { method: "POST", body: j({ account_id: id, wipe_memory: true }) } },
    { name: "DELETE brain/memories/:id", path: `/wp/brain/memories/1?account_id=${enc}`, init: { method: "DELETE" } },
    { name: "POST brain/schedule", path: "/wp/brain/schedule", init: { method: "POST", body: j({ account_id: id, ...sched }) } },
    { name: "PATCH brain/schedule/:id", path: "/wp/brain/schedule/j1", init: { method: "PATCH", body: j({ account_id: id, conversation_id: "t-111", name: "x" }) } },
    { name: "DELETE brain/schedule/:id", path: `/wp/brain/schedule/j1?account_id=${enc}&conversation_id=t-111`, init: { method: "DELETE" } },
    { name: "POST brain/schedule/:id/run", path: "/wp/brain/schedule/j1/run", init: { method: "POST", body: j({ account_id: id, conversation_id: "t-111" }) } },
    // PHASE-0.80 doc 26 OB-7 — "Thử bot": account qua ?accountId= (cách Hub relay) và qua body
    { name: "POST brain/test-turn (query)", path: `/wp/brain/test-turn?accountId=${enc}`, init: { method: "POST", body: j({ text: "chào" }) } },
    { name: "POST brain/test-turn (body)", path: "/wp/brain/test-turn", init: { method: "POST", body: j({ account_id: id, text: "chào" }) } },
    { name: "POST drain", path: `/wp/accounts/${enc}/drain`, init: { method: "POST" } },
    { name: "GET export", path: `/wp/accounts/${enc}/export`, init: { headers: { "x-bizcity-transfer-key": "ab".repeat(32) } } },
    { name: "GET diagnostics", path: `/wp/diagnostics?accountId=${enc}`, init: {} },
  ];
}

const randomIds = (): string[] => [
  randomBytes(6).toString("hex"),
  String(Date.now()),
  "0",
  "-1",
  "acc-111 ",
  "ACC-111",
  "acc-111%00",
  "../acc-111",
  "' OR 1=1 --",
  "acc-111/../acc-222",
  "acc-222/../acc-111",
];

describe("fuzz chéo tenant", () => {
  it("tenant 222 với account id của 111 và id ngẫu nhiên ⇒ 100% 404 (≥ 100 request)", async () => {
    const ids = [acc111, ...randomIds()];
    const failures: string[] = [];
    let total = 0;
    for (const id of ids) {
      for (const r of routesFor(id)) {
        total++;
        const res = await app.request(r.path, { ...r.init, headers: { ...hdr(222), ...(r.init.headers as Record<string, string> | undefined) } });
        if (res.status !== 404) failures.push(`${r.name} id="${id}" ⇒ ${res.status} ${(await res.text()).slice(0, 120)}`);
        else {
          const body = (await res.json()) as { ok: boolean };
          if (body.ok !== false) failures.push(`${r.name} id="${id}" ⇒ 404 nhưng body.ok != false`);
        }
      }
    }
    assert.ok(total >= 100, `chỉ ${total} request`);
    assert.deepEqual(failures, [], `${failures.length}/${total} request không 404:\n${failures.join("\n")}`);
  });

  it("account id rỗng ⇒ 400 (route bắt buộc) hoặc chỉ dữ liệu của chính tenant (route gộp) - không bao giờ 500", async () => {
    for (const r of routesFor("")) {
      const res = await app.request(r.path, { ...r.init, headers: { ...hdr(222), ...(r.init.headers as Record<string, string> | undefined) } });
      assert.ok([200, 400, 404].includes(res.status), `${r.name} ⇒ ${res.status}`);
      const text = await res.text();
      assert.ok(!text.includes(acc111), `${r.name} lộ account 111: ${text.slice(0, 200)}`);
      assert.ok(!text.includes("t-111"), `${r.name} lộ thread của 111`);
    }
  });

  it("cùng route với chính tenant 111 KHÔNG 404 (chứng minh fuzz có nghĩa)", async () => {
    // Đại diện: mỗi nhóm một route, kết quả phải khác 404
    const checks: [string, RequestInit][] = [
      [`/wp/accounts/${acc111}/qr-status`, {}],
      [`/wp/brain/threads?account_id=${acc111}`, {}],
      [`/wp/brain/tools?account_id=${acc111}`, {}],
      [`/wp/diagnostics?accountId=${acc111}`, {}],
      ["/wp/outbound", { method: "POST", body: JSON.stringify({ account_id: acc111, recipient: "999", text: "hi", idempotency_key: "k-own" }) }],
    ];
    for (const [path, init] of checks) {
      const res = await app.request(path, { ...init, headers: hdr(111) });
      assert.notEqual(res.status, 404, path);
    }
  });

  it("trace của tenant 111 ⇒ 404 turn_not_found dưới tenant 222, 200 dưới 111", async () => {
    const khac = await app.request(`/wp/brain/traces/${turn111}`, { headers: hdr(222) });
    assert.equal(khac.status, 404);
    assert.equal((await json(khac)).code, "turn_not_found");
    assert.equal((await app.request(`/wp/brain/traces/${turn111}`, { headers: hdr(111) })).status, 200);
  });

  it("GET /wp/accounts dưới 222 không thấy account của 111", async () => {
    const res = await app.request("/wp/accounts", { headers: hdr(222) });
    const body = await json<{ accounts: { id: string }[] }>(res);
    assert.deepEqual(
      body.accounts.map((a) => a.id),
      [acc222],
    );
    const res111 = await app.request("/wp/accounts", { headers: hdr(111) });
    assert.deepEqual((await json<{ accounts: { id: string }[] }>(res111)).accounts.map((a) => a.id), [acc111]);
  });

  it("route brain không có account_id chỉ gộp account của chính tenant", async () => {
    const cases: [string, (b: Record<string, unknown>) => string[]][] = [
      ["/wp/brain/threads", (b) => (b.items as { account_id: string }[]).map((t) => t.account_id)],
      ["/wp/brain/traces", (b) => (b.turns as { accountId: string }[]).map((t) => t.accountId)],
      ["/wp/brain/memories", (b) => (b.items as { accountId: string }[]).map((t) => t.accountId)],
      ["/wp/brain/contacts", (b) => (b.items as { accountId: string }[]).map((t) => t.accountId)],
      ["/wp/brain/overview", (b) => (b.accounts as { account_id: string }[]).map((t) => t.account_id)],
      ["/wp/brain/schedule", (b) => (b.items as { accountId: string }[]).map((t) => t.accountId)],
    ];
    for (const [path, pick] of cases) {
      const res = await app.request(path, { headers: hdr(222) });
      assert.equal(res.status, 200, path);
      const ids = pick(await json(res));
      assert.ok(!ids.includes(acc111), `${path} lộ account 111: ${ids.join(",")}`);
      if (path !== "/wp/brain/traces" && path !== "/wp/brain/schedule") assert.ok(ids.includes(acc222), `${path} thiếu dữ liệu của 222`);
    }
  });

  it("tenant 333 (chưa có account) gọi route gộp ⇒ rỗng, không lỗi", async () => {
    for (const path of ["/wp/brain/threads", "/wp/brain/traces", "/wp/brain/memories", "/wp/brain/contacts", "/wp/brain/overview", "/wp/brain/schedule"]) {
      const res = await app.request(path, { headers: hdr(333) });
      assert.equal(res.status, 200, path);
      const b = await json(res);
      const list = (b.items ?? b.turns ?? b.accounts) as unknown[];
      assert.deepEqual(list, [], path);
    }
  });

  it("tenant export/delete với id tenant khác ⇒ 404", async () => {
    for (const [path, method] of [
      ["/wp/tenants/111/export", "GET"],
      ["/wp/tenants/111", "DELETE"],
      ["/wp/tenants/0/export", "GET"],
      ["/wp/tenants/abc", "DELETE"],
    ]) {
      const res = await app.request(path!, { method, headers: hdr(222) });
      assert.equal(res.status, 404, `${method} ${path}`);
      assert.equal((await json(res)).code, "tenant_not_found");
    }
    // Sau fuzz, tenant 111 vẫn nguyên vẹn
    const acc = await app.request(`/wp/accounts/${acc111}/qr-status`, { headers: hdr(111) });
    assert.equal(acc.status, 200);
  });
});

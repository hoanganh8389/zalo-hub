import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, expectJson, hdr, json, outboxRows, settle, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

/**
 * `/wp/brain/*` (1c-6): Bot Studio đọc/ghi não qua Hub. Trace KHÔNG kèm
 * persona, args tool cắt 500 ký tự (T-8).
 */

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let A: string;
let B: string;
let turnId: number;

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  A = await createTenantAccount(app, 111, "A", "acc-a");
  B = await createTenantAccount(app, 111, "B", "acc-b");
  await createTenantAccount(app, 222, "C", "acc-c");
  const threads = await import("../../conversation/thread-store.js");
  const history = await import("../../conversation/history-store.js");
  const usage = await import("../../conversation/usage-store.js");
  const traces = await import("../../agent/agent-trace-store.js");
  const memory = await import("../../conversation/memory-store.js");
  const contacts = await import("../../conversation/contact-store.js");

  await threads.recordThreadActivity({ accountId: A, threadId: "1001", threadType: 0, displayName: "Hải", lastSenderName: "Hải" });
  await threads.recordThreadActivity({ accountId: A, threadId: "2002", threadType: 1, displayName: "Nhóm Dev", lastSenderName: "Lan" });
  await threads.recordThreadActivity({ accountId: B, threadId: "3003", threadType: 0, displayName: "Khách B", lastSenderName: "Khách B" });
  await threads.recordThreadActivity({ accountId: "acc-c", threadId: "4004", threadType: 0, displayName: "Của 222", lastSenderName: "x" });
  await history.appendMessage(A, "1001", { role: "user", content: "xin chào", senderName: "Hải" });
  await history.appendMessage(A, "1001", { role: "assistant", content: "chào anh Hải" });
  await history.appendMessage(A, "1001", { role: "user", content: "giá bao nhiêu?", senderName: "Hải" });
  turnId = await usage.openAgentTurn(A, "1001");
  await usage.finishAgentTurn(turnId, { inputTokens: 10, outputTokens: 5, totalTokens: 15, steps: 1, model: "m" });
  await traces.saveTurnTrace(turnId, [
    {
      stepNumber: 1,
      attempt: 1,
      text: "T".repeat(2500),
      reasoning: "R".repeat(1200),
      toolCalls: [{ name: "get_datetime", input: "I".repeat(600) }],
      toolResults: [{ name: "get_datetime", output: "O".repeat(501) }],
      toolErrors: [],
      finishReason: "stop",
      warnings: [],
      inputTokens: 10,
      outputTokens: 5,
    } as never,
  ]);
  await memory.saveMemoryFact({ accountId: A, subjectId: "hai", content: "thích phở", learnedInThreadId: "1001", learnedInGroup: false });
  await memory.saveMemoryFact({ accountId: B, subjectId: "b", content: "của B", learnedInThreadId: "3003", learnedInGroup: false });
  await contacts.recordContactActivity(A, "1001", "Hải");
  await contacts.recordContactActivity(B, "3003", "Khách B");
  ctx.fake.setApi(A, {});
});

after(async () => {
  await ctx.close();
});

const get = (path: string, keyId = 111) => app.request(path, { headers: hdr(keyId) });
const call = (method: string, path: string, body: unknown, keyId = 111) => app.request(path, { method, headers: hdr(keyId), body: JSON.stringify(body) });

describe("brain · đọc", () => {
  it("threads: gộp mọi account của tenant, sắp theo tin mới nhất, kèm usage + summary", async () => {
    const res = await get("/wp/brain/threads");
    assert.equal(res.status, 200);
    const body = await json<{ items: Record<string, unknown>[]; has_more: boolean }>(res);
    assert.equal(body.has_more, false);
    assert.deepEqual(body.items.map((t) => t.conversation_id).sort(), ["1001", "2002", "3003"]);
    const t1 = body.items.find((t) => t.conversation_id === "1001")!;
    assert.equal(t1.account_id, A);
    assert.equal(t1.thread_kind, "user");
    assert.equal(t1.display_name, "Hải");
    assert.equal(t1.bot_enabled, true);
    assert.equal(t1.paused_until, null);
    assert.equal(t1.message_count, 1);
    assert.equal(t1.last_sender_name, "Hải");
    assert.deepEqual(t1.usage, { turns: 1, totalTokens: 15 });
    assert.equal(t1.summary, "");
    assert.equal(body.items.find((t) => t.conversation_id === "2002")!.thread_kind, "group");
  });

  it("threads: lọc account_id, tìm q, phân trang pageSize/page", async () => {
    const chiA = await json<{ items: { account_id: string }[] }>(await get(`/wp/brain/threads?account_id=${A}`));
    assert.ok(chiA.items.every((t) => t.account_id === A) && chiA.items.length === 2);
    const q = await json<{ items: { display_name: string }[] }>(await get("/wp/brain/threads?q=Dev"));
    assert.deepEqual(q.items.map((t) => t.display_name), ["Nhóm Dev"]);
    const p0 = await json<{ items: unknown[]; has_more: boolean }>(await get("/wp/brain/threads?pageSize=2&page=0"));
    assert.equal(p0.items.length, 2);
    assert.equal(p0.has_more, true);
    const p1 = await json<{ items: unknown[]; has_more: boolean }>(await get("/wp/brain/threads?pageSize=2&page=1"));
    assert.equal(p1.items.length, 1);
    assert.equal(p1.has_more, false);
  });

  it("messages: theo thứ tự, limit + before_id", async () => {
    const all = await json<{ items: { id: number; content: string; role: string }[] }>(await get(`/wp/brain/threads/1001/messages?account_id=${A}`));
    assert.deepEqual(all.items.map((m) => m.content), ["xin chào", "chào anh Hải", "giá bao nhiêu?"]);
    const last = all.items[2]!;
    const before = await json<{ items: { content: string }[] }>(await get(`/wp/brain/threads/1001/messages?account_id=${A}&before_id=${last.id}&limit=1`));
    assert.deepEqual(before.items.map((m) => m.content), ["chào anh Hải"]);
    assert.equal((await get("/wp/brain/threads/1001/messages")).status, 404, "thiếu account_id ⇒ 404");
  });

  it("traces theo thread + toàn tenant + chi tiết cắt args ≤ 500 ký tự với dấu …(len)", async () => {
    const th = await json<{ turns: { id: number; stepCount: number }[]; has_more: boolean; next_cursor: unknown }>(await get(`/wp/brain/threads/1001/traces?account_id=${A}`));
    assert.equal(th.turns.length, 1);
    assert.equal(th.turns[0]!.id, turnId);
    assert.equal(th.turns[0]!.stepCount, 1);
    assert.equal(th.has_more, false);
    assert.equal(th.next_cursor, null);
    const all = await json<{ turns: { id: number; accountId: string; threadId: string }[] }>(await get("/wp/brain/traces"));
    assert.deepEqual(all.turns.map((t) => [t.id, t.accountId, t.threadId]), [[turnId, A, "1001"]]);

    const detail = await json<{ ok: boolean; turn_id: number; account_id: string; conversation_id: string; steps: Record<string, unknown>[] }>(await get(`/wp/brain/traces/${turnId}`));
    assert.equal(detail.turn_id, turnId);
    assert.equal(detail.account_id, A);
    assert.equal(detail.conversation_id, "1001");
    const s = detail.steps[0]!;
    const input = (s.tool_calls as { name: string; input: string }[])[0]!.input;
    assert.equal(input.length, 500 + "…(600)".length);
    assert.ok(input.endsWith("…(600)"));
    assert.equal(input.slice(0, 500), "I".repeat(500));
    const output = (s.tool_results as { output: string }[])[0]!.output;
    assert.ok(output.endsWith("…(501)"));
    assert.equal((s.text as string).length, 2000 + "…(2500)".length);
    assert.equal((s.reasoning as string).length, 1000 + "…(1200)".length);
    assert.equal(s.finish_reason, "stop");
    assert.equal(s.input_tokens, 10);
    assert.ok(!JSON.stringify(detail).includes("persona"), "không lộ persona/system prompt");
  });

  it("trace: id sai ⇒ 400, không có ⇒ 404 turn_not_found", async () => {
    assert.equal((await json(await get("/wp/brain/traces/abc"))).code, "invalid_param");
    assert.equal((await json(await get("/wp/brain/traces/0"))).code, "invalid_param");
    const res = await get("/wp/brain/traces/999999");
    assert.equal(res.status, 404);
    assert.equal((await json(res)).code, "turn_not_found");
  });

  it("memories + contacts: gộp tenant, lọc account, tìm q", async () => {
    const mem = await json<{ items: { accountId: string; content: string }[] }>(await get("/wp/brain/memories"));
    assert.deepEqual(mem.items.map((m) => m.content).sort(), ["của B", "thích phở"]);
    const memA = await json<{ items: { accountId: string }[] }>(await get(`/wp/brain/memories?account_id=${A}&q=phở`));
    assert.equal(memA.items.length, 1);
    const ct = await json<{ items: { accountId: string; displayName: string }[] }>(await get("/wp/brain/contacts"));
    assert.deepEqual(ct.items.map((c) => c.displayName).sort(), ["Hải", "Khách B"]);
    const ctB = await json<{ items: { accountId: string }[] }>(await get(`/wp/brain/contacts?account_id=${B}`));
    assert.deepEqual(ctB.items.map((c) => c.accountId), [B]);
  });

  it("overview: mỗi account có online/stats/usage_7d, timezone + cell_id", async () => {
    const body = await json<{ accounts: Record<string, unknown>[]; timezone: string; cell_id: string }>(await get("/wp/brain/overview"));
    assert.equal(body.timezone, "Asia/Ho_Chi_Minh");
    assert.equal(body.cell_id, "zh-test-1");
    assert.deepEqual(body.accounts.map((a) => [a.account_id, a.online]), [
      [A, true],
      [B, false],
    ]);
    const a = body.accounts[0]!;
    assert.equal(a.label, "A");
    assert.equal(a.enabled, true);
    assert.equal(a.ai_enabled, true);
    assert.equal(a.mode, "auto");
    assert.ok(a.stats && typeof a.stats === "object");
    assert.ok(Array.isArray(a.usage_7d));
  });

  it("tools: tool bị chặn cho tenant (chưa có snapshot) ⇒ unavailable_reason snapshot_missing; disabled_by_agent/account phản ánh cấu hình", async () => {
    // PHASE-0.85 §Z2 (S85-A2): `unavailable_reason` giờ là CapReason của cổng capability. Tenant test
    // này chưa từng nhận snapshot C-1/C85-1 ⇒ decideCapability trả "snapshot_missing" TRƯỚC cả khi xét
    // danh sách chặn cứng cũ (snapshot_missing ưu tiên hơn plan_excludes_tool).
    const agents = await import("../../config/agent-store.js");
    await agents.updateAgent("t111:default", { disabledTools: ["schedule_task"] });
    const store = await import("../../config/account-store.js");
    await store.updateAccount(A, { disabledTools: ["save_memory"] });
    const body = await json<{ items: Record<string, unknown>[] }>(await get(`/wp/brain/tools?account_id=${A}`));
    const by = Object.fromEntries(body.items.map((t) => [t.key as string, t]));
    assert.equal(by.web_search!.unavailable_reason, "snapshot_missing");
    assert.equal(by.web_search!.enabled, false);
    assert.equal(by.web_search!.available, false);
    assert.equal(by.create_image!.unavailable_reason, "snapshot_missing");
    assert.equal(by.get_datetime!.unavailable_reason, undefined);
    assert.equal(by.get_datetime!.enabled, true);
    assert.equal(by.get_datetime!.available, true);
    assert.equal(by.schedule_task!.disabled_by_agent, true);
    assert.equal(by.schedule_task!.enabled, false);
    assert.equal(by.save_memory!.disabled_by_account, true);
    assert.equal(by.save_memory!.enabled, false);
    assert.ok(typeof by.get_datetime!.label === "string" && typeof by.get_datetime!.group === "string");
    await agents.updateAgent("t111:default", { disabledTools: [] });
    await store.updateAccount(A, { disabledTools: [] });
  });

  it("tuning-registry: defs/groups + giá trị theo account và cờ overridden", async () => {
    const { setAccountTuning } = await import("../../config/runtime-tuning-settings.js");
    await setAccountTuning(A, 111, "MANUAL_REPLY_PAUSE_MINUTES", 7);
    const body = await json<{ groups: unknown; defs: Record<string, unknown>; values: { key: string; value: unknown; cell_value: unknown; overridden: boolean }[] }>(await get(`/wp/brain/tuning-registry?account_id=${A}`));
    assert.ok(body.defs.MANUAL_REPLY_PAUSE_MINUTES);
    const v = body.values.find((x) => x.key === "MANUAL_REPLY_PAUSE_MINUTES")!;
    assert.equal(v.value, 7);
    assert.equal(v.cell_value, 30);
    assert.equal(v.overridden, true);
    const w = body.values.find((x) => x.key === "TENANT_MAX_CONCURRENT_TURNS")!;
    assert.equal(w.overridden, false);
    assert.equal(w.value, w.cell_value);
    await setAccountTuning(A, 111, "MANUAL_REPLY_PAUSE_MINUTES", null);
  });
});

describe("brain · ghi (thread_state phát về Hub)", () => {
  const stateEvents = async (thread: string) => {
    await settle();
    return (await outboxRows()).filter((r) => r.event === "thread_state" && r.payload.conversation_id === thread).map((r) => r.payload);
  };

  it("pause: mặc định theo MANUAL_REPLY_PAUSE_MINUTES, minutes tuỳ chọn; event reason hub_pause", async () => {
    const res = await call("POST", "/wp/brain/threads/1001/pause", { account_id: A, minutes: 15 });
    assert.equal(res.status, 200);
    const body = await json(res);
    const until = Date.parse(String(body.paused_until));
    assert.ok(until > Date.now() + 14 * 60_000 && until <= Date.now() + 15 * 60_000 + 500);
    const threads = await import("../../conversation/thread-store.js");
    assert.equal(await threads.isThreadPaused(A, "1001"), true);
    const ev = await stateEvents("1001");
    assert.equal(ev.length, 1);
    assert.equal(ev[0]!.reason, "hub_pause");
    assert.equal(ev[0]!.paused_until, body.paused_until);
    assert.equal(ev[0]!.bot_enabled, true);
    assert.equal(ev[0]!.account_id, A);
    // threads list phản ánh paused_until
    const list = await json<{ items: { conversation_id: string; paused_until: string | null }[] }>(await get(`/wp/brain/threads?account_id=${A}`));
    assert.equal(list.items.find((t) => t.conversation_id === "1001")!.paused_until, body.paused_until);

    const macDinh = await json(await call("POST", "/wp/brain/threads/2002/pause", { account_id: A }));
    const u2 = Date.parse(String(macDinh.paused_until));
    assert.ok(u2 > Date.now() + 29 * 60_000);
    const { listAudit } = await import("../../tenant/audit-log.js");
    assert.ok((await listAudit(111)).some((e) => e.action === "thread.pause" && e.accountId === A));
  });

  it("pause/resume/bot: thiếu account_id ⇒ 400; thread không có ⇒ 404 thread_not_found; minutes ngoài khoảng ⇒ 400", async () => {
    assert.equal((await json(await call("POST", "/wp/brain/threads/1001/pause", {}))).code, "invalid_param");
    assert.equal((await json(await call("POST", "/wp/brain/threads/1001/pause", { account_id: A, minutes: 0 }))).code, "invalid_param");
    assert.equal((await json(await call("POST", "/wp/brain/threads/1001/pause", { account_id: A, minutes: 2000 }))).code, "invalid_param");
    for (const [m, p, b] of [
      ["POST", "/wp/brain/threads/khong-co/pause", { account_id: A }],
      ["POST", "/wp/brain/threads/khong-co/resume", { account_id: A }],
      ["PUT", "/wp/brain/threads/khong-co/bot", { account_id: A, enabled: false }],
    ] as const) {
      const res = await call(m, p, b);
      assert.equal(res.status, 404, p);
      assert.equal((await json(res)).code, "thread_not_found");
    }
    assert.equal((await json(await call("PUT", "/wp/brain/threads/1001/bot", { account_id: A }))).code, "invalid_param");
  });

  it("resume ⇒ paused_until null + event hub_resume", async () => {
    const res = await call("POST", "/wp/brain/threads/1001/resume", { account_id: A });
    assert.deepEqual(await json(res), { ok: true, paused_until: null });
    const threads = await import("../../conversation/thread-store.js");
    assert.equal(await threads.isThreadPaused(A, "1001"), false);
    const ev = await stateEvents("1001");
    assert.equal(ev[ev.length - 1]!.reason, "hub_resume");
    assert.equal(ev[ev.length - 1]!.paused_until, null);
  });

  it("bot on/off ⇒ setBotEnabled + event hub_bot_off/hub_bot_on mang bot_enabled", async () => {
    const off = await call("PUT", "/wp/brain/threads/1001/bot", { account_id: A, enabled: false });
    assert.deepEqual(await json(off), { ok: true, bot_enabled: false });
    const threads = await import("../../conversation/thread-store.js");
    assert.equal(await threads.isBotEnabled(A, "1001"), false);
    let ev = await stateEvents("1001");
    assert.equal(ev[ev.length - 1]!.reason, "hub_bot_off");
    assert.equal(ev[ev.length - 1]!.bot_enabled, false);
    await call("PUT", "/wp/brain/threads/1001/bot", { account_id: A, enabled: true });
    assert.equal(await threads.isBotEnabled(A, "1001"), true);
    ev = await stateEvents("1001");
    assert.equal(ev[ev.length - 1]!.reason, "hub_bot_on");
    assert.equal(ev[ev.length - 1]!.bot_enabled, true);
    // Hub giả đã nhận đủ
    assert.ok(ctx.posts.filter((p) => p.event.event === "thread_state" && p.event.conversation_id === "1001").length >= 4);
  });

  it("wipe: xoá tin/trace của thread, giữ thread; wipe_memory xoá fact học trong thread", async () => {
    const memory = await import("../../conversation/memory-store.js");
    await memory.saveMemoryFact({ accountId: A, subjectId: "x", content: "fact tạm", learnedInThreadId: "1001", learnedInGroup: false });
    const res = await call("POST", "/wp/brain/threads/1001/wipe", { account_id: A, wipe_memory: true });
    assert.equal(res.status, 200);
    const body = await json(res);
    assert.equal(body.ok, true);
    assert.equal(body.tinNhan, 3);
    assert.equal(body.buocAgent, 1);
    assert.equal(body.pending_dropped, 0);
    const msgs = await json<{ items: unknown[] }>(await get(`/wp/brain/threads/1001/messages?account_id=${A}`));
    assert.deepEqual(msgs.items, []);
    const facts = await memory.listMemories({ accountId: A });
    assert.ok(!facts.some((f) => f.content === "fact tạm"));
    const { listAudit } = await import("../../tenant/audit-log.js");
    assert.ok((await listAudit(111)).some((e) => e.action === "thread.wipe"));
  });

  // [2026-10-08 07:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-10 — đường event memory_upsert đã bỏ: xoá thành công KHÔNG phát event nào
  it("xoá memory: fact của account khác ⇒ 404; id sai ⇒ 400; thành công ⇒ không phát memory_upsert (đã bỏ)", async () => {
    // fact riêng, học ở thread 2002 để không dính wipe của 1001 ở test trên
    const memory = await import("../../conversation/memory-store.js");
    const saved = await memory.saveMemoryFact({ accountId: A, subjectId: "lan", content: "thích trà", learnedInThreadId: "2002", learnedInGroup: true });
    const factId = (saved as { id: number }).id;
    assert.ok(factId > 0);
    assert.equal((await json(await get(`/wp/brain/memories/abc?account_id=${A}`))).ok, false);
    const del = (id: number | string, acc = A) => app.request(`/wp/brain/memories/${id}?account_id=${acc}`, { method: "DELETE", headers: hdr(111) });
    assert.equal((await json(await del("abc"))).code, "invalid_param");
    const khac = await del(factId, B);
    assert.equal(khac.status, 404);
    assert.equal((await json(khac)).code, "memory_not_found");
    const ok = await del(factId);
    assert.deepEqual(await json(ok), { ok: true });
    assert.equal((await del(factId)).status, 404);
    await settle();
    assert.equal((await outboxRows()).some((r) => r.event === "memory_upsert"), false);
  });
});

describe("brain · lịch hẹn", () => {
  let jobId: string;

  it("tạo: thread chưa có ⇒ 400 thread_not_found; hợp lệ ⇒ 201 job", async () => {
    const base = { account_id: A, name: "Nhắc", kind: "message", payload: "Nhớ uống nước", schedule: { kind: "every", minutes: 60 } };
    const khong = await call("POST", "/wp/brain/schedule", { ...base, conversation_id: "khong-co" });
    assert.equal(khong.status, 400);
    assert.equal((await json(khong)).code, "thread_not_found");
    const sai = await call("POST", "/wp/brain/schedule", { ...base, conversation_id: "1001", schedule: { kind: "cron", expr: "not a cron" } });
    assert.equal(sai.status, 400);
    assert.equal((await json(sai)).code, "invalid_schedule");
    const thieu = await call("POST", "/wp/brain/schedule", { account_id: A });
    assert.equal(thieu.status, 400);
    assert.match(String((await json(thieu)).hint), /conversation_id/);

    const res = await call("POST", "/wp/brain/schedule", { ...base, conversation_id: "1001" });
    const body = await expectJson<{ job: { id: string; accountId: string; threadId: string; name: string; enabled: boolean }; timezone: string }>(res, 201);
    jobId = body.job.id;
    assert.equal(body.job.accountId, A);
    assert.equal(body.job.threadId, "1001");
    assert.equal(body.job.name, "Nhắc");
    assert.equal(body.timezone, "Asia/Ho_Chi_Minh");
  });

  it("S127-C5 agent-config của số: GET đủ 4 giới hạn + công tắc nhân sự + model theo việc + 2 ô khoá; PATCH ghi tầng số; ngoài khoảng 400; ô khoá 409; null về tầng dưới", async () => {
    type View = { contract: string; limits: { key: string; identity: number | null; effective: { value: number; origin: string }; cell: { value: number } }[]; switches: { key: string; effective: { value: boolean } }[]; purposes: { purpose: string }[]; fixed: { key: string }[] };
    const v = await json<View>(await get(`/wp/brain/agent-config?account_id=${A}`));
    assert.equal(v.contract, "agent-config-view@1.0.0");
    assert.deepEqual(v.limits.map((l) => l.key).sort(), ["QUEST_DEADLINE_S", "QUEST_OWNER_WAIT_MIN", "QUEST_PARALLEL", "SESSION_IDLE_HOURS"]);
    assert.equal(v.limits.find((l) => l.key === "QUEST_PARALLEL")!.identity, null);
    assert.equal(v.switches[0]!.key, "QUEST_STAFF");
    assert.ok(v.purposes.length > 0);
    assert.deepEqual(v.fixed.map((f) => f.key).sort(), ["plan_max_steps", "review_rounds"]);
    const set = await json<View>(await call("PATCH", "/wp/brain/agent-config", { account_id: A, key: "QUEST_OWNER_WAIT_MIN", value: 30 }));
    assert.deepEqual(set.limits.find((l) => l.key === "QUEST_OWNER_WAIT_MIN")!.effective, { value: 30, origin: "identity" });
    const out = await call("PATCH", "/wp/brain/agent-config", { account_id: A, key: "QUEST_OWNER_WAIT_MIN", value: 999 });
    assert.equal(out.status, 400);
    assert.equal((await json(out)).code, "out_of_range");
    assert.equal((await call("PATCH", "/wp/brain/agent-config", { account_id: A, key: "review_rounds", value: 3 })).status, 409);
    assert.equal((await call("PATCH", "/wp/brain/agent-config", { account_id: A, key: "KHONG_CO", value: 1 })).status, 400);
    const staff = await json<View>(await call("PATCH", "/wp/brain/agent-config", { account_id: A, key: "QUEST_STAFF", value: 1 }));
    assert.equal(staff.switches[0]!.effective.value, true);
    const back = await json<View>(await call("PATCH", "/wp/brain/agent-config", { account_id: A, key: "QUEST_OWNER_WAIT_MIN", value: null }));
    assert.equal(back.limits.find((l) => l.key === "QUEST_OWNER_WAIT_MIN")!.identity, null);
    await call("PATCH", "/wp/brain/agent-config", { account_id: A, key: "QUEST_STAFF", value: null });
  });

  // [2026-11-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.146 — the number owner switches mass-send on / off from Open CRM; the runner reads the same row.
  it("S146 công tắc GROUP_BROADCAST của số: mặc định tắt; PATCH 1 ⇒ tuning-registry thấy bật (tầng số); 2 ⇒ 400; null ⇒ về mặc định cell", async () => {
    type Reg = { values: { key: string; value: unknown; overridden: boolean }[] };
    const flag = async () => {
      const f = (await json<Reg>(await get(`/wp/brain/tuning-registry?account_id=${A}`))).values.find((v) => v.key === "GROUP_BROADCAST")!;
      return [f.value, f.overridden];
    };
    assert.deepEqual(await flag(), [false, false]);
    type View = { switches: { key: string; identity: boolean | null; effective: { value: boolean; origin: string } }[]; broadcast: { max_per_day: number; gap_min_ms: number; gap_max_ms: number } };
    const on = await json<View>(await call("PATCH", "/wp/brain/agent-config", { account_id: A, key: "GROUP_BROADCAST", value: 1 }));
    assert.deepEqual(on.switches.find((s) => s.key === "GROUP_BROADCAST")!.effective, { value: true, origin: "identity" });
    assert.equal(on.switches[0]!.key, "QUEST_STAFF");
    assert.ok(on.broadcast.max_per_day >= 1 && on.broadcast.gap_min_ms <= on.broadcast.gap_max_ms);
    assert.deepEqual(await flag(), [true, true]);
    const bad = await call("PATCH", "/wp/brain/agent-config", { account_id: A, key: "GROUP_BROADCAST", value: 2 });
    assert.equal(bad.status, 400);
    assert.equal((await json(bad)).code, "out_of_range");
    assert.equal((await call("PATCH", "/wp/brain/agent-config", { account_id: A, key: "GROUP_BROADCAST", value: 0 })).status, 200);
    assert.deepEqual(await flag(), [false, true]);
    assert.equal((await call("PATCH", "/wp/brain/agent-config", { account_id: A, key: "GROUP_BROADCAST", value: null })).status, 200);
    assert.deepEqual(await flag(), [false, false]);
    assert.equal((await call("PATCH", "/wp/brain/agent-config", { account_id: "999999999", key: "GROUP_BROADCAST", value: 1 })).status, 404);
  });

  // [2026-10-22 05:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-C2 — test
  it("S128-C2 registry của tenant cho tab Cấu hình: GET đúng registry-view@1, đếm khớp hàng, chỉ đọc; số lạ ⇒ 404", async () => {
    type View = { ok: boolean; contract: string; tenant_id: number | null; counts: Record<string, number>; rows: { id: string; work_kind: string; in_quest: boolean; why_not: string | null }[] };
    const v = await json<View>(await get(`/wp/brain/registry?account_id=${A}`));
    assert.equal(v.ok, true);
    assert.equal(v.contract, "registry-view@1.0.0");
    assert.ok(v.tenant_id !== null && v.tenant_id > 0);
    assert.ok(v.rows.length > 0);
    for (const [k, n] of Object.entries(v.counts)) assert.equal(n, v.rows.filter((r) => r.work_kind === k).length, k);
    assert.equal((await get(`/wp/brain/registry?account_id=999999999`)).status, 404);
    assert.equal((await call("PATCH", "/wp/brain/registry", { account_id: A })).status, 404);
  });

  // [2026-10-22 11:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 TwinZalo S128-U15 / U17 — test
  it("S128-U15/U17 scoreboard (track-view@1) + accounts (bot-accounts@1): chỉ đọc, bản cho chủ, số lạ ⇒ 404", async () => {
    const t = await json<{ ok: boolean; contract: string; week: { total: number; pct: number | null }; gates: { layers: number; workers: number } }>(await get(`/wp/brain/scoreboard?account_id=${A}`));
    assert.equal(t.ok, true);
    assert.equal(t.contract, "track-view@1.0.0");
    assert.deepEqual([t.gates.layers, t.gates.workers], [5, 8]);
    const a = await json<{ ok: boolean; contract: string; counts: { total: number }; accounts: { account_id: string; status: string }[] }>(await get(`/wp/brain/accounts?account_id=${A}`));
    assert.equal(a.contract, "bot-accounts@1.0.0");
    assert.ok(a.accounts.some((x) => x.account_id === A));
    assert.equal(a.counts.total, a.accounts.length);
    for (const p of ["scoreboard", "accounts"]) {
      assert.equal((await get(`/wp/brain/${p}?account_id=999999999`)).status, 404, p);
      assert.ok(!/token|zalo_uid|zaloUid|level/.test(JSON.stringify(p === "scoreboard" ? t : a)), p);
    }
  });

  it("S127-B27 dòng hệ thống: GET có system[] (idle 6 giờ mặc định, ops_day chỉ xem); PATCH idle ⇒ tầng số; ngoài 1–48 ⇒ 400; ops_day ⇒ 409; null ⇒ về mặc định", async () => {
    const list = await json<{ system: { id: string; account_id: string; hours?: number; origin?: string; editable: string[] }[] }>(await get(`/wp/brain/schedule?account_id=${A}`));
    const idle = list.system.find((r) => r.id === "idle")!;
    assert.equal(idle.account_id, A);
    assert.equal(idle.hours, 6);
    assert.deepEqual(idle.editable, ["hours"]);
    assert.deepEqual(list.system.find((r) => r.id === "ops_day")!.editable, []);
    const ok = await json<{ system: { id: string; hours?: number; origin?: string }[] }>(await call("PATCH", "/wp/brain/schedule/system/idle", { account_id: A, hours: 3 }));
    assert.deepEqual(ok.system.find((r) => r.id === "idle"), { ...ok.system.find((r) => r.id === "idle"), hours: 3, origin: "identity" });
    const big = await call("PATCH", "/wp/brain/schedule/system/idle", { account_id: A, hours: 49 });
    assert.equal(big.status, 400);
    assert.equal((await json(big)).code, "out_of_range");
    assert.equal((await call("PATCH", "/wp/brain/schedule/system/ops_day", { account_id: A, hours: 1 })).status, 409);
    assert.equal((await call("PATCH", "/wp/brain/schedule/system/khac", { account_id: A, hours: 1 })).status, 404);
    const back = await json<{ system: { id: string; hours?: number; origin?: string }[] }>(await call("PATCH", "/wp/brain/schedule/system/idle", { account_id: A, hours: null }));
    assert.equal(back.system.find((r) => r.id === "idle")!.hours, 6);
  });

  it("liệt kê + runs + patch + xoá", async () => {
    const list = await json<{ items: { id: string }[] }>(await get(`/wp/brain/schedule?account_id=${A}`));
    assert.deepEqual(list.items.map((j) => j.id), [jobId]);
    const runs = await json<{ runs: unknown[] }>(await get(`/wp/brain/schedule/${jobId}/runs?account_id=${A}&conversation_id=1001`));
    assert.deepEqual(runs.runs, []);
    assert.equal((await get(`/wp/brain/schedule/${jobId}/runs?account_id=${A}&conversation_id=2002`)).status, 404);

    const patched = await json<{ job: { name: string; enabled: boolean } }>(await call("PATCH", `/wp/brain/schedule/${jobId}`, { account_id: A, conversation_id: "1001", name: "Nhắc mới", enabled: false }));
    assert.equal(patched.job.name, "Nhắc mới");
    assert.equal(patched.job.enabled, false);
    const bat = await json<{ job: { enabled: boolean } }>(await call("PATCH", `/wp/brain/schedule/${jobId}`, { account_id: A, conversation_id: "1001", enabled: true }));
    assert.equal(bat.job.enabled, true);
    assert.equal((await call("PATCH", "/wp/brain/schedule/khong-co", { account_id: A, conversation_id: "1001", name: "x" })).status, 404);
    assert.equal((await json(await call("PATCH", `/wp/brain/schedule/${jobId}`, { account_id: A, conversation_id: "1001", schedule: { kind: "cron", expr: "hong" } }))).code, "invalid_schedule");

    assert.equal((await json(await app.request(`/wp/brain/schedule/${jobId}?account_id=${A}`, { method: "DELETE", headers: hdr(111) }))).code, "invalid_param");
    const run404 = await call("POST", "/wp/brain/schedule/khong-co/run", { account_id: A, conversation_id: "1001" });
    assert.equal(run404.status, 404);
    const del = await app.request(`/wp/brain/schedule/${jobId}?account_id=${A}&conversation_id=1001`, { method: "DELETE", headers: hdr(111) });
    assert.deepEqual(await json(del), { ok: true });
    assert.equal((await app.request(`/wp/brain/schedule/${jobId}?account_id=${A}&conversation_id=1001`, { method: "DELETE", headers: hdr(111) })).status, 404);
    const { listAudit } = await import("../../tenant/audit-log.js");
    const actions = (await listAudit(111)).map((e) => e.action);
    for (const a of ["schedule.create", "schedule.update", "schedule.delete"]) assert.ok(actions.includes(a), a);
  });
});

// [2026-09-27] PHASE-0.80 doc 26 G-14 — gọi ĐÚNG như relay brain/* của Hub: `?accountId=<id>`, body KHÔNG có account_id.
describe("brain · gọi kiểu Hub relay (accountId trên URL)", () => {
  it("GET lọc đúng một số theo ?accountId (không phải mọi số của tenant)", async () => {
    const chiA = await json<{ items: { account_id: string }[] }>(await get(`/wp/brain/threads?limit=20&accountId=${A}`));
    assert.ok(chiA.items.length > 0 && chiA.items.every((t) => t.account_id === A), JSON.stringify(chiA.items));
    const msgs = await get(`/wp/brain/threads/1001/messages?accountId=${A}`);
    assert.equal(msgs.status, 200);
  });

  it("POST pause/resume chỉ có ?accountId, body không account_id ⇒ chạy (trước đây 400)", async () => {
    const p = await call("POST", `/wp/brain/threads/1001/pause?accountId=${A}`, { minutes: 5 });
    assert.equal(p.status, 200, await p.clone().text());
    const r = await call("POST", `/wp/brain/threads/1001/resume?accountId=${A}`, {});
    assert.equal(r.status, 200);
  });

  it("?accountId của tenant khác ⇒ 404 (cô lập giữ nguyên); account_id trong body vẫn thắng query", async () => {
    assert.equal((await get("/wp/brain/threads/4004/messages?accountId=acc-c")).status, 404);
    assert.equal((await call("POST", "/wp/brain/threads/4004/pause?accountId=acc-c", {})).status, 404);
    const r = await call("POST", `/wp/brain/threads/1001/resume?accountId=acc-c`, { account_id: A });
    assert.equal(r.status, 200, "body account_id (tên cũ) được ưu tiên");
  });
});

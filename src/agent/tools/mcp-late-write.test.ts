// @mcp bizcity-mcp-standard@1 cell-client
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { TurnAxis } from "../turn-axis.js";
import type { SiteToolDescriptor } from "../../brain-core/mcp/site-tools.js";

/**
 * PHASE-0.88 write.idempotency (fixture `mcp/write.idempotency.json`) - a write that times out on a Zalo owner/staff 1-1
 * turn is retried in the background with the SAME call + idempotency key at +20 s / +60 s; the first settled answer is
 * delivered proactively, the last unknown ⇒ give-up text. Web / group / customer turns never schedule. Fake timers; the
 * Zalo delivery is mocked (setLateWriteDeliverForTest), the Hub is a fake fetch.
 */

type Json = Record<string, unknown>;
let dataDir: string;
let client: typeof import("../../brain-core/mcp/hub-mcp-client.js");
let site: typeof import("../../brain-core/mcp/site-tools.js");
let late: typeof import("./mcp-late-write.js");
let health: typeof import("../../brain-core/mcp/mcp-health.js");
let registry: typeof import("./tool-registry.js");
let port: typeof import("../channel-port.js");
let checksum: typeof import("../../../contracts/checksum.js");

const KEY = 7;
const ACC = "100001";
const OWNER_UID = "900001";
const HASH = "aa11".repeat(16);
let SITE_TOOLS: SiteToolDescriptor[] = [];
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(checksum.mcpDir(), `${name}.json`), "utf8")) as Json;
const at = (obj: unknown, dotted: string): unknown => dotted.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Json)[k] : undefined), obj);

const axis = (over: Partial<TurnAxis> = {}): TurnAxis => ({
  surface: "zalo_personal", role: "owner", modes: ["sales", "orders", "customers", "notebook"], blocks: ["base", "owner_agent"], userHash: HASH,
  traceId: "zh-7-100001-t9f3a2", tenantId: KEY, accountId: ACC, capture: { files: false, remember: false }, anchorMsgId: "m", packsRead: [], captured: 0,
  rememberCalls: 0, siteTools: SITE_TOOLS, ...over,
});
const scope = () => ({ agent: { disabledTools: [] } as never, account: { disabledTools: [] } });
const call = (t: { execute?: unknown }, input: unknown) => (t.execute as (i: unknown, o: unknown) => Promise<unknown>)(input, { toolCallId: "1", messages: [] });

let requests: Json[] = [];
let answer: (body: Json) => { status: number; body: unknown } = () => ({ status: 504, body: { ok: false, code: "site_timeout" } });
const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body)) as Json;
  requests.push(body);
  const a = answer(body);
  return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
}) as typeof fetch;

let delivered: { accountId: string; threadId: string; text: string }[] = [];

/** let the async retry (fetch → json → interpret → deliver) run to its end */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r));
}

const rpc = (result: unknown) => ({ status: 200, body: { jsonrpc: "2.0", id: 1, result } });
const ORDER_ARGS = { contact_ref: "crm:731", items: [{ product_id: 42, qty: 2 }], hold_minutes: 30, confirm_token: "mcp_confirm_EXAMPLE" };

function orderTool(ax: TurnAxis, opts: { web?: boolean; isGroup?: boolean } = {}) {
  const def = registry.listAvailableTools(scope(), { axis: ax }).find((d) => d.key === "order_create")!;
  const p = opts.web ? port.webChannelPort("twinchat") : port.zaloChannelPort({} as never);
  return def.build({ axis: ax, port: p, account: { id: ACC }, message: { threadId: OWNER_UID, isGroup: opts.isGroup === true } } as never);
}

before(async () => {
  dataDir = setupTestEnv();
  checksum = await import("../../../contracts/checksum.js");
  client = await import("../../brain-core/mcp/hub-mcp-client.js");
  site = await import("../../brain-core/mcp/site-tools.js");
  late = await import("./mcp-late-write.js");
  health = await import("../../brain-core/mcp/mcp-health.js");
  registry = await import("./tool-registry.js");
  port = await import("../channel-port.js");
  SITE_TOOLS = site.parseToolsList(at(fx("bridge.tools_list.owner"), "response.body.result") as Json);
  client.setHubMcpFetchForTest(fakeFetch);
});

beforeEach(() => {
  requests = [];
  delivered = [];
  late.resetLateWritesForTest();
  health.resetMcpHealthForTest();
  late.setLateWriteDeliverForTest(async (accountId, threadId, text) => {
    delivered.push({ accountId, threadId, text });
    return true;
  });
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-10-01T10:20:00Z") });
});

afterEach(() => {
  mock.timers.reset();
  late.resetLateWritesForTest();
});

after(async () => {
  late.setLateWriteDeliverForTest(null);
  client.setHubMcpFetchForTest(null);
  await (await import("../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("late delivery of timed-out writes (write.idempotency)", () => {
  it("chủ 1-1 Zalo: hết giờ ⇒ 'đang xử lý … sẽ báo lại'; +20 s IN_PROGRESS chờ tiếp; +60 s xong ⇒ báo 1 tin; cùng args + cùng idempotency_key", async () => {
    const f = fx("write.idempotency");
    answer = () => ({ status: 504, body: { ok: false, code: "site_timeout" } });
    const out = String(await call(orderTool(axis()), ORDER_ARGS));
    for (const w of at(f, "first_call.cell_tool_text_contains") as string[]) assert.ok(out.includes(w), w);
    assert.equal(late.pendingLateWrites(), 1);
    assert.equal(health.mcpHealthBlock().pending_late_writes, 1);

    answer = () => rpc(at(f, "retry_in_progress.result"));
    mock.timers.tick(19_999);
    await flush();
    assert.equal(requests.length, 1, "chưa tới 20 s");
    mock.timers.tick(1);
    await flush();
    assert.equal(requests.length, 2);
    assert.equal(delivered.length, 0, "IN_PROGRESS ⇒ chờ lần sau");

    answer = () => rpc(at(f, "retry_done.result"));
    mock.timers.tick(40_000);
    await flush();
    assert.equal(requests.length, 3);
    const keys = requests.map((r) => at(r, "params._meta.idempotency_key"));
    assert.equal(new Set(keys).size, 1, "cùng một idempotency_key");
    assert.match(String(keys[0]), /^zh-7-100001-t9f3a2:order\.create:1$/);
    for (const r of requests) {
      assert.equal(at(r, "params.name"), "order.create");
      assert.deepEqual(at(r, "params.arguments"), ORDER_ARGS, "cùng args kể cả confirm_token");
    }
    assert.equal(delivered.length, 1);
    assert.deepEqual([delivered[0]!.accountId, delivered[0]!.threadId], [ACC, OWNER_UID]);
    for (const w of at(f, "retry_done.proactive_message_contains") as string[]) assert.ok(delivered[0]!.text.includes(w), w);
    assert.ok(!delivered[0]!.text.includes("mcp_confirm_EXAMPLE"));
    assert.equal(late.pendingLateWrites(), 0);
    assert.equal(health.mcpHealthBlock().pending_late_writes, 0);
    mock.timers.tick(120_000);
    await flush();
    assert.equal(requests.length, 3, "xong rồi thì thôi hỏi");
  });

  it("lần hỏi lại đầu đã có lỗi cuối (MCP_CONFIRM_INVALID) ⇒ báo ngay lúc +20 s, không hỏi lần 2", async () => {
    answer = () => ({ status: 504, body: { ok: false, code: "site_timeout" } });
    await call(orderTool(axis({ role: "staff", modes: ["orders"] })), ORDER_ARGS);
    answer = () => rpc({ isError: true, structuredContent: { success: false, code: "MCP_CONFIRM_INVALID", message: "Mã xác nhận đã hết hạn." } });
    mock.timers.tick(20_000);
    await flush();
    assert.equal(delivered.length, 1);
    assert.match(delivered[0]!.text, /chưa thành: Mã xác nhận đã hết hạn\. \(MCP_CONFIRM_INVALID\)/);
    mock.timers.tick(60_000);
    await flush();
    assert.equal(requests.length, 2);
  });

  it("vẫn không rõ sau lần cuối (hết giờ / IN_PROGRESS) ⇒ tin 'chưa xác nhận được … kiểm tra lại'", async () => {
    const f = fx("write.idempotency");
    const seen: number[] = [];
    const ok = late.scheduleLateWrite(
      { scope: { keyId: KEY, accountId: ACC, principalHash: HASH, turnId: "t1" }, name: "order.create", title: "Tạo đơn", args: {}, seq: 2, accountId: ACC, threadId: OWNER_UID },
      {
        call: async (_s, _n, _a, o) => {
          seen.push(o.seq);
          return seen.length === 1
            ? { ok: false, kind: "timeout", status: 504, code: "site_timeout", message: "x" }
            : { ok: true, result: at(f, "retry_in_progress.result") as Json };
        },
      },
    );
    assert.equal(ok, true);
    mock.timers.tick(20_000);
    await flush();
    mock.timers.tick(40_000);
    await flush();
    assert.deepEqual(seen, [2, 2], "seq giữ nguyên ⇒ cùng khoá");
    assert.equal(delivered.length, 1);
    for (const w of at(f, "cell_rules.give_up_text_contains") as string[]) assert.ok(delivered[0]!.text.includes(w), w);
    assert.equal(late.pendingLateWrites(), 0);
  });

  it("lượt web (TwinChat) / nhóm ⇒ không hẹn hỏi lại, giữ câu 'KHÔNG chắc'; không request thêm", async () => {
    answer = () => ({ status: 504, body: { ok: false, code: "site_timeout" } });
    const web = await call(orderTool(axis({ surface: "twinchat" }), { web: true }), ORDER_ARGS);
    assert.match((web as { loi: string }).loi, /KHÔNG chắc/);
    const grp = await call(orderTool(axis(), { isGroup: true }), ORDER_ARGS);
    assert.match((grp as { loi: string }).loi, /KHÔNG chắc/);
    assert.equal(late.pendingLateWrites(), 0);
    mock.timers.tick(120_000);
    await flush();
    assert.equal(requests.length, 2);
    assert.equal(delivered.length, 0);
  });

  it("lateWriteEligible: chỉ Zalo + 1-1 + owner/staff; khách / lượt lịch / thử bot ⇒ false", () => {
    const z = port.zaloChannelPort({} as never);
    assert.equal(late.lateWriteEligible({ port: z, axis: axis(), isGroup: false }), true);
    assert.equal(late.lateWriteEligible({ port: z, axis: axis({ role: "staff" }), isGroup: false }), true);
    assert.equal(late.lateWriteEligible({ port: z, axis: axis({ role: "customer", userHash: "" }), isGroup: false }), false);
    assert.equal(late.lateWriteEligible({ port: z, axis: axis(), isGroup: true }), false);
    assert.equal(late.lateWriteEligible({ port: z, axis: axis(), isGroup: false, isolated: true }), false);
    assert.equal(late.lateWriteEligible({ port: z, axis: axis(), isGroup: false, simulate: {} }), false);
    assert.equal(late.lateWriteEligible({ port: port.webChannelPort("gpt"), axis: axis({ surface: "gpt" }), isGroup: false }), false);
    assert.equal(late.lateWriteEligible({ port: undefined, axis: axis(), isGroup: false }), false);
    assert.equal(late.lateWriteEligible({ port: z, axis: undefined, isGroup: false }), false);
  });

  it("trần MAX_PENDING_LATE_WRITES; trùng khoá không hẹn 2 lần; stopLateWrites xoá timer, không hỏi/báo nữa", async () => {
    let calls = 0;
    const deps = { call: async () => ((calls++), { ok: true as const, result: { structuredContent: { success: true, data: { status: "done" } } } }) };
    const job = (i: number) => ({ scope: { keyId: KEY, accountId: ACC, principalHash: HASH, turnId: `t${i}` }, name: "order.create", title: "", args: {}, seq: 1, accountId: ACC, threadId: OWNER_UID });
    for (let i = 0; i < late.MAX_PENDING_LATE_WRITES; i++) assert.equal(late.scheduleLateWrite(job(i), deps), true);
    assert.equal(late.scheduleLateWrite(job(999), deps), false, "đầy");
    assert.equal(late.scheduleLateWrite(job(0), deps), false, "trùng");
    assert.equal(health.mcpHealthBlock().pending_late_writes, late.MAX_PENDING_LATE_WRITES);
    late.stopLateWrites();
    assert.equal(late.pendingLateWrites(), 0);
    assert.equal(late.scheduleLateWrite(job(1000), deps), false, "đã tắt");
    mock.timers.tick(120_000);
    await flush();
    assert.equal(calls, 0);
    assert.equal(delivered.length, 0);
  });
});

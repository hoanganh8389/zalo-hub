import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { computeChecksums, diffChecksums, listFixtureFiles, readChecksumManifest } from "../../contracts/checksum.js";
import { CONTRACT, FIXTURE_NAMES, loadFixture, type JsonObject } from "../../contracts/mocks/load-fixture.js";
import { sseBody } from "../../contracts/mocks/mock-hub/index.js";
import type {
  BotReplyEvent,
  MemoryUpsertEvent,
  SupersedeNotifyEvent,
  TenantDeletedEvent,
  ThreadStateEvent,
  UsageEvent,
} from "../hub-sink/events.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * T1 - tầng hợp đồng (40 §1, 10 §8 "decode/encode mọi fixture"): mọi payload
 * cell SINH RA và mọi response cell TRẢ VỀ phải khớp fixture
 * `contracts/fixtures/*.json` về tập khoá + kiểu. Event thì so BẰNG NHAU
 * (fixture không được thiếu khoá cell gửi), response thì cell ⊇ fixture.
 *
 * Literal của các event không có module thuần (bot_reply, thread_state, usage,
 * supersede, memory_upsert, tenant_deleted) được CHÉP đúng cách mã nguồn dựng
 * và gõ kiểu bằng `events.ts` - TypeScript bắt thiếu/thừa khoá so với kiểu,
 * test bắt lệch giữa kiểu và fixture. Sửa một trong ba nơi mà quên nơi kia ⇒ đỏ.
 */

type Shape = "string" | "number" | "boolean" | "null" | "array" | "object" | "undefined";
function shapeOf(v: unknown): Shape {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  const t = typeof v;
  return t === "string" || t === "number" || t === "boolean" || t === "undefined" ? t : "object";
}
/** actual ⊇ expected: mọi khoá fixture có mặt với cùng kiểu (null = nullable, chỉ đòi khoá) */
function assertShapeSuperset(actual: unknown, expected: JsonObject, path = "$"): void {
  assert.equal(shapeOf(actual), "object", `${path}: phải là object`);
  const a = actual as Record<string, unknown>;
  for (const [key, exp] of Object.entries(expected)) {
    const p = `${path}.${key}`;
    assert.ok(key in a, `${p}: thiếu trong payload của cell (fixture có)`);
    const act = a[key];
    if (exp === null || act === null) continue;
    assert.equal(shapeOf(act), shapeOf(exp), `${p}: kiểu lệch (cell=${shapeOf(act)}, fixture=${shapeOf(exp)})`);
    if (shapeOf(exp) === "object") assertShapeSuperset(act, exp as JsonObject, p);
    if (shapeOf(exp) === "array") {
      const ea = exp as unknown[];
      const aa = act as unknown[];
      if (ea.length > 0 && aa.length > 0 && shapeOf(ea[0]) === "object") assertShapeSuperset(aa[0], ea[0] as JsonObject, `${p}[0]`);
    }
  }
}
/** Tập khoá bằng nhau + kiểu */
function assertSameShape(actual: unknown, expected: JsonObject, path = "$"): void {
  assertShapeSuperset(actual, expected, path);
  const extra = Object.keys(actual as Record<string, unknown>).filter((k) => !(k in expected));
  assert.deepEqual(extra, [], `${path}: cell gửi khoá mà fixture không có - cập nhật fixture: ${extra.join(", ")}`);
}

const KEY_ID = 123;
const ACCOUNT_ID = "1711111111111";
const CELL_ID = "zh-test-1";

let dataDir: string;
let inboundForward: typeof import("../hub-sink/inbound-forward.js");
let events: typeof import("../hub-sink/events.js");
let hubClient: typeof import("../hub-sink/hub-client.js");
let accountsRoute: typeof import("../wp-surface/routes/accounts.js");
let qrMap: typeof import("../wp-surface/qr-status-map.js");
let errors: typeof import("../wp-surface/errors.js");
let configBundle: typeof import("../wp-surface/config-bundle.js");
let backoff: typeof import("../tenant/on-behalf-backoff.js");
let tenantStore: typeof import("../tenant/tenant-store.js");
let accountStore: typeof import("../config/account-store.js");

before(async () => {
  dataDir = setupTestEnv({ CELL_ID, CELL_SECRET: "s", HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1" });
  inboundForward = await import("../hub-sink/inbound-forward.js");
  events = await import("../hub-sink/events.js");
  hubClient = await import("../hub-sink/hub-client.js");
  accountsRoute = await import("../wp-surface/routes/accounts.js");
  qrMap = await import("../wp-surface/qr-status-map.js");
  errors = await import("../wp-surface/errors.js");
  configBundle = await import("../wp-surface/config-bundle.js");
  backoff = await import("../tenant/on-behalf-backoff.js");
  tenantStore = await import("../tenant/tenant-store.js");
  accountStore = await import("../config/account-store.js");
});

after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("fixtures - khung chung + checksum (P-1)", () => {
  it("đủ 16 fixture, mỗi file có contract/name khớp tên file", () => {
    const files = listFixtureFiles();
    assert.deepEqual(files, [...FIXTURE_NAMES].map((n) => `${n}.json`).sort());
    for (const name of FIXTURE_NAMES) {
      const f = loadFixture(name);
      assert.equal(f.contract, CONTRACT, `${name}: contract`);
      assert.equal(f.name, name, `${name}: name`);
      assert.ok(f.request || f.response || f.event, `${name}: cần request/response/event`);
    }
    assert.equal(events.CONTRACT_VERSION, CONTRACT);
  });

  it("CHECKSUMS.json khớp nội dung fixture (4 track chung một checksum)", () => {
    const manifest = readChecksumManifest();
    assert.ok(manifest, "thiếu CHECKSUMS.json - chạy pnpm contracts:checksum");
    assert.equal(manifest.algorithm, "sha256");
    assert.equal(manifest.normalization, "crlf-to-lf");
    assert.equal(manifest.contract, CONTRACT);
    const drift = diffChecksums(computeChecksums(), manifest);
    assert.deepEqual(drift, [], "fixture lệch CHECKSUMS.json - tăng version hợp đồng rồi pnpm contracts:checksum");
  });

  it("không có dữ liệu thật: mọi id là dữ liệu giả thống nhất", () => {
    const text = FIXTURE_NAMES.map((n) => JSON.stringify(loadFixture(n))).join("\n");
    assert.ok(text.includes(`"key_id":${KEY_ID}`) || text.includes(`"X-BizCity-Key-Id":"${KEY_ID}"`));
    assert.ok(text.includes("b2i_test"));
    assert.doesNotMatch(text, /\b0[35789]\d{8}\b/, "trông như số điện thoại VN thật");
  });
});

describe("event cell → Hub (01 §5.3) khớp fixture", () => {
  it("inbound_forward = buildInboundForward() (parity wpSink + bot_skipped_reason)", () => {
    const fx = loadFixture("inbound_forward").event!;
    const ev = inboundForward.buildInboundForward(
      { id: ACCOUNT_ID, label: "Bot bán hàng" },
      {
        accountId: ACCOUNT_ID,
        threadId: "8123456789",
        threadType: 0,
        isGroup: false,
        senderId: "8123456789",
        senderName: "Khách A",
        text: "Shop còn hàng không?",
        images: [],
        msgId: "zm-1758790000001",
        cliMsgId: "c-1",
        isSelf: false,
        mentionsMe: false,
        rawData: { ts: "1758790000123" },
      },
      "customer",
      "",
    );
    assertSameShape(ev, fx);
    assert.equal(ev.event, "inbound_forward");
    assert.equal(ev.bridge_instance_id, CELL_ID);
    assert.equal(ev.kind, "personal");
    assert.equal(ev.thread_kind, "user");
    assert.equal(ev.message_type, "text");
    assert.equal(ev.message_time, 1758790000);
    assert.equal(ev.is_self, 0);
    assert.equal(ev.mentions_me, 0);
    assert.equal(ev.origin, "customer");
    assert.equal(ev.bot_skipped_reason, "");
    assert.match(ev.trace_id, /^[0-9a-f]{12}$/);
  });

  it("inbound_forward nhóm: mentions[] {pos,len,uid}, image_url khi có ảnh, origin crm khi self-echo", () => {
    const fx = loadFixture("inbound_forward").event!;
    const ev = inboundForward.buildInboundForward(
      { id: ACCOUNT_ID, label: "Bot" },
      {
        accountId: ACCOUNT_ID,
        threadId: "9123456789",
        threadType: 1,
        isGroup: true,
        senderId: "8123456789",
        senderName: "Khách A",
        text: "@Bot xem ảnh",
        images: [{ url: "https://cdn.example/img.jpg" } as never],
        msgId: "zm-2",
        cliMsgId: "c-2",
        isSelf: true,
        mentionsMe: true,
        rawData: { mentions: [{ pos: 0, len: 4, uid: "9123456780" }], quote: { globalMsgId: "zm-1" } },
      },
      "crm",
      "self",
    );
    assertSameShape(ev, fx);
    assert.equal(ev.thread_kind, "group");
    assert.equal(ev.is_group, true);
    assert.deepEqual(ev.mentions, [{ pos: 0, len: 4, uid: "9123456780" }]);
    assert.equal(ev.mentions_me, 1);
    assert.equal(ev.message_type, "image");
    assert.equal(ev.image_url, "https://cdn.example/img.jpg");
    assert.equal(ev.from_user_id, "9123456789", "tin isSelf: from_user_id = threadId (chép zca)");
    assert.equal(ev.quote_msg_id, "zm-1");
    assert.equal(ev.origin, "crm");
  });

  it("bot_reply: idempotency_key = zh:<key>:<account>:<turn>:<part> (deliver-chat-reply)", () => {
    const fx = loadFixture("bot_reply").event!;
    const turnId = 42;
    assert.equal(events.botReplyIdempotencyKey(KEY_ID, ACCOUNT_ID, turnId, 1), fx.idempotency_key);
    assert.match(String(fx.idempotency_key), /^zh:\d+:[a-z0-9-]+:\d+:\d+$/);
    // Chép literal của src/zalo/deliver-chat-reply.ts
    const ev: BotReplyEvent = {
      event: "bot_reply",
      account_id: ACCOUNT_ID,
      bridge_instance_id: CELL_ID,
      conversation_id: "8123456789",
      thread_kind: "user",
      message_id: "zm-1758790000042",
      text: "Dạ shop còn hàng ạ",
      part: 1,
      parts: 1,
      attachments: [],
      trace_ref: `turn:${turnId}`,
      idempotency_key: events.botReplyIdempotencyKey(KEY_ID, ACCOUNT_ID, turnId, 1),
      sent_at: new Date().toISOString(),
      reply_kind: "agent",
    };
    assertSameShape(ev, fx);
    assert.equal(fx.trace_ref, `turn:${turnId}`);
  });

  it("thread_state (routes/outbound.ts + routes/brain.ts phatThreadState)", () => {
    const fx = loadFixture("thread_state").event!;
    const ev: ThreadStateEvent = {
      event: "thread_state",
      account_id: ACCOUNT_ID,
      bridge_instance_id: CELL_ID,
      conversation_id: "8123456789",
      bot_enabled: true,
      paused_until: new Date().toISOString(),
      reason: "manual_reply",
    };
    assertSameShape(ev, fx);
    const resumed: ThreadStateEvent = { ...ev, paused_until: null, reason: "hub_resume" };
    assertSameShape(resumed, fx);
  });

  it("usage (message-turn-processor.ts) - turn_id là số, không relay", () => {
    const fx = loadFixture("usage").event!;
    const ev: UsageEvent = {
      event: "usage",
      key_id: KEY_ID,
      account_id: ACCOUNT_ID,
      bridge_instance_id: CELL_ID,
      turn_id: 42,
      tokens_in: 120,
      tokens_out: 18,
      model: "openai/gpt-4o-mini",
    };
    assertSameShape(ev, fx);
    assert.equal((loadFixture("usage").hub_response as JsonObject).relayed, false);
  });

  it("supersede_notify (account-manager.ts) đi route /superseded", () => {
    const fx = loadFixture("supersede_notify").event!;
    const ev: SupersedeNotifyEvent = {
      event: "supersede_notify",
      bridge_instance_id: CELL_ID,
      superseded_account_id: ACCOUNT_ID,
      new_account_id: "1711111111112",
      reason: "same_zalo_uid_logged_in_elsewhere",
      trace_id: hubClient.hashIdentifier(`superseded:${ACCOUNT_ID}:1711111111112`),
    };
    assertSameShape(ev, fx);
    assert.equal(hubClient.eventUrl("supersede_notify"), "http://hub.test/wp-json/bizcity/v1/zalo-personal-bridge/superseded");
    assert.equal(hubClient.eventUrl("inbound_forward"), "http://hub.test/wp-json/bizcity/v1/zalo-personal-bridge/inbound");
    assert.equal(hubClient.eventUrl("usage"), hubClient.inboundUrl());
  });

  it("memory_upsert (routes/brain.ts DELETE /brain/memories/:id)", () => {
    const fx = loadFixture("memory_upsert").event!;
    const ev: MemoryUpsertEvent = { event: "memory_upsert", account_id: ACCOUNT_ID, bridge_instance_id: CELL_ID, from_user_id: "", fact_id: 7, text: "", op: "delete" };
    assertSameShape(ev, fx);
  });

  it("tenant_deleted (routes/tenants.ts) mang account_id (Hub đòi > 0)", () => {
    const fx = loadFixture("tenant_deleted").event!;
    const ids = [ACCOUNT_ID, "1711111111112"];
    const ev: TenantDeletedEvent = {
      event: "tenant_deleted",
      bridge_instance_id: CELL_ID,
      account_id: ids[0] ?? "",
      key_id: KEY_ID,
      deleted_accounts: ids,
      deleted_at: new Date().toISOString(),
    };
    assertSameShape(ev, fx);
    assert.ok(Number(fx.account_id) > 0);
  });
});

describe("bề mặt /wp/* (01 §5.2) khớp fixture", () => {
  it("accounts.create: request đúng schema cell (account_id chuỗi), response = projectAccount()", async () => {
    const fx = loadFixture("accounts.create");
    const body = (fx.request as JsonObject).body as JsonObject;
    assert.equal(typeof body.account_id, "string", "cell nhận account_id là CHUỖI - Hub gửi số sẽ 400");
    assert.match(String(body.account_id), /^[a-z0-9][a-z0-9-]*$/);
    assert.equal(body.contract, CONTRACT);
    await tenantStore.touchTenant(KEY_ID, "b2i_test");
    const acc = await accountStore.createAccount({ id: String(body.account_id), label: String(body.label), tenantId: KEY_ID });
    const projected = accountsRoute.projectAccount(acc, false);
    const expected = (fx.response as JsonObject).account as JsonObject;
    assertSameShape(projected, expected);
    assert.equal(projected.id, body.account_id);
    assert.equal(projected.label, body.label);
    assert.equal(projected.provider, "zalo_hub");
    assert.equal(projected.type, "personal");
  });

  it("config_bundle: schema nhận request; applyConfigBundle trả đúng {ok, version_applied, ignored, warnings} của fixture", async () => {
    const fx = loadFixture("config_bundle");
    const body = (fx.request as JsonObject).body;
    const parsed = configBundle.configBundleSchema.safeParse(body);
    assert.ok(parsed.success, parsed.success ? "" : JSON.stringify(parsed.error.issues));
    const r = await configBundle.applyConfigBundle(KEY_ID, parsed.data);
    const { applied: _applied, ...contractPart } = r;
    assert.deepEqual(contractPart, fx.response, "response của cell lệch fixture - implementation là nguồn sự thật, sửa fixture + checksum");
    assert.deepEqual(r.applied, { agents: ["guru:17"], accounts: [ACCOUNT_ID] });
    // T-7: version cũ/bằng ⇒ stale_version, không áp dụng lại
    const again = await configBundle.applyConfigBundle(KEY_ID, parsed.data);
    assert.deepEqual({ ok: again.ok, version_applied: again.version_applied, ignored: again.ignored, warnings: again.warnings }, { ok: true, version_applied: 42, ignored: ["stale_version"], warnings: [] });
  });

  it("outbound: request có đủ trường bắt buộc, response = literal của routes/outbound.ts", () => {
    const fx = loadFixture("outbound");
    const body = (fx.request as JsonObject).body as JsonObject;
    for (const k of ["account_id", "recipient", "text", "idempotency_key"]) assert.equal(typeof body[k], "string", k);
    // Chép literal `response` trong routes/outbound.ts
    const response = {
      ok: true,
      success: true,
      queued: false,
      message_id: "zm-1758790000042" as string | null,
      message_ids: ["zm-1758790000042"],
      idempotency_replayed: false,
      quote_applied: false,
      paused_until: null as string | null,
    };
    assertSameShape(response, fx.response!);
    const errs = fx.errors as JsonObject;
    for (const code of ["idempotency_key_required", "account_not_found", "no_session", "idempotency_conflict"]) assert.ok(code in errs, code);
  });

  it("qr_status: mapQrStatus() + zalo_uid + bridge_version (routes/qr.ts)", () => {
    const fx = loadFixture("qr_status");
    const b64 = String(fx.response!.qr_base64);
    const pending = { ok: true, ...qrMap.mapQrStatus({ status: "waiting_scan", qrDataUri: `data:image/png;base64,${b64}` }, false, false), zalo_uid: "", bridge_version: errors.CELL_VERSION };
    assertSameShape(pending, fx.response!);
    assert.deepEqual(pending, fx.response);
    const connected = { ok: true, ...qrMap.mapQrStatus({ status: "idle" }, true, true), zalo_uid: "9123456780", bridge_version: errors.CELL_VERSION };
    assertSameShape(connected, fx.connected as JsonObject);
    assert.deepEqual(connected, fx.connected);
    assert.equal(((fx.qr as JsonObject).response as JsonObject).qr_base64, b64);
  });

  it("brain.threads: item = xuatThread() + usage + summary (routes/brain.ts)", () => {
    const fx = loadFixture("brain.threads");
    const items = fx.response!.items as JsonObject[];
    // Chép literal xuatThread() + phần ghép ở GET /brain/threads
    const item = {
      account_id: ACCOUNT_ID,
      conversation_id: "8123456789",
      thread_kind: "user",
      display_name: "Khách A",
      bot_enabled: true,
      paused_until: null as string | null,
      message_count: 1,
      last_message_at: null as string | null,
      last_sender_name: null as string | null,
      agent_id: null as string | null,
      usage: { turns: 0, totalTokens: 0 },
      summary: "",
    };
    assertSameShape(item, items[0]!);
    assertSameShape(item, items[1]!);
    assertShapeSuperset({ ok: true, items: [item], has_more: false }, fx.response!);
  });

  it("brain.traces: TurnAcrossThreads + detail step (routes/brain.ts)", () => {
    const fx = loadFixture("brain.traces");
    const turn = { id: 1, totalTokens: 0, steps: 1, stepCount: 1, createdAt: new Date().toISOString(), accountId: ACCOUNT_ID, threadId: "8123456789", displayName: "8123456789" };
    assertSameShape(turn, (fx.response!.turns as JsonObject[])[0]!);
    assertShapeSuperset({ ok: true, turns: [turn], has_more: false, next_cursor: null }, fx.response!);
    const detail = (fx.detail as JsonObject).response as JsonObject;
    const step = { step_number: 1, attempt: 1, text: "", reasoning: null, tool_calls: [], tool_results: [], tool_errors: [], finish_reason: "stop", warnings: [], input_tokens: 1, output_tokens: 1 };
    assertSameShape(step, (detail.steps as JsonObject[])[0]!);
    assertShapeSuperset({ ok: true, turn_id: 42, account_id: ACCOUNT_ID, conversation_id: "8123456789", steps: [step] }, detail);
  });

  it("capability: providers.zca/zalo_hub + brain_contract", () => {
    const r = loadFixture("capability").response!;
    assert.equal(r.brain_contract, CONTRACT);
    assert.equal(((r.providers as JsonObject).zalo_hub as JsonObject).allowed, true);
    assert.equal(typeof r.accounts_remaining, "number");
    assert.ok(Array.isArray(r.over_limit_accounts));
  });
});

describe("Branch 21 on-behalf (01 §5.7) khớp fixture", () => {
  it("on_behalf.denied: WP_Error {code, message, data:{status, reason, help_code}} và detectOnBehalfDenied nhận ra", () => {
    const fx = loadFixture("on_behalf.denied");
    const body = fx.response!.body as JsonObject;
    assert.equal(fx.response!.status, 403);
    assert.equal(body.code, "on_behalf_denied");
    assert.equal((body.data as JsonObject).status, 403);
    assert.equal(typeof (body.data as JsonObject).reason, "string");
    // Cách AI SDK đưa lỗi ra: APICallError { statusCode, responseBody }
    const reason = backoff.detectOnBehalfDenied({ name: "AI_APICallError", statusCode: 403, responseBody: JSON.stringify(body), message: "Forbidden" });
    assert.ok(reason, "cell phải nhận ra on_behalf_denied để im bot + lùi theo account");
    assert.equal(backoff.detectOnBehalfDenied({ statusCode: 500, responseBody: JSON.stringify(body) }), null);
    for (const [r, status] of Object.entries(fx.reasons as JsonObject)) assert.ok([400, 401, 403].includes(Number(status)), r);
  });

  it("openai.chat.stream: chuỗi SSE có text, tool_call, finish tool_calls, usage, [DONE] và @ai-sdk/openai-compatible đọc được", async () => {
    const fx = loadFixture("openai.chat.stream");
    const req = fx.request as JsonObject;
    const reqBody = req.body as JsonObject;
    const headers = req.headers as JsonObject;
    assert.ok("X-BizCity-On-Behalf-Of" in headers && "X-BizCity-Account" in headers);
    assert.equal(reqBody.stream, true);
    assert.ok(Array.isArray(reqBody.tools) && reqBody.tools.length > 0);
    const sse = (fx.response as JsonObject).sse as (JsonObject | string)[];
    assert.equal(sse[sse.length - 1], "[DONE]");
    const chunks = sse.filter((c): c is JsonObject => typeof c !== "string");
    const toolStart = chunks.find((c) => {
      const d = ((c.choices as JsonObject[])[0]?.delta ?? {}) as JsonObject;
      return Array.isArray(d.tool_calls) && ((d.tool_calls[0] as JsonObject).function as JsonObject)?.name === "get_time";
    });
    assert.ok(toolStart, "cần chunk tool_calls với tên tool");
    assert.ok(chunks.some((c) => ((c.choices as JsonObject[])[0] as JsonObject | undefined)?.finish_reason === "tool_calls"));
    const usage = chunks.find((c) => c.usage)?.usage as JsonObject;
    assert.deepEqual(usage, { prompt_tokens: 120, completion_tokens: 18, total_tokens: 138 });

    // Tiêu thụ bằng chính provider cell dùng (D-L26′): fake fetch phát lại fixture
    const { createOpenAICompatible } = await import("@ai-sdk/openai-compatible");
    const { streamText, tool } = await import("ai");
    const { z } = await import("zod");
    let sent: { url: string; headers: Headers; body: JsonObject } | undefined;
    const fakeFetch: typeof fetch = async (input, init) => {
      sent = { url: String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) as JsonObject };
      return new Response(sseBody(sse as never), { status: 200, headers: { "content-type": "text/event-stream" } });
    };
    const provider = createOpenAICompatible({
      name: "bizcity-router",
      baseURL: "http://hub.test/wp-json/bizcity/v1/ai/openai",
      apiKey: "s",
      headers: { "X-BizCity-On-Behalf-Of": String(KEY_ID), "X-BizCity-Account": ACCOUNT_ID },
      fetch: fakeFetch,
      includeUsage: true,
    });
    const result = streamText({
      model: provider("openai/gpt-4o-mini"),
      messages: [{ role: "user", content: "Mấy giờ rồi?" }],
      tools: { get_time: tool({ description: "Giờ hiện tại theo múi giờ", inputSchema: z.object({ tz: z.string() }) }) },
    });
    let text = "";
    const toolCalls: { toolName: string; input: unknown }[] = [];
    for await (const part of result.fullStream) {
      if (part.type === "text-delta") text += part.text;
      if (part.type === "tool-call") toolCalls.push({ toolName: part.toolName, input: part.input });
    }
    assert.equal(text, "Để mình xem giờ nhé.");
    assert.deepEqual(toolCalls, [{ toolName: "get_time", input: { tz: "Asia/Ho_Chi_Minh" } }]);
    const total = await result.totalUsage;
    assert.equal(total.inputTokens, 120);
    assert.equal(total.outputTokens, 18);
    assert.ok(sent);
    assert.equal(sent.url, "http://hub.test/wp-json/bizcity/v1/ai/openai/chat/completions");
    assert.equal(sent.headers.get("authorization"), "Bearer s");
    assert.equal(sent.headers.get("x-bizcity-on-behalf-of"), String(KEY_ID));
    assert.equal(sent.headers.get("x-bizcity-account"), ACCOUNT_ID);
    assert.equal(sent.body.stream, true);
    assert.deepEqual(sent.body.stream_options, { include_usage: true });
    assert.equal((((sent.body.tools as JsonObject[])[0] as JsonObject).function as JsonObject).name, "get_time");
  });
});

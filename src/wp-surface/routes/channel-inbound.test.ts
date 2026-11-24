// @contract channel-inbound@1.0.0
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import type { Hono } from "hono";
import { MockLanguageModelV4 } from "ai/test";
import { cidDir } from "../../../contracts/checksum.js";
import { thanhKetQuaStream, type KetQuaGenerate } from "../../agent/streaming-model-test-helper.js";
import { bootWpTest, createTenantAccount, hdr, json, outboxRows, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

/**
 * PHASE-0.90 S90-F3 (cell half) - `POST /wp/channel/inbound`: channel-inbound@1 in, channel-outbound@1 out. An external
 * channel is ALWAYS a customer; a body that claims more is refused; the conversation persists under `ch:` threads of the
 * tenant's web home; a thread the humans took over is skipped; a model failure is a `skip`, never a 5xx.
 */

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(cidDir(), `${name}.json`), "utf8")) as Json;

let ctx: WpTestContext;
let app: Hono<WpEnv>;
const KEY = 7;
const HOME = `web-${KEY}`;
const USAGE = { inputTokens: { total: 640, noCache: 640, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 42, text: 42, reasoning: 0 } };
const answer = (text: string): KetQuaGenerate => ({ content: [{ type: "text", text }], finishReason: "stop", usage: USAGE, warnings: [] }) as never;

// the model the next turn uses (swapped per test); `offered` = tool names of each model call
let offered: string[][] = [];
let calls = 0;
let makeModel: () => unknown;
const goodModel = () =>
  new MockLanguageModelV4({
    doStream: async (o) => {
      calls++;
      offered.push((o.tools ?? []).map((t) => t.name));
      return thanhKetQuaStream(answer("Dạ shop còn hộp 500g ạ, bạn lấy mấy hộp để mình tư vấn?"));
    },
  });

// [2026-10-05 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.4 — hàm giao tin tiêm được: mặc định giả "đã giao", từng ca đổi được (null = giao thật)
type Deliver = (letter: unknown, home: unknown) => Promise<{ delivered: boolean; skip_reason?: string }>;
let deliverImpl: Deliver | null = async () => ({ delivered: true });
let delivered: unknown[] = [];
// [2026-10-06 11:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-9 — intake job_upsert tiêm được (null = intake thật)
type Intake = (letter: unknown, keyId: number) => Promise<unknown>;
let intakeImpl: Intake | null = null;
let intaken: unknown[] = [];
// [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — lượt job_due tiêm được (null = chạy thật)
type RunDue = (letter: unknown, home: unknown, deps: unknown) => Promise<{ delivered: boolean; skip_reason?: string; turn_ok?: boolean }>;
let dueImpl: RunDue | null = async () => ({ delivered: true, turn_ok: true });
let dueRuns: unknown[] = [];

const post = (body: unknown, key = KEY) => app.request("/wp/channel/inbound", { method: "POST", headers: hdr(key), body: JSON.stringify(body) });
const messenger = (over: Json = {}): Json => ({ ...structuredClone(fx("channel-inbound.messenger").request), ...over });
const comment = (over: Json = {}): Json => ({ ...structuredClone(fx("channel-inbound.fb-comment").request), ...over });

/** key set of every object, recursively (arrays by their first element) - the SHAPE of a frame */
function shape(v: unknown): unknown {
  if (Array.isArray(v)) return v.length ? [shape(v[0])] : [];
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, shape((v as Json)[k])]));
  return typeof v === "string" ? "s" : typeof v === "number" ? "n" : v === null ? "null" : typeof v;
}

before(async () => {
  ctx = await bootWpTest();
  const { buildWpApp } = await import("../app.js");
  const { makeChannelInboundRoutes } = await import("./channel-inbound.js");
  app = buildWpApp({ cellSecret: () => "test-cell-secret", channelInbound: makeChannelInboundRoutes({
    resolveModel: (() => makeModel()) as never,
    bizcityDeliverJobResult: (async (letter: unknown, home: unknown) => {
      delivered.push(letter);
      if (deliverImpl) return deliverImpl(letter, home);
      const real = await import("../../scheduler/job-result-delivery.js");
      return real.bizcityDeliverJobResult(letter as never, home as never);
    }) as never,
    bizcityRunJobDue: (async (letter: unknown, home: unknown, deps: unknown) => {
      dueRuns.push(letter);
      if (dueImpl) return dueImpl(letter, home, deps);
      const real = await import("../../scheduler/job-due-turn.js");
      return real.bizcityReceiveJobDue(letter as never, home as never, deps as never);
    }) as never,
    bizcityIntakeSiteJob: (async (letter: unknown, keyId: number) => {
      intaken.push(letter);
      if (intakeImpl) return intakeImpl(letter, keyId);
      const real = await import("../../scheduler/site-job-intake.js");
      return real.bizcityIntakeSiteJob(letter as never, keyId);
    }) as never,
  }) });
  await createTenantAccount(app, KEY, "Shop Hoa", "100001");
  await createTenantAccount(app, 8, "Shop Khác", "100002");
  const schema = await import("../../brain-core/entitlement/schema.js");
  const store = await import("../../brain-core/entitlement/store.js");
  const { s81Body } = await import("../../brain-core/s81-fixture.js");
  await store.putSnapshot(
    schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), key_id: KEY, updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString() }),
  );
});

beforeEach(() => {
  deliverImpl = async () => ({ delivered: true });
  delivered = [];
  intakeImpl = null;
  intaken = [];
  dueImpl = async () => ({ delivered: true, turn_ok: true });
  dueRuns = [];
  offered = [];
  calls = 0;
  makeModel = goodModel;
});

after(async () => {
  await ctx.close();
});

describe("POST /wp/channel/inbound - reply", () => {
  it("messenger fixture ⇒ 200 channel-outbound reply shaped like the fixture; customer; hashes only", async () => {
    const res = await post(messenger());
    assert.equal(res.status, 200);
    const out = await json<Json>(res);
    const want = fx("channel-outbound").reply;
    assert.deepEqual(shape(out), shape(want));
    assert.equal(out.status, "reply");
    assert.equal(out.contract, "channel-outbound@1.0.0");
    assert.equal(out.trace_id, "CHTRACE0000000000000001");
    assert.deepEqual(out.to_contact, want.to_contact);
    assert.equal(out.thread_key, "24681357");
    assert.deepEqual(out.parts, [{ type: "text", text: "Dạ shop còn hộp 500g ạ, bạn lấy mấy hộp để mình tư vấn?" }]);
    assert.deepEqual(out.constraints, { window_24h_until: "2026-10-05T09:00:00Z", needs_human: false });
    assert.equal(out.contact_out.role, fx("channel-inbound.messenger").expect.role);
    assert.match(out.contact_out.platform_ref, /^h:[0-9a-f]{16}$/);
    assert.equal("person_ref" in out.contact_out, false, "no person link (R-CID-6)");
    assert.equal(out.contact_out.channel_ref, "1234567890");
    assert.deepEqual(out.usage.tokens, { prompt: 640, completion: 42 });
    assert.doesNotMatch(JSON.stringify(out.contact_out), /24681357/, "no raw platform uid in contact_out");
  });

  it("fb comment fixture ⇒ reply with window_24h_until null under the comment thread", async () => {
    const out = await json<Json>(await post(comment()));
    assert.equal(out.status, "reply");
    assert.equal(out.thread_key, "1234567890_555#555_777");
    assert.deepEqual(out.constraints, { window_24h_until: null, needs_human: false });
    assert.equal(out.contact_out.role, "customer");
    assert.deepEqual(out.to_contact, { platform: "fb", channel_ref: "1234567890", platform_uid: "98765432" });
  });

  it("the conversation is persisted under a `ch:` thread of the web home, named without raw ids; history readable via thread-store", async () => {
    const { getRecentMessages } = await import("../../conversation/history-store.js");
    const { listThreadsForAccount } = await import("../../conversation/thread-store.js");
    const { channelThreadId } = await import("../../agent/channel-turn.js");
    await post(messenger({ trace_id: "CHTRACE0000000000000011" }));
    const tid = channelThreadId("messenger", "1234567890", "24681357");
    assert.equal(tid, "ch:messenger:1234567890:24681357");
    const msgs = await getRecentMessages(HOME, tid, 10);
    assert.deepEqual(msgs.map((m) => m.role), ["user", "assistant", "user", "assistant"].slice(-msgs.length));
    assert.ok(msgs.some((m) => m.role === "user" && m.content === "Shop còn hộp 500g không?"));
    assert.ok(msgs.some((m) => m.role === "assistant" && /hộp 500g/.test(m.content)));
    const th = (await listThreadsForAccount(HOME)).find((t) => t.threadId === tid)!;
    assert.equal(th.displayName, "Messenger · Nguyễn A");
    assert.doesNotMatch(th.displayName, /\d{6,}/);
    const cm = (await listThreadsForAccount(HOME)).find((t) => t.threadId.startsWith("ch:fb:"));
    assert.equal(cm?.displayName, "Facebook · Trần B");
  });

  it("a long thread key falls back to a hashed `ch:` id that fits VARCHAR(64); same key ⇒ same id", async () => {
    const { channelThreadId } = await import("../../agent/channel-turn.js");
    const long = "1234567890_555555555555555#555555555555555_777777777777777";
    const a = channelThreadId("fb", "1234567890", long);
    assert.ok(a.length <= 64 && a.startsWith("ch:fb:"));
    assert.equal(a, channelThreadId("fb", "1234567890", long));
    assert.notEqual(a, channelThreadId("fb", "1234567890", `${long}9`));
  });

  it("the same contact twice keeps ONE contacts row (message_count grows); platform/channel/uid stored; no person", async () => {
    const { getDb } = await import("../../db/index.js");
    await post(messenger({ trace_id: "CHTRACE0000000000000021", thread_key: "24681357" }));
    await post(messenger({ trace_id: "CHTRACE0000000000000022", thread_key: "24681357" }));
    const rows = await getDb().all<Json>("SELECT * FROM contacts WHERE tenant_id = ? AND platform = 'messenger' AND channel_ref = '1234567890' AND platform_uid = '24681357'", [KEY]);
    assert.equal(rows.length, 1);
    assert.ok(Number(rows[0]!.message_count) >= 2);
    assert.equal(rows[0]!.person_id ?? null, null);
    assert.equal(rows[0]!.display_name, "Nguyễn A");
    // another thread of the same contact is the same person
    await post(messenger({ trace_id: "CHTRACE0000000000000023", thread_key: "other-thread" }));
    const again = await getDb().all<Json>("SELECT 1 FROM contacts WHERE tenant_id = ? AND platform = 'messenger' AND platform_uid = '24681357'", [KEY]);
    assert.equal(again.length, 1);
  });

  it("usage: exactly one chat_web llm_usage per turn, request_id by trace", async () => {
    const before = (await outboxRows()).filter((r) => r.event === "llm_usage").length;
    await post(messenger({ trace_id: "CHTRACE0000000000000031" }));
    const rows = (await outboxRows()).filter((r) => r.event === "llm_usage");
    assert.equal(rows.length, before + 1);
    const ev = rows.at(-1)!.payload;
    assert.equal(ev.purpose, "chat_web");
    assert.equal(ev.request_id, `zh-${KEY}-${HOME}-ch.CHTRACE0000000000000031-0`);
    assert.equal(ev.prompt_tokens, 640);
  });
});

describe("POST /wp/channel/inbound - customer only (R-CID-8)", () => {
  it("a body claiming role owner is refused 400, no model call, and the tool list of a normal turn has no owner tool", async () => {
    const res = await post(messenger({ role: "owner" }));
    assert.equal(res.status, 400);
    const f = await json<Json>(res);
    assert.equal(f.code, "invalid_param");
    assert.match(f.hint, /role/);
    for (const k of ["code", "message", "hint", "help_code"]) assert.ok(typeof f[k] === "string" && f[k], k);
    assert.equal(calls, 0);

    const ok = await json<Json>(await post(messenger()));
    assert.equal(ok.contact_out.role, "customer");
    const tools = offered.flat();
    assert.ok(tools.length > 0, "the model was offered some tools");
    const ownerOnly = ["notebook_remember", "request_deep_analysis", "list_threads", "read_thread", "undo_message", "send_file", "tag_member", "add_reaction", "kick_member"];
    for (const t of ownerOnly) assert.ok(!tools.includes(t), `owner/Zalo tool ${t} reached the model`);
    assert.ok(!tools.some((t) => t.startsWith("biz_")), "no business-number tool");
  });

  it("forbidden keys at any level (top, contact, channel, message, platform_meta) ⇒ 400 invalid_param naming the key", async () => {
    const cases: [string, Json][] = [
      ["role", messenger({ role: "staff" })],
      ["tenant_id", messenger({ tenant_id: 7 })],
      ["person_id", messenger({ contact: { ...messenger().contact, person_id: "p1" } })],
      ["user_hash", messenger({ channel: { ...messenger().channel, user_hash: "ab" } })],
      ["wp_user_id", messenger({ message: { ...messenger().message, wp_user_id: 3 } })],
      ["principal", messenger({ platform_meta: { ...messenger().platform_meta, principal: {} } })],
    ];
    for (const [key, body] of cases) {
      const res = await post(body);
      assert.equal(res.status, 400, key);
      const f = await json<Json>(res);
      assert.equal(f.code, "invalid_param", key);
      assert.ok(f.hint.includes(`"${key}"`) || f.message.includes(`"${key}"`), `${key}: ${f.hint}`);
    }
    // the site's own history turns carry `role` legitimately
    assert.equal((await post(messenger())).status, 200);
  });

  it("malformed body / missing required keys ⇒ 400 invalid_param", async () => {
    assert.equal((await post({ contract: "x" })).status, 400);
    const noThread = messenger();
    delete noThread.thread_key;
    assert.equal((await post(noThread)).status, 400);
    const empty = messenger({ message: { id: "x", text: "   ", parts: [] } });
    assert.equal((await post(empty)).status, 400, "a message with no text and no image has nothing to answer");
  });
});

describe("POST /wp/channel/inbound - declaration + tenant", () => {
  it("undeclared platform ⇒ 403 channel_not_declared with the fixture's four fields", async () => {
    const want = fx("channel-declaration").refusal;
    const res = await post(messenger({ contact: { ...messenger().contact, platform: "telegram" }, channel: { platform: "telegram", channel_ref: "1234567890" } }));
    assert.equal(res.status, want.status);
    const f = await json<Json>(res);
    for (const k of ["code", "message", "hint", "help_code"]) assert.equal(f[k], want[k], k);
    assert.equal(calls, 0);
  });

  it("declared but not an external care platform (zalo, wp, web_guest) ⇒ 400 invalid_param", async () => {
    for (const p of ["zalo", "wp", "web_guest"]) {
      const res = await post(messenger({ contact: { ...messenger().contact, platform: p }, channel: { platform: p, channel_ref: "1234567890" } }));
      assert.equal(res.status, 400, p);
      assert.equal((await json<Json>(res)).code, "invalid_param", p);
    }
    assert.equal(calls, 0);
  });

  it("contact and channel naming different channels ⇒ 400", async () => {
    assert.equal((await post(messenger({ channel: { platform: "fb", channel_ref: "1234567890" } }))).status, 400);
  });

  it("tenant.key_id different from the calling key ⇒ 403 tenant_mismatch; no secret ⇒ 401", async () => {
    const res = await post(messenger(), 8);
    assert.equal(res.status, 403);
    assert.equal((await json<Json>(res)).code, "tenant_mismatch");
    const bare = await app.request("/wp/channel/inbound", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(messenger()) });
    assert.equal(bare.status, 401);
  });
});

describe("POST /wp/channel/inbound - skip", () => {
  it("bot off / paused thread ⇒ 200 skip bot_off, needs_human true, no model call; the message is still kept", async () => {
    const { setBotEnabled, setThreadPausedUntil } = await import("../../conversation/thread-store.js");
    const { getRecentMessages } = await import("../../conversation/history-store.js");
    const { channelThreadId } = await import("../../agent/channel-turn.js");
    await post(messenger({ trace_id: "CHTRACE0000000000000041", thread_key: "off-1" }));
    const tid = channelThreadId("messenger", "1234567890", "off-1");
    const n0 = calls;
    assert.equal(await setBotEnabled(HOME, tid, false), true);
    const out = await json<Json>(await post(messenger({ trace_id: "CHTRACE0000000000000042", thread_key: "off-1", message: { id: "m2", text: "Có ai không?" } })));
    const want = fx("channel-outbound").skip;
    assert.deepEqual(Object.keys(out).sort(), Object.keys(want).sort());
    assert.deepEqual(Object.keys(out.constraints).sort(), Object.keys(want.constraints).sort());
    assert.equal(out.status, "skip");
    assert.equal(out.skip_reason, "bot_off");
    assert.equal(out.constraints.needs_human, true);
    assert.deepEqual(out.parts, []);
    assert.equal(calls, n0);
    assert.ok((await getRecentMessages(HOME, tid, 20)).some((m) => m.content === "Có ai không?"));

    await setBotEnabled(HOME, tid, true);
    await setThreadPausedUntil(HOME, tid, new Date(Date.now() + 3600_000).toISOString());
    const paused = await json<Json>(await post(messenger({ trace_id: "CHTRACE0000000000000043", thread_key: "off-1" })));
    assert.equal(paused.skip_reason, "bot_off");
    await setThreadPausedUntil(HOME, tid, null);
    assert.equal((await json<Json>(await post(messenger({ trace_id: "CHTRACE0000000000000044", thread_key: "off-1" })))).status, "reply");
  });

  it("model failure ⇒ 200 skip turn_failed (never 5xx); no LLM configured ⇒ skip llm_not_configured", async () => {
    makeModel = () => new MockLanguageModelV4({ doStream: async () => { throw new Error("provider down"); } });
    const res = await post(messenger({ trace_id: "CHTRACE0000000000000051", thread_key: "fail-1" }));
    assert.equal(res.status, 200);
    const out = await json<Json>(res);
    assert.equal(out.status, "skip");
    assert.equal(out.skip_reason, "turn_failed");
    assert.equal(out.constraints.needs_human, false);

    const { LoiCauHinhLlm } = await import("../../agent/llm-config-error.js");
    makeModel = () => {
      throw new LoiCauHinhLlm("api_key", "chưa cấu hình");
    };
    const nl = await json<Json>(await post(messenger({ trace_id: "CHTRACE0000000000000052", thread_key: "fail-2" })));
    assert.equal(nl.status, "skip");
    assert.equal(nl.skip_reason, "llm_not_configured");
  });

  it("no agent row ⇒ skip no_agent", async () => {
    const { runChannelTurn, channelInboundSchema } = await import("../../agent/channel-turn.js");
    const accounts = await import("../../config/account-store.js");
    const home = (await accounts.getAccount(HOME))!;
    const body = channelInboundSchema.parse(messenger({ trace_id: "CHTRACE0000000000000061", thread_key: "noagent" }));
    const { out } = await runChannelTurn(body, { ...home, agentId: "agent-khong-ton-tai" }, { resolveModel: (() => goodModel()) as never });
    assert.equal(out.status, "skip");
    assert.equal(out.skip_reason, "no_agent");
  });
});

// [2026-10-05 04:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-BC-W3.1 / B1-1 — channel-inbound@1.1 `kind` - a job_result is an ACK on the internal `scheduler` channel
describe("POST /wp/channel/inbound - kind job_result (BC-W3.1, receive only)", () => {
  // [2026-10-05 05:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B-4.1 — Hub gắn x-bizcity-client-instance = site của khoá; thư hợp lệ có channel_ref trùng header đó
  const post = (body: Json, key = KEY) =>
    app.request("/wp/channel/inbound", { method: "POST", headers: hdr(key, { "x-bizcity-client-instance": String(body?.channel?.channel_ref ?? "") }), body: JSON.stringify(body) });
  const jobFx = () => fx("channel-inbound.job-result");
  const jr = (over: Json = {}): Json => ({ ...structuredClone(jobFx().request), ...over });
  const jrJob = (job: Json, over: Json = {}): Json => jr({ ...over, job: { ...structuredClone(jobFx().request.job), ...job } });
  const four = (f: Json) => ["code", "message", "hint", "help_code"].every((k) => typeof f[k] === "string" && f[k].length > 0);

  it("fixture ⇒ 200 ack exactly like expect.ack, no model call; the fixture carries no forbidden key (user_hash only as contact.platform_uid's value)", async () => {
    const f = jobFx();
    const { findForbiddenKey } = await import("../../agent/channel-turn.js");
    assert.equal(findForbiddenKey(f.request), null);
    assert.equal(f.request.contact.platform_uid, "aa11".repeat(16));
    const res = await post(jr());
    assert.equal(res.status, 200);
    assert.deepEqual(await json<Json>(res), f.expect.ack);
    assert.equal(calls, 0, "a job_result never runs a turn");
  });

  it("replay (same idem, even with a new trace_id) ⇒ the same answer with status duplicate; same idem + another letter ⇒ 409 idempotency_conflict", async () => {
    const first = await json<Json>(await post(jr({ idem: "sch_1_run_replay" })));
    assert.equal(first.status, "accepted");
    const again = await post(jr({ idem: "sch_1_run_replay", trace_id: "SCHTRACE000000000000099" }));
    assert.equal(again.status, 200);
    assert.deepEqual(await json<Json>(again), jobFx().expect.replay_ack);
    const other = await post(jrJob({ status: "failed", progress: { ok: 1, total: 3, failed_step: 2, failed_block: "fb_post" } }, { idem: "sch_1_run_replay" }));
    assert.equal(other.status, 409);
    assert.equal((await json<Json>(other)).code, "idempotency_conflict");
    assert.equal(calls, 0);
  });

  it("no idem ⇒ keyed by job.run_id (replay = duplicate); neither idem nor run_id ⇒ 400", async () => {
    const noIdem = jrJob({ run_id: "run_noidem_1" });
    delete noIdem.idem;
    assert.equal((await json<Json>(await post(noIdem))).status, "accepted");
    assert.equal((await json<Json>(await post(noIdem))).status, "duplicate");
    const bare = jrJob({ event_type: "sales_summary", run_id: undefined, scenario: undefined, workflow_id: undefined, progress: undefined });
    delete bare.idem;
    const res = await post(bare);
    assert.equal(res.status, 400);
    assert.equal((await json<Json>(res)).code, "invalid_param");
  });

  it("automation_run without run_id / scenario / workflow_id / progress ⇒ 400; a failed run with progress ⇒ accepted; no message/text needed", async () => {
    for (const k of ["run_id", "scenario", "workflow_id", "progress"]) {
      const b = jr({ idem: `sch_1_missing_${k}` });
      delete b.job[k];
      const res = await post(b);
      assert.equal(res.status, 400, k);
      assert.match((await json<Json>(res)).hint, new RegExp(`job\.${k}`), k);
    }
    const failed = jrJob({ status: "failed", data: { text: "", artifacts: [] }, progress: { ok: 1, total: 3, failed_step: 2, failed_block: "fb_post" } }, { idem: "sch_1_failed_run" });
    assert.equal((await json<Json>(await post(failed))).status, "accepted");
  });

  it("a user_hash / role KEY anywhere ⇒ 400 invalid_param naming it (the assigner travels only as contact.platform_uid)", async () => {
    for (const [where, b] of [
      ["top", jr({ user_hash: "aa11".repeat(16) })],
      ["job", jrJob({ user_hash: "aa11".repeat(16) })],
      ["job.data", jrJob({ data: { text: "x", artifacts: [], role: "owner" } })],
    ] as const) {
      const res = await post(b);
      assert.equal(res.status, 400, where);
      const f = await json<Json>(res);
      assert.equal(f.code, "invalid_param", where);
    }
  });

  it("job_result off the scheduler channel ⇒ 400; contact ≠ channel ⇒ 400; undeclared ⇒ 403 channel_not_declared; other tenant ⇒ 403 tenant_mismatch", async () => {
    const onMessenger = jr({ idem: "sch_x_1", channel: { platform: "messenger", channel_ref: "ci_7f3a9c2e" }, contact: { ...jr().contact, platform: "messenger" } });
    const r1 = await post(onMessenger);
    assert.equal(r1.status, 400);
    assert.equal((await json<Json>(r1)).code, "invalid_param");
    assert.equal((await post(jr({ idem: "sch_x_2", contact: { ...jr().contact, channel_ref: "ci_other" } }))).status, 400);
    const undeclared = await post(jr({ idem: "sch_x_3", channel: { platform: "telegram", channel_ref: "ci_7f3a9c2e" } }));
    assert.equal(undeclared.status, 403);
    assert.equal((await json<Json>(undeclared)).code, "channel_not_declared");
    const other = await post(jr({ idem: "sch_x_4" }), 8);
    assert.equal(other.status, 403);
    assert.equal((await json<Json>(other)).code, "tenant_mismatch");
    assert.equal(calls, 0);
  });

  // [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — job_due mở: thân job_result gửi với kind job_due (không instruction, status done) ⇒ 400 invalid_param; fixture riêng ở describe job_due
  it("kind job_due with a job_result body ⇒ 400 invalid_param (four fields), expect.job_due points to the job-due fixture; unknown kind ⇒ 400 invalid_param; kind message on the scheduler channel still never runs a turn", async () => {
    assert.equal(jobFx().expect.job_due.see_fixture, "channel-inbound.job-due");
    const due = await post(jr({ kind: "job_due", idem: "sch_due_1" }));
    assert.equal(due.status, 400);
    const f = await json<Json>(due);
    assert.equal(f.code, "invalid_param");
    assert.ok(four(f));
    assert.equal(dueRuns.length, 0);
    const odd = await post(jr({ kind: "telepathy" }));
    assert.equal(odd.status, 400);
    assert.equal((await json<Json>(odd)).code, "invalid_param");
    const asMessage = messenger({ kind: "message", contact: { ...messenger().contact, platform: "scheduler" }, channel: { platform: "scheduler", channel_ref: "1234567890" } });
    assert.equal((await post(asMessage)).status, 400);
    assert.equal(calls, 0);
  });

  // [2026-10-05 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.4 — giao thật: người giao không còn là chủ/nhân sự ⇒ 409 principal_unknown, khoá idem được nhả
  it("real delivery, assigner not owner/staff of any number ⇒ 409 principal_unknown (four fields) and the idem claim is released (a resend is NOT a duplicate)", async () => {
    deliverImpl = null;
    const r1 = await post(jr({ idem: "sch_1_unknown_assigner" }));
    assert.equal(r1.status, 409);
    const f = await json<Json>(r1);
    assert.equal(f.code, jobFx().expect.refusal_principal_unknown.code);
    assert.ok(four(f));
    const r2 = await post(jr({ idem: "sch_1_unknown_assigner" }));
    assert.equal(r2.status, 409, "released claim ⇒ processed again, not replayed as duplicate");
    assert.equal(delivered.length, 2);
    assert.equal(calls, 0);
  });

  it("delivery skipped (bot off) ⇒ 200 accepted, delivered:false with the skip_reason; a replay never delivers twice", async () => {
    deliverImpl = async () => ({ delivered: false, skip_reason: "bot_disabled" });
    const a = await json<Json>(await post(jr({ idem: "sch_1_bot_off" })));
    assert.deepEqual(a, jobFx().expect.not_delivered_ack_example);
    const b = await json<Json>(await post(jr({ idem: "sch_1_bot_off" })));
    assert.equal(b.status, "duplicate");
    assert.equal(delivered.length, 1, "the replay is answered from the store");
  });

  // [2026-10-05 05:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B-4.1 — header client-instance của Hub (112 H-6): lệch ⇒ 403, khớp/vắng ⇒ nhận
  it("x-bizcity-client-instance (set by the Hub) ≠ channel_ref ⇒ 403 client_instance_mismatch; equal or absent ⇒ accepted", async () => {
    const send = (body: Json, ci?: string) =>
      app.request("/wp/channel/inbound", { method: "POST", headers: hdr(KEY, { "x-bizcity-client-instance": ci ?? "" }), body: JSON.stringify(body) });
    const ref = jr().channel.channel_ref as string;
    const bad = await send(jr({ idem: "sch_1_ci_bad" }), "ci_someone_else");
    assert.equal(bad.status, 403);
    const f = await json<Json>(bad);
    assert.equal(f.code, "client_instance_mismatch");
    assert.ok(four(f));
    assert.equal((await json<Json>(await send(jr({ idem: "sch_1_ci_ok" }), ref))).status, "accepted");
    assert.equal((await json<Json>(await send(jr({ idem: "sch_1_ci_none" })))).status, "accepted");
  });

  it("delivery throws (send failed) ⇒ 502 job_result_failed and the claim is released so the site can retry", async () => {
    deliverImpl = async () => {
      throw new Error("zalo down");
    };
    const r = await post(jr({ idem: "sch_1_send_fail" }));
    assert.equal(r.status, 502);
    assert.equal((await json<Json>(r)).code, "job_result_failed");
    deliverImpl = async () => ({ delivered: true });
    assert.equal((await json<Json>(await post(jr({ idem: "sch_1_send_fail" })))).status, "accepted");
  });

  it("kind message (explicit) on a care channel ⇒ the same reply as without kind", async () => {
    const res = await post(messenger({ kind: "message", trace_id: "CHTRACE0000000000000091", thread_key: "kind-msg-1" }));
    assert.equal(res.status, 200);
    const out = await json<Json>(res);
    assert.equal(out.status, "reply");
    assert.equal(calls, 1);
  });
});

// [2026-10-06 11:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-9 — channel-inbound@1.2 `job_upsert`: dòng Lịch site ⇒ ack của cell (không phải lượt chat)
describe("POST /wp/channel/inbound - kind job_upsert (S92-SC-9)", () => {
  const post = (body: Json, key = KEY, ci?: string) =>
    app.request("/wp/channel/inbound", { method: "POST", headers: hdr(key, { "x-bizcity-client-instance": ci ?? String(body?.channel?.channel_ref ?? "") }), body: JSON.stringify(body) });
  const upFx = () => fx("channel-inbound.job-upsert");
  const ju = (over: Json = {}): Json => ({ ...structuredClone(upFx().request), ...over });
  const juJob = (job: Json, over: Json = {}): Json => ju({ ...over, job: { ...structuredClone(upFx().request.job), ...job } });
  const four = (f: Json) => ["code", "message", "hint", "help_code"].every((k) => typeof f[k] === "string" && f[k].length > 0);
  const okAck = { ok: true, kind: "job_upsert", status: "accepted", job_id: "a1b2c3d4e5f6", next_run_at: "2026-10-07T01:45:00.000Z" };

  it("both fixtures carry no forbidden key; fixture ⇒ 200 with the intake's ack, parsed letter handed over, no model call", async () => {
    const { findForbiddenKey } = await import("../../agent/channel-turn.js");
    assert.equal(findForbiddenKey(upFx().request), null);
    assert.equal(findForbiddenKey(fx("channel-inbound.job-upsert.cancel").request), null);
    intakeImpl = async () => okAck;
    const res = await post(ju());
    assert.equal(res.status, 200);
    const ack = await json<Json>(res);
    assert.deepEqual(ack, okAck);
    assert.deepEqual(Object.keys(ack).sort(), Object.keys(upFx().expect.ack).sort());
    assert.equal((intaken[0] as Json).job.site_event_id, 4464);
    const c = await post(fx("channel-inbound.job-upsert.cancel").request);
    assert.equal(c.status, 200);
    assert.equal(calls, 0, "a job_upsert never runs a turn");
  });

  it("a forbidden KEY anywhere ⇒ 400 invalid_param before the intake", async () => {
    intakeImpl = async () => okAck;
    for (const b of [ju({ user_hash: "aa11".repeat(16) }), juJob({ principal: "x" }), juJob({ schedule: { kind: "once", run_at_utc: "2026-10-07T01:45:00Z", role: "owner" } })]) {
      const res = await post(b);
      assert.equal(res.status, 400);
      assert.equal((await json<Json>(res)).code, "invalid_param");
    }
    assert.equal(intaken.length, 0);
  });

  it("shape / channel / tenant / client instance refusals like job_result", async () => {
    intakeImpl = async () => okAck;
    const noName = juJob({});
    delete noName.job.name;
    assert.equal((await post(noName)).status, 400);
    const noIdem = ju();
    delete noIdem.idem;
    assert.equal((await post(noIdem)).status, 400);
    const onMessenger = ju({ channel: { platform: "messenger", channel_ref: "ci_7f3a9c2e" }, contact: { ...ju().contact, platform: "messenger" } });
    assert.equal((await post(onMessenger)).status, 400);
    assert.equal((await post(ju({ contact: { ...ju().contact, channel_ref: "ci_other" } }))).status, 400);
    const other = await post(ju(), 8);
    assert.equal(other.status, 403);
    assert.equal((await json<Json>(other)).code, "tenant_mismatch");
    const bad = await post(ju(), KEY, "ci_someone_else");
    assert.equal(bad.status, 403);
    const f = await json<Json>(bad);
    assert.equal(f.code, "client_instance_mismatch");
    assert.ok(four(f));
    assert.equal(intaken.length, 0);
  });

  it("real intake: the tenant's numbers have no owner agent ⇒ 409 owner_agent_not_found (four fields); intake throws ⇒ 502 job_upsert_failed", async () => {
    const r = await post(juJob({ site_event_id: 7001 }, { idem: "schj_1_7001_1" }));
    assert.equal(r.status, upFx().expect.refusal_owner_agent_not_found.status);
    const f = await json<Json>(r);
    assert.equal(f.code, upFx().expect.refusal_owner_agent_not_found.code);
    assert.ok(four(f));
    intakeImpl = async () => {
      throw new Error("db down");
    };
    const e = await post(juJob({ site_event_id: 7002 }, { idem: "schj_1_7002_1" }));
    assert.equal(e.status, 502);
    assert.equal((await json<Json>(e)).code, "job_upsert_failed");
    assert.equal(calls, 0);
  });

  it("real intake: cancel of an unknown event ⇒ 200 accepted, job_id null", async () => {
    const res = await post(fx("channel-inbound.job-upsert.cancel").request);
    assert.equal(res.status, 200);
    assert.deepEqual(await json<Json>(res), { ok: true, kind: "job_upsert", status: "accepted", job_id: null });
  });
});

// [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — kind job_due: hàng rào như job_result, idem ⇒ duplicate, ack theo fixture expect, lượt chạy đúng một lần
describe("POST /wp/channel/inbound - kind job_due (S92-LLM-6)", () => {
  const post = (body: unknown, key = KEY, ci?: string) =>
    app.request("/wp/channel/inbound", { method: "POST", headers: hdr(key, { "x-bizcity-client-instance": ci ?? String((body as Json)?.channel?.channel_ref ?? "") }), body: JSON.stringify(body) });
  const dueFx = () => fx("channel-inbound.job-due");
  const jd = (over: Json = {}): Json => ({ ...structuredClone(dueFx().request), ...over });
  const jdJob = (job: Json, over: Json = {}): Json => jd({ ...over, job: { ...structuredClone(dueFx().request.job), ...job } });
  const four = (f: Json) => ["code", "message", "hint", "help_code"].every((k) => typeof f[k] === "string" && f[k].length > 0);

  it("fixture ⇒ 200 ack exactly like expect.ack; the parsed letter (with instruction + publish_scenario) reaches the turn once; replay ⇒ expect.replay_ack, no second turn", async () => {
    const res = await post(jd());
    assert.equal(res.status, 200);
    assert.deepEqual(await json<Json>(res), dueFx().expect.ack);
    assert.equal(dueRuns.length, 1);
    const l = dueRuns[0] as Json;
    assert.equal(l.job.instruction, dueFx().request.job.instruction);
    assert.equal(l.job.publish_scenario, "fb_post");
    const again = await post(jd({ trace_id: "SCHTRACE000000000000098" }));
    assert.equal(again.status, 200);
    assert.deepEqual(await json<Json>(again), dueFx().expect.replay_ack);
    assert.equal(dueRuns.length, 1, "a replay never runs a second turn");
    const other = await post(jdJob({ instruction: "Việc khác hẳn" }));
    assert.equal(other.status, 409);
    assert.equal((await json<Json>(other)).code, "idempotency_conflict");
    assert.equal(calls, 0);
  });

  it("not delivered ⇒ accepted, delivered:false with the skip_reason (shape of expect.not_delivered_ack_example); replay keeps it", async () => {
    dueImpl = async () => ({ delivered: false, skip_reason: "no_thread" });
    const res = await post(jd({ idem: "due_1_run_nothread" }));
    assert.deepEqual(await json<Json>(res), dueFx().expect.not_delivered_ack_example);
    dueImpl = async () => ({ delivered: false, skip_reason: "due_cap_reached" });
    const capped = await json<Json>(await post(jd({ idem: "due_1_run_cap" })));
    assert.equal(capped.skip_reason, "due_cap_reached");
    assert.ok((dueFx().expect.skip_reasons as string[]).includes(capped.skip_reason));
    const replay = await json<Json>(await post(jd({ idem: "due_1_run_cap" })));
    assert.deepEqual(replay, { ...capped, status: "duplicate" });
  });

  it("missing required job keys / status not due / bad publish_scenario ⇒ 400 invalid_param; publish_scenario and workflow_id optional", async () => {
    for (const k of dueFx().required_in_job_when_due as string[]) {
      const b = jd({ idem: `due_missing_${k}` });
      delete b.job[k];
      const res = await post(b);
      assert.equal(res.status, 400, k);
      assert.equal((await json<Json>(res)).code, "invalid_param", k);
    }
    assert.equal((await post(jdJob({ status: "done" }, { idem: "due_status_done" }))).status, 400);
    assert.equal((await post(jdJob({ publish_scenario: "Đăng FB!" }, { idem: "due_bad_slug" }))).status, 400);
    const bare = jd({ idem: "due_bare" });
    delete bare.job.publish_scenario;
    delete bare.job.workflow_id;
    assert.equal((await json<Json>(await post(bare))).status, "accepted");
    assert.equal(dueRuns.length, 1);
  });

  it("forbidden keys anywhere ⇒ 400 invalid_param naming the key; no turn", async () => {
    for (const k of dueFx().forbidden_in_request as string[]) {
      for (const b of [jd({ [k]: "x" }), jdJob({ [k]: "x" }), jd({ contact: { ...jd().contact, [k]: "x" } })]) {
        const res = await post(b);
        assert.equal(res.status, 400, k);
        const f = await json<Json>(res);
        assert.equal(f.code, "invalid_param", k);
        assert.match(f.message, new RegExp(k));
      }
    }
    assert.equal(dueRuns.length, 0);
  });

  it("off the scheduler channel / contact ≠ channel ⇒ 400; undeclared ⇒ 403; other tenant ⇒ 403 tenant_mismatch; client instance ≠ channel_ref ⇒ 403", async () => {
    const r1 = await post(jd({ idem: "due_x_1", channel: { platform: "messenger", channel_ref: "ci_7f3a9c2e" }, contact: { ...jd().contact, platform: "messenger" } }));
    assert.equal(r1.status, 400);
    assert.equal((await post(jd({ idem: "due_x_2", contact: { ...jd().contact, channel_ref: "ci_other" } }))).status, 400);
    const r3 = await post(jd({ idem: "due_x_3", channel: { platform: "telegram", channel_ref: "ci_7f3a9c2e" } }));
    assert.equal(r3.status, 403);
    assert.equal((await json<Json>(r3)).code, "channel_not_declared");
    const r4 = await post(jd({ idem: "due_x_4" }), 8);
    assert.equal((await json<Json>(r4)).code, "tenant_mismatch");
    const r5 = await post(jd({ idem: "due_x_5" }), KEY, "ci_someone_else");
    assert.equal(r5.status, 403);
    const f5 = await json<Json>(r5);
    assert.equal(f5.code, "client_instance_mismatch");
    assert.ok(four(f5));
    assert.equal(dueRuns.length, 0);
  });

  it("real run: recipient not owner/staff of any number ⇒ 409 principal_unknown and the claim is released (resend is not a duplicate); no model call", async () => {
    dueImpl = null;
    const r1 = await post(jd({ idem: "due_real_unknown" }));
    assert.equal(r1.status, 409);
    const f = await json<Json>(r1);
    assert.equal(f.code, "principal_unknown");
    assert.ok(four(f));
    const r2 = await post(jd({ idem: "due_real_unknown" }));
    assert.equal(r2.status, 409, "claim released ⇒ re-evaluated, not a duplicate");
    assert.equal(calls, 0);
  });

  it("the turn function throws ⇒ 502 job_due_failed and the claim is released", async () => {
    dueImpl = async () => {
      throw new Error("db down");
    };
    const r = await post(jd({ idem: "due_throw_1" }));
    assert.equal(r.status, 502);
    assert.equal((await json<Json>(r)).code, "job_due_failed");
    dueImpl = async () => ({ delivered: true, turn_ok: true });
    assert.equal((await json<Json>(await post(jd({ idem: "due_throw_1" })))).status, "accepted");
  });
});

// [2026-10-09 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W7 — channel-inbound@1.3 `job_get`: site reads the cell's truth for one row it handed over
describe("POST /wp/channel/inbound - kind job_get (S95-W7)", () => {
  const post = (body: Json, key = KEY, ci?: string) =>
    app.request("/wp/channel/inbound", { method: "POST", headers: hdr(key, { "x-bizcity-client-instance": ci ?? String(body?.channel?.channel_ref ?? "") }), body: JSON.stringify(body) });
  const getFx = () => fx("channel-inbound.job-get");
  const jg = (over: Json = {}): Json => ({ ...structuredClone(getFx().request), ...over });

  it("found: the cell's job for that row (schedule label, next run, workflow); unknown row ⇒ found:false; never a turn", async () => {
    const { findForbiddenKey } = await import("../../agent/channel-turn.js");
    assert.equal(findForbiddenKey(getFx().request), null);
    const accounts = await import("../../config/account-store.js");
    const store = await import("../../scheduler/scheduled-job-store.js");
    const wf = await import("../../scheduler/site-workflow-job.js");
    await accounts.createAccount({ id: "acc_jobget_7", label: "x", tenantId: KEY });
    const job = await store.createJob({ accountId: "acc_jobget_7", threadId: "uid-owner", threadType: 0, name: "Bao cao", kind: "agent", payload: "x", schedule: { kind: "cron", expr: "0 8 * * *", timeZone: "Asia/Ho_Chi_Minh" }, timezone: "Asia/Ho_Chi_Minh", createdBy: "uid-owner", origin: "site", siteEventId: 5120, siteRev: 3 });
    await wf.bizcitySetSiteJobWorkflow(job.id, 88, "web_post");
    const before = calls;
    const res = await post(jg());
    assert.equal(res.status, 200);
    const body = await json<Json>(res);
    assert.equal(body.found, true);
    assert.deepEqual(Object.keys(body.job).sort(), Object.keys(getFx().expect.found.job).sort());
    assert.deepEqual([body.job.job_id, body.job.schedule, body.job.enabled, body.job.rev, body.job.workflow_id, body.job.publish_scenario], [job.id, "cron 0 8 * * *", true, 3, 88, "web_post"]);
    assert.ok(body.job.next_run_at);
    const none = await json<Json>(await post(jg({ job: { site_event_id: 999999 } })));
    assert.deepEqual(none, getFx().expect.not_found);
    assert.equal(calls, before, "a job_get never runs a turn");
  });

  it("fences: other tenant 403, other site 403, wrong channel 400, missing site_event_id 400", async () => {
    const other = await post(jg(), 8);
    assert.equal(other.status, 403);
    assert.equal((await json<Json>(other)).code, "tenant_mismatch");
    const ci = await post(jg(), KEY, "ci_someone_else");
    assert.equal(ci.status, 403);
    assert.equal((await json<Json>(ci)).code, "client_instance_mismatch");
    assert.equal((await post(jg({ contact: { ...jg().contact, channel_ref: "ci_other" } }))).status, 400);
    assert.equal((await post(jg({ job: {} }))).status, 400);
  });
});

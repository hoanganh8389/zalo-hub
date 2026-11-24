/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-06 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-LLM-6 — job_due: người nhận · trần ngày · một lượt chủ qua runAgentTurn · luật tool (job không đẻ job, một lần publish_scenario)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { API } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ChannelJobDueInbound } from "../agent/channel-turn.js";
import type { AccountConfig } from "../config/account-store.js";
import type { SiteToolDescriptor } from "../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import type { ReplyResult } from "../zalo/send-reply-in-parts.js";
import type { JobDueDeps } from "./job-due-turn.js";

const OWNER = "aa11".repeat(16);
const STAFF = "bb22".repeat(16);
const NOBODY = "cc33".repeat(16);

let dataDir: string;
let mod: typeof import("./job-due-turn.js");
let policy: typeof import("../agent/tools/job-due-tool-policy.js");
let registry: typeof import("../agent/tools/tool-registry.js");
let siteDefs: typeof import("../agent/tools/site-tool-definitions.js");
let channelTurn: typeof import("../agent/channel-turn.js");
let turnMeta: typeof import("../brain-core/trace/turn-meta.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  mod = await import("./job-due-turn.js");
  policy = await import("../agent/tools/job-due-tool-policy.js");
  registry = await import("../agent/tools/tool-registry.js");
  siteDefs = await import("../agent/tools/site-tool-definitions.js");
  channelTurn = await import("../agent/channel-turn.js");
  turnMeta = await import("../brain-core/trace/turn-meta.js");
  database = await import("../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

function acc(id: string, over: Partial<AccountConfig> = {}): AccountConfig {
  return {
    id,
    tenantId: 0,
    agentId: "default",
    disabledTools: [],
    ownerUserId: "uid-owner",
    ownerAgent: {
      enabled: true,
      principal: { userHash: OWNER, modes: ["automation"], uidVerifiedAt: null },
      capture: { files: true, remember: true },
      ownerKnowledgeRef: "",
      staff: [{ uid: "uid-staff", userHash: STAFF, modes: ["notebook"], capture: { files: false, remember: false }, uidVerifiedAt: null }],
    },
    ...over,
  } as unknown as AccountConfig;
}

const HOME = { id: "web-7", tenantId: 7, ownerUserId: "", ownerAgent: null } as unknown as AccountConfig;

const fixture = () =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), "contracts", "fixtures", "cid", "channel-inbound.job-due.json"), "utf8")) as { request: unknown; expect: Record<string, unknown> };

function letter(job: Record<string, unknown> = {}, platformUid = OWNER): ChannelJobDueInbound {
  const req = structuredClone(fixture().request) as Record<string, any>;
  req.contact.platform_uid = platformUid;
  req.job = { ...req.job, ...job };
  for (const [k, v] of Object.entries(req.job)) if (v === undefined) delete req.job[k];
  return channelTurn.channelJobDueInboundSchema.parse(req);
}

const rr = (deliveredText: string, sentParts: number): ReplyResult => ({ deliveredText, sentParts, sentMsgIds: [], parts: [] }) as unknown as ReplyResult;

type Calls = { sent: Array<{ threadId: string; text: string }>; turns: number; dueRefunds: number; slotRefunds: number; dueReserved: number };

function deps(over: Partial<JobDueDeps> = {}, accounts: AccountConfig[] = [acc("0901")]): { d: JobDueDeps; calls: Calls } {
  const calls: Calls = { sent: [], turns: 0, dueRefunds: 0, slotRefunds: 0, dueReserved: 0 };
  const d: JobDueDeps = {
    now: new Date("2026-10-06T03:00:00Z"),
    timeZone: "Asia/Ho_Chi_Minh",
    listAccountsOfTenant: async () => accounts,
    getApi: () => ({}) as API,
    checkReady: async () => ({ ok: true }),
    dueCapOf: () => 50,
    reserveDue: async () => {
      calls.dueReserved++;
      return true;
    },
    refundDue: async () => {
      calls.dueRefunds++;
    },
    reserveSlot: async () => ({ ok: true }),
    refundSlot: async () => {
      calls.slotRefunds++;
    },
    recordSend: async () => {},
    send: async (t, text) => {
      calls.sent.push({ threadId: t.threadId, text });
      return rr(text, 1);
    },
    runTurn: async () => {
      calls.turns++;
      return { ok: true, text: "Bài viết: Mẹo bảo quản sofa da 🛋️ … Đã đăng lên Facebook." };
    },
    ...over,
  };
  return { d, calls };
}

describe("job_due letter (fixture)", () => {
  it("the fixture parses; required_in_job_when_due enforced; status must be due; publish_scenario optional; no forbidden key", () => {
    const f = fixture() as Record<string, any>;
    assert.equal(channelTurn.findForbiddenKey(f.request), null);
    assert.equal(channelTurn.channelJobDueInboundSchema.safeParse(f.request).success, true);
    for (const k of f.required_in_job_when_due as string[]) {
      const b = structuredClone(f.request);
      delete b.job[k];
      assert.equal(channelTurn.channelJobDueInboundSchema.safeParse(b).success, false, k);
    }
    for (const k of f.optional_in_job_when_due as string[]) {
      const b = structuredClone(f.request);
      delete b.job[k];
      assert.equal(channelTurn.channelJobDueInboundSchema.safeParse(b).success, true, k);
    }
    const done = structuredClone(f.request);
    done.job.status = "done";
    assert.equal(channelTurn.channelJobDueInboundSchema.safeParse(done).success, false);
    assert.deepEqual(f.expect.skip_reasons.includes("due_cap_reached"), true);
  });
});

describe("bizcityReceiveJobDue - recipient, caps, delivery", () => {
  it("owner ⇒ one turn, the answer goes into the owner's existing 1-1 thread, delivered", async () => {
    const { d, calls } = deps();
    const r = await mod.bizcityReceiveJobDue(letter(), HOME, d);
    assert.deepEqual(r, { delivered: true, turn_ok: true });
    assert.equal(calls.turns, 1);
    assert.equal(calls.sent.length, 1);
    assert.equal(calls.sent[0]!.threadId, "uid-owner");
    assert.match(calls.sent[0]!.text, /sofa da/);
  });

  // [2026-10-16 06:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S112-B11 — job_done: một hàng khi lượt đạt VÀ kết quả đã giao
  it("S112-B11 delivered + turn ok ⇒ exactly one job_done for this run_id; failed turn or failed send ⇒ none", async () => {
    const done: string[] = [];
    const rec = (async (i: { runId: string }) => {
      done.push(i.runId);
      return "written";
    }) as never;
    const ok = deps({ recordJobDone: rec });
    await mod.bizcityReceiveJobDue(letter(), HOME, ok.d);
    assert.deepEqual(done, [letter().job.run_id]);

    const bad = deps({ recordJobDone: rec, runTurn: async () => ({ ok: false, reason: "AI đang trục trặc" }) });
    await mod.bizcityReceiveJobDue(letter(), HOME, bad.d);
    assert.equal(done.length, 1, "a failed turn is not a done job");

    const nosend = deps({ recordJobDone: rec, send: async () => ({ deliveredText: "", sentParts: 0 }) as unknown as ReplyResult });
    await mod.bizcityReceiveJobDue(letter(), HOME, nosend.d);
    assert.equal(done.length, 1, "nothing delivered is not a done job");
  });

  it("staff hash ⇒ the staff's thread; web-home-only owner ⇒ no_zalo_chat (no turn); unknown hash ⇒ 409 principal_unknown (no turn)", async () => {
    const a = deps();
    await mod.bizcityReceiveJobDue(letter({}, STAFF), HOME, a.d);
    assert.equal(a.calls.sent[0]!.threadId, "uid-staff");
    const home = { ...HOME, ownerAgent: { enabled: true, principal: { userHash: NOBODY, modes: [] }, staff: [] } } as unknown as AccountConfig;
    const b = deps();
    assert.deepEqual(await mod.bizcityReceiveJobDue(letter({}, NOBODY), home, b.d), { delivered: false, skip_reason: "no_zalo_chat" });
    assert.equal(b.calls.turns + b.calls.dueReserved, 0);
    const c = deps();
    await assert.rejects(mod.bizcityReceiveJobDue(letter({}, NOBODY), HOME, c.d), (e: Error & { code?: string; status?: number }) => e.code === "principal_unknown" && e.status === 409);
    assert.equal(c.calls.turns, 0);
  });

  it("thread not ready ⇒ skip code (bot_disabled / no_thread), no turn, no cap used", async () => {
    for (const [reason, code] of [
      ["Bot đang tắt cho cuộc trò chuyện này.", "bot_disabled"],
      ["Thread chưa từng ghi nhận tin nào.", "no_thread"],
    ] as const) {
      const { d, calls } = deps({ checkReady: async () => ({ ok: false, reason }) });
      assert.deepEqual(await mod.bizcityReceiveJobDue(letter(), HOME, d), { delivered: false, skip_reason: code });
      assert.equal(calls.turns + calls.dueReserved, 0);
    }
  });

  it("tenant daily cap ⇒ due_cap_reached before any token; the cap is read for the web home", async () => {
    let capFor = "";
    const { d, calls } = deps({ reserveDue: async () => false, dueCapOf: (h) => ((capFor = h), 2) });
    assert.deepEqual(await mod.bizcityReceiveJobDue(letter(), HOME, d), { delivered: false, skip_reason: "due_cap_reached" });
    assert.equal(capFor, "web-7");
    assert.equal(calls.turns, 0);
    assert.equal(calls.sent.length, 0);
  });

  it("thread proactive cap ⇒ cap_reached, the job_due slot is given back, no turn", async () => {
    const { d, calls } = deps({ reserveSlot: async () => ({ ok: false, reason: "cap", notifyCapHitOnce: false }) as never });
    assert.deepEqual(await mod.bizcityReceiveJobDue(letter(), HOME, d), { delivered: false, skip_reason: "cap_reached" });
    assert.equal(calls.dueRefunds, 1);
    assert.equal(calls.turns, 0);
  });

  it("turn fails ⇒ a short Vietnamese failure note is delivered (accepted, delivered true, turn_ok false)", async () => {
    const { d, calls } = deps({ runTurn: async () => ({ ok: false, reason: "AI đang trục trặc, chưa chạy xong" }) });
    assert.deepEqual(await mod.bizcityReceiveJobDue(letter(), HOME, d), { delivered: true, turn_ok: false });
    assert.match(calls.sent[0]!.text, /^Việc theo lịch chưa làm được: AI đang trục trặc/);
    const thrown = deps({ runTurn: async () => Promise.reject(new Error("boom")) });
    assert.deepEqual(await mod.bizcityReceiveJobDue(letter(), HOME, thrown.d), { delivered: true, turn_ok: false });
  });

  it("send fails after the turn ran ⇒ never throws (no second run on resend): delivered false send_failed, slot refunded, job_due slot kept", async () => {
    const { d, calls } = deps({ send: async () => rr("", 0) });
    assert.deepEqual(await mod.bizcityReceiveJobDue(letter(), HOME, d), { delivered: false, skip_reason: "send_failed", turn_ok: true });
    assert.equal(calls.slotRefunds, 1);
    assert.equal(calls.dueRefunds, 0);
  });

  it("user text: marked as a scheduled job, carries the instruction, names publish_scenario only when present", () => {
    const withPub = mod.bizcityJobDueUserText(letter().job);
    assert.ok(withPub.startsWith("[Việc theo lịch] Viết một bài Facebook"));
    assert.match(withPub, /automation_run_scenario ĐÚNG MỘT LẦN với scenario "fb_post"/);
    const noPub = mod.bizcityJobDueUserText(letter({ publish_scenario: undefined }).job);
    assert.doesNotMatch(noPub, /automation_run_scenario/);
  });
});

describe("bizcityRunJobDueOwnerTurn - the ONE runAgentTurn path", () => {
  it("owner turn: axis owner + jobDue, empty adapter history, not isolated, purpose scheduled, labelled input; run_id/event_id in agent_turns.meta.job", async () => {
    const seen: any[] = [];
    const run = (async (p: any) => {
      seen.push(p);
      return { text: "Xong: bài đã viết và đăng.", usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, steps: 1, model: "m" }, replyKind: "agent" };
    }) as never;
    const { d, calls } = deps({ runTurn: undefined, run });
    const r = await mod.bizcityReceiveJobDue(letter(), HOME, d);
    assert.deepEqual(r, { delivered: true, turn_ok: true });
    assert.equal(seen.length, 1);
    const p = seen[0];
    assert.equal(p.axis.role, "owner");
    assert.deepEqual(p.axis.modes, ["automation"]);
    assert.equal(p.axis.userHash, OWNER);
    assert.deepEqual(p.axis.jobDue, { publishScenario: "fb_post", scenarioRuns: 0, runId: "run_8b2c10", eventId: 9200, workflowId: 52 }); // [2026-10-10 12:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W13 — + workflowId
    assert.deepEqual(p.history, []);
    assert.equal(p.isolated, undefined);
    assert.equal(p.purpose, "scheduled");
    assert.equal(p.batch[0].threadId, "uid-owner");
    assert.ok(p.batch[0].text.startsWith("[Việc theo lịch] "));
    assert.equal(calls.sent[0]!.text, "Xong: bài đã viết và đăng.");
    const meta = await turnMeta.getTurnMeta(p.turnId);
    assert.deepEqual(meta?.job, { kind: "job_due", run_id: "run_8b2c10", event_id: 9200, workflow_id: 52, publish_scenario: "fb_post", scenario_runs: 0 });
    assert.equal(meta?.role, "owner");
  });

  it("staff axis carries the staff's own modes; runAgentTurn throwing ⇒ outcome not ok (never throws)", async () => {
    const ax = mod.bizcityJobDueAxisOf(letter({}, STAFF), { account: acc("0901"), uid: "uid-staff", role: "staff" }, "t1");
    assert.equal(ax?.role, "staff");
    assert.deepEqual(ax?.modes, ["notebook"]);
    const out = await mod.bizcityRunJobDueOwnerTurn({ letter: letter(), who: { account: acc("0901"), uid: "uid-owner", role: "owner" }, api: {} as API }, { run: (async () => Promise.reject(new Error("provider down"))) as never });
    assert.equal(out.ok, false);
  });
});

describe("job_due tool rules (enforced in code)", () => {
  const scope = () => ({ agent: { disabledTools: [] } as never, account: { disabledTools: [] } });
  const owner = { role: "owner" as const, modes: ["automation" as const, "notebook" as const], capture: { files: false, remember: true } };
  const site = (name: string, readOnly: boolean): SiteToolDescriptor => ({
    name,
    title: name,
    description: name,
    inputSchema: { type: "object", properties: { scenario: { type: "string" } } },
    readOnly,
    destructive: false,
    bizcity: { mode: "automation", scopes: [], confirm: readOnly ? "never" : "always", llmAlias: "", fallbackPack: null, deprecatedAliasOf: null },
  });

  it("native: schedule_task (and add_reaction) vanish only on a job_due turn; web_search / create_image stay", () => {
    const keys = (jobDue?: { publishScenario: string | null; scenarioRuns: number; runId: string; eventId: number }) =>
      registry.listAvailableTools(scope(), { axis: { ...owner, ...(jobDue ? { jobDue } : {}) } }).map((t) => t.key);
    const normal = keys();
    const due = keys({ publishScenario: null, scenarioRuns: 0, runId: "r", eventId: 1 });
    assert.ok(normal.includes("schedule_task"));
    assert.ok(!due.includes("schedule_task"));
    assert.ok(!due.includes("add_reaction"));
    for (const k of ["web_search", "web_fetch", "get_datetime"]) assert.equal(due.includes(k), normal.includes(k), k);
  });

  it("site: run_scenario only with publish_scenario; booking/automation writes and scheduling names never; read tools stay", () => {
    const withPub = { publishScenario: "fb_post" };
    const none = { publishScenario: null };
    assert.equal(policy.bizcityJobDueSiteToolAllowed("automation.run_scenario", false, withPub), true);
    assert.equal(policy.bizcityJobDueSiteToolAllowed("automation.run_scenario", false, none), false);
    assert.equal(policy.bizcityJobDueSiteToolAllowed("automation.list_scenarios", true, none), true);
    assert.equal(policy.bizcityJobDueSiteToolAllowed("booking.create", false, withPub), false);
    assert.equal(policy.bizcityJobDueSiteToolAllowed("crm.create_reminder", false, withPub), false);
    assert.equal(policy.bizcityJobDueSiteToolAllowed("knowledge.search", true, withPub), true);
    assert.equal(policy.bizcityJobDueSiteToolAllowed("crm.note_add", false, withPub), true);
    const def = siteDefs.siteToolDefinition(site("automation.run_scenario", false), new Set())!;
    const ax = (jobDue?: object) => ({ axis: { ...owner, ...(jobDue ? { jobDue } : {}) } as never, guruNotebooks: false, tenantId: 0, catalog: false });
    assert.equal(def.turnAvailable!(ax()), true);
    assert.equal(def.turnAvailable!(ax({ publishScenario: "fb_post", scenarioRuns: 0 })), true);
    assert.equal(def.turnAvailable!(ax({ publishScenario: null, scenarioRuns: 0 })), false);
  });

  it("run_scenario: only the publish_scenario slug, at most once, preview then confirm in the same turn (no question)", async () => {
    const calls: Array<{ name: string; args: Record<string, unknown>; seq: number }> = [];
    const ok = (data: object): HubMcpResult => ({ ok: true, result: { structuredContent: data, content: [{ type: "text", text: "x" }] } });
    const call = async (_s: unknown, name: string, args: Record<string, unknown>, seq: number) => {
      calls.push({ name, args, seq });
      return args.confirm_token ? ok({ status: "queued", run_id: "r9" }) : ok({ status: "needs_confirmation", confirm_token: "tok-1" });
    };
    const scopeOf = { keyId: 7, accountId: "0901", principalHash: OWNER, turnId: "t" };
    const jd = { publishScenario: "fb_post", scenarioRuns: 0, runId: "r", eventId: 1 };
    const wrong = await policy.bizcityRunJobDueScenario(jd, scopeOf, { scenario: "web_post" }, 1, { call });
    assert.equal(wrong.ok, false);
    const other = await policy.bizcityRunJobDueScenario(jd, scopeOf, { scenario: "8:fb_post" }, 1, { call });
    assert.equal(other.ok, false);
    assert.equal(calls.length, 0);
    const first = await policy.bizcityRunJobDueScenario(jd, scopeOf, { scenario: "7:fb_post", confirm_token: "made-up", text: "Bài" }, 1, { call });
    assert.equal(first.ok, true);
    assert.deepEqual(calls.map((c) => [c.args.confirm_token ?? null, c.args.scenario, c.seq]), [[null, "fb_post", 1], ["tok-1", "fb_post", 2]]);
    assert.equal(calls[0]!.args.text, "Bài");
    assert.equal(jd.scenarioRuns, 1);
    const again = await policy.bizcityRunJobDueScenario(jd, scopeOf, { scenario: "fb_post" }, 3, { call });
    assert.equal(again.ok, false);
    assert.equal(calls.length, 2);
    const noPub = await policy.bizcityRunJobDueScenario({ ...jd, publishScenario: null, scenarioRuns: 0 }, scopeOf, { scenario: "fb_post" }, 1, { call });
    assert.equal(noPub.ok, false);
  });

  // [2026-10-10 12:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W13 — D95-22: run_scenario của lượt theo lịch mang khối `job` do cell dựng
  it("run_scenario carries the cell-built job link; the model's own `job` is dropped", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const call = async (_s: unknown, _n: string, args: Record<string, unknown>) => {
      seen.push(args);
      return { ok: true, result: { structuredContent: { status: "queued", run_id: "r9" }, content: [{ type: "text", text: "x" }] } } as HubMcpResult;
    };
    const scopeOf = { keyId: 7, accountId: "0901", principalHash: OWNER, turnId: "t" };
    const site = { publishScenario: "fb_post", scenarioRuns: 0, runId: "cj.job-1.4", eventId: 812, workflowId: 33 };
    await policy.bizcityRunJobDueScenario(site, scopeOf, { scenario: "fb_post", job: { site_event_id: 1, run_id: "fake" } }, 1, { call });
    assert.deepEqual(seen[0]!.job, { run_id: "cj.job-1.4", workflow_id: 33, site_event_id: 812 });
    // lịch đặt qua chat (không có workflow của site) ⇒ chỉ mã lần chạy, không có dòng neo giả
    assert.deepEqual(policy.bizcityJobDueLink({ runId: "cj.job-2.1", eventId: 1 }), { run_id: "cj.job-2.1" });
  });
});

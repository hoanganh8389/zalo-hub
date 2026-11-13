// @axis twin-agent-axis@1 seam router
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { taaDir } from "../../contracts/checksum.js";
import type { AccountConfig } from "../config/account-store.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import { thanhKetQuaStream, type KetQuaGenerate } from "./streaming-model-test-helper.js";
import { availableGroups, buildRoutePrompt, classifyTurn, compareRoute, parseRoute, routeDeniedTools, routeWantsNotebook, type RouteGroup } from "./turn-router.js";

/**
 * PHASE-0.89 S89-R1…R3 (turn-route@1): the router only NARROWS and only when confident; any failure is "no route". Shadow records
 * and changes nothing; `on` skips the notebook retrieval and the heavy tools for a pure-chat turn.
 */

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;
const ALL: RouteGroup[] = ["chat", "notebook", "sales", "orders", "customers", "stock", "web", "media", "action"];

describe("turn router · pure parts", () => {
  it("parseRoute: JSON inside prose; unknown group / bad shape ⇒ null; a group the principal may not use is dropped (narrow only)", () => {
    const ok = parseRoute('Đây: {"needs":["notebook","web"],"action":false,"confidence":0.9,"reason_code":"hoi_so"} xong', ALL);
    assert.deepEqual(ok?.needs, ["notebook", "web"]);
    assert.equal(ok?.contract, "turn-route@1");
    assert.equal(parseRoute("không có json", ALL), null);
    assert.equal(parseRoute('{"needs":["hack"],"confidence":0.9}', ALL), null);
    assert.equal(parseRoute('{"needs":["web"],"confidence":2}', ALL), null);
    // a customer cannot use sales: the router cannot give it back
    assert.deepEqual(parseRoute('{"needs":["sales","web"],"confidence":0.9}', ["chat", "web"])?.needs, ["web"]);
    assert.equal(parseRoute('{"needs":["sales"],"confidence":0.9}', ["chat", "web"]), null, "nothing left ⇒ no route");
  });

  it("classifyTurn: trivial text ⇒ chat without a model call; vertical ⇒ router stays out; low confidence / garbage / timeout / error ⇒ null", async () => {
    let calls = 0;
    const gen = (out: string) => async () => { calls++; return out; };
    const base = { recent: [], available: ALL };
    const t = await classifyTurn({ ...base, text: "cảm ơn!" }, { generate: gen("x") });
    assert.deepEqual([t.route?.needs, t.skipped, calls], [["chat"], "trivial", 0]);
    assert.equal((await classifyTurn({ ...base, text: "luật lao động", vertical: "law" }, { generate: gen("x") })).skipped, "vertical");
    assert.equal(calls, 0);
    assert.equal((await classifyTurn({ ...base, text: "doanh số?" }, { generate: gen('{"needs":["sales"],"confidence":0.4}') })).skipped, "low_confidence");
    assert.equal((await classifyTurn({ ...base, text: "doanh số?" }, { generate: gen("???") })).route, null);
    const slow = await classifyTurn({ ...base, text: "doanh số?" }, { timeoutMs: 20, generate: (_p, signal) => new Promise((_r, rej) => signal.addEventListener("abort", () => rej(new Error("abort")))) });
    assert.deepEqual([slow.route, slow.skipped], [null, "timeout"]);
    const boom = await classifyTurn({ ...base, text: "doanh số?" }, { generate: async () => { throw new Error("provider down"); } });
    assert.deepEqual([boom.route, boom.skipped], [null, "error"]);
    const good = await classifyTurn({ ...base, text: "doanh số tuần này?" }, { generate: gen('{"needs":["sales"],"action":false,"confidence":0.92,"reason_code":"hoi_doanh_so"}') });
    assert.deepEqual(good.route?.needs, ["sales"]);
  });

  it("prompt carries the available groups and the last turns but never the whole history", () => {
    const recent = Array.from({ length: 10 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", text: `lượt ${i}` }));
    const p = buildRoutePrompt({ text: "tiếp đi", recent, available: ["chat", "web"] });
    assert.match(p, /Nhóm có thể chọn: chat, web\./);
    assert.match(p, /lượt 9/);
    assert.doesNotMatch(p, /lượt 3\b/, "only the last 6");
  });

  it("narrowing rules: notebook retrieval needs the notebook group; only a pure-chat, non-action route denies tools (keeps the safe ones)", () => {
    assert.equal(routeWantsNotebook(undefined), true);
    assert.equal(routeWantsNotebook({ needs: ["web"] }), false);
    assert.equal(routeWantsNotebook({ needs: ["notebook", "web"] }), true);
    assert.deepEqual(routeDeniedTools(undefined), []);
    assert.deepEqual(routeDeniedTools({ needs: ["web"], action: false }), [], "a specific need never narrows tools");
    assert.deepEqual(routeDeniedTools({ needs: ["chat"], action: true }), [], "an action turn keeps everything");
    const denied = routeDeniedTools({ needs: ["chat"], action: false });
    assert.ok(denied.includes("web_search") && denied.includes("biz_sales") && denied.includes("notebook_search"));
    assert.ok(!denied.includes("get_datetime") && !denied.includes("save_memory"));
  });

  it("compareRoute: missed = used a group the route did not ask for; unused = asked, not used", () => {
    assert.deepEqual(compareRoute({ needs: ["chat"] }, ["web_search"]), { missed: ["web"], unused: [] });
    assert.deepEqual(compareRoute({ needs: ["web", "sales"] }, ["web_search"]), { missed: [], unused: ["sales"] });
    assert.deepEqual(compareRoute({ needs: ["notebook"] }, ["notebook_search"]), { missed: [], unused: [] });
  });

  it("availableGroups: derived from the tool keys the principal really has", () => {
    assert.deepEqual(availableGroups(["web_search", "get_datetime"]), ["chat", "web", "action"]);
    assert.ok(availableGroups(["biz_sales", "notebook_search"]).includes("sales"));
    assert.ok(!availableGroups(["web_search"]).includes("sales"));
  });
});

// ---- end to end through runWebTurn ----
const HASH = "5f1c3a0b9e2d4c7a8b6e1f0d3c2b1a09f8e7d6c5b4a39281706f5e4d3c2b1a00";
const account: AccountConfig = {
  id: "100001", label: "Shop", enabled: true, agentId: "khong-co-agent-nay", allowlist: { mode: "all", userIds: [] },
  groupRequireMention: true, respondToGroups: true, groupPassiveListen: true, autoReactEnabled: false, autoReactIcon: "heart",
  typingIndicatorEnabled: false, disabledTools: [], ownerUserId: "1234567890123456789", autoKickFloodEnabled: false, tenantId: 0,
  mode: "auto", officeHours: null, pauseOnManualReply: false, aiEnabled: true, status: "connected", zaloUid: "", draining: false,
};
const USAGE = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
const answer = (text: string): KetQuaGenerate => ({ content: [{ type: "text", text }], finishReason: "stop", usage: USAGE, warnings: [] }) as never;

let dataDir: string;
let web: typeof import("./web-turn.js");

before(async () => {
  dataDir = setupTestEnv();
  web = await import("./web-turn.js");
  const oab = await import("../config/owner-agent-block.js");
  account.ownerAgent = oab.ownerAgentFromBundle(oab.ownerAgentBundleSchema.parse(fx("bundle.owner_agent").account.owner_agent)).block;
});
after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const env = (over: Json = {}) => web.webTurnEnvelopeSchema.parse({ ...structuredClone(fx("turn.twinchat").request.body), tenant: { key_id: 7 }, ...over });
const model = (offered: string[][]) => new MockLanguageModelV4({ doStream: async (o) => { offered.push((o.tools ?? []).map((t) => t.name)); return thanhKetQuaStream(answer("Chào anh.")); } });

describe("turn router · through the web adapter", () => {
  it("off (default): no router call, no route_decided", async () => {
    let calls = 0;
    const frames: Json[] = [];
    await web.runWebTurn(env(), account, (f) => frames.push(f), { routerMode: "off", resolveModel: () => model([]), routeGenerate: async () => { calls++; return "{}"; } });
    assert.equal(calls, 0);
    assert.ok(!frames.some((f) => f.event === "route_decided"));
  });

  it("shadow: route_decided recorded with shadow:true and the comparison; the tool schema is NOT narrowed", async () => {
    const offered: string[][] = [];
    const frames: Json[] = [];
    const out = await web.runWebTurn(env({ parts: [{ type: "text", text: "doanh số tháng này?" }] }), account, (f) => frames.push(f), {
      routerMode: "shadow",
      resolveModel: () => model(offered),
      routeGenerate: async () => '{"needs":["chat"],"action":false,"confidence":0.95,"reason_code":"chao_hoi"}',
    });
    assert.ok(out.ok);
    const ev = frames.find((f) => f.event === "route_decided")!;
    assert.deepEqual([ev.data.shadow, ev.data.mode, ev.data.needs], [true, "shadow", ["chat"]]);
    assert.ok(Array.isArray(ev.data.missed) && Array.isArray(ev.data.unused));
    assert.ok(offered[0]!.includes("biz_sales") && offered[0]!.includes("web_search"), "shadow changes nothing");
    assert.equal(out.axis.route, undefined);
    assert.ok(frames.map((f) => f.type).lastIndexOf("twin_event") < frames.map((f) => f.type).indexOf("final_done"));
  });

  it("on + confident chat route: heavy tools are absent, route recorded (shadow:false); a confident web route keeps all tools", async () => {
    const offered: string[][] = [];
    const frames: Json[] = [];
    const out = await web.runWebTurn(env({ parts: [{ type: "text", text: "ừ để anh nghĩ thêm" }] }), account, (f) => frames.push(f), {
      routerMode: "on",
      resolveModel: () => model(offered),
      routeGenerate: async () => '{"needs":["chat"],"action":false,"confidence":0.9,"reason_code":"tan_gau"}',
    });
    assert.ok(out.ok);
    assert.equal(out.axis.route?.needs[0], "chat");
    assert.ok(!offered[0]!.includes("biz_sales") && !offered[0]!.includes("web_search") && !offered[0]!.includes("notebook_search"), "heavy tools denied");
    assert.equal(frames.find((f) => f.event === "route_decided")!.data.shadow, false);

    const offered2: string[][] = [];
    await web.runWebTurn(env({ trace_id: "tbr_router_web_000001", parts: [{ type: "text", text: "doanh số tháng này?" }] }), account, () => {}, {
      routerMode: "on",
      resolveModel: () => model(offered2),
      routeGenerate: async () => '{"needs":["sales"],"action":false,"confidence":0.9,"reason_code":"hoi_so"}',
    });
    assert.ok(offered2[0]!.includes("biz_sales") && offered2[0]!.includes("web_search"), "a specific need never narrows the tools");
  });

  it("on + router failure or low confidence: the turn runs exactly as without a router", async () => {
    for (const gen of [async () => { throw new Error("down"); }, async () => '{"needs":["chat"],"confidence":0.3}', async () => "???"]) {
      const offered: string[][] = [];
      const frames: Json[] = [];
      const out = await web.runWebTurn(env({ trace_id: "tbr_router_fail_000001", parts: [{ type: "text", text: "doanh số?" }] }), account, (f) => frames.push(f), { routerMode: "on", resolveModel: () => model(offered), routeGenerate: gen });
      assert.ok(out.ok);
      assert.equal(out.axis.route, undefined);
      assert.ok(offered[0]!.includes("biz_sales") && offered[0]!.includes("web_search"));
      assert.ok(frames.find((f) => f.event === "route_decided")!.data.skipped);
    }
  });

  it("a vertical turn is never routed (the recipe decides)", async () => {
    let calls = 0;
    await web.runWebTurn(env({ vertical: "woo_bizops" }), account, () => {}, { routerMode: "on", resolveModel: () => model([]), routeGenerate: async () => { calls++; return "{}"; } });
    assert.equal(calls, 0);
  });
});

void HASH;

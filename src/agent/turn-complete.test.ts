// @axis twin-agent-axis@1 seam SEAM-3
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { taaDir } from "../../contracts/checksum.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * PHASE-0.87 BC-9/BC-13 wire shapes: the turn-complete body the cell builds has exactly the fixture's keys; the two new
 * events go to their own Hub routes (not `/inbound`); owner-capture goes on the wire without the internal `event` key.
 */

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;

let dataDir: string;
let tc: typeof import("./turn-complete.js");
let client: typeof import("../hub-sink/hub-client.js");

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "s", HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1", CELL_ID: "zh-test-1" });
  tc = await import("./turn-complete.js");
  client = await import("../hub-sink/hub-client.js");
});

after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("turn-complete + owner-capture wire (BC-9/BC-13)", () => {
  it("body turn-complete cùng bộ khoá với fixture, khoá idempotency taa:<key>:<surface>:<trace>", () => {
    const want = fx("turn-complete").request.body as Json;
    const ev = tc.buildTurnCompleteEvent({
      axis: {
        surface: "zalo_personal", role: "owner", modes: ["notebook"], blocks: ["base", "owner_agent"], userHash: "h", traceId: "zh-test-1-t9",
        tenantId: 7, accountId: "100001", capture: { files: true, remember: true }, anchorMsgId: "m", captured: 1, rememberCalls: 0,
        packsRead: [{ kind: "owner_knowledge", version: "v-1a2b3c4d", as_of: "2026-10-01T09:10:00Z" }],
      },
      answer: "Dạ", finishReason: "stop", model: "m", tokens: { prompt: 1, completion: 2 }, spans: { t_recv: 0 },
      trace: [{ stepNumber: 1, attempt: 1, text: "", reasoning: "", toolCalls: [], toolResults: [{ name: "notebook_search", output: "x" }], toolErrors: [], finishReason: "stop", warnings: [], inputTokens: 0, outputTokens: 0 } as never],
    });
    assert.deepEqual(Object.keys(ev).sort(), Object.keys(want).sort());
    assert.equal(ev.idempotency_key, "taa:7:zalo_personal:zh-test-1-t9");
    assert.deepEqual(ev.tools, [{ tool: "notebook_search", ok: true, ms: 0 }]);
    assert.ok(!JSON.stringify(ev).includes('"h"'), "user_hash không có trong turn-complete");
  });

  it("BC-9 web: lượt TwinChat ⇒ surface twinchat, wp_user_id của người dùng, khoá taa:<key>:twinchat:<trace>", () => {
    const ev = tc.buildTurnCompleteEvent({
      axis: {
        surface: "twinchat", role: "owner", modes: ["sales"], blocks: ["base", "owner_agent"], userHash: "h", traceId: "01JTAATWINCHAT000000000001",
        tenantId: 7, accountId: "100001", capture: { files: false, remember: false }, anchorMsgId: "m", captured: 0, rememberCalls: 0,
        packsRead: [{ kind: "sales", version: "v-5a1e5000", as_of: "2026-10-01T08:59:00Z" }],
      },
      answer: "Tháng này 40 đơn.", finishReason: "stop", model: "m", tokens: { prompt: 1, completion: 2 }, spans: { t_recv: 0 }, trace: [], wpUserId: 12,
    });
    assert.equal(ev.surface, "twinchat");
    assert.equal(ev.wp_user_id, 12);
    assert.equal(ev.idempotency_key, "taa:7:twinchat:01JTAATWINCHAT000000000001");
    assert.deepEqual(ev.packs_read.map((p) => p.kind), ["sales"]);
    assert.equal("mcp_calls" in ev, false, "PHASE-0.88: không có lời gọi MCP ⇒ không có khoá (byte cũ giữ nguyên)");
  });

  it("PHASE-0.88: lượt chủ có gọi MCP ⇒ mcp_calls {tool, ms, ok, degraded} (tên chuẩn) trong turn-complete và trace view", async () => {
    const calls = [{ tool: "sales.summary", ms: 5000, ok: false, degraded: true }];
    const ev = tc.buildTurnCompleteEvent({
      axis: {
        surface: "zalo_personal", role: "owner", modes: ["sales"], blocks: ["base", "owner_agent"], userHash: "h", traceId: "zh-test-1-t10",
        tenantId: 7, accountId: "100001", capture: { files: false, remember: false }, anchorMsgId: "m", captured: 0, rememberCalls: 0,
        packsRead: [], mcpCalls: calls,
      },
      answer: "Dạ", finishReason: "stop", model: "m", tokens: { prompt: 1, completion: 2 }, spans: {}, trace: [],
    });
    assert.deepEqual(ev.mcp_calls, calls);
    const { axisOfMeta } = await import("../brain-core/trace/turn-meta.js");
    assert.deepEqual(axisOfMeta({ axis: "twin-agent-axis@1", role: "owner", mcp_calls: calls }).mcp_calls, calls);
    assert.equal("mcp_calls" in axisOfMeta({ axis: "twin-agent-axis@1", role: "owner" }), false);
  });

  it("route riêng trên Hub; owner-capture lên dây không có khoá `event`, đúng bộ khoá fixture", () => {
    assert.equal(client.eventUrl("twin_agent_turn_complete"), "http://hub.test/wp-json/bizcity/v1/zalo-hub/turn-complete");
    assert.equal(client.eventUrl("owner_capture"), "http://hub.test/wp-json/bizcity/v1/zalo-hub/owner-capture");
    assert.match(client.eventUrl("bot_reply"), /\/zalo-personal-bridge\/inbound$/);
    const want = fx("owner-capture.file").request.body as Json;
    const wire = client.wireBody({ event: "owner_capture", ...(want as object) } as never) as Json;
    assert.deepEqual(Object.keys(wire).sort(), Object.keys(want).sort());
  });
});

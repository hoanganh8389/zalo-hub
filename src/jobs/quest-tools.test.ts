import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { TurnAxis } from "../agent/turn-axis.js";

// [2026-10-20 03:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — a step turn sees ONLY its step's tools (agent = tool group + model + caps, enforced by code)
let registry: typeof import("../agent/tools/tool-registry.js");
let tmp = "";

before(async () => {
  tmp = setupTestEnv();
  registry = await import("../agent/tools/tool-registry.js");
});
after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(tmp);
});

const scope = () => ({ agent: { disabledTools: [] } as never, account: { disabledTools: [], tenantId: 0 } as never });
const axis = (over: Partial<TurnAxis> = {}): TurnAxis => ({ surface: "zalo_personal", role: "owner", modes: [], blocks: [], userHash: "a".repeat(64), traceId: "t", tenantId: 0, accountId: "1", capture: { files: false, remember: false }, anchorMsgId: "", packsRead: [], captured: 0, rememberCalls: 0, ...over }) as TurnAxis;

describe("PHASE-0.125 Q1 — step turn tool gate", () => {
  it("Q1-T1 with axis.quest only the allowed tools stay in the schema; without it the turn keeps its usual tools", () => {
    const all = registry.listAvailableTools(scope(), { axis: axis() }).map((t) => t.key);
    const step = registry.listAvailableTools(scope(), { axis: axis({ quest: { jobId: "job_x", stepId: "viet_word", allow: ["create_word_document", "read_file"] } }) }).map((t) => t.key);
    assert.ok(all.length > step.length);
    assert.ok(step.every((k) => ["create_word_document", "read_file"].includes(k)), step.join(","));
    assert.deepEqual(registry.listAvailableTools(scope(), { axis: axis({ quest: { jobId: "job_x", stepId: "viet_bai", allow: [] } }) }), []);
  });
});

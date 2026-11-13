import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { OwnerAgentBlock } from "../config/owner-agent-block.js";
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import { CELL_SYSTEM_MCP_TOOLS } from "../brain-core/mcp/site-tools.js";
import { siteToolDefinition } from "../agent/tools/site-tool-definitions.js";
import { mirrorArgs, mirrorJobChange, mirrorScope, mirrorState, MIRROR_TOOL } from "./scheduled-job-mirror.js";
import type { ScheduledJob } from "./scheduled-job-record.js";

/** D-SCH-CELL-1 - the cell owns chat reminders; owner/staff jobs are mirrored to the site calendar over MCP booking.sync_job */

const OWNER_UID = "owner-uid";
const STAFF_UID = "staff-uid";
const OWNER_HASH = "a".repeat(64);
const STAFF_HASH = "b".repeat(64);

function block(ownerModes: string[], staffModes: string[] = []): OwnerAgentBlock {
  return {
    enabled: true,
    principal: { userHash: OWNER_HASH, modes: ownerModes as never, uidVerifiedAt: null },
    capture: { files: true, remember: true },
    ownerKnowledgeRef: "",
    staff: [{ uid: STAFF_UID, userHash: STAFF_HASH, modes: staffModes as never, capture: { files: false, remember: false }, uidVerifiedAt: null }],
  };
}

const account = (modes = ["notebook", "booking"], staffModes: string[] = [], tenantId = 7) => ({
  id: "acc-1",
  tenantId,
  ownerUserId: OWNER_UID,
  ownerAgent: block(modes, staffModes),
});

function job(over: Partial<ScheduledJob> = {}): ScheduledJob {
  return {
    id: "a1b2c3d4e5f6",
    accountId: "acc-1",
    threadId: OWNER_UID,
    threadType: 0,
    name: "Đón con",
    kind: "message",
    payload: "nhớ đón con",
    scheduleKind: "once",
    runAt: "2026-10-04T01:00:00.000Z",
    everyMinutes: null,
    cronExpr: null,
    timezone: "",
    enabled: true,
    nextRunAt: "2026-10-04T01:00:00.000Z",
    lastRunAt: null,
    lastStatus: null,
    lastError: null,
    runCount: 0,
    maxRuns: 1,
    createdBy: OWNER_UID,
    createdAt: "2026-10-03T10:00:00.000Z",
    updatedAt: "2026-10-03T10:00:00.000Z",
    platform: "zalo",
    channelRef: "acc-1",
    targetPlatform: null,
    targetChannelRef: null,
    origin: "cell",
    siteEventId: null,
    siteRev: null,
    workflowId: null,
    publishScenario: null,
    ...over,
  };
}

const okResult = { ok: true, result: { content: [] } } as unknown as HubMcpResult;

describe("mirrorState", () => {
  it("active / paused / done / failed / cancelled", () => {
    assert.equal(mirrorState(job()), "active");
    assert.equal(mirrorState(job({ enabled: false })), "paused");
    assert.equal(mirrorState(job({ enabled: false, nextRunAt: null, runCount: 1, lastStatus: "ok" })), "done");
    assert.equal(mirrorState(job({ enabled: false, nextRunAt: null, runCount: 1, lastStatus: "error" })), "failed");
    assert.equal(mirrorState(job(), true), "cancelled");
  });
});

describe("mirrorScope - who is mirrored", () => {
  it("owner 1-1 job with booking mode ⇒ owner principal, key per change", () => {
    const s = mirrorScope(account(), job());
    assert.deepEqual(s, { keyId: 7, accountId: "acc-1", principalHash: OWNER_HASH, turnId: "sched-a1b2c3d4e5f6-2026-10-03T10:00:00.000Z" });
  });
  it("staff with booking ⇒ staff principal", () => {
    assert.equal(mirrorScope(account(["booking"], ["booking"]), job({ createdBy: STAFF_UID, threadId: STAFF_UID }))?.principalHash, STAFF_HASH);
  });
  it("staff without booking, owner without booking ⇒ not mirrored", () => {
    assert.equal(mirrorScope(account(["booking"], ["notebook"]), job({ createdBy: STAFF_UID })), null);
    assert.equal(mirrorScope(account(["notebook"]), job()), null);
  });
  it("customer, group thread, non-tenant number ⇒ not mirrored (D-MCP-5, D-TAA-5)", () => {
    assert.equal(mirrorScope(account(), job({ createdBy: "khach-uid" })), null);
    assert.equal(mirrorScope(account(), job({ threadType: 1 })), null);
    assert.equal(mirrorScope(account(undefined, [], 0), job()), null);
  });
});

// [2026-10-06 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-12 — lịch origin=site: không đòi booking, args mang site_event_id
describe("mirror - origin site (S92-SC-12)", () => {
  const siteJob = (over: Partial<ScheduledJob> = {}) => job({ origin: "site", siteEventId: 4464, siteRev: 1, ...over });
  it("owner / staff without booking mode ⇒ still mirrored (the site already has the row)", () => {
    assert.equal(mirrorScope(account(["notebook"]), siteJob())?.principalHash, OWNER_HASH);
    assert.equal(mirrorScope(account(["notebook"], ["notebook"]), siteJob({ createdBy: STAFF_UID, threadId: STAFF_UID }))?.principalHash, STAFF_HASH);
  });
  it("still needs an agent principal, a 1-1 thread and a tenant", () => {
    assert.equal(mirrorScope(account(["notebook"]), siteJob({ createdBy: "khach-uid" })), null);
    assert.equal(mirrorScope(account(["notebook"]), siteJob({ threadType: 1 })), null);
    assert.equal(mirrorScope(account(["notebook"], [], 0), siteJob()), null);
  });
  it("mirrorArgs carries site_event_id only when the job has one", () => {
    assert.equal(mirrorArgs(siteJob(), "active").site_event_id, 4464);
    assert.equal("site_event_id" in mirrorArgs(job(), "active"), false);
  });
});

describe("mirrorJobChange", () => {
  it("upsert sends booking.sync_job with the job facts", async () => {
    const calls: Array<{ name: string; args: Record<string, unknown>; turnId: string }> = [];
    const r = await mirrorJobChange(
      { kind: "upsert", id: "a1b2c3d4e5f6" },
      { load: async () => job(), account: async () => account(), call: async (s, name, args) => (calls.push({ name, args, turnId: s.turnId }), okResult) },
    );
    assert.equal(r, "synced");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.name, MIRROR_TOOL);
    assert.deepEqual(calls[0]!.args, mirrorArgs(job(), "active"));
    assert.equal(calls[0]!.args.schedule, "once");
  });
  it("deleted ⇒ cancelled with its own idempotency key", async () => {
    let seen: { state?: unknown; turnId?: string } = {};
    await mirrorJobChange({ kind: "deleted", job: job() }, { account: async () => account(), call: async (s, _n, a) => ((seen = { state: a.state, turnId: s.turnId }), okResult) });
    assert.deepEqual(seen, { state: "cancelled", turnId: "sched-a1b2c3d4e5f6-deleted" });
  });
  it("purged (PHASE-0.91 SP-C) ⇒ no site call: the site row stays 'done', never 'cancelled'", async () => {
    let n = 0;
    const r = await mirrorJobChange(
      { kind: "deleted", job: job({ enabled: false, nextRunAt: null, runCount: 1, lastStatus: "ok" }), reason: "purged" },
      { account: async () => account(), call: async () => (n++, okResult) },
    );
    assert.equal(r, "skipped");
    assert.equal(n, 0);
  });
  it("customer job ⇒ no site call; site failure ⇒ 'failed', never throws", async () => {
    let n = 0;
    const call = async () => (n++, okResult);
    assert.equal(await mirrorJobChange({ kind: "upsert", id: "x" }, { load: async () => job({ createdBy: "khach" }), account: async () => account(), call }), "skipped");
    assert.equal(n, 0);
    const bad = { ok: false, kind: "timeout", code: "TIMEOUT" } as unknown as HubMcpResult;
    assert.equal(await mirrorJobChange({ kind: "upsert", id: "x" }, { load: async () => job(), account: async () => account(), call: async () => bad }), "failed");
    assert.equal(await mirrorJobChange({ kind: "upsert", id: "x" }, { load: async () => { throw new Error("db down"); } }), "failed");
  });
});

describe("booking.sync_job is a system tool", () => {
  it("never becomes a model tool", () => {
    assert.ok(CELL_SYSTEM_MCP_TOOLS.has(MIRROR_TOOL));
    const d = {
      name: MIRROR_TOOL,
      title: "sync",
      description: "sync",
      inputSchema: { type: "object", properties: {} },
      readOnly: false,
      destructive: false,
      bizcity: { mode: "booking", scopes: ["booking.write"], confirm: "never" as const, llmAlias: "booking_sync_job", fallbackPack: null, deprecatedAliasOf: null },
    };
    assert.equal(siteToolDefinition(d, new Set()), null);
    assert.notEqual(siteToolDefinition({ ...d, name: "booking.create", bizcity: { ...d.bizcity, llmAlias: "booking_create" } }, new Set()), null);
  });
});

// [2026-11-16 09:04 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 V4 (Q153-1) — cell báo site "chủ số có trong nhóm": chỉ khi đọc được danh sách, chỉ khi cờ đổi, lỗi thì chờ.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import type { HubMcpResult } from "../../brain-core/mcp/hub-mcp-client.js";
import type { SiteToolScope } from "../../brain-core/mcp/site-tools.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const dataDir = setupTestEnv();
const presence = await import("./owner-presence.js");
const access = await import("./group-access.js");
const { CELL_SYSTEM_MCP_TOOLS } = await import("../../brain-core/mcp/site-tools.js");

after(() => cleanupTestEnv(dataDir));

const OWNER = "111111111";
const HASH = "a".repeat(64);
const acc = { id: "acc-1", tenantId: 7, ownerUserId: OWNER, ownerAgent: { enabled: true, principal: { userHash: HASH } } } as never;

type Call = { scope: SiteToolScope; name: string; args: Record<string, unknown> };
const ok = { ok: true, result: { content: [], structuredContent: { ok: true } } } as unknown as HubMcpResult;

function deps(members: string[] | null, calls: Call[], clock: { t: number }, res: HubMcpResult | Error = ok) {
  return {
    readMemberIds: async () => members,
    callSite: async (scope: SiteToolScope, name: string, args: Record<string, unknown>) => {
      calls.push({ scope, name, args });
      if (res instanceof Error) throw res;
      return res;
    },
    now: () => clock.t,
  };
}

describe("PHASE-0.153 V4 — owner presence", () => {
  beforeEach(() => {
    presence.resetOwnerPresenceForTest();
    access.resetGroupAccessForTest();
  });

  it("is a cell-system tool the model never sees", () => {
    assert.ok(CELL_SYSTEM_MCP_TOOLS.has(presence.GROUP_PRESENCE_TOOL));
  });

  it("reports owner_in as the owner's UID (tier 1) once, then only when the flag changes", async () => {
    const calls: Call[] = [];
    const clock = { t: 1_000_000 };
    assert.equal(await presence.reportOwnerPresence(acc, "999001", deps([OWNER, "222"], calls, clock)), "sent");
    assert.deepEqual(calls[0]!.args, { requester_uid: OWNER, thread_id: "999001", owner_in: true });
    assert.equal(calls[0]!.name, "group.presence.record");
    assert.equal(calls[0]!.scope.accountId, "acc-1");

    clock.t += 11 * 60_000; // roster cache expired, same flag
    assert.equal(await presence.reportOwnerPresence(acc, "999001", deps([OWNER], calls, clock)), "same");
    assert.equal(calls.length, 1);

    clock.t += 11 * 60_000; // owner left the group
    assert.equal(await presence.reportOwnerPresence(acc, "999001", deps(["222"], calls, clock)), "sent");
    assert.equal(calls[1]!.args.owner_in, false);

    clock.t += presence.PRESENCE_RESEND_MS + 1; // refresh so the site's 7-day flag never goes stale
    assert.equal(await presence.reportOwnerPresence(acc, "999001", deps(["222"], calls, clock)), "sent");
  });

  it("never guesses: an unreadable roster sends nothing; no owner agent sends nothing", async () => {
    const calls: Call[] = [];
    const clock = { t: 5_000_000 };
    assert.equal(await presence.reportOwnerPresence(acc, "999002", deps(null, calls, clock)), "unknown");
    const noOwner = { ...(acc as object), ownerUserId: "" } as never;
    assert.equal(await presence.reportOwnerPresence(noOwner, "999002", deps([OWNER], calls, clock)), "no_owner_agent");
    const noAgent = { ...(acc as object), ownerAgent: null } as never;
    assert.equal(await presence.reportOwnerPresence(noAgent, "999002", deps([OWNER], calls, clock)), "no_owner_agent");
    assert.equal(calls.length, 0);
  });

  it("a failed site call waits before trying again (site not upgraded yet)", async () => {
    const calls: Call[] = [];
    const clock = { t: 9_000_000 };
    assert.equal(await presence.reportOwnerPresence(acc, "999003", deps([OWNER], calls, clock, new Error("MCP_TOOL_NOT_FOUND"))), "failed");
    clock.t += 60_000;
    assert.equal(await presence.reportOwnerPresence(acc, "999003", deps([OWNER], calls, clock)), "busy");
    clock.t += presence.PRESENCE_RETRY_MS;
    assert.equal(await presence.reportOwnerPresence(acc, "999003", deps([OWNER], calls, clock)), "sent");
    assert.equal(calls.length, 2);
  });
});

// [2026-11-17 11:38 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 Q153-3 — the site answer carries `minutes`: the brief job counts the group without "Theo dõi"
describe("PHASE-0.153 Q153-3 — day minutes without Theo dõi", () => {
  beforeEach(() => {
    presence.resetOwnerPresenceForTest();
    access.resetGroupAccessForTest();
  });

  it("remembers the minutes flag of the site answer; an older site (no key) means off", async () => {
    const calls: Call[] = [];
    const clock = { t: 20_000_000 };
    const withMinutes = { ok: true, result: { content: [], structuredContent: { ok: true, data: { owner_in: true, changed: true, minutes: true } } } } as unknown as HubMcpResult;
    await presence.reportOwnerPresence(acc, "999010", deps([OWNER], calls, clock, withMinutes));
    assert.equal(presence.minutesOn("acc-1", "999010"), true);
    await presence.reportOwnerPresence(acc, "999011", deps([OWNER], calls, clock));
    assert.equal(presence.minutesOn("acc-1", "999011"), false);
  });

  it("the brief counter starts a run for a minutes group that is not followed", async () => {
    const job = await import("./group-brief-job.js");
    job.resetGroupBriefForTest();
    const clock = { t: 30_000_000 };
    const withMinutes = { ok: true, result: { content: [], structuredContent: { ok: true, data: { minutes: true } } } } as unknown as HubMcpResult;
    await presence.reportOwnerPresence(acc, "999012", deps([OWNER], [], clock, withMinutes));
    job.noteGroupMessage(acc, "999012", clock.t, { settleMs: 999_999 });
    assert.equal(job.counterOf("acc-1", "999012")?.count, 1, "counted although not followed");
    job.noteGroupMessage(acc, "999013", clock.t, { settleMs: 999_999 });
    assert.equal(job.counterOf("acc-1", "999013"), null, "no minutes flag, not followed ⇒ not counted");
    job.resetGroupBriefForTest();
  });
});

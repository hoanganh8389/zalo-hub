import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { catalogDir } from "../../../contracts/checksum.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { fakeAgentProfile } from "../../shared/fake-agent-profile.js";
import { s85Body } from "../s85-fixture.js";
import type { TenantSnapshot } from "./schema.js";

/**
 * PHASE-0.89 S89-C2 + S89-Q3 cell half (doc 10 §3, §4, §6 C2): every tool has one capability; a snapshot that does not
 * mention a key leaves the tool as today; `capabilities[key].allowed:false` removes it from the offered tools;
 * `quota_reached` removes it too and the refusal says when it reopens. The cell counts nothing.
 */
let dataDir: string;
let store: typeof import("./store.js");
let schema: typeof import("./schema.js");
let registry: typeof import("../../agent/tools/tool-registry.js");
let policy: typeof import("../../agent/tools/tenant-tool-policy.js");
let capability: typeof import("./capability.js");
let database: typeof import("../../conversation/database.js");

const KEY_ID = 4242;
const NOW = new Date("2026-09-30T09:00:00Z");
const AGENT = fakeAgentProfile();
const fixture = JSON.parse(fs.readFileSync(path.join(catalogDir(), "cell-tool-catalog.json"), "utf8")) as {
  capability_vocabulary: string[];
  capability_prefixes: string[];
  quota_reached_snapshot: { capability: string; entry: { allowed: boolean; reason: string; resets_at: string } };
};

function snap(capabilities: Record<string, unknown> | undefined): TenantSnapshot {
  const base = s85Body<Record<string, unknown>>("tenant-snapshot.v11");
  const { capabilities: _drop, ...rest } = base;
  return schema.tenantSnapshotSchema.parse({ ...rest, key_id: KEY_ID, ...(capabilities ? { capabilities } : {}) });
}
const offered = (tenantId: number): string[] =>
  registry.listAvailableTools({ agent: AGENT, account: { disabledTools: [], tenantId } }).map((d) => d.key);

before(async () => {
  dataDir = setupTestEnv();
  store = await import("./store.js");
  schema = await import("./schema.js");
  registry = await import("../../agent/tools/tool-registry.js");
  policy = await import("../../agent/tools/tenant-tool-policy.js");
  capability = await import("./capability.js");
  database = await import("../../conversation/database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(async () => {
  await store.deleteSnapshot(KEY_ID);
  store.resetSnapshotCache();
});

const FILE_TOOLS = ["send_file", "create_word_document", "create_excel_file", "create_powerpoint_file", "create_markdown_file", "create_html_file", "create_csv_file", "create_text_file"];

describe("S89-C2 capability of every tool", () => {
  it("every TOOL_DEFINITIONS tool maps to exactly one capability of the fixture vocabulary (or owner_agent.<mode>)", async () => {
    const { TOOL_DEFINITIONS } = await import("../../agent/tools/tool-catalog.js");
    const { catalogCapabilityOf } = await import("../../agent/tools/tool-catalog-export.js");
    for (const def of TOOL_DEFINITIONS) {
      const cap = catalogCapabilityOf(def);
      assert.ok(fixture.capability_vocabulary.includes(cap) || fixture.capability_prefixes.some((p) => cap.startsWith(p)), `${def.key} -> ${cap}`);
    }
  });

  it("the doc 10 §3 table", async () => {
    const { catalogCapabilityOf } = await import("../../agent/tools/tool-catalog-export.js");
    const cap = (key: string) => catalogCapabilityOf({ key });
    for (const k of FILE_TOOLS) assert.equal(cap(k), "create_file", k);
    for (const k of ["add_reaction", "tag_member", "send_sticker", "undo_message"]) assert.equal(cap(k), "zalo_action", k);
    for (const k of ["kick_member", "transfer_group_owner", "set_group_deputy", "list_pending_group_members", "review_pending_member", "set_group_member_blocked", "set_group_invite_link", "rename_group", "change_group_avatar", "pin_group_note"]) assert.equal(cap(k), "group_admin", k);
    for (const k of ["create_poll", "lock_poll"]) assert.equal(cap(k), "poll", k);
    for (const k of ["save_memory", "schedule_task"]) assert.equal(cap(k), "memory_schedule", k);
    for (const k of ["get_datetime", "web_fetch", "product_lookup", "read_thread"]) assert.equal(cap(k), "basic_read", k);
    // unchanged
    assert.equal(cap("create_image"), "create_image");
    assert.equal(cap("search_wikipedia"), "search_free");
    assert.equal(cap("web_search"), "web_search");
    assert.equal(catalogCapabilityOf({ key: "biz_sales", mode: "sales" }), "owner_agent.sales");
  });

  it("a snapshot that does not mention the key (or has no capabilities at all) leaves the tool ON, as today", async () => {
    // snapshot lists only the old keys
    await store.putSnapshot(snap({ llm: { allowed: true } }), NOW.getTime());
    for (const k of [...FILE_TOOLS, "kick_member", "create_poll", "save_memory", "get_datetime", "add_reaction"]) {
      assert.deepEqual(policy.toolDecisionForTenant(k, KEY_ID, AGENT, NOW), { ok: true, cap: null }, k);
    }
    assert.ok(offered(KEY_ID).includes("create_word_document"));
    assert.equal(policy.mcpSiteAllowedForTenant(KEY_ID), true);
    // no snapshot at all: new-key tools still run (nothing guessed from a missing plan)
    await store.deleteSnapshot(KEY_ID);
    store.resetSnapshotCache();
    assert.equal(policy.toolDecisionForTenant("create_word_document", KEY_ID, AGENT, NOW).ok, true);
    assert.equal(policy.mcpSiteAllowedForTenant(KEY_ID), true);
  });

  it("create_file:false => the file tools are absent from the offered tools, the others stay", async () => {
    await store.putSnapshot(snap({ create_file: { allowed: false, reason: "plan_excludes_tool" } }), NOW.getTime());
    const keys = offered(KEY_ID);
    for (const k of FILE_TOOLS) assert.ok(!keys.includes(k), `${k} must be absent`);
    for (const k of ["get_datetime", "save_memory", "add_reaction", "create_poll", "web_fetch"]) assert.ok(keys.includes(k), `${k} must stay`);
    assert.deepEqual(policy.toolDecisionForTenant("create_excel_file", KEY_ID, AGENT, NOW), { ok: false, reason: "plan_excludes_tool" });
  });

  it("create_file:true keeps them; each other open key switches only its own tools", async () => {
    await store.putSnapshot(snap({ create_file: { allowed: true }, poll: { allowed: false }, memory_schedule: { allowed: false }, group_admin: { allowed: false }, zalo_action: { allowed: false }, basic_read: { allowed: false } }), NOW.getTime());
    const keys = offered(KEY_ID);
    for (const k of FILE_TOOLS) assert.ok(keys.includes(k), k);
    for (const k of ["create_poll", "lock_poll", "save_memory", "schedule_task", "kick_member", "add_reaction", "undo_message", "get_datetime", "web_fetch"]) assert.ok(!keys.includes(k), `${k} must be absent`);
  });

  it("mcp_site:false switches off the whole site-MCP group and nothing native", async () => {
    const site = { name: "order.create", title: "Tạo đơn", description: "x", inputSchema: { type: "object", properties: {} }, readOnly: false, bizcity: { mode: "orders", confirm: "never" } };
    const axis = { siteTools: [site], role: "owner", modes: ["orders"] };
    const withAxis = () => registry.listAvailableTools({ agent: AGENT, account: { disabledTools: [], tenantId: KEY_ID } }, { axis: axis as never }).map((d) => d.key);
    // control: a snapshot silent about mcp_site => the site tool is offered
    await store.putSnapshot(snap({ llm: { allowed: true } }), NOW.getTime());
    assert.ok(withAxis().includes("order_create"), "control: site tool offered");
    // the flag
    await store.deleteSnapshot(KEY_ID);
    store.resetSnapshotCache();
    await store.putSnapshot(snap({ mcp_site: { allowed: false, reason: "plan_excludes_tool" } }), NOW.getTime());
    assert.equal(policy.mcpSiteAllowedForTenant(KEY_ID), false);
    const keys = withAxis();
    assert.ok(!keys.includes("order_create"));
    assert.ok(keys.includes("get_datetime"));
  });

  it("cell-local tenant 0 is never affected", () => {
    assert.deepEqual(policy.toolDecisionForTenant("create_word_document", 0, AGENT, NOW), { ok: true, cap: null });
    assert.equal(policy.mcpSiteAllowedForTenant(0), true);
    assert.ok(offered(0).includes("create_word_document"));
  });
});

describe("S89-Q3 quota_reached (cell half)", () => {
  const entry = fixture.quota_reached_snapshot.entry;

  it("the fixture entry parses; a bad resets_at is dropped without failing the snapshot", () => {
    const s = snap({ [fixture.quota_reached_snapshot.capability]: entry });
    assert.deepEqual(s.capabilities?.create_image, entry);
    const bad = snap({ create_image: { allowed: false, reason: "quota_reached", resets_at: "not a date" } });
    assert.equal(bad.capabilities?.create_image?.resets_at, undefined);
    assert.equal(bad.capabilities?.create_image?.reason, "quota_reached");
  });

  it("decideCapability: quota_reached keeps the reason + resets_at, for an old key and a new key; other flags stay plan_excludes_tool", () => {
    const s = snap({ create_image: entry, create_file: entry, poll: { allowed: false, reason: "whatever" }, web_search: { allowed: false } });
    const at = NOW;
    assert.deepEqual(capability.decideCapability(s, "create_image", at), { ok: false, reason: "quota_reached", resets_at: entry.resets_at });
    assert.deepEqual(capability.decideCapability(s, "send_file", at), { ok: false, reason: "quota_reached", resets_at: entry.resets_at });
    assert.deepEqual(capability.decideCapability(s, "create_poll", at), { ok: false, reason: "plan_excludes_tool" });
    assert.deepEqual(capability.decideCapability(s, "web_search", at), { ok: false, reason: "plan_excludes_tool" });
    const noTime = snap({ create_file: { allowed: false, reason: "quota_reached" } });
    assert.deepEqual(capability.decideCapability(noTime, "send_file", at), { ok: false, reason: "quota_reached" });
  });

  it("quota_reached on create_file hides the file tools from the turn", async () => {
    await store.putSnapshot(snap({ create_file: entry }), NOW.getTime());
    const keys = offered(KEY_ID);
    for (const k of FILE_TOOLS) assert.ok(!keys.includes(k), k);
    assert.ok(keys.includes("get_datetime"));
    const d = policy.toolDecisionForTenant("create_word_document", KEY_ID, AGENT, NOW);
    assert.deepEqual(d, { ok: false, reason: "quota_reached", resets_at: entry.resets_at });
  });

  it("refusal text names the reset time (Vietnamese) and a call after the flip is refused, before it runs", async () => {
    const text = await import("./cap-reason-text.js");
    const t = text.quotaReachedText(entry.resets_at, "Tạo file Word", "Asia/Ho_Chi_Minh");
    assert.match(t, /Hạn mức trong ngày/);
    assert.match(t, /00:00 ngày 06\/10\/2026/);
    assert.match(text.quotaReachedText(undefined), /ngày mới/);
    assert.equal(text.capReasonText("plan_excludes_tool"), null);

    const { guardQuotaAtCall } = await import("../../agent/tools/quota-call-guard.js");
    let ran = 0;
    const fake = { description: "x", execute: async () => { ran++; return "đã chạy"; } } as never;
    await store.putSnapshot(snap({ create_file: { allowed: true } }), NOW.getTime());
    const guarded = guardQuotaAtCall("create_word_document", "Tạo file Word", fake, KEY_ID, AGENT) as unknown as { execute: (i: unknown) => Promise<unknown> };
    assert.equal(await guarded.execute({}), "đã chạy");
    // the Hub flips the flag mid-turn
    const flipped = schema.tenantSnapshotSchema.parse({ ...snap({ create_file: entry }), updated_at: "2026-09-30T08:30:00Z" });
    assert.equal((await store.putSnapshot(flipped, NOW.getTime())).applied, true);
    const refused = (await guarded.execute({})) as { ok: boolean; loi: string };
    assert.equal(refused.ok, false);
    assert.match(refused.loi, /00:00 ngày 06\/10\/2026/);
    assert.equal(ran, 1, "the tool body did not run again");
    // tenant 0: untouched
    const local = guardQuotaAtCall("create_word_document", "x", fake, 0, AGENT) as unknown as { execute: (i: unknown) => Promise<unknown> };
    assert.equal(await local.execute({}), "đã chạy");
  });

  it("plan view + the unavailable_reason of /brain/tools carry quota_reached with its time", async () => {
    await store.putSnapshot(snap({ create_file: entry }), NOW.getTime());
    const view = await import("../../agent/tools/tenant-plan-view.js");
    const v = await view.planViewForTenant(KEY_ID, AGENT, NOW);
    const t = v.tools.find((x) => x.key === "create_word_document")!;
    assert.equal(t.ok, false);
    assert.equal(t.reason, "quota_reached");
    assert.equal(t.resets_at, entry.resets_at);
    assert.match(t.reason_text ?? "", /00:00 ngày 06\/10\/2026/);
    assert.equal(v.tools.find((x) => x.key === "get_datetime")?.ok, true);
  });
});

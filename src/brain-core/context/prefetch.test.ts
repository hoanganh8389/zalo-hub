import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

/** A7.1/A7.2 - lấy trước profile + context Guru; chờ tối đa 1,2 s sau khi batch đóng; fail open. Fetch giả điều khiển độ trễ. */
let dataDir: string;
let pf: typeof import("./prefetch.js");
let g: typeof import("../../wp-surface/guru-context-client.js");
const realFetch = globalThis.fetch;
let contextDelayMs = 0;
let contextCalls = 0;
let scope: Record<string, unknown> = { knowledge: "base", contact_block: "on" };

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "s", HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1", CELL_ID: "zh-test-1" });
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.endsWith("/context")) {
      contextCalls++;
      await new Promise((r) => setTimeout(r, contextDelayMs));
      return Response.json({ contract: "bizcity-guru-context/1.2", prompt: { blocks: [{ kind: "contact", label: "Hồ sơ khách", text: "Tên: Lan; đã mua 2 đơn" }] } });
    }
    return Response.json({ contract: "bizcity-guru-context/1.2", guru: { ref: "guru:2", etag: "e2" }, instruction: { source: "guru", text: "Bạn là trợ lý Shop A." }, scope, compose: { prefer: "guru", engine_rules_text: "LUẬT CHUNG: không markdown." } });
  }) as typeof fetch;
  pf = await import("./prefetch.js");
  g = await import("../../wp-surface/guru-context-client.js");
});
after(async () => {
  globalThis.fetch = realFetch;
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(() => {
  pf.resetTurnContexts();
  g.resetGuruContextCache();
  contextCalls = 0;
  contextDelayMs = 0;
  scope = { knowledge: "base", contact_block: "on" };
});

const p = (threadId: string) => ({ agent: { agentRef: "guru:2", tenantId: 123 }, tenantId: 123, accountId: "100123", threadId, query: "shop mở cửa mấy giờ" });

describe("prefetch (A7.1)", () => {
  it("lấy trước xong trước khi batch đóng ⇒ fetched=prefetch, wait 0, có context + luật soạn câu", async () => {
    assert.equal(pf.startTurnContext("100123:t1", p("t1")), true);
    assert.equal(pf.startTurnContext("100123:t1", p("t1")), false, "tin thứ hai của batch không khởi động lại");
    await new Promise((r) => setTimeout(r, 30));
    const r = await pf.resolveTurnContext("100123:t1", p("t1"));
    assert.equal(r.fetched, "prefetch");
    assert.equal(r.waitMs, 0);
    assert.equal(r.value.source, "profile");
    assert.equal(r.value.blocks, 1);
    assert.equal(r.value.contact, true);
    assert.equal(r.value.engineRulesText, "LUẬT CHUNG: không markdown.");
    assert.match(r.value.section, /Lan/);
  });

  it("context trả 0,5 s ⇒ chờ được (late), có context", async () => {
    contextDelayMs = 500;
    pf.startTurnContext("100123:t2", p("t2"));
    const r = await pf.resolveTurnContext("100123:t2", p("t2"));
    assert.equal(r.fetched, "late");
    assert.equal(r.value.blocks, 1);
  });

  it("context trả 3 s ⇒ lượt KHÔNG chờ quá 1,2 s: dùng profile cache, context rỗng (fetched=none)", async () => {
    await g.getGuruProfile(123, "100123", "guru:2"); // cache profile ấm
    contextDelayMs = 3_000;
    pf.startTurnContext("100123:t3", p("t3"));
    const t0 = Date.now();
    const r = await pf.resolveTurnContext("100123:t3", p("t3"), { waitMs: 1_200 });
    const waited = Date.now() - t0;
    assert.ok(waited < 1_600, `chờ ${waited} ms`);
    assert.equal(r.fetched, "none");
    assert.equal(r.value.source, "profile", "profile cache vẫn dùng được");
    assert.equal(r.value.section, "");
  });

  // [2026-10-28 08:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G — turn 14884 (vaultFolders 1) → 14885 (vaultFolders 0) on the same thread: the warm fallback lost the Kho folders
  it("quá 1,2 s với profile cache ⇒ vẫn giữ thư mục Kho + vai của Guru (không rơi về 0 thư mục)", async () => {
    scope = { knowledge: "base", contact_block: "on", vault_folders: ["50", "60", "65"], role: "care" };
    await g.getGuruProfile(123, "100123", "guru:2");
    contextDelayMs = 3_000;
    pf.startTurnContext("100123:t5", p("t5"));
    const r = await pf.resolveTurnContext("100123:t5", p("t5"), { waitMs: 300 });
    assert.equal(r.fetched, "none");
    assert.equal(r.value.source, "profile");
    assert.deepEqual(r.value.vaultFolders, ["50", "60", "65"]);
    assert.equal(r.value.guruRole, "care");
  });

  it("agent không phải Guru ⇒ không gọi gì (none)", async () => {
    const r = await pf.resolveTurnContext("100123:t4", { ...p("t4"), agent: { agentRef: "default", tenantId: 123 } });
    assert.equal(r.fetched, "none");
    assert.equal(contextCalls, 0);
  });
});

describe("wantsContext (A7.2)", () => {
  it("base + contact off ⇒ không gọi; contact on ⇒ gọi; notebook ngoài base mà cell đã có ⇒ không cần context vì tri thức", () => {
    assert.equal(g.wantsContext({ knowledge: "base", contact_block: "off" }), false);
    assert.equal(g.wantsContext({ knowledge: "base", contact_block: "on" }), true);
    assert.equal(g.wantsContext({ knowledge: "base+notebooks", contact_block: "off" }, { hasLocalKnowledge: true }), false);
    assert.equal(g.wantsContext({ knowledge: "base+notebooks", contact_block: "off" }, { hasLocalKnowledge: false }), true);
    assert.equal(g.wantsContext(undefined), true, "site cũ không có scope ⇒ gọi (fail open)");
    assert.equal(g.wantsContext({ knowledge: "base", contact_block: "on" }, { isolated: true }), false);
  });
});

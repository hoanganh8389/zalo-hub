import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * PHASE-0.81 S81-X1a (0.80/23 R1) - dashboard cell ẩn NỘI DUNG của số thuộc tenant (tin, tên khách, memory, danh bạ, trace,
 * lịch hẹn), giữ nguyên số cell-local; `DASHBOARD_TENANT_REDACT=false` là đường lùi. Gọi thẳng route Hono (không qua auth).
 */
let dataDir: string;
let envMod: typeof import("../config/env.js");
const T_ACC = "100555";
const L_ACC = "acc-local";
const THREAD = "8123456789";
const BI_MAT = "Chị Lan ở 12 Nguyễn Trãi, mua 2 hộp sữa bầu";

before(async () => {
  dataDir = setupTestEnv();
  envMod = await import("../config/env.js");
  const { touchTenant } = await import("../tenant/tenant-store.js");
  await touchTenant(555, "b2i_test");
  const acc = await import("../config/account-store.js");
  await acc.createAccount({ id: T_ACC, label: "Tenant", tenantId: 555 });
  await acc.createAccount({ id: L_ACC, label: "Local" });
  const threads = await import("../conversation/thread-store.js");
  const history = await import("../conversation/history-store.js");
  const contacts = await import("../conversation/contact-store.js");
  const memory = await import("../conversation/memory-store.js");
  const usage = await import("../conversation/usage-store.js");
  const trace = await import("../agent/agent-trace-store.js");
  for (const a of [T_ACC, L_ACC]) {
    await threads.recordThreadActivity({ accountId: a, threadId: THREAD, threadType: 0, displayName: "Lan", lastSenderName: "Lan" });
    await history.appendMessage(a, THREAD, { role: "user", content: BI_MAT, senderName: "Lan", senderId: "8123456789" });
    await contacts.recordContactActivity(a, "8123456789", "Lan");
    await memory.saveMemoryFact({ accountId: a, subjectId: "8123456789", content: BI_MAT, learnedInThreadId: THREAD, learnedInGroup: false });
    const turnId = await usage.openAgentTurn(a, THREAD);
    await trace.saveTurnTrace(turnId, [
      { stepNumber: 1, attempt: 1, text: BI_MAT, reasoning: "", toolCalls: [{ name: "web_search", input: BI_MAT }], toolResults: [{ name: "web_search", output: BI_MAT }], toolErrors: [], finishReason: "stop", warnings: [], inputTokens: 10, outputTokens: 5 },
    ]);
  }
});

after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

async function get(routes: { request: (p: string) => Response | Promise<Response> }, path: string) {
  return (await (await routes.request(path)).json()) as Record<string, any>;
}

describe("DASHBOARD_TENANT_REDACT (S81-X1a)", () => {
  it("mặc định BẬT: tin, tên, memory, danh bạ, trace của tenant bị ẩn; số liệu còn; cell-local nguyên văn", async () => {
    assert.equal(envMod.env.DASHBOARD_TENANT_REDACT, true);
    const { threadRoutes } = await import("./routes/thread-routes.js");
    const { memoryRoutes } = await import("./routes/memory-routes.js");
    const { contactRoutes } = await import("./routes/contact-routes.js");
    const { traceRoutes } = await import("./routes/trace-routes.js");

    const list = (await get(threadRoutes, "/")).items as Record<string, any>[];
    const t = list.find((x) => x.accountId === T_ACC)!;
    const l = list.find((x) => x.accountId === L_ACC)!;
    assert.equal(t.displayName, "(khách của tenant)");
    assert.equal(t.redacted, true);
    assert.equal(t.messageCount, 1, "số liệu còn");
    assert.equal(l.displayName, "Lan");

    const tm = (await get(threadRoutes, `/${THREAD}/messages?accountId=${T_ACC}`)).items[0];
    assert.doesNotMatch(JSON.stringify(tm), /Nguyễn Trãi|Lan/);
    assert.equal((await get(threadRoutes, `/${THREAD}/messages?accountId=${L_ACC}`)).items[0].content, BI_MAT);

    const mems = (await get(memoryRoutes, "/")).items as Record<string, any>[];
    assert.doesNotMatch(JSON.stringify(mems.filter((m) => m.accountId === T_ACC)), /Nguyễn Trãi|8123456789/);
    assert.ok(mems.some((m) => m.accountId === L_ACC && m.content === BI_MAT));

    const cts = (await get(contactRoutes, "/")).items as Record<string, any>[];
    assert.doesNotMatch(JSON.stringify(cts.filter((x) => x.accountId === T_ACC)), /Lan|8123456789/);

    const turns = (await get(traceRoutes, "/")).turns as Record<string, any>[];
    const tt = turns.find((x) => x.accountId === T_ACC)!;
    assert.equal(tt.displayName, "(khách của tenant)");
    const steps = (await get(traceRoutes, `/turn/${tt.id}`)).steps as Record<string, any>[];
    assert.doesNotMatch(JSON.stringify(steps), /Nguyễn Trãi/);
    assert.equal(steps[0].toolCalls[0].name, "web_search", "tên tool còn để chẩn đoán");
    assert.equal(steps[0].inputTokens, 10);

    const backup = await threadRoutes.request(`/${THREAD}/backup-deep?accountId=${T_ACC}`, { method: "POST" });
    assert.equal(backup.status, 403, "không trả tóm tắt hội thoại của tenant ra dashboard");
  });

  it("DASHBOARD_TENANT_REDACT=false (đường lùi chẩn đoán) ⇒ nguyên văn", async () => {
    envMod.env.DASHBOARD_TENANT_REDACT = false;
    try {
      const { threadRoutes } = await import("./routes/thread-routes.js");
      assert.equal((await get(threadRoutes, `/${THREAD}/messages?accountId=${T_ACC}`)).items[0].content, BI_MAT);
    } finally {
      envMod.env.DASHBOARD_TENANT_REDACT = true;
    }
  });
});

// [2026-10-18 02:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A3-1 (I-7, Q121-22/23) — learn_document: L2 / stop only; L3 never offered
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";

let dataDir: string;
let mod: typeof import("./learn-document-tool.js");

before(async () => {
  dataDir = setupTestEnv();
  mod = await import("./learn-document-tool.js");
});
after(async () => {
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

function axisOf(role: "owner" | "staff" | "customer", listed = true): TurnAxis {
  return {
    surface: "zalo_personal", role, modes: ["notebook"], blocks: [], userHash: "h".repeat(64), traceId: "t1", tenantId: 7, accountId: "acc1",
    capture: { files: true, remember: true }, anchorMsgId: "m1", packsRead: [], captured: 0, rememberCalls: 0,
    contact: { platform: "zalo", account_id: "acc1", user_hash: "h".repeat(64) } as unknown as TurnAxis["contact"],
    siteTools: listed ? ([{ name: "document.learn.set" }] as unknown as TurnAxis["siteTools"]) : [],
  } as TurnAxis;
}
const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data } } }) as unknown as HubMcpResult;
const errR = (code: string, message: string): HubMcpResult =>
  ({ ok: true, result: { isError: true, structuredContent: { success: false, error: { code, message } }, content: [{ type: "text", text: message }] } }) as unknown as HubMcpResult;

function harness(axis: TurnAxis, r: HubMcpResult) {
  const calls: Record<string, unknown>[] = [];
  const t = mod.createLearnDocumentTool({ axis, isolated: false }, { scopeOf: () => ({ keyId: 7 }) as never, callSite: async (_s, name, args) => (calls.push({ name, ...args }), r) });
  const exec = t.execute as (i: unknown) => Promise<unknown>;
  const schema = (t as unknown as { inputSchema: { safeParse: (v: unknown) => { success: boolean } } }).inputSchema;
  return { run: (doc_code: string, level: string) => exec({ doc_code, level }), calls, schema };
}
const text = (o: unknown) => (typeof o === "string" ? o : JSON.stringify(o));

describe("PHASE-0.121 A3-1 learn_document", () => {
  it("L3 is not even in the schema (Guru knowledge only in Bot Studio)", () => {
    const h = harness(axisOf("owner"), ok({}));
    assert.equal(h.schema.safeParse({ doc_code: "TL-1", level: "L2" }).success, true);
    assert.equal(h.schema.safeParse({ doc_code: "TL-1", level: "stop" }).success, true);
    assert.equal(h.schema.safeParse({ doc_code: "TL-1", level: "L3" }).success, false);
  });

  it("L2 by code ⇒ site document.learn.set; JE codes go by entry_id; the answer says it runs in the background", async () => {
    const h = harness(axisOf("owner"), ok({ doc_code: "TL-123", entry_id: 45, level: "L2", graph_state: "pending", requeued: 6 }));
    const out = text(await h.run("tl 123", "L2"));
    assert.deepEqual(h.calls[0], { name: "document.learn.set", doc_code: "TL-123", level: "L2" });
    assert.match(out, /học kỹ \(L2\)/);
    assert.match(out, /6 đoạn/);
    const je = harness(axisOf("staff"), ok({ level: "L1" }));
    assert.match(text(await je.run("JE-45", "stop")), /Đã ngừng học sâu JE-45/);
    assert.deepEqual(je.calls[0], { name: "document.learn.set", entry_id: 45, level: "stop" });
  });

  it("site refusals pass through (sensitive document); customers and bad codes never reach the site", async () => {
    const s = harness(axisOf("owner"), errR("MCP_QUERY_INVALID", "Tài liệu nhạy cảm không dựng đồ thị kiến thức (chỉ tìm theo nội dung)."));
    assert.match(text(await s.run("TL-5", "L2")), /nhạy cảm/);
    const c = harness(axisOf("customer"), ok({}));
    assert.match(text(await c.run("TL-5", "L2")), /Chỉ chủ tài khoản hoặc nhân sự/);
    assert.equal(c.calls.length, 0);
    const b = harness(axisOf("owner"), ok({}));
    assert.match(text(await b.run("hợp đồng", "L2")), /không phải mã tài liệu/);
    assert.equal(b.calls.length, 0);
    assert.match(text(await harness(axisOf("owner", false), ok({})).run("TL-5", "L2")), /Website chưa có công cụ đổi mức học/);
  });
});

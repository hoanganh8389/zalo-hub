/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 02:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.136 S136-S3b — "xem như khách": axis.view = as_customer rides to EVERY brain-api read as context_scope.view
// (one place: callJournal). The folder-fallback retry keeps it (it only narrows); without the mode nothing changes.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { brainApi, JOURNAL_TOOL } = await import("./index.js");
type HubMcpResult = import("../brain-core/mcp/hub-mcp-client.js").HubMcpResult;

const scope = { keyId: 7, accountId: "100001", principalHash: "a".repeat(64), turnId: "cell-view-1" };
const LISTED = [{ name: JOURNAL_TOOL.find }, { name: JOURNAL_TOOL.get }];
const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { content: [{ type: "text", text: JSON.stringify({ success: true, data }) }], structuredContent: { success: true, data }, isError: false } });
const ROW = { entry_id: 45, ref_code: "TL-45", kind: "common.document", title: "Quy trình đổi trả", doc_date: "2026-10-20", summary: "", layer: "document", state: "captured" };
const fake = (answer: (args: Record<string, unknown>) => HubMcpResult) => {
  const calls: Record<string, unknown>[] = [];
  return { calls, call: async (_s: unknown, _n: string, args: Record<string, unknown>) => (calls.push(args), answer(args)) };
};
const cs = (a: Record<string, unknown> | undefined) => a?.context_scope as Record<string, unknown> | undefined;

describe("brain-api · view (S136-S3b)", () => {
  it("find and get carry context_scope.view = as_customer beside the other narrowing", async () => {
    const site = fake(() => ok({ items: [ROW], total: 1 }));
    await brainApi.find(scope, { text: "đổi trả" }, { call: site.call, axis: { siteTools: LISTED, view: "as_customer" }, context: { folder: "50" } });
    assert.equal(cs(site.calls[0])?.view, "as_customer");
    assert.equal(cs(site.calls[0])?.folder, "50");
    const g = fake(() => ok({ ref_code: "TL-45" }));
    await brainApi.get(scope, { ref: "TL-45" }, { call: g.call, axis: { siteTools: LISTED, view: "as_customer" } });
    assert.equal(cs(g.calls[0])?.view, "as_customer");
  });
  it("the folder fallback retry still carries the view (never widens to owner folders)", async () => {
    const site = fake((a) => (cs(a)?.folder ? ok({ items: [], total: 0 }) : ok({ items: [ROW], total: 1 })));
    await brainApi.find(scope, { text: "x" }, { call: site.call, axis: { siteTools: LISTED, view: "as_customer" }, context: { folder: "55" } });
    assert.equal(site.calls.length, 2);
    assert.equal(cs(site.calls[1])?.view, "as_customer");
    assert.equal(cs(site.calls[1])?.folder, undefined);
  });
  it("no mode ⇒ no view key and no context_scope when none was asked", async () => {
    const site = fake(() => ok({ items: [ROW], total: 1 }));
    await brainApi.find(scope, { text: "x" }, { call: site.call, axis: { siteTools: LISTED } });
    assert.equal(site.calls[0]!.context_scope, undefined);
  });
});

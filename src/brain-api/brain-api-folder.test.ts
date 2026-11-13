/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 01:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C7 (D134-20, request of web-76) — context_scope.folder rides to journal.find; an EMPTY folder-narrowed find is asked again without the folder
// (a folder only narrows, never turns "there is something" into "không có"); the Guru profile's scope.vault_folders is read as valid folder ids only. Fakes carry every field of a tools/call result (PC-10).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { brainApi, JOURNAL_TOOL } = await import("./index.js");
const { vaultFoldersOf } = await import("../wp-surface/guru-context-client.js");
type HubMcpResult = import("../brain-core/mcp/hub-mcp-client.js").HubMcpResult;

const scope = { keyId: 7, accountId: "100001", principalHash: "a".repeat(64), turnId: "cell-folder-1" };
const LISTED = [{ name: "knowledge.search" }, { name: JOURNAL_TOOL.find }, { name: JOURNAL_TOOL.get }, { name: JOURNAL_TOOL.record }, { name: JOURNAL_TOOL.void }];
const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { content: [{ type: "text", text: JSON.stringify({ success: true, data }) }], structuredContent: { success: true, data }, isError: false } });
const ROW = { entry_id: 45, ref_code: "TL-45", kind: "biz.contract", title: "Hợp đồng", doc_date: "2026-10-20", summary: "", layer: "document", state: "captured" };
const fake = (answer: (args: Record<string, unknown>) => HubMcpResult) => {
  const calls: Record<string, unknown>[] = [];
  const call = async (_s: unknown, _n: string, args: Record<string, unknown>) => (calls.push(args), answer(args));
  return { calls, call };
};

describe("brain-api find · folder (S134-C7)", () => {
  it("the folder rides in context_scope; a find with rows is not asked twice", async () => {
    const site = fake(() => ok({ items: [ROW], total: 1 }));
    const r = await brainApi.find(scope, { text: "hợp đồng" }, { call: site.call, axis: { siteTools: LISTED }, context: { folder: "30" } });
    assert.ok(r.ok && r.items.length === 1 && !r.folder_fallback);
    assert.equal(site.calls.length, 1);
    assert.deepEqual((site.calls[0]!.context_scope as { folder: string }).folder, "30");
  });
  it("empty with the folder ⇒ asked again WITHOUT it, rows returned, folder_fallback = true", async () => {
    const site = fake((a) => ((a.context_scope as { folder?: string } | undefined)?.folder ? ok({ items: [], total: 0 }) : ok({ items: [ROW], total: 1 })));
    const r = await brainApi.find(scope, { text: "hợp đồng" }, { call: site.call, axis: { siteTools: LISTED }, context: { folder: "30/lop-tieng-trung", layers: ["document"] } });
    assert.ok(r.ok && r.items.length === 1 && r.folder_fallback === true);
    assert.equal(site.calls.length, 2);
    assert.equal((site.calls[1]!.context_scope as Record<string, unknown>).folder, undefined, "the retry carries no folder");
    assert.deepEqual((site.calls[1]!.context_scope as Record<string, unknown>).layers, ["document"], "the other narrowing stays");
  });
  it("empty both ways ⇒ an honest empty (no fallback flag lie); no folder ⇒ one call only", async () => {
    const none = fake(() => ok({ items: [], total: 0 }));
    const r = await brainApi.find(scope, { text: "x" }, { call: none.call, axis: { siteTools: LISTED }, context: { folder: "10" } });
    assert.ok(r.ok && r.items.length === 0 && !r.folder_fallback);
    assert.equal(none.calls.length, 2);
    const one = fake(() => ok({ items: [], total: 0 }));
    await brainApi.find(scope, { text: "x" }, { call: one.call, axis: { siteTools: LISTED } });
    assert.equal(one.calls.length, 1);
  });
});

describe("guru profile · vault_folders (S134-C7)", () => {
  it("valid ids only, de-duplicated, ≤ 4; absent / [] / junk ⇒ []", () => {
    assert.deepEqual(vaultFoldersOf({ scope: { vault_folders: ["30", "30", "30/lop-tieng-trung", "../etc", "3", 5, "ABC", "40", "50", "60"] } }), ["30", "30/lop-tieng-trung", "40", "50"]);
    assert.deepEqual(vaultFoldersOf({ scope: {} }), []);
    assert.deepEqual(vaultFoldersOf({ scope: { vault_folders: [] } }), []);
    assert.deepEqual(vaultFoldersOf({ scope: { vault_folders: "30" } }), []);
    assert.deepEqual(vaultFoldersOf(null), []);
    assert.deepEqual(vaultFoldersOf(undefined), []);
  });
});

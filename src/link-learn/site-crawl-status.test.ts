/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-23 11:18 AM Johnny Chu - Chu Hoàng Anh] HOTFIX-SITE-CRAWL-VIEW — the beat leaves a status the dashboard reads: Kho scanned + jobs, and tenants with no owner number.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { resetSiteCrawlSweepForTest, siteCrawlStatus, sweepSiteCrawl } = await import("./site-crawl-sweep.js");
type HubMcpResult = import("../brain-core/mcp/hub-mcp-client.js").HubMcpResult;
const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { content: [{ type: "text", text: JSON.stringify({ success: true, data }) }], structuredContent: { success: true, data }, isError: false } } as never);

afterEach(() => resetSiteCrawlSweepForTest());

const owned = { id: "100001", tenantId: 7, ownerUserId: "3", ownerAgent: { principal: { userHash: "h3" } } } as never;
const noOwner = { id: "100050", tenantId: 9, ownerUserId: "", ownerAgent: null } as never;
const row = { entry_id: 49, ref_code: "LK-49", card: { web_kind: "site", url: "https://super-mro.com/" }, meta: { status: "pending", crawl: { state: "queued", limit: 1000 } } };

test("status lists the scanned Kho with its job and the tenant without an owner number", async () => {
  const calls: string[] = [];
  await sweepSiteCrawl({
    accounts: async () => [owned, noOwner],
    call: (async (_s: unknown, name: string) => { calls.push(name); return ok({ items: [row] }); }) as never,
    step: async () => "mapping" as never,
  });
  const st = siteCrawlStatus();
  assert.ok(st.at);
  assert.equal(st.accounts, 2);
  assert.equal(st.kho.length, 1);
  assert.deepEqual({ t: st.kho[0]!.tenantId, ref: st.kho[0]!.jobs[0]!.ref, state: st.kho[0]!.jobs[0]!.state, waiting: st.kho[0]!.jobs[0]!.waiting }, { t: 7, ref: "LK-49", state: "queued", waiting: false });
  assert.deepEqual(st.unowned, [{ tenantId: 9, accounts: ["100050"] }]);
  resetSiteCrawlSweepForTest();
});

test("a refused find is kept with its code", async () => {
  await sweepSiteCrawl({ accounts: async () => [owned], call: (async () => ({ ok: false, kind: "http", status: 403, code: "forbidden", message: "" })) as never });
  const k = siteCrawlStatus().kho[0]!;
  assert.equal(k.ok, false);
  assert.ok(k.code);
});

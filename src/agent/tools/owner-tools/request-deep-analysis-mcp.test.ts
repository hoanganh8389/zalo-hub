// @axis twin-agent-axis@1 tool request_deep_analysis
// [2026-10-07 10:05 Johnny Chu - Chu Hoàng Anh] TWINBRAIN-SPLIT-CORE-ADDON Q-4 — request_deep_analysis asks the site over MCP (analysis.request) first.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";
import type { SiteToolDescriptor } from "../../../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";

let dataDir = "";
let client: typeof import("../../../brain-core/mcp/hub-mcp-client.js");
let da: typeof import("./request-deep-analysis-tool.js");

const HASH = "bb22".repeat(16);
const ANALYSIS_TOOL = { name: "analysis.request", inputSchema: { type: "object" } } as unknown as SiteToolDescriptor;

const axis = (over: Partial<TurnAxis> = {}): TurnAxis =>
  ({
    surface: "zalo_personal", role: "owner", modes: ["deep_analysis"], blocks: ["base", "owner_agent"], userHash: HASH,
    traceId: "zh-7-100001-da", tenantId: 7, accountId: "100001", capture: { files: false, remember: false }, anchorMsgId: "m", packsRead: [],
    captured: 0, rememberCalls: 0, siteTools: [ANALYSIS_TOOL], ...over,
  }) as TurnAxis;

const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data } } });

before(async () => {
  dataDir = setupTestEnv();
  client = await import("../../../brain-core/mcp/hub-mcp-client.js");
  client.setHubMcpFetchForTest((async () => new Response("{}")) as typeof fetch); // only makes hubMcpConfigured() true
  da = await import("./request-deep-analysis-tool.js");
});

after(() => {
  client.setHubMcpFetchForTest(null);
  cleanupTestEnv(dataDir);
});

describe("requestDeepAnalysisViaMcp (Q-4)", () => {
  it("site trả queued ⇒ via mcp, đúng job_id, gửi đủ tham số, không cần outbox", async () => {
    const seen: Array<{ name: string; args: Record<string, unknown>; readOnly?: boolean }> = [];
    const ax = axis();
    const jobId = da.deepJobId(7, "100001", ax.traceId, 0);
    const r = await da.requestDeepAnalysisViaMcp(ax, { vertical: "law", question: "Luật mới về thuế TNCN ảnh hưởng gì tới shop?", index: 0 }, jobId, (async (_s: unknown, name: string, args: Record<string, unknown>, o?: { readOnly?: boolean }) => {
      seen.push({ name, args, readOnly: o?.readOnly });
      return ok({ status: "queued", job_id: jobId, vertical: "law" });
    }) as never);
    assert.deepEqual(r, { status: "queued", jobId, via: "mcp" });
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.name, "analysis.request");
    assert.equal(seen[0]!.readOnly, false, "ghi (xếp job) ⇒ trần 8 s");
    assert.equal(seen[0]!.args.vertical, "law");
    assert.equal(seen[0]!.args.job_id, jobId);
    assert.equal(ax.mcpCalls?.[0]?.ok, true);
  });

  it("site trả duplicate ⇒ duplicate", async () => {
    const r = await da.requestDeepAnalysisViaMcp(axis(), { vertical: "astro", question: "Phân tích lá số tuần tới", index: 0 }, "da_aaaaaaaaaaaaaaaaaaaaaaaa", (async () =>
      ok({ status: "duplicate", job_id: "da_aaaaaaaaaaaaaaaaaaaaaaaa" })) as never);
    assert.equal(r?.status, "duplicate");
  });

  it("site từ chối theo chính sách ⇒ refused, KHÔNG rơi về outbox", async () => {
    const r = await da.requestDeepAnalysisViaMcp(axis(), { vertical: "woo_bizops", question: "Doanh thu tháng này", index: 0 }, "da_bbbbbbbbbbbbbbbbbbbbbbbb", (async () => ({
      ok: true,
      result: { isError: true, structuredContent: { success: false, error: { code: "MCP_SCOPE_DENIED", message: "Chỉ chủ số mới dùng được phân tích sâu.", hint: "" } } },
    })) as never);
    assert.equal(r?.status, "refused");
  });

  it("site không trả lời được (timeout) ⇒ null (dùng outbox, cùng job_id)", async () => {
    const r = await da.requestDeepAnalysisViaMcp(axis(), { vertical: "deep", question: "Xu hướng thị trường vật tư Q4", index: 0 }, "da_cccccccccccccccccccccccc", (async () => ({
      ok: false, kind: "timeout", status: 504, code: "site_timeout", message: "timeout",
    })) as never);
    assert.equal(r, null);
  });

  it("site chưa quảng bá analysis.request (site cũ) hoặc lượt không đủ điều kiện ⇒ null, không gọi", async () => {
    let called = 0;
    const spy = (async () => { called++; return ok({ status: "queued" }); }) as never;
    assert.equal(await da.requestDeepAnalysisViaMcp(axis({ siteTools: [] }), { vertical: "notebooks", question: "Tổng hợp sổ ghi chú tuần", index: 0 }, "da_dddddddddddddddddddddddd", spy), null);
    assert.equal(await da.requestDeepAnalysisViaMcp(axis({ role: "customer" }), { vertical: "notebooks", question: "Tổng hợp sổ ghi chú tuần", index: 0 }, "da_dddddddddddddddddddddddd", spy), null);
    assert.equal(called, 0);
  });
});

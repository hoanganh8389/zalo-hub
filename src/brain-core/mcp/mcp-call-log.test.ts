// [2026-10-12 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26 (doc 70 §3.1, Q99-8) — nhật ký gọi MCP trong RAM + dòng trace giàu hơn
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { logMcpCall, maskArgs, maskText, recentMcpCalls, resetMcpCallLog, sampleOf, summarizeMcpResult, takeTurnCall, CALL_LOG_PER_ACCOUNT, SAMPLE_MAX_BYTES } from "./mcp-call-log.js";
import { bizcityCallView, bizcityTurnChains } from "../../server/routes/client-mcp-trace.js";
import { recordMcpCall, type TurnAxis } from "../../agent/turn-axis.js";

afterEach(() => resetMcpCallLog());

const entry = (over: Partial<Parameters<typeof logMcpCall>[2]> = {}) => ({
  at: "2026-10-12T00:00:00.000Z", tool: "knowledge.search", turnId: "t-1", guest: false, ms: 120,
  args: maskArgs({ query: "bé còi xương", notebook_ids: [1, 3] }), result: { ok: true, items: 4, bytes: 900, as_of: "2026-10-08T11:41:00Z" }, ...over,
});

describe("mcp-call-log: che dữ liệu", () => {
  it("số điện thoại, email, dãy số dài bị che; chuỗi tự do cắt 80", () => {
    assert.equal(maskText("gọi 0562608899 hoặc a.b@shop.vn"), "gọi …899 hoặc [email]");
    const a = maskArgs({ query: "x".repeat(120), notebook_ids: [1, 2], limit: 5, deep: true, token: "abc", filter: { day: 1 }, tags: ["bé", "sữa"] });
    assert.equal(String(a.query).length, 81);
    assert.deepEqual(a.notebook_ids, [1, 2]);
    assert.equal(a.limit, 5);
    assert.equal(a.deep, true);
    assert.equal(a.token, "[ẩn]");
    assert.equal(a.filter, "{day}");
    assert.deepEqual(a.tags, ["bé", "sữa"]);
  });

  it("tóm tắt kết quả: số mục của danh sách đầu, bytes, as_of, lỗi tool", () => {
    const ok = summarizeMcpResult({ ok: true, result: { structuredContent: { data: { results: [1, 2, 3], as_of: "2026-10-08T11:41:00Z" } } } });
    assert.deepEqual([ok.ok, ok.items, ok.as_of], [true, 3, "2026-10-08T11:41:00Z"]);
    assert.ok(ok.bytes > 0);
    assert.deepEqual(summarizeMcpResult({ ok: false, code: "timeout" }), { ok: false, code: "timeout", bytes: 0 });
    const toolErr = summarizeMcpResult({ ok: true, result: { isError: true, structuredContent: { data: { code: "SCOPE_DENIED" } } } });
    assert.deepEqual([toolErr.ok, toolErr.code], [false, "SCOPE_DENIED"]);
  });

  it("mẫu kết quả ≤ 2 KB, đã che", () => {
    const s = sampleOf({ text: "liên hệ 0912345678 ".repeat(300) });
    assert.ok(Buffer.byteLength(s, "utf8") <= SAMPLE_MAX_BYTES);
    assert.ok(!/0912345678/.test(s));
  });
});

describe("mcp-call-log: vòng 20 lần, gộp vào trace", () => {
  it("giữ 20 lần gần nhất mỗi số, mới nhất trước; lọc theo tool", () => {
    for (let i = 0; i < 25; i++) logMcpCall(7, "100001", entry({ turnId: `t-${i}`, tool: i % 2 ? "knowledge.search" : "knowledge.list_notebooks" }));
    const all = recentMcpCalls(7, "100001");
    assert.equal(all.length, CALL_LOG_PER_ACCOUNT);
    assert.equal(all[0]!.turnId, "t-24");
    assert.ok(recentMcpCalls(7, "100001", "knowledge.search").every((e) => e.tool === "knowledge.search"));
    assert.equal(recentMcpCalls(7, "100002").length, 0, "số khác không thấy");
  });

  it("recordMcpCall gộp tham số + tóm tắt của đúng lượt/tool, mỗi lần gọi một lần", () => {
    logMcpCall(7, "100001", entry());
    const axis = { tenantId: 7, accountId: "100001", traceId: "t-1", mcpCalls: [] } as unknown as TurnAxis;
    recordMcpCall(axis, { tool: "knowledge.search", ms: 120, ok: true, degraded: false });
    recordMcpCall(axis, { tool: "knowledge.search", ms: 99, ok: true, degraded: false });
    const [a, b] = axis.mcpCalls!;
    assert.deepEqual(a!.args, { query: "bé còi xương", notebook_ids: [1, 3] });
    assert.deepEqual([a!.items, a!.as_of], [4, "2026-10-08T11:41:00Z"]);
    assert.equal(b!.args, undefined, "lần thứ hai không có bản ghi ⇒ dòng cũ");
    assert.equal(takeTurnCall(7, "100001", "t-1", "knowledge.search"), null);
  });

  it("chế độ riêng tư của số: chỉ còn tên khoá + số, không mẫu", () => {
    const v = bizcityCallView({ ...entry(), sample: '{"a":1}' }, true);
    assert.deepEqual(v.args, { query: "[ẩn]", notebook_ids: [1, 3] });
    assert.equal(v.sample, undefined);
    assert.equal(v.redacted, true);
  });
});

describe("client-mcp-trace: lượt gần đây", () => {
  it("chuỗi tool theo thứ tự, che + cắt, hội thoại chỉ 4 ký tự cuối, kèm lần gọi site", () => {
    const turns = [{ id: 5, thread_id: "1234567890123", created_at: "2026-10-11T15:05:00Z", meta: JSON.stringify({ role: "owner", mcp_calls: [{ tool: "knowledge.search", ms: 900, ok: true, degraded: false, items: 4 }] }) }];
    const steps = [
      { turn_id: 5, step_number: 2, attempt: 1, tool_calls: JSON.stringify([{ name: "request_deep_analysis", input: '{"vertical":"nutri"}' }]), tool_results: JSON.stringify([{ name: "request_deep_analysis", output: "Đã gửi (mã da_x)" }]) },
      { turn_id: 5, step_number: 1, attempt: 1, tool_calls: JSON.stringify([{ name: "notebook_search", input: '{"query":"bé 0562608899"}' }]), tool_results: JSON.stringify([{ name: "notebook_search", output: "LỖI", hong: true }]) },
    ];
    const [t] = bizcityTurnChains(turns, steps, false);
    assert.equal(t!.thread, "…0123");
    assert.equal(t!.role, "owner");
    assert.deepEqual(t!.chain.map((c) => c.tool), ["notebook_search", "request_deep_analysis"]);
    assert.ok(!t!.chain[0]!.input.includes("0562608899"));
    assert.equal(t!.chain[0]!.hong, true);
    assert.equal(t!.mcp_calls.length, 1);
    const hidden = bizcityTurnChains(turns, steps, true)[0]!;
    assert.ok(hidden.chain.every((c) => c.input === "[ẩn]" && c.output === "[ẩn]"));
  });
});

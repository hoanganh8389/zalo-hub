// [2026-10-11 11:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-H1/P22 — test dựng lại việc hj_mv41… (bản ghi thật 23:20): 6 lời gọi tool song song ⇒ cùng seq 1,
// và `evidence.0` là chuỗi ⇒ cả kết quả bị bỏ ("chưa hoàn thành").
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import { harnessDeliverText } from "./harness-deliver.js";
import { parseHarnessResult } from "./harness-result.js";
import type { HarnessJob } from "./harness-job-store.js";

let dataDir: string;
let store: typeof import("./harness-job-store.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  store = await import("./harness-job-store.js");
  database = await import("../conversation/database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const ANALYSIS = { summary: "Doanh số tuần này giảm 12% so với tuần trước.", causes: [{ cause: "Đơn hủy tăng", confidence: 0.7, evidence_idx: [0] }], recommendations: [{ action: "Kiểm tra đơn hủy" }] };
const envelope = (evidence: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ status: "done", kind: "analysis@1", result: ANALYSIS, evidence, ...extra });

describe("kết quả harness chịu bằng chứng sai khuôn (S99-H2)", () => {
  it("evidence là chuỗi (đúng ca thật) ⇒ vẫn nhận kết quả, bằng chứng thành uri", () => {
    const r = parseHarnessResult(envelope(["commerce.list_orders tuần 05/10–11/10", "sales.summary"]), "analysis@1");
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.envelope.status, "done");
      assert.equal(r.envelope.evidence[0]!.uri, "commerce.list_orders tuần 05/10–11/10");
    }
  });

  it("mục không dùng được (số, null) ⇒ giữ chỗ để evidence_idx không lệch, việc ghi partial, kết quả còn", () => {
    const r = parseHarnessResult(envelope([42, { uri: "bizcity://order/7", quote: "x".repeat(900) }]), "analysis@1");
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.envelope.evidence.length, 2);
      assert.equal(r.envelope.evidence[0]!.uri, "");
      assert.equal(r.envelope.evidence[1]!.quote.length, 300, "quá dài ⇒ cắt, không bỏ cả mục");
      assert.equal(r.envelope.status, "partial");
      assert.match(r.envelope.reason ?? "", /1 mục bằng chứng không dùng được/);
    }
  });

  it("object dùng url/source thay uri ⇒ nhận", () => {
    const r = parseHarnessResult(envelope([{ url: "https://x.vn/a" }, { source: "crm" }]), "analysis@1");
    assert.equal(r.ok && r.envelope.evidence.map((e) => e.uri).join("|"), "https://x.vn/a|crm");
  });

  it("lỗi thật vẫn báo: evidence_idx trỏ ra ngoài, result sai khuôn, không phải JSON", () => {
    const out = parseHarnessResult(envelope([], {}), "analysis@1");
    assert.equal(out.ok, false);
    assert.equal(!out.ok && out.status, "partial");
    assert.equal(parseHarnessResult("không phải json", "analysis@1").ok, false);
    const noSummary = parseHarnessResult(JSON.stringify({ status: "done", kind: "analysis@1", result: { causes: [] }, evidence: [] }), "analysis@1");
    assert.equal(noSummary.ok, false);
  });

  it("đề xuất sai khuôn bị bỏ, đề xuất đúng giữ", () => {
    const r = parseHarnessResult(envelope(["a"], { proposal: ["tạo kịch bản", { kind: "scenario", ref: "giam-gia", why: "kéo đơn" }, { kind: "hack" }] }), "analysis@1");
    assert.equal(r.ok, true);
    if (r.ok) assert.deepEqual(r.envelope.proposal.map((p) => p.ref), ["giam-gia"]);
  });

  it("bàn giao partial có kết quả: gửi kết quả + nói chưa kiểm chứng đầy đủ", () => {
    const job = {
      status: "partial", kind: "analysis@1",
      result: { result: ANALYSIS, evidence: [{ uri: "bizcity://order/7" }, { uri: "" }], proposal: [], candidate_skill: null },
    } as unknown as HarnessJob;
    const t = harnessDeliverText(job);
    assert.match(t, /Doanh số tuần này giảm 12%/);
    assert.match(t, /Một phần nguồn không dùng được/);
    assert.ok(!/chưa hoàn thành/.test(t));
  });
});

describe("sự kiện harness song song không đè nhau (S99-H1)", () => {
  it("sáu lời gọi tool cùng lúc ⇒ seq 1..6, mỗi dòng giữ thời gian + trạng thái của chính nó", async () => {
    const job = await store.createHarnessJob({ tenantId: 7, accountId: "100001", userHash: "a".repeat(64), role: "owner", kind: "analysis@1", mode: "live" });
    const tools = ["inventory.check", "commerce.list_orders", "commerce.list_customers", "commerce.list_orders", "sales.summary", "sales.summary"];
    const seqs = await Promise.all(tools.map((tool) => store.addHarnessEvent(job.jobId, { kind: "mcp_call", tool, args: { tool } })));
    assert.deepEqual([...seqs].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6], "mỗi lời gọi một seq");
    await Promise.all(seqs.map((seq, i) => store.settleHarnessEvent(job.jobId, seq, { durationMs: 1_000 * (i + 1), status: i === 2 ? "error" : "ok", ...(i === 2 ? { errorCode: "MCP_SCOPE_DENIED" } : {}) })));
    const ev = await store.listHarnessEvents(job.jobId);
    assert.equal(ev.length, 6);
    assert.deepEqual(ev.map((e) => e.durationMs), [1000, 2000, 3000, 4000, 5000, 6000]);
    assert.equal(ev.filter((e) => e.status === "error").length, 1);
    assert.equal(ev.find((e) => e.status === "error")!.errorCode, "MCP_SCOPE_DENIED");
    const llm = await store.addHarnessEvent(job.jobId, { kind: "llm_step", tool: "m" });
    assert.equal(llm, 7);
    const after = await store.getHarnessJob(job.jobId);
    assert.equal(after!.toolCalls, 6);
  });
});

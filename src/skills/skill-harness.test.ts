/**
 * PHASE-0.101 S102-B6 — việc nền ra bảng: `table@1` (harness-job@1), cell dựng Excel khi bàn giao (harness không tạo file, D102-4),
 * prompt harness mang kế hoạch skill ghim.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B6 — test.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import { extractSkillRules, mergeSkillPlan } from "./skill-plan.js";

let dataDir: string;
let result: typeof import("../harness/harness-result.js");
let deliver: typeof import("../harness/harness-deliver.js");
let client: typeof import("../harness/harness-client.js");

before(async () => {
  dataDir = setupTestEnv();
  result = await import("../harness/harness-result.js");
  deliver = await import("../harness/harness-deliver.js");
  client = await import("../harness/harness-client.js");
});
after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const TABLE = {
  status: "done",
  kind: "table@1",
  result: {
    title: "Nghiên cứu omega-3 và trí nhớ",
    summary: "3 nghiên cứu, 2 có lợi ích nhỏ.",
    columns: ["STT", "Tiêu đề", "Năm", "Link"],
    rows: [
      [1, "Omega-3 ở người cao tuổi", 2024, "https://www.who.int/a"],
      [2, "DHA và trí nhớ", 2023, "https://viendinhduong.vn/b"],
    ],
    row_evidence_idx: [0, 1],
  },
  evidence: [{ uri: "https://www.who.int/a" }, { uri: "https://viendinhduong.vn/b" }],
  proposal: [],
  candidate_skill: null,
};

describe("table@1", () => {
  it("parse đúng; evidence_idx ra ngoài ⇒ partial; thiếu cột ⇒ partial", () => {
    const ok = result.parseHarnessResult(JSON.stringify(TABLE), "table@1");
    assert.equal(ok.ok, true);
    const bad = result.parseHarnessResult(JSON.stringify({ ...TABLE, result: { ...TABLE.result, row_evidence_idx: [5] } }), "table@1");
    assert.equal(bad.ok, false);
    const noCols = result.parseHarnessResult(JSON.stringify({ ...TABLE, result: { ...TABLE.result, columns: [] } }), "table@1");
    assert.equal(noCols.ok, false);
  });

  it("chữ bàn giao ngắn + báo gửi kèm Excel; harnessTableSheets dựng sheet đúng cột/dòng; rỗng/không phải bảng ⇒ null", () => {
    const parsed = result.parseHarnessResult(JSON.stringify(TABLE), "table@1");
    assert.ok(parsed.ok);
    const job = { kind: "table@1", status: "done", result: parsed.envelope } as never;
    const text = deliver.harnessDeliverText(job);
    assert.match(text, /^Bảng tổng hợp: Nghiên cứu omega-3/);
    assert.match(text, /\(2 dòng — gửi kèm file Excel\.\)/);
    const sheets = deliver.harnessTableSheets(job)!;
    assert.equal(sheets.length, 1);
    assert.deepEqual(sheets[0]!.headers, ["STT", "Tiêu đề", "Năm", "Link"]);
    assert.equal(sheets[0]!.rows.length, 2);
    assert.equal(deliver.harnessTableSheets({ ...(job as object), status: "failed" } as never), null);
    assert.equal(deliver.harnessTableSheets({ kind: "analysis@1", status: "done", result: {} } as never), null);
    assert.equal(deliver.harnessTableSheets({ kind: "table@1", status: "done", result: { result: { ...TABLE.result, rows: [] } } } as never), null);
  });

  it("prompt harness: table@1 dặn schema bảng + 'bạn KHÔNG tạo file'; skill ghim ⇒ có khối kế hoạch (nguồn, cột bắt buộc)", () => {
    const body = "Nếu tôi nhờ tìm nghiên cứu dinh dưỡng, thì hãy tìm ở who.int. Trả file Excel, các cột: STT, Tiêu đề, Link.";
    const plan = mergeSkillPlan({ name: "nghien-cuu-dinh-duong", version: 2, body, rules: extractSkillRules(body), reply: null, catalog: [] });
    const guard = { name: plan.name, sources: plan.sources, mode: "strict" as const, window: "", userUrls: [], blockedFetch: 0, droppedRows: 0, userSourceUsed: 0 };
    const job = { jobId: "j1", role: "owner", mode: "live", caps: { timeout_s: 600, max_steps: 25, max_tool_calls: 40, max_web_fetch: 20, max_output_kb: 8 } } as never;
    const p = client.buildHarnessPrompt(job, { prompt: "omega-3 và trí nhớ", fixtures: null, kind: "table@1", skill: { plan, guard } });
    assert.match(p, /Với kind table@1, `result` = \{title, summary/);
    assert.match(p, /bạn KHÔNG tạo file/);
    assert.match(p, /ĐANG LÀM THEO SKILL CHỦ ĐÃ DUYỆT/);
    assert.match(p, /Chỉ dùng các nguồn: who\.int/);
    assert.match(p, /STT · Tiêu đề · Link/);
    const plain = client.buildHarnessPrompt(job, { prompt: "vì sao giảm", fixtures: null, kind: "analysis@1" });
    assert.doesNotMatch(plain, /table@1|ĐANG LÀM THEO SKILL/);
  });
});

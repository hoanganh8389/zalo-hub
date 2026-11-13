/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G6/G8b/G5 — báo cáo khoảng trống (≥ 3 lặp, ≥ 40 % từ chối), chỉ số doc 70 §0,
// đề xuất: trần 5/tenant/ngày, một lần/ngày, nhớ đích 30 ngày (blocked), site thiếu tool ⇒ im, cờ tắt ⇒ không gửi; tool hệ thống model không thấy;
// job_result đặt hàng ⇒ markOrdered đúng băm của lượt; send_product_card ⇒ markChosen.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { BizCityConsultTraceRow } from "./consult-trace-store.js";

let dataDir: string;
let db: typeof import("../db/index.js");
let store: typeof import("./consult-trace-store.js");
let gaps: typeof import("./consult-gaps.js");
let draft: typeof import("./consult-proposal-draft.js");
let props: typeof import("./consult-proposals.js");
const T = 52;
const OWNER = "c".repeat(64);
const ACC = { id: "acc-52", tenantId: T, ownerAgent: { enabled: true, principal: { userHash: OWNER, modes: [], uidVerifiedAt: null }, capture: { files: false, remember: false }, ownerKnowledgeRef: "", staff: [] } } as never;

const row = (o: Partial<BizCityConsultTraceRow>): BizCityConsultTraceRow => ({
  id: 0, tenant_id: T, account_id: "acc-52", person_ref: "", domain: "product", group_ref: "cat:31", need_keys: [], questions_asked: 0, rounds: 1, candidates: [], suggested: [], chosen: [], outcome: "", missing_ask: [], created_at: "", updated_at: "", ...o,
});

before(async () => {
  dataDir = setupTestEnv();
  db = await import("../db/index.js");
  store = await import("./consult-trace-store.js");
  gaps = await import("./consult-gaps.js");
  draft = await import("./consult-proposal-draft.js");
  props = await import("./consult-proposals.js");
});
beforeEach(async () => {
  await db.getDb().run("DELETE FROM consult_traces");
  await db.getDb().run("DELETE FROM consult_proposals");
  props.resetConsultProposalsForTest();
});
after(async () => {
  await (await import("./database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("bizcityConsultGapsOf / bizcityConsultKpiOf (S95-G6, doc 70 §0)", () => {
  it("no_match theo (nhóm, khoá) · missing_ask ≥ 3 · declined ≥ 40 % khi gợi ý ≥ 3; phiên còn mở không tính từ chối", () => {
    const rs = [
      ...Array.from({ length: 4 }, () => row({ outcome: "no_match", need_keys: ["goals", "age"] })),
      row({ outcome: "no_match", group_ref: "cat:40", need_keys: ["age"] }),
      ...Array.from({ length: 3 }, () => row({ missing_ask: ["constraints"], outcome: "declined", suggested: ["product:587"] })),
      row({ missing_ask: ["form"], outcome: "chosen", suggested: ["product:587"], chosen: ["product:587"] }),
      row({ outcome: "", suggested: ["product:587"] }),
      row({ outcome: "chosen", suggested: ["product:412"], chosen: ["product:412"] }),
    ];
    const g = gaps.bizcityConsultGapsOf(rs);
    assert.deepEqual(g.no_match[0], { group_ref: "cat:31", need_keys: ["age", "goals"], count: 4 });
    assert.equal(g.no_match.length, 2);
    assert.deepEqual(g.missing_ask, [{ group_ref: "cat:31", ask: "constraints", count: 3 }]);
    assert.deepEqual(g.declined, [{ ref: "product:587", suggested: 4, chosen: 1, declined_rate: 0.75 }]);
    const k = gaps.bizcityConsultKpiOf([row({ suggested: ["a:1"], questions_asked: 1, chosen: ["a:1"] }), row({ suggested: ["a:2"], questions_asked: 2, outcome: "ordered" }), row({ outcome: "no_match" }), row({ suggested: ["a:3"], questions_asked: 0 })]);
    assert.deepEqual(k, { questions_before_first_suggestion: 1, chosen_rate: 0.667, no_match_rate: 0.25, sessions: 4, suggested_sessions: 3 });
    assert.deepEqual(gaps.bizcityConsultKpiOf([]), { questions_before_first_suggestion: 0, chosen_rate: 0, no_match_rate: 0, sessions: 0, suggested_sessions: 0 });
  });
});

describe("nháp đề xuất (THUẦN)", () => {
  it("chỉ ≥ 3 lần; nhóm chưa có cat:<id> bị bỏ; gộp cùng đích; nháp đúng trần product-advice@1", () => {
    const c = draft.bizcityProposalCandidates(
      { no_match: [{ group_ref: "cat:31", need_keys: ["goals"], count: 3 }, { group_ref: "Sữa lạ", need_keys: ["age"], count: 9 }, { group_ref: "cat:40", need_keys: [], count: 2 }], missing_ask: [{ group_ref: "cat:31", ask: "constraints", count: 5 }], declined: [{ ref: "product:587", suggested: 20, chosen: 2, declined_rate: 0.9 }] },
      (r) => (r === "cat:31" ? "Sữa bột trẻ em" : r),
    );
    assert.deepEqual(c.map((x) => [x.kind, x.target_ref, x.count]), [["product_advice", "product:587", 20], ["category_ask", "product_cat:31", 8]]);
    assert.match(draft.bizcityProposalPrompt(c[1]!), /Sữa bột trẻ em/);
    assert.deepEqual(draft.bizcityParseProposalDraft("category_ask", 'ok {"ask_first": ["Bé có dị ứng đạm sữa bò không?", "", 3, "b", "c", "d"]}'), { v: 1, ask_first: ["Bé có dị ứng đạm sữa bò không?", "b", "c"], synonyms: [] });
    assert.equal(draft.bizcityParseProposalDraft("category_ask", "không phải json"), null);
    assert.equal(draft.bizcityParseProposalDraft("product_advice", '{"audience": []}'), null);
    assert.deepEqual(draft.bizcityParseProposalDraft("product_advice", `{"audience": ["${"x".repeat(60)}"]}`), { v: 1, audience: ["x".repeat(40)], goals: [], key_questions: [] });
  });
});

async function seedGaps(n: number) {
  // n nhóm khác nhau, mỗi nhóm 3 vết "câu khách phải tự nói" ⇒ n đề xuất category_ask
  for (let g = 1; g <= n; g++) {
    for (let i = 0; i < 3; i++) {
      await store.bizcityRecordConsultTrace(
        { tenantId: T, accountId: "acc-52", personRef: "", domain: "product", needKeys: ["constraints"], candidates: [], suggested: [], excluded: [], belowThreshold: true, askNext: ["Bé mấy tuổi?"], groupRef: `cat:${100 + g}` },
        { groupOf: async (_t, _a, ref) => ({ ref, askFirst: ["Bé mấy tuổi?"] }) },
      );
    }
  }
}

describe("bizcityConsultEvolutionTick (S95-G8b)", () => {
  const compose = async () => '{"ask_first": ["Bé có dị ứng gì không?"]}';
  it("trần 5/ngày, một lần/ngày, đích đã gửi không gửi lại; blocked được nhớ; tool hệ thống không vào schema model", async () => {
    await seedGaps(7);
    const calls: Record<string, unknown>[] = [];
    const call = async (_s: unknown, a: Record<string, unknown>) => {
      calls.push(a);
      return { ok: true, result: { structuredContent: { success: true, data: { id: calls.length, status: a.target_ref === "product_cat:101" ? "blocked" : "pending" } } } } as never;
    };
    const now = new Date();
    const r1 = await props.bizcityConsultEvolutionTick({ accounts: async () => [ACC], hasTool: async () => true, call, compose, enabled: () => true, now });
    assert.equal(calls.length, 5);
    assert.deepEqual([r1.sent, r1.blocked], [4, 1]);
    assert.deepEqual(calls[0]!.evidence, { count: 3, period: "7d" });
    assert.deepEqual(Object.keys(calls[0]!).sort(), ["draft", "evidence", "kind", "target_ref"]);
    const r2 = await props.bizcityConsultEvolutionTick({ accounts: async () => [ACC], hasTool: async () => true, call, compose, enabled: () => true, now });
    assert.equal(r2.tenants, 0, "một lần/ngày/tenant");
    props.resetConsultProposalsForTest();
    await props.bizcityConsultEvolutionTick({ accounts: async () => [ACC], hasTool: async () => true, call, compose, enabled: () => true, now: new Date(now.getTime() + 25 * 3600_000) });
    assert.equal(calls.length, 7, "ngày sau: chỉ 2 đích chưa gửi, không gửi lại 5 đích cũ (kể cả blocked)");
    const list = await props.bizcityListConsultProposals(T, "2000-01-01");
    assert.equal(list.filter((p) => p.status === "blocked").length, 1);
    const site = await import("../brain-core/mcp/site-tools.js");
    assert.ok(site.CELL_SYSTEM_MCP_TOOLS.has("registry.proposal.submit"));
  });
  it("site chưa có tool ⇒ im lặng, không gọi; cờ tắt ⇒ không chạy; nháp hỏng ⇒ không gửi", async () => {
    await seedGaps(2);
    let n = 0;
    const call = async () => (n++, { ok: true, result: { structuredContent: { data: { id: 1, status: "pending" } } } } as never);
    const r = await props.bizcityConsultEvolutionTick({ accounts: async () => [ACC], hasTool: async () => false, call, compose, enabled: () => true });
    assert.deepEqual([r.skipped_no_tool, n], [1, 0]);
    props.resetConsultProposalsForTest();
    const off = await props.bizcityConsultEvolutionTick({ accounts: async () => [ACC], hasTool: async () => true, call, compose, enabled: () => false });
    assert.deepEqual([off.tenants, n], [0, 0]);
    props.resetConsultProposalsForTest();
    await props.bizcityConsultEvolutionTick({ accounts: async () => [ACC], hasTool: async () => true, call, compose: async () => "xin lỗi", enabled: () => true });
    assert.equal(n, 0);
  });
});

describe("outcome muộn từ đường thật", () => {
  it("job_result woo_order_close/order.create xong ⇒ markOrdered với đúng platform_ref của lượt khách; khác ⇒ không gọi", async () => {
    const jr = await import("../scheduler/job-result-delivery.js");
    const { contactOut } = await import("../agent/contact-ref.js");
    assert.equal(jr.bizcityIsOrderSuccess({ status: "done", event_type: "automation_run", scenario: "woo_order_close" }), true);
    assert.equal(jr.bizcityIsOrderSuccess({ status: "done", event_type: "order.create" }), true);
    assert.equal(jr.bizcityIsOrderSuccess({ status: "failed", event_type: "order.create" }), false);
    assert.equal(jr.bizcityIsOrderSuccess({ status: "done", event_type: "automation_run", scenario: "fb_post" }), false);
    const refs = jr.bizcityOrderPersonRefs(T, { account: { id: "acc-52", ownerAgent: null } as never, uid: "8409998887776", role: "customer" }, "g".repeat(64));
    assert.deepEqual(refs, [contactOut(T, "zalo", "acc-52", "8409998887776").platform_ref]);
    // qua bizcityDeliverJobResult: ghi ordered TRƯỚC cổng gửi (chưa sẵn sàng vẫn là đã đặt)
    const acc = { id: "acc-52", tenantId: T, ownerUserId: "uid-owner", ownerAgent: { enabled: true, principal: { userHash: OWNER, modes: [], uidVerifiedAt: null }, staff: [] } } as never;
    const seen: unknown[] = [];
    const letter = (scenario: string) => ({ kind: "job_result", contact: { platform: "scheduler", channel_ref: "ci", platform_uid: OWNER }, job: { event_type: "automation_run", event_id: 1, status: "done", run_id: "r", scenario, workflow_id: 1, compose: false, data: { text: "Đã tạo đơn", artifacts: [] } } }) as never;
    const deps = { listAccountsOfTenant: async () => [acc], getApi: () => ({}) as never, checkReady: async () => ({ ok: false, reason: "bot_disabled" }) as never, markOrdered: async (...a: unknown[]) => void seen.push(a) };
    await jr.bizcityDeliverJobResult(letter("woo_order_close"), { id: "web-52", tenantId: T } as never, deps);
    await jr.bizcityDeliverJobResult(letter("fb_post"), { id: "web-52", tenantId: T } as never, deps);
    assert.equal(seen.length, 1);
    assert.deepEqual((seen[0] as unknown[])[1], [contactOut(T, "zalo", "acc-52", "uid-owner").platform_ref]);
  });
  it("send_product_card gửi thẻ ⇒ markChosen(account, ref băm, refs đã gửi) + meta bước 5", async () => {
    const { createSendProductCardTool } = await import("../agent/tools/send-product-card-tool.js");
    const marked: unknown[] = [];
    const consultTrace = { step_reached: 4 } as never;
    const ctx = { account: { id: "acc-52" }, message: { threadId: "u1", threadType: 0 }, axis: { contact: { platform: "zalo", platform_ref: "h:bbbbbbbbbbbbbbbb" }, consultItems: [{ ref: "product:412", title: "A", facts: {}, media: {}, link: "" }], consultTrace } } as never;
    const t = createSendProductCardTool(ctx, { sendText: async () => {}, reserve: async () => true, refund: async () => {}, markChosen: async (...a) => void marked.push(a) });
    const out = await (t.execute as (i: unknown, o: unknown) => Promise<unknown>)({ refs: ["product:412"] }, { toolCallId: "1", messages: [] });
    assert.match(String(out), /Đã gửi 1 thẻ/);
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(marked, [["acc-52", "h:bbbbbbbbbbbbbbbb", ["product:412"]]]);
    assert.equal((consultTrace as { step_reached: number }).step_reached, 5);
  });
});

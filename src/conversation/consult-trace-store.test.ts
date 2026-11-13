/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5 — consult_traces: migration 025, phiên 30 phút, câu hỏi trước gợi ý, no_match,
// chosen (thẻ), ordered (job_result trong 24 h, không sau 24 h), chốt declined/abandoned, retention, không UID thô; móc consult-turn ghi thật.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { BizCityConsultTraceEvent } from "../agent/consult/consult-pick.js";

let dataDir: string;
let store: typeof import("./consult-trace-store.js");
let db: typeof import("../db/index.js");
const T = 41;
const ACC = "acc-41";
const P = "p:0123456789abcdef";
const at = (iso: string) => new Date(iso);
const ev = (o: Partial<BizCityConsultTraceEvent> = {}): BizCityConsultTraceEvent => ({
  tenantId: T, accountId: ACC, personRef: P, domain: "product", needKeys: ["age", "goals"], candidates: [], suggested: [], excluded: [], belowThreshold: true, askNext: ["Bé mấy tuổi?"], ...o,
});
const rows = async () => (await db.getDb().all<Record<string, unknown>>("SELECT * FROM consult_traces ORDER BY id")).map(store.bizcityConsultRowOf);

before(async () => {
  dataDir = setupTestEnv();
  db = await import("../db/index.js");
  store = await import("./consult-trace-store.js");
});
beforeEach(async () => {
  await db.getDb().run("DELETE FROM consult_traces");
});
after(async () => {
  await (await import("./database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("migration 025_consult_traces", () => {
  it("bảng đúng cột doc 25 §3 + index (account_id, created_at) + bảng đề xuất", async () => {
    const cols = (await db.getDb().all<{ name: string }>("SELECT name FROM pragma_table_info('consult_traces')")).map((c) => c.name);
    assert.deepEqual(cols, ["id", "tenant_id", "account_id", "person_ref", "domain", "group_ref", "need_keys", "questions_asked", "rounds", "candidates", "suggested", "chosen", "outcome", "missing_ask", "created_at", "updated_at"]);
    const idx = await db.getDb().all<{ name: string }>("SELECT name FROM pragma_index_list('consult_traces')");
    assert.ok(idx.some((i) => i.name === "consult_traces_acc_time"));
    const mig = await db.getDb().get<{ name: string }>("SELECT name FROM schema_migrations WHERE name = '025_consult_traces'");
    assert.equal(mig?.name, "025_consult_traces");
    assert.ok((await db.getDb().all("SELECT name FROM pragma_table_info('consult_proposals')")).length >= 9);
  });
});

describe("bizcityRecordConsultTrace", () => {
  it("một phiên: hỏi 1 tin ⇒ gợi ý ở vòng 2 ⇒ questions_asked = 1, rounds = 2, chỉ tên khoá, person_ref 16 hex", async () => {
    await store.bizcityRecordConsultTrace(ev(), { now: at("2026-10-09T09:00:00Z") });
    await store.bizcityRecordConsultTrace(
      ev({ needKeys: ["age", "constraints"], belowThreshold: false, askNext: [], suggested: ["product:412"], candidates: [{ ref: "product:412", score: 84, basis: "advice" }, { ref: "product:9", score: 0, basis: "advice", excluded: true }], excluded: ["product:9"] }),
      { now: at("2026-10-09T09:05:00Z") },
    );
    const [r] = await rows();
    assert.equal((await rows()).length, 1);
    assert.equal(r!.person_ref, "0123456789abcdef");
    assert.equal(r!.questions_asked, 1);
    assert.equal(r!.rounds, 2);
    assert.deepEqual(r!.need_keys, ["age", "goals", "constraints"]);
    assert.deepEqual(r!.suggested, ["product:412"]);
    assert.deepEqual(r!.candidates, [{ ref: "product:412", score: 84, basis: "advice", excluded: false }, { ref: "product:9", score: 0, basis: "advice", excluded: true }]);
    assert.equal(r!.outcome, "");
  });
  it("quá 30 phút ⇒ phiên mới; không người (web/nhóm không băm) ⇒ mỗi lần một dòng; UID thô không bao giờ lưu", async () => {
    await store.bizcityRecordConsultTrace(ev(), { now: at("2026-10-09T09:00:00Z") });
    await store.bizcityRecordConsultTrace(ev(), { now: at("2026-10-09T09:45:00Z") });
    await store.bizcityRecordConsultTrace(ev({ personRef: "8409998887776" }), { now: at("2026-10-09T09:46:00Z") });
    const rs = await rows();
    assert.equal(rs.length, 3);
    assert.equal(rs[2]!.person_ref, "");
    assert.equal(store.bizcityConsultPersonRef("h:ABCDEF0123456789"), "abcdef0123456789");
  });
  it("dưới ngưỡng và site không còn câu hỏi ⇒ no_match; gợi ý sau đó xoá no_match", async () => {
    await store.bizcityRecordConsultTrace(ev({ askNext: [] }), { now: at("2026-10-09T09:00:00Z") });
    assert.equal((await rows())[0]!.outcome, "no_match");
    await store.bizcityRecordConsultTrace(ev({ belowThreshold: false, askNext: [], suggested: ["product:1"] }), { now: at("2026-10-09T09:01:00Z") });
    assert.equal((await rows())[0]!.outcome, "");
  });
  it("nhóm từ catalog_map ⇒ group_ref cat:<id> + missing_ask = khoá khách tự nói mà ask_first không hỏi", async () => {
    await store.bizcityRecordConsultTrace(ev({ needKeys: ["age", "constraints"], groupRef: "Sữa bột trẻ em" }), {
      now: at("2026-10-09T09:00:00Z"),
      groupOf: async () => ({ ref: "cat:31", askFirst: ["Bé mấy tháng/tuổi?", "Ngân sách khoảng bao nhiêu?"] }),
    });
    const [r] = await rows();
    assert.equal(r!.group_ref, "cat:31");
    assert.deepEqual(r!.missing_ask, ["constraints"]);
  });
});

describe("outcome muộn", () => {
  it("send_product_card ⇒ chosen; job_result đặt hàng trong 24 h ⇒ ordered; ngoài 24 h ⇒ không đổi", async () => {
    await store.bizcityRecordConsultTrace(ev({ belowThreshold: false, askNext: [], suggested: ["product:412", "product:233"] }), { now: at("2026-10-09T09:00:00Z") });
    assert.equal(await store.bizcityMarkConsultChosen(ACC, P, ["product:412"], at("2026-10-09T09:02:00Z")), 1);
    let [r] = await rows();
    assert.deepEqual(r!.chosen, ["product:412"]);
    assert.equal(r!.outcome, "chosen");
    assert.equal(await store.bizcityMarkConsultChosen(ACC, P, ["product:999"], at("2026-10-09T09:03:00Z")), 0, "ref không được gợi ý ⇒ không ghi");
    assert.equal(await store.bizcityMarkConsultOrdered(T, ["h:ffffffffffffffff", P], at("2026-10-09T20:00:00Z")), 1);
    [r] = await rows();
    assert.equal(r!.outcome, "ordered");
    await db.getDb().run("DELETE FROM consult_traces");
    await store.bizcityRecordConsultTrace(ev({ belowThreshold: false, askNext: [], suggested: ["product:1"] }), { now: at("2026-10-08T08:00:00Z") });
    assert.equal(await store.bizcityMarkConsultOrdered(T, [P], at("2026-10-09T09:00:00Z")), 0);
    assert.equal(await store.bizcityMarkConsultOrdered(T + 1, [P], at("2026-10-08T09:00:00Z")), 0, "tenant khác ⇒ không đổi");
  });
  it("chốt phiên im > 24 h: có gợi ý ⇒ declined, không ⇒ abandoned; retention xoá vết quá hạn", async () => {
    await store.bizcityRecordConsultTrace(ev({ belowThreshold: false, askNext: [], suggested: ["product:1"] }), { now: at("2026-10-07T08:00:00Z") });
    await store.bizcityRecordConsultTrace(ev({ personRef: "p:1111111111111111" }), { now: at("2026-10-07T08:00:00Z") });
    await store.bizcityRecordConsultTrace(ev({ personRef: "p:2222222222222222" }), { now: at("2026-10-09T08:00:00Z") });
    assert.equal(await store.bizcityFinalizeConsultTraces(at("2026-10-09T09:00:00Z")), 2);
    assert.deepEqual((await rows()).map((r) => r.outcome), ["declined", "abandoned", ""]);
    assert.equal(await store.bizcityPruneConsultTraces(ACC, 1, at("2026-10-09T09:00:00Z").getTime()), 2);
    assert.equal((await rows()).length, 1);
  });
});

describe("móc consult-turn ⇒ consult_traces (sink thật)", () => {
  it("bizcityConsultToolText ghi một dòng vết + meta.consult trên trục", async () => {
    const turn = await import("../agent/consult/consult-turn.js");
    const axis = { tenantId: T, accountId: ACC, role: "customer", contact: { platform: "zalo", platform_ref: "h:aaaaaaaaaaaaaaaa" }, mcpCalls: [{ tool: "commerce.search_products", ms: 1200, ok: true, degraded: false }], consult: { enabled: true, minScore: 60 } } as never;
    const result = { contract: "consult-result@1.0.0", domain: "product", items: [{ ref: "product:412", title: "Sữa A", facts: { group: "Sữa bột trẻ em" }, match: { score: 84, basis: "advice" }, next_tool: "order" }], ask_next: [] };
    const text = turn.bizcityConsultToolText(axis, "commerce.search_products", { need: { age: 2 } }, { ok: true, result: { structuredContent: { data: result } } } as never);
    assert.ok(text);
    const meta = (axis as { consultTrace?: { step_reached: number; ms: number; picked: string[]; next_tool: string } }).consultTrace!;
    assert.deepEqual([meta.step_reached, meta.ms, meta.picked, meta.next_tool], [4, 1200, ["product:412"], "order"]);
    for (let i = 0; i < 20 && (await rows()).length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    const [r] = await rows();
    assert.equal(r!.person_ref, "aaaaaaaaaaaaaaaa");
    assert.deepEqual(r!.suggested, ["product:412"]);
    assert.equal(r!.group_ref, "Sữa bột trẻ em");
  });
});

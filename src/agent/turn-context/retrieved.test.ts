/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-18/C-21/T-9 (doc 30 §6–§8) — the Scope Resolver FINDS for the turn's need (tier T6, doc_index lookup),
// without muddling the context: its own <Retrieved> block, always below conversation refs, never on deixis / codes / chit-chat / customer, a failing lookup never blocks.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildTurnContext, compactTurnContextXml, type HistoryRow, type TurnContextDeps } from "./build.js";
import { rankRetrieved, needOf } from "./need.js";
import { resolveScope, RETRIEVED_REF_MAX, scopeDiagOf } from "./scope.js";
import { TURN_CONTEXT_DEFAULTS, type TurnContextInput } from "./types.js";
import { validateTurnContextXml } from "./validate.js";

const OWNER = "a".repeat(64);
const NOW = new Date("2026-10-25T02:00:00Z");
const ROWS = [
  { ref_code: "TL-7180", kind: "biz.contract", title: "Hợp đồng thuê nhà mẫu", summary: "Mẫu cho thuê căn hộ 12 tháng", layer: "document", doc_date: "2026-10-01" },
  { ref_code: "TL-7001", kind: "common.document", title: "Hợp đồng dịch vụ du lịch", summary: "", layer: "document", doc_date: "2026-09-10" },
  { ref_code: "TL-7002", kind: "common.document", title: "Báo cáo doanh thu Q3", summary: "", layer: "document", doc_date: "2026-10-02" },
];

function input(text: string, over: Partial<TurnContextInput> = {}): TurnContextInput {
  return {
    tenantId: 4560, accountId: "100001", threadId: "8872247607042412101", userRef: OWNER, role: "owner", modes: ["notebook"], channel: "zalo", isGroup: false, traceId: "tr_0135",
    current: [{ id: "zmsg-cur", text, at: NOW.toISOString() }], now: NOW, settings: { ...TURN_CONTEXT_DEFAULTS }, ...over,
  };
}
function deps(o: { rows?: HistoryRow[]; retrieve?: TurnContextDeps["retrieve"]; calls?: { retrieve: number } } = {}): TurnContextDeps {
  const calls = o.calls ?? { retrieve: 0 };
  return {
    history: async () => o.rows ?? [],
    storedDocs: () => [],
    resolveAttachments: async (asks) => asks.map((x) => ({ fileName: x.fileName, code: "TL-7215", title: "Hợp đồng thanh toán tour", version: 2, root_ref: "TL-7215", ambiguous: false, source: "pack" as const })),
    activeJobs: async () => ({ jobs: [], hasMore: false, complete: true, lastCheckedAt: NOW.toISOString() }),
    packJobs: async () => [],
    sessionCompact: async () => null,
    retrieve: o.retrieve ?? (async () => (calls.retrieve++, ROWS)),
    tz: "Asia/Ho_Chi_Minh",
  };
}

describe("PHASE-0.135 Scope Resolver T6 — find for the need, without muddling the context", () => {
  it("R-1 the owner's contract sentence ⇒ ONE lookup; the register's sample comes back in <Retrieved> (code · score · why · lookup hint, no title); XML valid; diag.retrieved_refs", async () => {
    const calls = { retrieve: 0 };
    const r = await buildTurnContext(input("soạn cho anh cái hợp đồng thuê nhà"), deps({ calls }));
    assert.equal(calls.retrieve, 1);
    assert.match(r.xml, /<Retrieved for="[^"]*hợp đồng[^"]*" source="doc_index" coverage="(?:full|partial)" count="1" note="ứng viên tìm theo câu hỏi, CHƯA phải tài liệu đang bàn/);
    assert.match(r.xml, /<Ref code="TL-7180" kind="document" score="0\.\d\d" why="retrieve:terms[^"]*" lookup_hint="journal_get then read_document" \/>/);
    assert.ok(!r.xml.includes("Hợp đồng thuê nhà mẫu"), "no title / text in the XML (TC-3)");
    assert.ok(!r.xml.includes("TL-7001") && !r.xml.includes("TL-7002"), "a one-term hit is noise, dropped");
    assert.deepEqual(validateTurnContextXml(r.xml).valid, true, JSON.stringify(validateTurnContextXml(r.xml)));
    assert.deepEqual(r.diag.retrieved_refs, ["TL-7180"]);
    assert.ok(!r.diag.refs.includes("TL-7180"), "never mixed into diag.refs (TCA-2 / doc_ref)");
    assert.ok(r.diag.block_tokens?.retrieved && r.diag.block_tokens.retrieved > 0);
    assert.ok(r.diag.source_checks.some((c) => c.source === "retrieve" && c.status === "ok"));
    assert.match(compactTurnContextXml(r), /<Retrieved /, "the chat prompt's compact form carries it too");
  });

  it("R-2 (L1) deixis, codes, status, chit-chat ⇒ no lookup at all, XML byte-identical to a build without the lookup", async () => {
    for (const t of ["sửa bản đó thêm điều khoản phạt", "tóm tắt TL-7251", "tới đâu rồi em", "chào em", "ok"]) {
      const calls = { retrieve: 0 };
      const withLookup = await buildTurnContext(input(t), deps({ calls }));
      const without = await buildTurnContext(input(t), { ...deps(), retrieve: undefined } as TurnContextDeps);
      assert.equal(calls.retrieve, 0, t);
      assert.ok(!withLookup.xml.includes("<Retrieved"), t);
      assert.equal(withLookup.xml.replace(/build_ms="\d+"/, ""), without.xml.replace(/build_ms="\d+"/, ""), t);
      assert.equal(withLookup.diag.retrieved_refs, undefined, t);
    }
  });

  it("R-3 (L1) an attachment on screen that already answers the need ⇒ the lookup's rows are not shown", async () => {
    const rows: HistoryRow[] = [{ id: 1, role: "user", content: "[gửi kèm file Hop-dong-thue-nha.docx]", createdAt: new Date(NOW.getTime() - 60_000).toISOString(), senderId: "uid-owner", externalId: "zmsg-1" }];
    const d = { ...deps({ rows }), resolveAttachments: async (asks: readonly { fileName: string }[]) => asks.map((x) => ({ fileName: x.fileName, code: "TL-7300", title: "Hợp đồng thuê nhà bản ký", version: 1, root_ref: "TL-7300", ambiguous: false, source: "pack" as const })) } as TurnContextDeps;
    const r = await buildTurnContext(input("soạn cho anh cái hợp đồng thuê nhà"), d);
    assert.ok(!r.xml.includes("<Retrieved"), r.xml);
    assert.ok(r.xml.includes("TL-7300"));
  });

  it("R-4 (L4) a customer turn never looks up and never gets <Retrieved>", async () => {
    const calls = { retrieve: 0 };
    const r = await buildTurnContext(input("hợp đồng thuê nhà giá bao nhiêu", { role: "customer", userRef: "" }), deps({ calls }));
    assert.equal(calls.retrieve, 0);
    assert.ok(!r.xml.includes("<Retrieved"));
  });

  it("R-5 (TC-1/TC-7) a lookup that throws or is slow ⇒ one source_checks row 'unavailable', no <Retrieved>, the turn still builds", async () => {
    const r = await buildTurnContext(input("soạn cho anh cái hợp đồng thuê nhà"), deps({ retrieve: async () => { throw new Error("pack gone"); } }));
    assert.ok(!r.xml.includes("<Retrieved"));
    assert.ok(r.diag.source_checks.some((c) => c.source === "retrieve" && c.status === "unavailable"));
    const slow = await buildTurnContext(input("soạn cho anh cái hợp đồng thuê nhà"), { ...deps({ retrieve: () => new Promise(() => {}) }), timeouts: { retrieve: 20 } });
    assert.ok(!slow.xml.includes("<Retrieved"));
    assert.ok(slow.diag.source_checks.some((c) => c.source === "retrieve" && c.status === "unavailable" && /timeout/.test(c.detail ?? "")));
  });

  it("R-6 (L1) T6 never outranks a conversation ref: ref part ≤ 45, five slots, why codes shaped ^[a-z_]+:[a-z_]+$, a code on screen is not added twice", () => {
    const res = resolveScope({
      text: "soạn hợp đồng thuê nhà", currentMessageId: "m2", messageIds: ["m1", "m2"], attachments: [], jobs: [], docRef: null,
      references: [{ kind: "document", journal_ref: "TL-1", version_ref: null, source_message_ref: "m1", retrieval: "x" }],
      retrieved: [{ ref: "TL-7180", kind: "document", score: 1, why: ["retrieve:terms", "Bad Code"] }, { ref: "TL-1", kind: "document", score: 1, why: ["retrieve:terms"] }],
    });
    const t6 = res.candidates.find((c) => c.ref === "TL-7180")!;
    const win = res.candidates.find((c) => c.ref === "TL-1")!;
    assert.ok(t6.parts.ref <= RETRIEVED_REF_MAX);
    assert.ok(win.score >= t6.score, `${win.score} ≥ ${t6.score}`);
    assert.equal(res.candidates.filter((c) => c.ref === "TL-1").length, 1);
    assert.ok(t6.why.every((w) => /^[a-z_]+:[a-z_]+$/.test(w)), JSON.stringify(t6.why));
    assert.ok(t6.why.includes("ref:retrieved"));
    assert.equal(scopeDiagOf(res).top.find((x) => x.ref === "TL-7180")!.parts.length, 5);
  });

  it("R-7 rankRetrieved: share of main terms + person / kind / date; rows on screen skipped; ≤ 3", () => {
    const n = needOf("gửi lại báo giá tháng trước cho chị Lan", NOW);
    const rows = [
      { ref_code: "TL-1", kind: "biz.quote", title: "Báo giá thiết kế chị Lan", summary: "", layer: "document", doc_date: "2026-09-15" },
      { ref_code: "TL-2", kind: "biz.quote", title: "Báo giá in ấn", summary: "", layer: "document", doc_date: "2026-07-01" },
      { ref_code: "TL-3", kind: "common.document", title: "Biên bản họp", summary: "", layer: "document", doc_date: "2026-09-20" },
      { ref_code: "TL-4", kind: "biz.quote", title: "Báo giá chị Lan cũ", summary: "", layer: "document", doc_date: "2026-09-02" },
    ];
    const out = rankRetrieved(n, rows, new Set(["TL-4"]));
    assert.equal(out[0]!.ref, "TL-1");
    assert.ok(out[0]!.why.includes("retrieve:person") && out[0]!.why.includes("retrieve:time"));
    assert.ok(!out.some((r) => r.ref === "TL-3" || r.ref === "TL-4"));
    assert.ok(out.length <= 3);
  });
});

/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 12:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 T-8 (doc 30 §5) — bộ câu hỏi mẫu có đáp án + đo độ trúng của scope ở cell: need@1 (có nên tìm, người, loại) và
// rankRetrieved (precision@3 · recall@5 · trúng ở hạng 1) trên một chỉ mục mẫu. Chạy local (R-DIAG-LOCAL), không gọi site, không gọi model.
//   node --import tsx --import ./scripts/test-preload.mjs --test src/agent/turn-context/scope-eval.test.ts
//   SCOPE_EVAL_FILE=_notes/scope-eval/real.json …   ⇒ chấm thêm bộ câu THẬT đã gán đáp án (cùng dạng SEED: { now, corpus[], cases[] })
// Sàn (FLOOR) = số đo hôm nay: mã thay đổi làm tụt số ⇒ test đỏ; nâng sàn khi sửa được ca trượt (KNOWN_MISSES ghi rõ ca nào còn trượt và vì sao).
// Bề mặt vault / KG không đo ở đây: chúng được gộp ở site (journal.find `fuse`, S-3) — đo bằng JournalFuseS135Test.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { needOf, rankRetrieved } from "./need.js";

type Row = { ref_code: string; kind: string; title: string; summary?: string; layer?: string; doc_date?: string };
type Case = { id: string; q: string; search: boolean; person?: string; gold: string[] };
type EvalSet = { now: string; corpus: Row[]; cases: Case[] };

const SEED: EvalSet = {
  now: "2026-10-25T05:00:00Z",
  corpus: [
    { ref_code: "TL-7180", kind: "common.document", layer: "document", title: "Hợp đồng thuê nhà - chị Lan", summary: "Hợp đồng thuê nhà 12 tháng, bên thuê chị Lan", doc_date: "2026-09-12" },
    { ref_code: "TL-7181", kind: "common.document", layer: "document", title: "Hợp đồng thuê nhà mẫu", summary: "mẫu hợp đồng thuê nhà để điền", doc_date: "2026-08-01" },
    { ref_code: "TL-7201", kind: "common.document", layer: "document", title: "Hợp đồng thuê kho Bình Dương", summary: "thuê kho 500m2", doc_date: "2026-09-20" },
    { ref_code: "TL-7300", kind: "common.document", layer: "document", title: "Báo giá sơn nước - anh Tuấn", summary: "báo giá sơn nước cho anh Tuấn", doc_date: "2026-10-24" },
    { ref_code: "TL-7301", kind: "common.document", layer: "document", title: "Báo giá gạch ốp lát", summary: "bảng giá gạch", doc_date: "2026-10-10" },
    { ref_code: "TL-7400", kind: "common.photo", layer: "document", title: "Ảnh công trình quận 7", summary: "ảnh tiến độ công trình quận 7", doc_date: "2026-10-22" },
    { ref_code: "TL-7401", kind: "common.photo", layer: "document", title: "Ảnh công trình Thủ Đức", summary: "ảnh công trình", doc_date: "2026-10-01" },
    { ref_code: "TL-7500", kind: "common.note", layer: "document", title: "Quy trình bán hàng", summary: "các bước bán hàng cho nhân viên mới", doc_date: "2026-07-03" },
    { ref_code: "TL-7600", kind: "fin.debt", layer: "document", title: "Công nợ chị Hoa", summary: "chị Hoa còn nợ 5 triệu", doc_date: "2026-10-18" },
    { ref_code: "TL-7601", kind: "fin.cash", layer: "twin_sheet", title: "Sổ thu chi tháng 10", summary: "thu chi cửa hàng tháng 10", doc_date: "2026-10-20" },
    { ref_code: "TL-7700", kind: "common.document", layer: "document", title: "Biên bản họp khách Minh Long", summary: "biên bản họp với khách Minh Long về đơn hàng", doc_date: "2026-10-15" },
    { ref_code: "TL-7800", kind: "common.sheet", layer: "twin_sheet", title: "Danh sách khách hàng tiềm năng", summary: "khách hàng tiềm năng quý 4", doc_date: "2026-10-05" },
    { ref_code: "JB-120", kind: "job", layer: "job", title: "Soạn hợp đồng thuê nhà chị Lan", summary: "việc soạn hợp đồng", doc_date: "2026-09-12" },
  ],
  cases: [
    { id: "doc-person", q: "tìm lại hợp đồng thuê nhà của chị Lan", search: true, person: "Lan", gold: ["TL-7180"] },
    { id: "doc-time", q: "hợp đồng thuê nhà tháng trước đâu em", search: true, gold: ["TL-7180"] },
    { id: "doc-sample", q: "tìm mẫu hợp đồng thuê nhà", search: true, gold: ["TL-7181"] },
    { id: "doc-kho", q: "hợp đồng thuê kho ở đâu", search: true, gold: ["TL-7201"] },
    { id: "quote-person-time", q: "báo giá sơn nước gửi anh Tuấn hôm qua", search: true, person: "Tuấn", gold: ["TL-7300"] },
    { id: "photo-week", q: "ảnh công trình quận 7 tuần này", search: true, gold: ["TL-7400"] },
    { id: "note-where", q: "file quy trình bán hàng ở đâu", search: true, gold: ["TL-7500"] },
    { id: "debt", q: "chị Hoa còn nợ bao nhiêu", search: true, person: "Hoa", gold: ["TL-7600"] },
    { id: "ledger-month", q: "cho anh xem sổ thu chi tháng 10", search: true, gold: ["TL-7601"] },
    { id: "minutes-company", q: "tìm biên bản họp với khách Minh Long", search: true, gold: ["TL-7700"] },
    { id: "minutes-bare", q: "biên bản họp với khách Minh Long", search: true, gold: ["TL-7700"] },
    { id: "deixis", q: "bản đó gửi lại anh", search: false, gold: [] },
    { id: "code", q: "gửi lại TL-7180", search: false, gold: [] },
    { id: "ack", q: "ok em", search: false, gold: [] },
    { id: "greeting", q: "chào em, hôm nay thế nào", search: false, gold: [] },
    { id: "status", q: "việc soạn hợp đồng xong chưa", search: false, gold: [] },
  ],
};

/**
 * ca còn trượt (đo thật, không đoán) — nâng sàn khi sửa. Lần đo đầu 2026-10-25 12:50 PM: search-gate 0.938 · precision@3 0.708 · recall@5 0.727 · hit@1 0.455, trượt doc-sample /
 * minutes-company / minutes-bare (term nhiều chữ chỉ khớp liền cụm; "biên bản" không phải từ hỏi), ledger-month ("sổ thu chi" ⇒ chỉ "thu", trúng nhầm "Thủ Đức"), JB- đứng trên
 * tài liệu khi bằng điểm. Đã sửa ở need.ts cùng ngày ⇒ danh sách rỗng. Còn lại (không phải trượt): hạng 2–3 là tài liệu cùng loại (mẫu, báo giá khác) ⇒ precision@3 < 1.
 */
const KNOWN_MISSES: Record<string, string> = {};

type CaseResult = { id: string; searchOk: boolean; personOk: boolean | null; top: string[]; p3: number | null; r5: number | null; hit1: boolean | null };

function evaluate(set: EvalSet): { rows: CaseResult[]; search_acc: number; person_acc: number | null; p3: number | null; r5: number | null; hit1: number | null } {
  const now = new Date(set.now);
  const rows: CaseResult[] = set.cases.map((c) => {
    const need = needOf(c.q, now);
    // the cell searches only when need.search (C-18): no search ⇒ nothing retrieved
    const top = need.search ? rankRetrieved(need, set.corpus, new Set(), 5).map((r) => r.ref) : [];
    const gold = new Set(c.gold);
    const t3 = top.slice(0, 3);
    return {
      id: c.id,
      searchOk: need.search === c.search,
      personOk: c.person ? need.person === c.person : null,
      top,
      // precision over what was returned (an empty answer is a recall miss, not a precision one)
      p3: gold.size && t3.length ? t3.filter((r) => gold.has(r)).length / t3.length : null,
      r5: gold.size ? top.filter((r) => gold.has(r)).length / gold.size : null,
      hit1: gold.size ? gold.has(top[0] ?? "") : null,
    };
  });
  const mean = (xs: (number | boolean | null)[]) => {
    const v = xs.filter((x): x is number | boolean => x !== null).map(Number);
    return v.length ? Math.round((1000 * v.reduce((a, b) => a + b, 0)) / v.length) / 1000 : null;
  };
  return { rows, search_acc: mean(rows.map((r) => r.searchOk)) ?? 0, person_acc: mean(rows.map((r) => r.personOk)), p3: mean(rows.map((r) => r.p3)), r5: mean(rows.map((r) => r.r5)), hit1: mean(rows.map((r) => r.hit1)) };
}

function report(name: string, e: ReturnType<typeof evaluate>): void {
  console.log(`\n[scope-eval ${name}] search-gate ${e.search_acc} · person ${e.person_acc} · precision@3 ${e.p3} · recall@5 ${e.r5} · hit@1 ${e.hit1}`);
  for (const r of e.rows) if (!r.searchOk || r.personOk === false || r.r5 === 0 || (r.p3 !== null && r.p3 < 1)) console.log(`  ✗ ${r.id}: search ${r.searchOk ? "ok" : "SAI"} · person ${r.personOk} · top ${r.top.join(",") || "-"}`);
}

// đo 2026-10-25 12:52 PM trên SEED (16 ca) sau khi sửa: đổi mã làm tụt dưới đây ⇒ đỏ
const FLOOR = { search_acc: 1, person_acc: 1, p3: 0.788, r5: 1, hit1: 1 };

describe("scope-eval@1 (T-8)", () => {
  it("SEED: the numbers stay at or above today's floor", () => {
    const e = evaluate(SEED);
    report("SEED", e);
    for (const k of Object.keys(FLOOR) as (keyof typeof FLOOR)[]) assert.ok((e[k] ?? 0) >= FLOOR[k], `${k} ${e[k]} < floor ${FLOOR[k]}`);
  });

  it("the known misses are exactly the ones listed (a fixed miss ⇒ raise the floor and drop it from the list)", () => {
    const missed = evaluate(SEED).rows.filter((r) => !r.searchOk || r.r5 === 0).map((r) => r.id).sort();
    assert.deepEqual(missed, Object.keys(KNOWN_MISSES).sort());
  });

  it("no search case ever retrieves (deixis, a code, an ack, a status question)", () => {
    for (const r of evaluate(SEED).rows.filter((x) => SEED.cases.find((c) => c.id === x.id)!.search === false)) assert.deepEqual(r.top, [], r.id);
  });

  it("a real labelled set, when given (SCOPE_EVAL_FILE), is scored and printed — no floor", { skip: !process.env.SCOPE_EVAL_FILE }, () => {
    const set = JSON.parse(readFileSync(String(process.env.SCOPE_EVAL_FILE), "utf8")) as EvalSet;
    report(String(process.env.SCOPE_EVAL_FILE), evaluate(set));
  });
});

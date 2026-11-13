import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { loadExecutorRegistry } from "../../executors/executor-registry.js";
import type { Intent } from "./intent.js";
import { buildToolIndex } from "./tool-index.js";
import {
  buildOptions,
  bumpRounds,
  cardText,
  isAgreeWord,
  clearClarify,
  peekCard,
  rememberCard,
  resolveReply,
  roundsOf,
  shouldClarify,
  takeCard,
  type ClarifyCard,
} from "./clarify.js";

// [2026-10-19 03:41 PM Johnny Chu - Chu Hoàng Anh] doc 122 W3 — làm rõ như bác sĩ: khi nào hỏi, hỏi gì (lựa chọn THẬT), hiểu "1" / "1 và 3" / "excel" / "thôi" bằng mã, tối đa 2 vòng
const { executors } = loadExecutorRegistry();
const tools: Record<string, { description: string }> = {};
for (const e of executors) for (const k of e.cell_tools) tools[k] = { description: e.label };
const index = buildToolIndex(tools, executors);
const it_ = (kind: Intent["kind"], ambiguity: Intent["ambiguity"], groups: string[], confidence = 0.9): Intent => ({
  kind,
  ambiguity,
  confidence,
  tasks: groups.map((g) => ({ goal: g, group: g as never, after: null })),
});
const card = (labels: [string, string][]): ClarifyCard => ({ request: "tìm chủ đề dinh dưỡng cho người bệnh gout", round: 1, at: Date.now(), options: labels.map(([tool, label], i) => ({ n: i + 1, tool, label })) });
const C = card([["search_scholar", "Tìm bài báo khoa học"], ["create_excel_file", "Tạo file Excel thực đơn"], ["notebook_remember", "Lưu vào ghi chú"], ["", "Trả lời ngay trong chat"]]);

beforeEach(() => clearClarify());

describe("clarify — khi nào hỏi", () => {
  it("C1 ambiguous 'which_tool' / 'scope' + a request + no dominant tool ⇒ ask; 'none' / 'missing_slot' / chat / status ⇒ never", () => {
    const text = "giúp anh về chủ đề dinh dưỡng cho người bệnh gout";
    const pool = index.filter((e) => ["research", "document", "notebook"].includes(e.group ?? ""));
    assert.equal(shouldClarify({ intent: it_("do", "scope", ["research"]), text, index: pool, rounds: 0 }), true);
    assert.equal(shouldClarify({ intent: it_("multi", "which_tool", ["research"]), text, index: pool, rounds: 1 }), true);
    for (const a of ["none", "missing_slot"] as const) assert.equal(shouldClarify({ intent: it_("do", a, ["research"]), text, index: pool, rounds: 0 }), false, a);
    for (const k of ["chat", "status", "unclear"] as const) assert.equal(shouldClarify({ intent: it_(k, "scope", ["research"]), text, index: pool, rounds: 0 }), false, k);
    assert.equal(shouldClarify({ intent: null, text, index: pool, rounds: 0 }), false);
  });

  it("C2 a DOMINANT tool means DO, not ask (ca 12795): 'tạo file excel danh sách lớp học' stays a doing even if the model says ambiguous", () => {
    const pool = index.filter((e) => e.group === "document");
    assert.equal(shouldClarify({ intent: it_("do", "which_tool", ["document"]), text: "ok, tạo file excel danh sách lớp học nhé", index: pool, rounds: 0 }), false);
  });

  it("C3 the spiral has at most 2 rounds; a bump per question, reset restarts it", () => {
    const text = "giúp anh về chủ đề dinh dưỡng";
    const pool = index.filter((e) => e.group === "research");
    assert.equal(bumpRounds("a:t"), 1);
    assert.equal(bumpRounds("a:t"), 2);
    assert.equal(roundsOf("a:t"), 2);
    assert.equal(shouldClarify({ intent: it_("do", "scope", ["research"]), text, index: pool, rounds: roundsOf("a:t") }), false);
    assert.equal(roundsOf("other:t"), 0);
  });
});

describe("clarify — hỏi gì", () => {
  it("C4 options are REAL candidates (distinct labels, ≤ 4), 'scope' adds the answer-in-chat way out, < 2 options ⇒ no card", () => {
    const text = "tìm hiểu giúp anh về dinh dưỡng, nghiên cứu khoa học, tạo excel thực đơn, ghi chú lại";
    const o = buildOptions({ text, index, groups: ["research", "document", "notebook"], intent: it_("multi", "scope", ["research", "document", "notebook"]) });
    assert.ok(o.length >= 2 && o.length <= 4, JSON.stringify(o));
    assert.equal(o.at(-1)!.tool, "");
    assert.equal(new Set(o.map((x) => x.label)).size, o.length);
    assert.deepEqual(o.map((x) => x.n), o.map((_, i) => i + 1));
    const lone = buildOptions({ text: "xyz không liên quan", index, groups: ["research"], intent: it_("do", "which_tool", ["research"]) });
    assert.deepEqual(lone, []);
  });

  it("C5 tools that `require` a file or are blocked are never offered", () => {
    const o = buildOptions({ text: "gắn thẻ ghi chú cho file vừa gửi", index, groups: ["notebook"], intent: it_("do", "which_tool", ["notebook"]), blocked: new Set(["notebook_remember"]) });
    assert.equal(o.some((x) => x.tool === "journal_note" || x.tool === "notebook_remember"), false);
  });

  it("C6 the card text carries the request and every option, numbered", () => {
    const t = cardText("tìm chủ đề dinh dưỡng cho người bệnh gout", C.options);
    assert.match(t, /^Việc «tìm chủ đề dinh dưỡng cho người bệnh gout» em làm được theo mấy hướng/);
    // [2026-10-21 12:40 PM Johnny Chu - Chu Hoàng Anh] R-ASK-SUGGEST: option 1 is the suggestion, and the card says "ok" picks it
    assert.match(t, /\n1\. Tìm bài báo khoa học \(em đề xuất\)\n2\. Tạo file Excel thực đơn\n3\. Lưu vào ghi chú\n4\. Trả lời ngay trong chat\n/);
    assert.match(t, /Anh nhắn "ok" hoặc "1" là em làm theo đề xuất/);
  });

  it("C7 R-ASK-SUGGEST: 'ok / ừ / đồng ý' picks the suggested option (no model); 'ok nhưng…' is not an agreement", () => {
    for (const ok of ["ok", "Ok em", "ừ", "đồng ý", "chốt"]) {
      const r = resolveReply(ok, C);
      assert.deepEqual(r.kind === "pick" ? r.options.map((o) => o.n) : r.kind, [1], ok);
    }
    assert.equal(isAgreeWord("ok nhưng làm Excel"), false);
  });
});

describe("clarify — hiểu câu trả lời (không gọi model)", () => {
  const pick = (t: string) => {
    const r = resolveReply(t, C);
    return r.kind === "pick" ? r.options.map((o) => o.n) : r.kind;
  };
  it("C7 numbers in every Vietnamese way", () => {
    assert.deepEqual(pick("1"), [1]);
    assert.deepEqual(pick("số 2"), [2]);
    assert.deepEqual(pick("cái 3 nhé"), [3]);
    assert.deepEqual(pick("1 và 3"), [1, 3]);
    assert.deepEqual(pick("1,3"), [1, 3]);
    assert.deepEqual(pick("2 + 1"), [2, 1]);
    assert.deepEqual(pick("1 với 2 đi"), [1, 2]);
    assert.deepEqual(pick("cái đầu"), [1]);
    assert.deepEqual(pick("cái thứ hai"), [2]);
    assert.deepEqual(pick("tất cả"), [1, 2, 3, 4]);
  });
  it("C8 a word that belongs to exactly ONE option picks it ('excel', 'ghi chú', 'bài báo')", () => {
    assert.deepEqual(pick("excel"), [2]);
    assert.deepEqual(pick("lưu ghi chú đi"), [3]);
    assert.deepEqual(pick("bài báo khoa học"), [1]);
  });
  it("C9 'thôi / không' declines; out-of-range numbers, a long new request or unrelated words are NOT a reply", () => {
    assert.equal(pick("thôi"), "decline");
    assert.equal(pick("không cần đâu"), "decline");
    assert.equal(pick("7"), "none");
    assert.equal(pick("nhắc anh 8h sáng mai gọi chị Lan để chốt hợp đồng thuê nhà cho khách hàng mới"), "none");
    assert.equal(pick("hôm nay trời đẹp"), "none");
    assert.equal(pick(""), "none");
  });
});

describe("clarify — thẻ chờ", () => {
  it("C10 a card is read once and expires after 15 minutes", () => {
    const now = 1_000_000;
    rememberCard("a:t", { request: "x", options: C.options, round: 1 }, now);
    assert.ok(peekCard("a:t", now + 14 * 60_000));
    assert.equal(peekCard("a:t", now + 16 * 60_000), undefined);
    rememberCard("a:t", { request: "x", options: C.options, round: 1 }, now);
    assert.ok(takeCard("a:t", now + 1000));
    assert.equal(takeCard("a:t", now + 2000), undefined);
  });
});

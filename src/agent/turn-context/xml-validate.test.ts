/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:14 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B9 (S6) — escape of text AND attribute values, the self-written validator (well-formed + element set),
// the budget (oldest first, preserved + pinned kept), the redaction (no words, no phone, no hash; codes kept), the settings clamp + cross rule.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clipText, estimateTokens, fitBudget } from "./budget.js";
import { redactTurnContextXml } from "./redact.js";
import { normalizeTurnContextSettings } from "./settings.js";
import { validateTurnContextXml, validateXmlFragment } from "./validate.js";
import { attrs, escAttr, escText } from "./xml.js";

const DOC = (inner: string) => `<TurnContext contract="turn-context@1.0.0" turn_id="t">\n<Identity role="owner" />\n${inner}\n<RecentMessages limit="20" count="0" />\n<References count="0" />\n<ContextScope scope="own" />\n</TurnContext>`;

describe("xml escape (TC-4)", () => {
  it("text and attribute values are escaped; control chars are dropped; null attributes left out", () => {
    assert.equal(escText('a < b & c > "d"\u0001'), 'a &lt; b &amp; c &gt; "d"');
    assert.equal(escAttr(`x"y'z<\n`), "x&quot;y&apos;z&lt; ");
    assert.equal(attrs({ a: 1, b: null, c: undefined, d: true, e: 'q"' }), ' a="1" d="true" e="q&quot;"');
  });
});

describe("validateTurnContextXml (no dependency)", () => {
  it("accepts a well-formed document with nested opaque contracts", () => {
    const v = validateTurnContextXml(DOC('<Request><yeu_cau kind="single"><loi_goc>x &amp; y</loi_goc></yeu_cau></Request>'));
    assert.ok(v.valid, v.errors.join(","));
  });
  it("refuses broken / injected structure", () => {
    const bad: [string, RegExp][] = [
      [DOC("<Request><yeu_cau></Request>"), /mismatch/],
      [DOC('<Identity role="owner" />'), /count_Identity/],
      [DOC('<Bogus x="1" />'), /child_not_allowed/],
      [DOC('<Request x="a<b" />'), /lt_in_attr/],
      [DOC("<Request>a & b</Request>"), /bad_entity_in_text/],
      [DOC("<!-- c -->"), /markup_declaration/],
      ['<TurnContext contract="turn-context@1.0.0"><Identity role="admin" /><RecentMessages /><References /><ContextScope /></TurnContext>', /identity_role_invalid/],
      ['<Other contract="x" />', /root_is_Other/],
      [`${DOC("")}<x/>`, /more_than_one_root/],
      [DOC('<RecentMessages limit="1"><Message id="m" role="user">bare text</Message></RecentMessages>'), /text_in_Message|count_RecentMessages/],
    ];
    for (const [x, re] of bad) {
      const v = validateTurnContextXml(x);
      assert.equal(v.valid, false, x);
      assert.ok(v.errors.some((e) => re.test(e)), `${re} in ${v.errors.join(",")}`);
    }
  });
  it("fragments: several roots allowed, still well-formed only", () => {
    assert.ok(validateXmlFragment('<a x="1"/><b>t</b>').valid);
    assert.equal(validateXmlFragment("<a><b></a>").valid, false);
  });
});

describe("fitBudget (TC-9)", () => {
  type M = { id: number; text: string; current?: boolean };
  const render = (kept: readonly M[]) => kept.map((m) => `<m>${m.text}</m>`).join("");
  it("drops the oldest first, keeps the preserved newest and the pinned current item, re-renders whole", () => {
    const items: M[] = Array.from({ length: 10 }, (_, i) => ({ id: i, text: "x".repeat(100) }));
    items.push({ id: 99, text: "now", current: true });
    const r = fitBudget(items, { budget: 200, preserveLatest: 3, render, isPinned: (m) => !!m.current });
    assert.deepEqual(r.kept.map((m) => m.id), items.slice(-r.kept.length).map((m) => m.id), "a suffix: only the oldest went");
    assert.ok(r.kept.length < items.length && estimateTokens(r.xml) <= 200);
    assert.ok(r.kept.some((m) => m.id === 99) && r.kept.filter((m) => m.id !== 99).length >= 3);
    assert.ok(r.truncated);
    assert.equal(r.tokens, estimateTokens(r.xml));
  });
  it("shrinks the preserved set as a last resort; clipText never cuts a surrogate pair", () => {
    const r = fitBudget([{ id: 1, text: "y".repeat(5000) }], { budget: 100, preserveLatest: 6, render, shrink: (m) => ({ ...m, text: clipText(m.text, 50).text }) });
    assert.ok(r.xml.length < 200 && r.truncated);
    assert.equal(clipText("😀😀😀", 2).text, "😀…");
  });
});

describe("redactTurnContextXml (TC-11)", () => {
  it("every text body, filename and title goes; phone / 64-hex / long ids are masked; codes stay", () => {
    const x = `<TurnContext contract="turn-context@1.0.0"><Identity role="owner" /><RecentMessages limit="2" count="1"><Message id="msg_1" role="user"><Text>gọi 0912 345 678 hoặc +84912345678</Text><Attachment journal_ref="TL-7" filename="luong-nhan-vien.xlsx" lookup_hint="journal_get(ref=TL-7)" /></Message></RecentMessages><ActiveJobs><Job id="job_1" title="Trả lương" thread_ref="${"f".repeat(64)}" /></ActiveJobs><References count="0" /><ContextScope scope="own" /></TurnContext>`;
    const r = redactTurnContextXml(x);
    assert.ok(!/0912|84912|luong-nhan|Trả lương|f{64}/.test(r), r);
    assert.ok(r.includes("TL-7") && r.includes("job_1") && r.includes("[đã che]"));
    assert.ok(redactTurnContextXml("<a>8872247607042412101</a>").includes("[đã che]"));
    assert.equal(redactTurnContextXml('<a uid="8872247607042412101" />'), '<a uid="***" />');
  });
});

describe("normalizeTurnContextSettings (TC-12)", () => {
  it("clamps every value and keeps preserve ≤ maxRecent; broken values ⇒ defaults", () => {
    const s = normalizeTurnContextSettings({ enabled: false, maxRecent: 4, preserveLatest: 20, tokenBudget: 99, jobLimit: 900, includeJobs: "x", diagRetentionH: -3 });
    assert.deepEqual(s, { enabled: false, maxRecent: 4, preserveLatest: 4, tokenBudget: 500, jobLimit: 50, includeJobs: true, diagRetentionH: 0, reviveWindowH: 24, snapshotH: 0 }); // [2026-10-24 04:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B14: + reviveWindowH
    assert.equal(normalizeTurnContextSettings({ maxRecent: "abc" }).maxRecent, 20);
  });
});

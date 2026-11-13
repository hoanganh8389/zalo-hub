/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-C2 — view "⑨ Ca nghiệp vụ": rows / KPIs from the case-feedback@1 fixture, defensive parsing, masking.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { caseKpis, caseQuery, caseRows, fmtRate, maskPhoneLike, normalizeCaseBoard, rateTone, roleSplit } from "./ops-cases-model";

const fixture = JSON.parse(readFileSync(new URL("../../../contracts/fixtures/s145/case-feedback.v1.json", import.meta.url), "utf8")) as { scoreboard_response: unknown };

describe("PHASE-0.145 S145-C2 ⑨ Ca nghiệp vụ model", () => {
  it("reads the fixture scoreboard_response: one case, rate, by-role split", () => {
    const b = normalizeCaseBoard(fixture.scoreboard_response);
    assert.equal(b.days, 30);
    assert.equal(b.round, "pilot-0145-w1");
    assert.equal(b.cases.length, 1);
    const c = b.cases[0]!;
    assert.equal(c.case, "B145-15");
    assert.equal(c.votes, 6);
    assert.equal(c.rate, 91.7);
    assert.equal(c.low_confidence, false);
    assert.deepEqual(c.by_role.staff, { votes: 2, rate: 75 });
    const k = caseKpis(b);
    assert.equal(k.ballots, 6, "no ballots field ⇒ sum of votes");
    assert.equal(k.respondents, null, "unknown stays unknown, never guessed");
    assert.equal(k.alarms, 0);
    assert.deepEqual(k.by_role.map((r) => [r.role, r.votes, r.rate]), [["number_owner", 2, 100], ["staff", 2, 75], ["admin", 1, 100], ["tester", 1, 100]]);
  });

  it("is defensive: junk, {data:…}, missing fields, unknown roles and a days value above 30", () => {
    assert.deepEqual(normalizeCaseBoard(null).cases, []);
    assert.deepEqual(normalizeCaseBoard("x").cases, []);
    const b = normalizeCaseBoard({ data: { days: 90, cases: [{ case: "B145-02", votes: 3, by_role: { guest: { votes: 9, rate: 0 }, staff: { votes: "2", rate: "50" } } }, { votes: 4 }] } });
    assert.equal(b.days, 30);
    assert.equal(b.cases.length, 1, "a row without a case code is dropped");
    assert.equal(b.cases[0]!.low_confidence, true, "< 5 votes and no flag ⇒ low confidence");
    assert.equal(b.cases[0]!.rate, null);
    assert.deepEqual(Object.keys(b.cases[0]!.by_role), ["staff"], "unknown role keys are not drawn");
    assert.deepEqual(b.cases[0]!.by_role.staff, { votes: 2, rate: 50 });
  });

  it("masks anything phone-like in every text it shows", () => {
    assert.equal(maskPhoneLike("gọi 0912 345 678 nhé"), "gọi *** nhé");
    assert.equal(maskPhoneLike("uid 1711111111111"), "uid ***");
    assert.equal(maskPhoneLike("B145-15"), "B145-15", "case codes stay");
    const b = normalizeCaseBoard({ cases: [{ case: "B145-01", title: "Gửi cho +84 912 345 678", votes: 1 }], rounds: [{ id: "r1", name: "Đợt 0987654321" }] });
    assert.equal(b.cases[0]!.title, "Gửi cho ***");
    assert.equal(b.rounds[0]!.name, "Đợt ***");
  });

  it("tone: few votes or no rate ⇒ grey; else ≥ 85 green, ≥ 60 amber, below red", () => {
    assert.equal(rateTone(95, true), "grey");
    assert.equal(rateTone(null, false), "grey");
    assert.equal(rateTone(85, false), "green");
    assert.equal(rateTone(60, false), "amber");
    assert.equal(rateTone(59.9, false), "red");
    assert.equal(fmtRate(null), "—");
    assert.equal(fmtRate(91.66), "91.7%");
  });

  it("role split weights every vote the same (D145-17) and alarms sort first", () => {
    const b = normalizeCaseBoard({
      cases: [
        { case: "B145-25", votes: 5, rate: 100, by_role: { staff: { votes: 1, rate: 100 } } },
        { case: "B145-18", votes: 2, rate: 50, alarm: true, by_role: { staff: { votes: 3, rate: 0 } } },
      ],
    });
    assert.deepEqual(roleSplit(b.cases).staff, { votes: 4, rate: 25 });
    assert.deepEqual(caseRows(b).map((r) => r.case), ["B145-18", "B145-25"]);
    assert.equal(caseKpis(b).alarms, 1);
  });

  it("query: days capped to 1…30, empty round / tenant dropped", () => {
    assert.equal(caseQuery({}), "?days=30");
    assert.equal(caseQuery({ days: 90, round: "pilot-0145-w1", tenant: "41" }), "?days=30&round=pilot-0145-w1&tenant=41");
    assert.equal(caseQuery({ days: 0, round: "" }), "?days=1");
  });
});

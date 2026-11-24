import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chipTone, dayRows, fmtK, fmtScore, funnelWidths, normalizeTurnHash, partHeights, scopeXmlOf, sourceWorker, todayLocal, tokenSegments } from "./turn-context-scope-model";
import { parseTcUrl, patchTcSearch } from "./turn-context-url";
import type { TcScopeDayItem } from "../turn-context-api";

// [2026-10-25 12:08 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 — pure helpers of "Tra phạm vi" + its URL keys (R-ROUTE: F5 lands in the same place)
describe("turn-context-url scope keys", () => {
  it("?tab=scope&turn=14231&step=3 round-trips", () => {
    const u = parseTcUrl(new URLSearchParams("tab=scope&turn=14231&step=3&date=2026-10-25&lech=1"));
    assert.equal(u.tab, "scope");
    assert.equal(u.turn, "14231");
    assert.equal(u.step, "3");
    assert.equal(u.date, "2026-10-25");
    assert.equal(u.lech, true);
  });
  it("bad date / step / tab fall back to defaults", () => {
    const u = parseTcUrl(new URLSearchParams("tab=nope&step=9&date=25/10&lech=yes"));
    assert.equal(u.tab, "config");
    assert.equal(u.step, "");
    assert.equal(u.date, "");
    assert.equal(u.lech, false);
  });
  it("patch drops empty / false values and keeps tab explicit", () => {
    const next = patchTcSearch(new URLSearchParams("tab=support&turn=7&fail=1"), { tab: "scope", lech: false, step: "", date: "2026-10-24" });
    assert.equal(next.toString(), "tab=scope&turn=7&fail=1&date=2026-10-24");
    assert.equal(patchTcSearch(next, { lech: true }).get("lech"), "1");
  });
});

describe("turn-context-scope-model", () => {
  it("partHeights clamps 0..100 to 0..22 px", () => {
    assert.deepEqual(partHeights([100, 0, 50, 150, -5]), [22, 0, 11, 22, 0]);
    assert.deepEqual(partHeights(null), [0, 0, 0, 0, 0]);
  });
  it("chip tones follow the legend", () => {
    assert.equal(chipTone("selected_read"), "hit");
    assert.equal(chipTone("selected"), "on");
    assert.equal(chipTone("above_no_slot"), "plain");
    assert.equal(chipTone("outside"), "bad");
  });
  it("source ⇒ worker robot", () => {
    assert.equal(sourceWorker("vault"), "researcher");
    assert.equal(sourceWorker("sheet"), "ledger-writer");
    assert.equal(sourceWorker("journal"), "executor");
    assert.equal(sourceWorker("kg"), "researcher");
    assert.equal(sourceWorker("??"), "executor");
  });
  it("numbers", () => {
    assert.equal(fmtK(null), "—");
    assert.equal(fmtK(840), "840");
    assert.equal(fmtK(5100), "5,1 k");
    assert.equal(fmtK(173_000), "173 k");
    assert.equal(fmtScore(1), "1,00");
    assert.equal(fmtScore(null), "—");
  });
  it("funnel widths relative to candidates, visible minimum", () => {
    assert.deepEqual(funnelWidths({ candidates: 8, above: 5, selected: 3 }), { candidates: 100, above: 63, selected: 38 });
    assert.deepEqual(funnelWidths({ candidates: 200, above: 1, selected: 0 }), { candidates: 100, above: 2, selected: 0 });
    assert.deepEqual(funnelWidths(null), { candidates: 0, above: 0, selected: 0 });
  });
  it("token segments drop zero blocks and sum to ~100", () => {
    const s = tokenSegments({ recent: 2600, jobs: 900, pending: 0, references: 600, scope: 400, session: 0, total: 4500 });
    assert.deepEqual(s.map((x) => x.id), ["recent", "scope", "jobs", "references"]);
    assert.ok(Math.abs(s.reduce((a, x) => a + x.pct, 0) - 100) < 0.5);
    assert.deepEqual(tokenSegments(null), []);
  });
  it("day rows: only turns with an outside read", () => {
    const base = { at: "", account_id: "1", account_label: "", intent: null, candidates: 0, selected: 0, read_selected: 0, tc_tokens: null, turn_tokens: 0, score: null };
    const items: TcScopeDayItem[] = [{ ...base, turn_id: 1, outside: 0 }, { ...base, turn_id: 2, outside: 2 }];
    assert.deepEqual(dayRows(items, true).map((x) => x.turn_id), [2]);
    assert.equal(dayRows(items, false).length, 2);
  });
  it("scopeXmlOf cuts the <Scope> element", () => {
    assert.equal(scopeXmlOf('<A/>\n<Scope pass="A">\n<Pick ref="TL-1"/>\n</Scope>\n<B/>'), '<Scope pass="A">\n<Pick ref="TL-1"/>\n</Scope>');
    assert.equal(scopeXmlOf("<A/>"), "");
  });
  it("todayLocal is YYYY-MM-DD", () => assert.equal(todayLocal(new Date(2026, 9, 5, 8)), "2026-10-05"));
});

// [2026-10-25 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C8 — "Dán mã lượt": normalizeTurnHash + the turn_hash URL key
describe("normalizeTurnHash", () => {
  it("accepts 12 hex, trims, lower-cases, strips prefix and spaces", () => {
    assert.equal(normalizeTurnHash("3fa9c01b77de"), "3fa9c01b77de");
    assert.equal(normalizeTurnHash("  3FA9C01B77DE \n"), "3fa9c01b77de");
    assert.equal(normalizeTurnHash("turn_hash=3FA9C01B77DE"), "3fa9c01b77de");
    assert.equal(normalizeTurnHash("Turn-Hash: 3fa9 c01b 77de"), "3fa9c01b77de");
  });
  it("rejects wrong length, non-hex and non-strings", () => {
    for (const bad of ["", "3fa9c01b77d", "3fa9c01b77def", "3fa9c01b77dg", "turn_hash=", null, undefined, 42]) assert.equal(normalizeTurnHash(bad), null);
  });
});
describe("turn-context-url turn_hash", () => {
  it("round trips and is omitted when empty", () => {
    const u = parseTcUrl(new URLSearchParams("tab=scope&turn_hash=3fa9c01b77de"));
    assert.equal(u.turn_hash, "3fa9c01b77de");
    assert.equal(patchTcSearch(new URLSearchParams("tab=scope&turn_hash=3fa9c01b77de"), { turn: "9", turn_hash: "" }).toString(), "tab=scope&turn=9");
    assert.equal(patchTcSearch(new URLSearchParams("tab=scope"), { turn_hash: "3fa9c01b77de" }).get("turn_hash"), "3fa9c01b77de");
    assert.equal(parseTcUrl(new URLSearchParams("")).turn_hash, "");
  });
  it("ignores junk", () => {
    assert.equal(parseTcUrl(new URLSearchParams("turn_hash=xyz")).turn_hash, "");
    assert.equal(parseTcUrl(new URLSearchParams("turn_hash=3fa9c01b77d")).turn_hash, "");
  });
});

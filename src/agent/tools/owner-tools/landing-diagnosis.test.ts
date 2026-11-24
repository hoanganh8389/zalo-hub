// [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2 — test, not shipped. Why the owner's turn has / lacks the landing-page tool: the first blocker wins, in the registry's own order; one log line per turn, throttled.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { diagnoseLanding, logLandingAvailability, resetLandingLogForTest } from "./landing-diagnosis.js";

const site = (...names: string[]) => names.map((name) => ({ name }));
const axis = (o: Record<string, unknown> = {}) =>
  ({ role: "owner", modes: ["notebook", "content"], siteTools: site("wp.landing.draft", "cf7.form.create"), siteToolsListing: { state: "ok" }, ...o }) as never;

describe("diagnoseLanding", () => {
  it("everything in place ⇒ offered, ready", () => {
    const d = diagnoseLanding({ axis: axis(), tenantModeAllowed: true });
    assert.deepEqual([d.offered, d.reason, d.hint], [true, "ready", ""]);
  });
  it("no axis / customer / web turn ⇒ not an owner turn", () => {
    for (const a of [undefined, axis({ role: "customer" }), axis({ role: "guest" })]) assert.equal(diagnoseLanding({ axis: a }).reason, "not_owner_or_staff_turn");
    assert.equal(diagnoseLanding({ axis: axis({ role: "staff" }) }).reason, "ready", "staff counts as an agent turn");
  });
  it("mode content missing ⇒ says so and names the two usual causes (site not on 0.118 / not granted)", () => {
    const d = diagnoseLanding({ axis: axis({ modes: ["notebook"] }) });
    assert.deepEqual([d.offered, d.reason], [false, "mode_content_not_granted"]);
    assert.match(d.hint, /class-agent-mode-access/);
    assert.match(d.hint, /Phân quyền/);
  });
  it("tool disabled wins over a missing mode (same order as the registry)", () => {
    assert.equal(diagnoseLanding({ axis: axis({ modes: [] }), disabled: true }).reason, "tool_disabled");
  });
  it("plan blocks the mode only when explicitly false (unknown ⇒ not blamed)", () => {
    assert.equal(diagnoseLanding({ axis: axis(), tenantModeAllowed: false }).reason, "plan_blocks_content_mode");
    assert.equal(diagnoseLanding({ axis: axis() }).reason, "ready");
  });
  it("site listing denied / failed ⇒ carries the code, not offered", () => {
    const denied = diagnoseLanding({ axis: axis({ siteTools: [], siteToolsListing: { state: "denied", code: "MCP_PERMISSION_DENIED" } }) });
    assert.deepEqual([denied.offered, denied.reason, denied.code], [false, "site_tools_denied", "MCP_PERMISSION_DENIED"]);
    const failed = diagnoseLanding({ axis: axis({ siteTools: undefined, siteToolsListing: { state: "failed", code: "HUB_TIMEOUT" } }) });
    assert.deepEqual([failed.reason, failed.code], ["site_tools_failed", "HUB_TIMEOUT"]);
  });
  it("never listed (scheduled turn / no principal) ⇒ site_tools_not_listed", () => {
    assert.equal(diagnoseLanding({ axis: axis({ siteTools: undefined, siteToolsListing: undefined }) }).reason, "site_tools_not_listed");
  });
  it("site without wp.landing.draft ⇒ blocked, names the missing deploy files", () => {
    const d = diagnoseLanding({ axis: axis({ siteTools: site("site.info", "cf7.form.create") }) });
    assert.deepEqual([d.offered, d.reason], [false, "site_missing_wp.landing.draft"]);
    assert.match(d.hint, /bootstrap\.php/);
  });
  it("site without cf7.form.create ⇒ still offered (a page without a form works), reason says form is missing", () => {
    const d = diagnoseLanding({ axis: axis({ siteTools: site("wp.landing.draft") }) });
    assert.deepEqual([d.offered, d.reason], [true, "site_missing_cf7.form.create"]);
  });
});

describe("logLandingAvailability", () => {
  const rec = () => {
    const lines: { lvl: string; o: Record<string, unknown>; m: string }[] = [];
    return { lines, sink: { info: (o: Record<string, unknown>, m: string) => lines.push({ lvl: "info", o, m }), warn: (o: Record<string, unknown>, m: string) => lines.push({ lvl: "warn", o, m }) } };
  };
  beforeEach(() => resetLandingLogForTest());

  it("logs CÓ at info and KHÔNG at warn, with the reason in the message and facts as counts only", () => {
    const { lines, sink } = rec();
    assert.equal(logLandingAvailability(sink, { axis: axis() }, 7, 1000), true);
    assert.equal(logLandingAvailability(sink, { axis: axis({ modes: ["notebook"] }) }, 8, 1000), true);
    assert.deepEqual(lines.map((l) => l.lvl), ["info", "warn"]);
    assert.match(lines[0]!.m, /CÓ \(ready\)/);
    assert.match(lines[1]!.m, /KHÔNG \(mode_content_not_granted\)/);
    assert.equal(lines[1]!.o.modes, 1);
    assert.equal(lines[1]!.o.tenantId, 8);
    assert.deepEqual(Object.keys(lines[1]!.o).sort(), ["hint", "modes", "offered", "reason", "role", "siteTools", "tenantId"]);
  });
  it("customer / web turns write nothing", () => {
    const { lines, sink } = rec();
    assert.equal(logLandingAvailability(sink, { axis: axis({ role: "customer" }) }, 7), false);
    assert.equal(logLandingAvailability(sink, { axis: undefined }, 7), false);
    assert.equal(lines.length, 0);
  });
  it("the same tenant + role + reason inside 60 s is one line; after 60 s, or a different reason, writes again", () => {
    const { lines, sink } = rec();
    assert.equal(logLandingAvailability(sink, { axis: axis() }, 7, 0), true);
    assert.equal(logLandingAvailability(sink, { axis: axis() }, 7, 59_999), false);
    assert.equal(logLandingAvailability(sink, { axis: axis() }, 7, 60_000), true);
    assert.equal(logLandingAvailability(sink, { axis: axis({ modes: [] }) }, 7, 60_001), true, "a changed reason is news");
    assert.equal(logLandingAvailability(sink, { axis: axis() }, 9, 60_001), true, "another tenant is its own line");
    assert.equal(lines.length, 4);
  });
  it("carries the site's error code when there is one", () => {
    const { lines, sink } = rec();
    logLandingAvailability(sink, { axis: axis({ siteTools: [], siteToolsListing: { state: "denied", code: "X1" } }) }, 7, 0);
    assert.equal(lines[0]!.o.code, "X1");
  });
});

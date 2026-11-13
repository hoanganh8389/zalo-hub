// [2026-10-23 07:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 TwinZalo ② U9 (Q128-9) — Google Calendar through Composio: one read (`calendar.events`) and two R2 drafts
// (`calendar.delete_event`, `calendar.move_event`) on the person's OWN login. Slugs are candidates (executor `coded`); these tests pin the shapes the cell sends.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { READ_OPS, READ_OP_NAMES, WRITE_KIND_NAMES, bizcityWriteKinds, calendarWindow } from "./composio-catalog.js";

describe("PHASE-0.128 U9 — Google Calendar via Composio", () => {
  it("calendar.events reads the primary calendar, next N days, single events in start order", () => {
    assert.ok(READ_OP_NAMES.includes("calendar.events"));
    const op = READ_OPS["calendar.events"];
    assert.equal(op.toolkit, "googlecalendar");
    assert.deepEqual(op.input.parse({}), { days: 7, max_results: 25 });
    assert.throws(() => op.input.parse({ days: 30 }), "never more than 14 days");
    const now = Date.parse("2026-10-23T12:00:00Z");
    assert.deepEqual(calendarWindow(3, 10, now), { calendarId: "primary", timeMin: "2026-10-23T12:00:00.000Z", timeMax: "2026-10-26T12:00:00.000Z", singleEvents: true, orderBy: "startTime", maxResults: 10 });
    assert.equal(calendarWindow(99, 999, now).maxResults, 50);
  });

  it("delete / move are personal R2 drafts with nothing to retype; the card names the event", () => {
    const k = bizcityWriteKinds({ fbPublish: false });
    for (const name of ["calendar.delete_event", "calendar.move_event"] as const) {
      assert.ok((WRITE_KIND_NAMES as readonly string[]).includes(name));
      assert.equal(k[name]!.personal, true, name);
      assert.equal(k[name]!.editable, false, name);
      assert.equal(k[name]!.enabled(), true);
    }
    const del = k["calendar.delete_event"]!;
    const i = del.input.parse({ event_id: "abc123def456", title: "Họp khách A", when: "24/10 09:00" });
    assert.deepEqual(del.args(i), { calendar_id: "primary", event_id: "abc123def456" });
    assert.equal(del.targetOf(i), "event:Họp khách A (24/10 09:00)");
    assert.throws(() => del.input.parse({ event_id: "../x", title: "a" }));
    const mv = k["calendar.move_event"]!;
    const m = mv.input.parse({ event_id: "abc123def456", title: "Gọi B", start: "2026-10-24T09:00:00+07:00", end: "2026-10-24T09:30:00+07:00" });
    assert.deepEqual(mv.args(m), { calendar_id: "primary", event_id: "abc123def456", start_time: "2026-10-24T09:00:00+07:00", end_time: "2026-10-24T09:30:00+07:00" });
    assert.match(mv.targetOf(m), /^event:Gọi B → 2026-10-24 09:00$/);
    assert.throws(() => mv.input.parse({ event_id: "abc123def456", title: "x", start: "2026-10-24T10:00:00+07:00", end: "2026-10-24T09:00:00+07:00" }), "end after start");
    assert.throws(() => mv.input.parse({ event_id: "abc123def456", title: "x", start: "mai 9h", end: "mai 10h" }), "RFC 3339 only");
  });

  it("the three executors are in the registry, bound to these ops, R0 read / R2 always-confirm writes", () => {
    for (const [id, risk, confirm] of [["calendar.events", "R0", "never"], ["calendar.delete_event", "R2", "always"], ["calendar.move_event", "R2", "always"]] as const) {
      const e = JSON.parse(readFileSync(new URL(`../../contracts/executors/${id}.json`, import.meta.url), "utf8"));
      assert.equal(e.contract, "executor-registry@1");
      assert.equal(e.binding.op, id);
      assert.equal(e.binding.transport, "composio");
      assert.deepEqual([e.risk, e.confirm, e.schedulable, e.status], [risk, confirm, false, "coded"], id);
    }
  });
});

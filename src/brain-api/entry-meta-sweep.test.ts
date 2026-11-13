// [2026-10-24 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-Mb — the re-read sweep ("Đọc lại" + old never-read files)
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setupTestEnv } from "../shared/test-env-setup.js";

// [2026-10-25] ENTRY_META_BACKFILL comes from the dashboard tuning (config/env) ⇒ test env first, import after
setupTestEnv();
const { BACKFILL_RESERVE, backfillLeft, entryMetaBackfillPerSweep, entryMetaSweepStatus, nextBackfillOffset, resetEntryMetaSweepStatus, sweepEntryMeta, sweepNextAt, sweepPlan, SWEEP_MS, SWEEP_SLOW_MS } = await import("./entry-meta-sweep.js");

const ok = (items: unknown[]) => async () => ({ ok: true as const, result: { content: [{ type: "text", text: JSON.stringify({ ok: true, data: { items, total: items.length } }) }], structuredContent: { ok: true, data: { items, total: items.length } } } });

describe("entry-meta sweep", () => {
  it("sweepPlan: TL codes only, image by kind / mime, a person's reread gets its stamp, a row no longer pending is skipped", () => {
    const p = sweepPlan(
      [
        { ref_code: "TL-51", title: "Thông báo.jpg", kind: "common.photo", meta: { status: "pending", by: { op: "reread", at: "2026-10-24T14:50:00Z" } } },
        { ref_code: "tl-47", title: "Hợp đồng", kind: "biz.contract", original: { mime: "application/pdf" }, meta: { status: "pending" } },
        { ref_code: "TL-60", kind: "common.document", original: { mime: "image/png" }, meta: { status: "done" } },
        { ref_code: "JE-9", meta: { status: "pending" } },
      ],
      "pending",
    );
    assert.deepEqual(p, [
      { item: { ref: "TL-51", title: "Thông báo.jpg", kind: "image" }, rereadAt: "2026-10-24T14:50:00Z" },
      { item: { ref: "TL-47", title: "Hợp đồng", kind: "document" }, rereadAt: "" },
    ]);
    const none = sweepPlan([{ ref_code: "TL-3", original: { mime: "image/jpeg", file_name: "a.jpg" } }], "none");
    assert.deepEqual(none, [{ item: { ref: "TL-3", title: "a.jpg", kind: "image" }, rereadAt: "" }]);
  });

  // [2026-10-25 04:41 PM Johnny Chu - Chu Hoàng Anh] owner 2026-10-25: old files are re-read AUTOMATICALLY — unset ⇒ 20 per sweep (was off); 0 = off; a bad value stays off
  it("ENTRY_META_BACKFILL: unset ⇒ 20 (on by default); 0 / bad ⇒ off; capped at 20", () => {
    assert.equal(entryMetaBackfillPerSweep(undefined), 20);
    assert.equal(entryMetaBackfillPerSweep(""), 20);
    assert.equal(entryMetaBackfillPerSweep("0"), 0);
    assert.equal(entryMetaBackfillPerSweep("abc"), 0);
    assert.equal(entryMetaBackfillPerSweep("5"), 5);
    assert.equal(entryMetaBackfillPerSweep("99"), 20);
  });

  it("one sweep per site (tenant), pending always, never-read only with backfill; queue outcomes counted", async () => {
    const calls: { tenant: number; args: Record<string, unknown> }[] = [];
    const pushed: string[] = [];
    const acc = (id: string, tenantId: number, hash = "h") => ({ id, tenantId, ownerUserId: "1", ownerAgent: { principal: { userHash: hash } } }) as never;
    const n = await sweepEntryMeta({
      accounts: async () => [acc("a1", 7), acc("a2", 7), acc("b1", 9), { id: "c1", tenantId: 11, ownerUserId: "", ownerAgent: null } as never],
      call: (async (scope: { keyId: number }, _n: string, args: Record<string, unknown>) => {
        calls.push({ tenant: scope.keyId, args });
        return args.meta_status === "pending"
          ? (await ok([{ ref_code: `TL-${scope.keyId}`, meta: { status: "pending" } }])())
          : (await ok([{ ref_code: "TL-100", original: { mime: "application/pdf" } }])());
      }) as never,
      queue: (_s, it, _w, re) => {
        pushed.push(`${it.ref}${re ? "@re" : ""}`);
        return it.ref === "TL-9" ? "duplicate" : "queued";
      },
      backfill: () => 2,
    });
    assert.deepEqual(calls.map((c) => `${c.tenant}:${c.args.meta_status}:${c.args.limit}`), ["7:pending:50", "7:failed:2", "7:none:2", "9:pending:50", "9:failed:2", "9:none:2"], "one owner-agent number per tenant; no owner agent ⇒ skipped; failed retries (B5) before old files");
    assert.deepEqual(pushed, ["TL-7", "TL-100", "TL-9", "TL-100"]);
    assert.equal(n, 3, "a duplicate (already queued by the receipt) is not counted");
  });

  // [2026-10-25 04:41 PM Johnny Chu - Chu Hoàng Anh] owner 2026-10-25 "tự động cho tài liệu cũ": 20 per sweep, every 5 minutes; new uploads keep a reserve of the daily cap;
  // a stuck page moves on; the dashboard reads what the sweep saw and did
  it("PHASE-0.137 B5: a failed read is retried an hour after it failed, at most 3 times, with its own dedupe stamp", () => {
    const now = Date.parse("2026-10-25T10:00:00Z");
    const rows = [
      { ref_code: "TL-1", meta: { status: "failed", by: { at: "2026-10-25T08:30:00Z" } }, original: { mime: "application/pdf" } },
      { ref_code: "TL-2", meta: { status: "failed", by: { at: "2026-10-25T09:30:00Z" } } },
      { ref_code: "TL-3", meta: { status: "failed", by: { at: "2026-10-25T07:00:00Z" } } },
      { ref_code: "TL-4", meta: { status: "done", by: { at: "2026-10-25T07:00:00Z" } } },
      { ref_code: "TL-5", meta: { status: "failed" } },
      { ref_code: "TL-6", meta: { status: "failed" }, updated_at: "2026-10-25T08:00:00Z" },
    ];
    const p = sweepPlan(rows, "failed", now, (ref) => (ref === "TL-3" ? 3 : 0));
    assert.deepEqual(p.map((x) => [x.item.ref, x.rereadAt]), [["TL-1", "rt-2026-10-25T08:30:00Z"], ["TL-6", "rt-2026-10-25T08:00:00Z"]], "TL-2 failed 30 min ago · TL-3 used its 3 tries · TL-4 done · TL-5 no time at all · TL-6 falls back to updated_at");
  });

  // [2026-10-25 06:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.137 — owner's site: pending_total 16, outcomes {duplicate: 9}, oldest waiting 259 min. Duplicates used up the per-sweep limit of the SAME newest rows, so nothing behind them was ever reached.
  it("pending: duplicates do not use up the per-sweep limit; a row pending > 30 min gets a fresh key, at most 3 times", async () => {
    const dupes = Array.from({ length: 12 }, (_, i) => ({ ref_code: `TL-${i + 1}`, meta: { status: "pending", by: { op: "reread", at: "2026-10-25T09:31:17Z" } }, original: { mime: "application/pdf" } }));
    const pushed: string[] = [];
    const acc = { id: "a1", tenantId: 4560, ownerUserId: "1", ownerAgent: { principal: { userHash: "h" } } } as never;
    const n = await sweepEntryMeta({
      accounts: async () => [acc],
      call: (async (_s: unknown, _n: string, args: Record<string, unknown>) => (args.meta_status === "pending" ? await ok(dupes)() : await ok([])())) as never,
      queue: (_s, it) => { pushed.push(it.ref); return Number(it.ref.slice(3)) <= 10 ? "duplicate" : "queued"; },
      backfill: () => 0,
    });
    assert.deepEqual(pushed, Array.from({ length: 12 }, (_, i) => `TL-${i + 1}`), "all 12 offered: the 10 duplicates were skipped and the rows behind them reached");
    assert.equal(n, 2, "only the 2 new keys count");
    const now = Date.parse("2026-10-25T13:15:00Z");
    const p = sweepPlan(dupes.slice(0, 3), "pending", now, (ref) => (ref === "TL-3" ? 3 : 0), true);
    assert.deepEqual(p.map((x) => [x.item.ref, x.retry === true, x.rereadAt.startsWith("2026-10-25T09:31:17Z-p")]), [["TL-1", true, true], ["TL-2", true, true], ["TL-3", false, false]], "TL-3 used its 3 tries: no fresh key, it falls back to its original one (the queue answers duplicate)");
    const young = sweepPlan([{ ref_code: "TL-9", meta: { status: "pending", by: { op: "reread", at: "2026-10-25T13:00:00Z" } } }], "pending", now, () => 0, true);
    assert.deepEqual(young.map((x) => [x.retry === true, x.rereadAt]), [[false, "2026-10-25T13:00:00Z"]], "15 minutes old: still the person's own key");
    assert.equal(sweepPlan(dupes.slice(0, 1), "pending", now, () => 0).every((x) => !x.retry), true, "retry only when the sweep asks for it");
  });

  it("rate: every 5 minutes; the backfill leaves BACKFILL_RESERVE of the daily cap to today's uploads", () => {
    assert.equal(SWEEP_MS, 5 * 60_000);
    assert.equal(BACKFILL_RESERVE, 50);
    assert.deepEqual([backfillLeft(200, 0), backfillLeft(200, 140), backfillLeft(200, 150), backfillLeft(40, 0), backfillLeft(0, 0)], [150, 10, 0, 0, 0]);
  });

  it("a page that queued nothing moves the next sweep one page on; past the end or after progress ⇒ back to the start", () => {
    assert.equal(nextBackfillOffset(0, 20, 20, 0, 66), 20, "all 20 stuck (duplicate / not readable here) ⇒ next page");
    assert.equal(nextBackfillOffset(0, 20, 17, 0, 66), 20, "the step is the LIMIT asked, not the rows kept (web-76: site offset = SQL positions)");
    assert.equal(nextBackfillOffset(60, 20, 6, 0, 66), 0, "past the end ⇒ from the start");
    assert.equal(nextBackfillOffset(20, 20, 20, 3, 66), 0, "progress ⇒ the read rows leave `none`, start again from the top");
    assert.equal(nextBackfillOffset(40, 20, 0, 0, null), 0, "empty page ⇒ start");
  });

  it("sweep: the reserve caps the backfill page, the stuck page rotates, and the status shows totals / outcomes / queued today", async () => {
    resetEntryMetaSweepStatus();
    const T0 = Date.parse("2026-10-26T10:00:00Z"); // HOTFIX-SWEEP-LOAD: old files are swept every 30 min ⇒ each sweep here is one slow beat later
    const acc = { id: "a1", tenantId: 7, ownerUserId: "1", ownerAgent: { principal: { userHash: "h" } } } as never;
    const seen: Record<string, unknown>[] = [];
    const call = (async (_s: unknown, _n: string, args: Record<string, unknown>) => {
      seen.push(args);
      if (args.meta_status === "pending") return ok([])();
      const rows = Array.from({ length: Number(args.limit) }, (_, i) => ({ ref_code: `TL-${500 + Number(args.offset ?? 0) + i}`, original: { mime: "application/pdf" } }));
      const r = await ok(rows)();
      // the site's total is the whole backlog, not the page
      (r.result.structuredContent.data as { total: number }).total = 66;
      r.result.content[0]!.text = JSON.stringify({ ok: true, data: { items: rows, total: 66 } });
      return r;
    }) as never;
    // daily cap 60 ⇒ backfill may use 10 today; every row comes back "duplicate" (stuck)
    await sweepEntryMeta({ accounts: async () => [acc], call, queue: () => "duplicate", backfill: () => 20, dailyMax: () => 60, now: () => T0 });
    const none1 = seen.filter((a) => a.meta_status === "none");
    assert.deepEqual(none1.map((a) => [a.limit, a.offset ?? 0]), [[10, 0]], "page capped by the reserve (60 − 50 = 10)");
    await sweepEntryMeta({ accounts: async () => [acc], call, queue: () => "queued", backfill: () => 20, dailyMax: () => 60, now: () => T0 + 1 * SWEEP_SLOW_MS });
    const none2 = seen.filter((a) => a.meta_status === "none").slice(1);
    assert.deepEqual(none2.map((a) => [a.limit, a.offset]), [[10, 10]], "the stuck page moved on");
    const st = entryMetaSweepStatus();
    assert.equal(st.sweep_every_min, 5);
    assert.equal(st.queued_today, 10);
    assert.deepEqual([st.tenants[0]!.none_total, st.tenants[0]!.queued, st.tenants[0]!.outcomes], [66, 10, { queued: 10 }]);
    // the budget for today is spent ⇒ no backfill page, but the backlog is still counted (limit 1)
    seen.length = 0;
    await sweepEntryMeta({ accounts: async () => [acc], call, queue: () => "queued", backfill: () => 20, dailyMax: () => 60, now: () => T0 + 2 * SWEEP_SLOW_MS });
    assert.deepEqual(seen.filter((a) => a.meta_status === "none").map((a) => a.limit), [1]);
    assert.equal(entryMetaSweepStatus().tenants[0]!.backfill_left_today, 0);
    assert.equal(entryMetaSweepStatus().tenants[0]!.none_total, 66);
  });

  // [2026-10-26 11:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 HOTFIX-SWEEP-LOAD — production 26/10: 689 journal.find in ~2 h (70% of the MCP calls), 13% cut at 6 s
  it("load: pending every 5 min, failed + old files every 30 min, a 0 total waits twice as long", async () => {
    resetEntryMetaSweepStatus();
    const T0 = Date.parse("2026-10-26T10:00:00Z");
    const acc = { id: "a1", tenantId: 4464, ownerUserId: "1", ownerAgent: { principal: { userHash: "h" } } } as never;
    const seen: string[] = [];
    const call = (async (_s: unknown, _n: string, args: Record<string, unknown>) => {
      seen.push(String(args.meta_status));
      return args.meta_status === "pending" ? ok([{ ref_code: "TL-1", meta: { status: "pending" } }])() : ok([])();
    }) as never;
    const at = async (min: number) => { seen.length = 0; await sweepEntryMeta({ accounts: async () => [acc], call, queue: () => "duplicate", backfill: () => 20, dailyMax: () => 200, now: () => T0 + min * 60_000 }); return [...seen]; };
    assert.deepEqual(await at(0), ["pending", "failed", "none"], "first beat: everything");
    assert.deepEqual(await at(5), ["pending"], "5 min later: only what a person is waiting for");
    assert.deepEqual(await at(10), ["pending"]);
    assert.deepEqual(await at(30), ["pending"], "failed + none were both 0 ⇒ next look after 60 min, not 30");
    assert.deepEqual(await at(60), ["pending", "failed", "none"]);
    assert.equal(sweepNextAt(T0, false, 0) - T0, 2 * SWEEP_MS - 30_000, "pending with nothing waiting ⇒ every 10 min");
    assert.equal(sweepNextAt(T0, true, 5) - T0, SWEEP_SLOW_MS - 30_000);
    assert.equal(entryMetaSweepStatus().tenants[0]!.none_total, 0, "a mode not due keeps the total it showed");
  });

  it("load: a site that does not answer in time gets no more calls this beat and is left alone for the next 2 beats", async () => {
    resetEntryMetaSweepStatus();
    const T0 = Date.parse("2026-10-26T10:00:00Z");
    const acc = (id: string, tenantId: number) => ({ id, tenantId, ownerUserId: "1", ownerAgent: { principal: { userHash: "h" } } }) as never;
    const seen: string[] = [];
    let slow = true;
    const call = (async (s: { keyId: number }, _n: string, args: Record<string, unknown>) => {
      seen.push(`${s.keyId}:${String(args.meta_status)}`);
      if (s.keyId === 4560 && slow) throw new Error("timeout");
      return ok([])();
    }) as never;
    const at = async (min: number) => { seen.length = 0; await sweepEntryMeta({ accounts: async () => [acc("a", 4560), acc("b", 4590)], call, queue: () => "queued", backfill: () => 20, dailyMax: () => 200, now: () => T0 + min * 60_000 }); return [...seen]; };
    assert.deepEqual(await at(0), ["4560:pending", "4590:pending", "4590:failed", "4590:none"], "one late call ⇒ that site is not asked again this beat; the others go on");
    slow = false;
    assert.deepEqual((await at(5)).filter((x) => x.startsWith("4560")), [], "beat +1: left alone");
    assert.deepEqual((await at(10)).filter((x) => x.startsWith("4560")), [], "beat +2: left alone");
    assert.deepEqual((await at(15)).filter((x) => x.startsWith("4560")), ["4560:pending", "4560:failed", "4560:none"], "beat +3: back, with everything it missed");
  });
});

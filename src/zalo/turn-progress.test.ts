// [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P10 — test: nhịp tin tiến trình (Q99-2) với đồng hồ giả.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { progressLabel, PROGRESS_MAX_MESSAGES, startTurnProgress, TurnProgressPlanner } from "./turn-progress.js";

/** Ticks every second from `from` to `to` (inclusive), collecting messages */
function run(p: TurnProgressPlanner, from: number, to: number, out: string[] = []): string[] {
  for (let t = from; t <= to; t += 1_000) {
    const m = p.tick(t);
    if (m) out.push(`${t / 1000}s|${m}`);
  }
  return out;
}

describe("turn-progress — Q99-2: first after 6 s, ≥ 4 s apart, ≤ 3 messages, fixed labels", () => {
  it("a turn under 6 s sends nothing", () => {
    const p = new TurnProgressPlanner(0);
    p.started("notebook_search", 1_000);
    p.done("notebook_search", true, 3_000);
    assert.deepEqual(run(p, 0, 5_000), []);
  });

  it("first message at 6 s names done + running steps; next only when something new, ≥ 4 s later", () => {
    const p = new TurnProgressPlanner(0);
    p.started("notebook_search", 1_000);
    p.done("notebook_search", true, 3_000);
    p.started("automation_run_scenario", 4_000);
    const a = run(p, 0, 6_000);
    assert.equal(a.length, 1);
    assert.equal(a[0], "6s|🔎 Đang xử lý…\n① Tra sổ — xong (2s)\n② Chạy kịch bản — đang chạy…");
    p.done("automation_run_scenario", true, 8_000);
    assert.deepEqual(run(p, 7_000, 12_000), [], "② finished and nothing runs: the reply follows, a lone 'xong' is noise");
    p.started("web_search", 13_000);
    assert.deepEqual(run(p, 13_000, 13_000), ["13s|② Chạy kịch bản — xong (4s)\n③ Tìm trên web — đang chạy…"], "a new step is running ⇒ report what finished + that");
    p.done("web_search", true, 14_000);
    assert.deepEqual(run(p, 14_000, 30_000), [], "all done ⇒ silent");
  });

  it("never more than 3 messages, and nothing after close()", () => {
    const p = new TurnProgressPlanner(0);
    const out: string[] = [];
    for (let t = 0; t <= 40_000; t += 1_000) {
      const i = Math.floor((t - 5_000) / 5_000);
      if (t >= 5_000 && (t - 5_000) % 5_000 === 0) p.started(`web_fetch_${i}`, t); // a new step every 5 s …
      if (t >= 6_000 && (t - 6_000) % 5_000 === 0) p.done(`web_fetch_${Math.floor((t - 6_000) / 5_000)}`, true, t); // … done 1 s later
      const m = p.tick(t);
      if (m) out.push(m);
    }
    assert.equal(out.length, PROGRESS_MAX_MESSAGES);
    const q = new TurnProgressPlanner(0);
    q.started("notebook_search", 1_000);
    q.close();
    assert.equal(q.tick(10_000), null);
  });

  it("a step running ≥ 15 s is reported once as 'vẫn đang chạy'", () => {
    const p = new TurnProgressPlanner(0);
    p.started("request_harness", 1_000);
    const out = run(p, 0, 30_000);
    assert.equal(out.length, 2);
    assert.match(out[0]!, /^6s\|.*Giao nghiên cứu sâu — đang chạy…/s);
    assert.match(out[1]!, /^16s\|① Giao nghiên cứu sâu — vẫn đang chạy \(15s\)$/);
  });

  it("thinking with no tool yet ⇒ nothing to say; a failed tool says 'lỗi'", () => {
    const p = new TurnProgressPlanner(0);
    assert.equal(p.tick(7_000), null);
    p.started("biz_sales", 7_500);
    p.done("biz_sales", false, 8_000);
    assert.equal(p.tick(8_000), null, "a failed step with nothing running is not announced alone");
    p.started("notebook_search", 8_000);
    assert.equal(p.tick(8_000), "🔎 Đang xử lý…\n① Tra số liệu bán hàng — lỗi (1s)\n② Tra sổ — đang chạy…");
  });

  it("real turn 23:19: one step done in 1 s and nothing running at 6 s ⇒ no progress message at all", () => {
    const p = new TurnProgressPlanner(0);
    p.started("request_harness", 4_000);
    p.done("request_harness", true, 5_000);
    assert.deepEqual(run(p, 0, 12_000), []);
  });

  it("labels are fixed per tool, unknown ⇒ Xử lý", () => {
    assert.equal(progressLabel("notebook_search"), "Tra sổ");
    assert.equal(progressLabel("knowledge.search"), "Tra sổ");
    assert.equal(progressLabel("automation_run_scenario"), "Chạy kịch bản");
    assert.equal(progressLabel("crm_customer_find"), "Tra khách hàng");
    assert.equal(progressLabel("weird_tool"), "Xử lý");
  });

  it("runtime: events → timer → send; busy thread skips; stop() ends it", async () => {
    let clock = 0;
    const sent: string[] = [];
    let busy = false;
    const h = startTurnProgress({ send: async (t) => sent.push(t), busy: () => busy, now: () => clock, intervalMs: 5 });
    h.onEvent({ event: "tool_started", data: { tool: "notebook_search" } });
    h.onEvent({ event: "context_ready", data: {} }); // ignored
    clock = 7_000;
    busy = true;
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(sent.length, 0, "busy ⇒ skipped");
    busy = false;
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(sent.length, 1);
    h.stop();
    h.onEvent({ event: "tool_done", data: { tool: "notebook_search", ok: true } });
    clock = 20_000;
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(sent.length, 1, "nothing after stop()");
  });
});

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { s127Dir } from "../../contracts/checksum.js";
import { linkTraceSchema, traceLeaks } from "./agentic-contracts.js";
import { questViewProblems, questViewSchema, reviewProblems, reviewSchema } from "./quest-contracts.js";
import { assertOwnerSafe, OPS_DAY_CONTRACT } from "../ops/ops-day.js";
import { feedbackBoxSchema, handoffSchema } from "./quest-feedback.js";

/** PHASE-0.127 S127-B8 — every s127 fixture parses with the code's own schema, every invalid case is caught (fixtures before code, CONTRACTS.md §3). */
// [2026-10-21 09:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B8 — new file.

type Invalid = { why: string; base: number; patch: Record<string, unknown>; code: string };
type Fixture = { contract: string; notes: string; valid: unknown[]; invalid: Invalid[] };
const load = (f: string): Fixture => JSON.parse(fs.readFileSync(path.join(s127Dir(), f), "utf8")) as Fixture;

/** patch keys are dotted paths ("counts.tokens_total") */
function applyPatch(base: unknown, patch: Record<string, unknown>): Record<string, unknown> {
  const out = structuredClone(base) as Record<string, unknown>;
  for (const [p, v] of Object.entries(patch)) {
    const keys = p.split(".");
    let o = out;
    for (const k of keys.slice(0, -1)) o = (o[k] ??= {}) as Record<string, unknown>;
    o[keys[keys.length - 1]!] = v;
  }
  return out;
}

describe("PHASE-0.127 s127 fixtures", () => {
  it("link-trace@1: valid examples parse and leak nothing; invalid ones are refused", () => {
    const f = load("link-trace.v1.json");
    assert.equal(f.contract, "link-trace@1.0.0");
    assert.ok(f.valid.length >= 2);
    for (const e of f.valid) {
      assert.equal(linkTraceSchema.safeParse(e).success, true);
      assert.equal(traceLeaks(e), false);
      assert.ok(JSON.stringify(e).length <= 2048);
    }
    for (const c of f.invalid) assert.equal(linkTraceSchema.safeParse(applyPatch(f.valid[c.base], c.patch)).success, false, c.why);
  });

  it("quest-view@1.3.0: valid, labelled 1.3, no problems; a traced view labelled 1.2 is caught", () => {
    const f = load("quest-view.v1.3.json");
    for (const raw of f.valid) {
      const v = questViewSchema.parse(raw);
      assert.equal(v.contract, "quest-view@1.3.0");
      assert.deepEqual(questViewProblems(v), []);
      assert.ok(v.nodes.some((n) => n.trace?.length && n.model));
    }
    for (const c of f.invalid) assert.ok(questViewProblems(questViewSchema.parse(applyPatch(f.valid[c.base], c.patch))).includes(c.code), c.why);
  });

  // [2026-10-21 11:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-C3 — quest-view@1.5.0 (+ feedback box of a finished job)
  it("quest-view@1.5.0: a finished job with a feedback box is labelled 1.5; open only before any verdict; never on a running job", () => {
    const f = load("quest-view.v1.5.json");
    for (const raw of f.valid) {
      const v = questViewSchema.parse(raw);
      assert.equal(v.contract, "quest-view@1.5.0");
      assert.deepEqual(questViewProblems(v), []);
      assert.ok(v.feedback);
    }
    for (const c of f.invalid) assert.ok(questViewProblems(questViewSchema.parse(applyPatch(f.valid[c.base], c.patch))).includes(c.code), c.why);
  });

  it("ops-day@1: the owner copy has no money / token / level key; the admin copy keeps tokens", () => {
    const f = load("ops-day.v1.json");
    const [admin, owner] = f.valid as [{ contract: string; audience: string; metrics: Record<string, unknown> }, { contract: string; audience: string }];
    assert.equal(admin.contract, OPS_DAY_CONTRACT);
    assert.equal(owner.contract, OPS_DAY_CONTRACT);
    assert.equal(admin.audience, "admin");
    assert.equal(owner.audience, "owner");
    assert.ok("tokens_per_job_p50" in admin.metrics);
    assert.doesNotThrow(() => assertOwnerSafe(owner));
    for (const c of f.invalid) assert.throws(() => assertOwnerSafe(applyPatch(f.valid[c.base], c.patch)), /forbidden key/, c.why);
  });
});

// [2026-10-21 09:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 W2 — job-request@1 + session-compact@1 fixtures
describe("PHASE-0.127 s127 fixtures (W2)", () => {
  it("job-request@1: valid records have no problem, invalid ones are caught; the <yeu_cau> example escapes nothing it should not", async () => {
    const { jobRequestProblems } = await import("../agent/intake/job-request.js");
    const f = load("job-request.v1.json") as Fixture & { xml_example: string };
    for (const v of f.valid) assert.deepEqual(jobRequestProblems(v as Record<string, unknown>), []);
    for (const c of f.invalid) assert.ok(jobRequestProblems(applyPatch(f.valid[c.base], c.patch)).includes(c.code), c.why);
    assert.match(f.xml_example, /^<yeu_cau kind="multi">/);
    assert.ok(f.xml_example.includes("<ngu_canh_phien>"));
  });
  it("session-compact@1: the valid block is well formed; a block over 1 200 chars is not", async () => {
    const { isSessionCompact } = await import("../conversation/session-compact.js");
    const f = load("session-compact.v1.json");
    for (const v of f.valid) assert.equal(isSessionCompact(v as string), true);
    const long = (f.valid[0] as string).replace("</phien_truoc>", `${"x".repeat(1300)}</phien_truoc>`);
    assert.equal(isSessionCompact(long), false);
  });

  // [2026-10-22 11:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B8 — handoff@1 · feedback@1 · review@1.1 · agent-config@1
  it("handoff@1: the hand-over schema accepts both outcomes, refuses running / > 8 products / money / a non-ISO time", () => {
    const f = load("handoff.v1.json");
    for (const v of f.valid) assert.equal(handoffSchema.safeParse(v).success, true, JSON.stringify(handoffSchema.safeParse(v).error?.issues ?? []));
    for (const c of f.invalid) assert.equal(handoffSchema.safeParse(applyPatch(f.valid[c.base], c.patch)).success, false, c.why);
  });

  it("feedback@1: 👍 leaves no lesson, 👎 / sửa always do, sửa needs words, ≤ 5 per job", () => {
    const f = load("feedback.v1.json");
    for (const v of f.valid) assert.equal(feedbackBoxSchema.safeParse(v).success, true, JSON.stringify(feedbackBoxSchema.safeParse(v).error?.issues ?? []));
    for (const c of f.invalid) assert.equal(feedbackBoxSchema.safeParse(applyPatch(f.valid[c.base], c.patch)).success, false, c.why);
  });

  it("review@1.1: unsure (fail-closed) and a handled replan are valid; each malformed case names its rule", () => {
    const f = load("review.v1.1.json");
    for (const v of f.valid) {
      const r = reviewSchema.parse(v);
      assert.deepEqual(reviewProblems(r), []);
    }
    for (const c of f.invalid) assert.ok(reviewProblems(reviewSchema.parse(applyPatch(f.valid[c.base], c.patch))).includes(c.code), c.why);
  });

  it("agent-config@1: the fixture parses, every invalid case is refused, and the resolver's own output parses too", async () => {
    const { agentConfigSchema, resolveAgentConfig } = await import("../config/agent-config.js");
    const f = load("agent-config.v1.json");
    for (const v of f.valid) assert.equal(agentConfigSchema.safeParse(v).success, true, JSON.stringify(agentConfigSchema.safeParse(v).error?.issues ?? []));
    for (const c of f.invalid) assert.equal(agentConfigSchema.safeParse(applyPatch(f.valid[c.base], c.patch)).success, false, c.why);
    const live = resolveAgentConfig(0, null);
    assert.equal(agentConfigSchema.safeParse(live).success, true, JSON.stringify(agentConfigSchema.safeParse(live).error?.issues ?? []));
  });

  it("agentic-scoreboard@1: published = lowest; the level table of levelsOf matches the pinned cases (30 §4)", async () => {
    const L = await import("../ops/ops-level.js");
    const f = load("agentic-scoreboard.v1.json") as Fixture & { cases: { why: string; static: import("../ops/ops-level.js").AgenticStatic; window: import("../ops/ops-level.js").AgenticWindow; levels: Record<string, number>; published: number }[] };
    for (const v of f.valid) assert.deepEqual(L.scoreboardProblems(L.agenticScoreboardSchema.parse(v)), []);
    for (const c of f.invalid) assert.ok(L.scoreboardProblems(L.agenticScoreboardSchema.parse(applyPatch(f.valid[c.base], c.patch))).includes(c.code), c.why);
    for (const k of f.cases) {
      const lv = L.levelsOf(k.static, k.window);
      assert.deepEqual(lv, k.levels, k.why);
      assert.equal(L.publishedLevel(lv), k.published, k.why);
    }
  });

  // [2026-10-23 12:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB2 (D127-18) — continuation@1
  it("continuation@1: the three valid cases parse with no rule broken; each invalid case names its rule; schema cases are refused", async () => {
    const { continuationProblems, continuationSchema } = await import("./quest-contracts.js");
    const f = load("continuation.v1.json") as Fixture & { schema_invalid: { why: string; base: number; patch: Record<string, unknown> }[] };
    for (const v of f.valid) {
      const r = continuationSchema.safeParse(v);
      assert.equal(r.success, true, JSON.stringify(r.error?.issues ?? []));
      assert.deepEqual(continuationProblems(continuationSchema.parse(v)), []);
    }
    for (const c of f.invalid) assert.ok(continuationProblems(continuationSchema.parse(applyPatch(f.valid[c.base], c.patch))).includes(c.code), c.why);
    for (const c of f.schema_invalid) assert.equal(continuationSchema.safeParse(applyPatch(f.valid[c.base], c.patch)).success, false, c.why);
  });
});

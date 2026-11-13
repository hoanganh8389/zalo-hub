import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ORCH_KINDS, hubPurposeOf, orchKindOfRequestId } from "./orch-kind.js";
import { foldByKind, orchestrationShare } from "./orch-usage.js";
import { buildLlmUsageEvent, usageRequestId } from "./usage-event.js";

/** PHASE-0.127 S127-B2 (D127-17) — orchestration kinds in the CELL ledger only; the Hub still sees one of its 8 purposes. */
// [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B2 — new file.

const HUB = ["bot_zalo", "summary", "vision", "test_turn", "scheduled", "embeddings", "chat_web", "f2_api"];

describe("PHASE-0.127 orchestration call kinds", () => {
  it("a side kind rides as the request id suffix and is read back", () => {
    for (const k of ["router", "plan", "review", "compact", "assemble"] as const) {
      const id = usageRequestId(7, "100001", 13208, 0, k, 2);
      assert.equal(orchKindOfRequestId(id), k);
    }
    assert.equal(orchKindOfRequestId(usageRequestId(7, "100001", 13208, 0)), null); // main call
    assert.equal(orchKindOfRequestId(usageRequestId(7, "100001", 13208, 0, "vision", 1)), null); // another side kind
  });

  it("the Hub only ever gets one of its 8 purposes", () => {
    for (const k of ORCH_KINDS) {
      const p = hubPurposeOf(k, "chat_web");
      assert.ok(HUB.includes(p), `${k} ⇒ ${p}`);
      const ev = buildLlmUsageEvent({ keyId: 7, accountId: "100001", turnId: 1, purpose: p, provider: "openrouter", model: "m", usage: {}, latencyMs: 1 });
      assert.ok(HUB.includes(ev.purpose));
    }
    assert.equal(hubPurposeOf("router", "chat_web"), "chat_web");
    assert.equal(hubPurposeOf("router", ""), "bot_zalo");
    assert.equal(hubPurposeOf("plan", "bot_zalo"), "scheduled");
  });

  it("folds ledger rows per kind without counting a token twice; share of orchestration", () => {
    const rows = [
      { ref_request_id: usageRequestId(7, "1", 9, 0), prompt_tokens: 6000, completion_tokens: 400 },
      { ref_request_id: usageRequestId(7, "1", 9, 0, "router", 1), prompt_tokens: 800, completion_tokens: 50 },
      { ref_request_id: usageRequestId(7, "1", 9, 0, "router", 2), prompt_tokens: 700, completion_tokens: 50 },
      { ref_request_id: usageRequestId(7, "1", 9, 0, "plan", 1), prompt_tokens: 2780, completion_tokens: 610 },
      { ref_request_id: usageRequestId(7, "1", 9, 0, "vision", 1), prompt_tokens: 100, completion_tokens: 10 },
    ];
    const f = foldByKind(rows);
    assert.deepEqual(f.router, { in: 1500, out: 100, calls: 2 });
    assert.deepEqual(f.plan, { in: 2780, out: 610, calls: 1 });
    assert.deepEqual(f.work, { in: 6100, out: 410, calls: 2 });
    const total = rows.reduce((s, r) => s + r.prompt_tokens + r.completion_tokens, 0);
    const summed = Object.values(f).reduce((s, k) => s + k.in + k.out, 0);
    assert.equal(summed, total);
    assert.equal(orchestrationShare(f)?.toFixed(3), ((1600 + 3390) / total).toFixed(3));
    assert.equal(orchestrationShare(foldByKind([])), null);
  });
});

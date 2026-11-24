/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B9 (doc 50 DoD "direct route đúng ≥ 95 % trên bộ eval; S1 không gọi planner") — the pure route eval in `pnpm test`.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { turnRoute } from "../src/agent/turn-context/route.js";
import { TURN_CONTEXT_ROUTE_CASES } from "./eval-cases-turn-context.js";

describe("turn-context route eval (TC-10)", () => {
  it("≥ 95 % of the cases take the expected route; every S1 case is direct (0 planner)", () => {
    const wrong = TURN_CONTEXT_ROUTE_CASES.filter((c) => turnRoute(c.ctx, c.intent, c.text).route !== c.expect).map((c) => `${c.ten}: ${turnRoute(c.ctx, c.intent, c.text).route} ≠ ${c.expect}`);
    const rate = (TURN_CONTEXT_ROUTE_CASES.length - wrong.length) / TURN_CONTEXT_ROUTE_CASES.length;
    assert.ok(TURN_CONTEXT_ROUTE_CASES.length >= 20);
    assert.ok(rate >= 0.95, `route ${(rate * 100).toFixed(1)} %:\n${wrong.join("\n")}`);
    for (const c of TURN_CONTEXT_ROUTE_CASES.filter((x) => /^S1-|^02:0[47]/.test(x.ten))) assert.ok(turnRoute(c.ctx, c.intent, c.text).route.startsWith("direct:"), c.ten);
  });
});

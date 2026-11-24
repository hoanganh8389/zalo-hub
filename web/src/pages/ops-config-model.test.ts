/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 11:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-U4 — the ④ matrix shows each cell as inherited / overridden / locked, per layer.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AgentConfigView } from "../ops-api-client";
import { cellOf, ROWS } from "./ops-config-model";

const cfg = (over: Partial<AgentConfigView> = {}): AgentConfigView => ({
  contract: "agent-config@1.0.0",
  tenant_id: 41,
  account_id: "100777",
  purposes: { plan: { model: "a/planner-old", origin: "alias", locked: null }, review: { model: "x/blocked", origin: "tenant", locked: "gói của tenant không cho model này" } },
  tools: { off: ["web_search"] },
  memory: { history: 20, compact_after_messages: 30, session_idle_hours: 6 },
  limits: { deadline_s: 900, parallel: 2, owner_wait_min: 15, review_rounds: 2, plan_max_steps: 8, staff_quest: true },
  origin: { "limits.parallel": "identity", "limits.staff_quest": "cell", "limits.deadline_s": "default", "memory.session_idle_hours": "default" },
  locks: { "limits.review_rounds": "R-PROMPT-CHAIN: tối đa 2 vòng soát" },
  ...over,
});
const row = (k: string) => ROWS.find((r) => r.key === k)!;
const col = (c: AgentConfigView) => ({ id: "100777", label: "└ …0777", sub: "tenant 41", cfg: c });

describe("PHASE-0.127 S127-U4 ④ matrix cells", () => {
  it("a number's own override is bold; a value it inherits is faded; on the cell column a cell value is its own", () => {
    assert.deepEqual(cellOf(row("limits.parallel"), col(cfg()), false), { text: "2", tone: "own", title: "ghi đè ở số" });
    assert.equal(cellOf(row("limits.staff_quest"), col(cfg()), false).tone, "inherit", "on a number column a cell value is inherited");
    assert.equal(cellOf(row("limits.staff_quest"), col(cfg()), true).tone, "own");
    assert.equal(cellOf(row("limits.deadline_s"), col(cfg()), true).tone, "inherit", "a default is never shown as an override");
  });

  it("locked: a fixed rule, or a model the tenant's plan does not allow — with the reason", () => {
    assert.deepEqual(cellOf(row("limits.review_rounds"), col(cfg()), true), { text: "2", tone: "locked", title: "R-PROMPT-CHAIN: tối đa 2 vòng soát" });
    assert.equal(cellOf(row("purposes.review"), col(cfg()), false).tone, "locked");
    assert.equal(cellOf(row("purposes.plan"), col(cfg()), true).title, "đọc ô planner cũ");
  });

  it("only the limits and the staff switch are edited here; models and memory sizes link to their own pages", () => {
    assert.deepEqual(ROWS.filter((r) => r.edit).map((r) => r.edit!.api).sort(), ["QUEST_DEADLINE_S", "QUEST_OWNER_WAIT_MIN", "QUEST_PARALLEL", "QUEST_STAFF", "SESSION_IDLE_HOURS"]);
    assert.ok(ROWS.filter((r) => r.key.startsWith("purposes.") || r.key === "memory.history").every((r) => r.editAt && !r.edit));
  });
});

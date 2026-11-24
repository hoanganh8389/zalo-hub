/**
 * Bizcity Central Brain - test S101-B3/B11: candidate_skill ⇒ skills.propose (nháp, cell gọi, principal của chủ việc) + mục persona skill.
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B3/B11 — new test (thuần + seam, không DB).
import "../shared/test-env-preload.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { candidateOf, proposeCandidateSkill, toolsMentioned } from "./skill-propose.js";
import { bizcitySkillPersonaSection, BIZCITY_PERSONA_SKILL_BYTES } from "../agent/persona-prompt.js";
import { cleanPackItems } from "../brain-core/packs/pack-items.js";
import { harnessToolAllowed } from "./harness-policy.js";

const OWNER = "ab".repeat(32);
const CAND = { name: "doc-sut-giam", description: "Đọc sụt giảm doanh số theo nhóm hàng trước khi kết luận.", body_md: "# Cách đọc\n1. Đọc @sales.summary compare_to=previous_period.\n2. Xem @commerce.list_orders theo nhóm." };
const job = (over: Record<string, unknown> = {}) =>
  ({ jobId: "hj_9", tenantId: 7, accountId: "acc_1", userHash: OWNER, mode: "live", status: "done", result: { result: {}, candidate_skill: CAND }, ...over }) as never;

describe("S101-B11 candidate_skill ⇒ skills.propose", () => {
  it("candidateOf chỉ nhận việc live done/partial có principal và ứng viên đúng dạng", () => {
    assert.deepEqual(candidateOf(job()), CAND);
    assert.ok(candidateOf(job({ status: "partial" })));
    for (const over of [{ mode: "dry" }, { status: "failed" }, { userHash: "" }, { result: { result: {} } }, { result: { candidate_skill: { ...CAND, name: "Bad Name" } } }, { result: { candidate_skill: { ...CAND, body_md: "ngắn" } } }]) {
      assert.equal(candidateOf(job(over)), null, JSON.stringify(over));
    }
  });

  it("toolsMentioned lấy @tool trong thân, không trùng", () => {
    assert.deepEqual(toolsMentioned(CAND.body_md + " @sales.summary"), ["sales.summary", "commerce.list_orders"]);
  });

  it("gọi skills.propose MỘT lần với principal của chủ việc, ghi sổ trước/sau; không gửi thân vào sự kiện", async () => {
    const calls: { scope: Record<string, unknown>; name: string; args: Record<string, unknown> }[] = [];
    const events: Record<string, unknown>[] = [];
    const settled: Record<string, unknown>[] = [];
    const r = await proposeCandidateSkill("hj_9", {
      getJob: async () => job(),
      call: async (scope, name, args) => {
        calls.push({ scope: scope as never, name, args });
        return { ok: true, result: {} };
      },
      addEvent: async (_id, e) => {
        events.push(e as never);
        return 3;
      },
      settleEvent: async (_id, seq, s) => {
        settled.push({ seq, ...s });
      },
    });
    assert.equal(r, "proposed");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.name, "skills.propose");
    assert.equal(calls[0]!.scope.principalHash, OWNER);
    assert.equal(calls[0]!.scope.turnId, "hj_9");
    assert.deepEqual(calls[0]!.args.tools, ["sales.summary", "commerce.list_orders"]);
    assert.equal(calls[0]!.args.from_job, "hj_9");
    assert.deepEqual(events[0], { kind: "mcp_call", tool: "skills.propose", owner: "cell", args: { name: "doc-sut-giam" } });
    assert.equal(settled[0]!.status, "ok");
  });

  it("site từ chối (đã có skill duyệt) ⇒ refused, ghi lỗi; không có ứng viên ⇒ none; seam ném ⇒ error", async () => {
    const settled: Record<string, unknown>[] = [];
    const base = { getJob: async () => job(), addEvent: async () => 1, settleEvent: async (_i: string, _s: number, x: Record<string, unknown>) => { settled.push(x); } };
    assert.equal(await proposeCandidateSkill("hj_9", { ...base, call: async () => ({ ok: false, kind: "site", status: 409, code: "MCP_QUERY_INVALID", message: "skill_exists" }) } as never), "refused");
    assert.equal(settled[0]!.status, "error");
    assert.equal(await proposeCandidateSkill("hj_9", { getJob: async () => job({ result: { result: {} } }) } as never), "none");
    assert.equal(await proposeCandidateSkill("hj_9", { getJob: async () => { throw new Error("db"); } } as never), "error");
  });

  it("harness KHÔNG tự gọi được skills.propose (chỉ cell)", () => {
    assert.equal(harnessToolAllowed("skills.propose"), false);
    assert.equal(harnessToolAllowed("skills.get"), true);
  });
});

describe("S101-B3 gói skills ⇒ mục persona", () => {
  const items = cleanPackItems("skills", [
    { name: "doc-sut-giam", description: "Đọc sụt giảm doanh số.", tools: ["sales.summary", "BAD TOOL"], scope: "site", version: 2, updated_at: "2026-10-11T00:00:00Z" },
    { name: "Bad Name", description: "x" },
    { name: "tim-ma", description: "", tools: [] },
  ]) as never[];

  it("cleaner giữ dòng đúng dạng, lọc tool sai", () => {
    assert.equal(items.length, 1);
    assert.deepEqual((items[0] as { tools: string[] }).tools, ["sales.summary"]);
  });

  it("có tool đọc skill ⇒ mục có tên + mô tả + tool; không có tool ⇒ rỗng; trần 2 KB", () => {
    const s = bizcitySkillPersonaSection(items, "skills_get");
    assert.match(s, /gọi `skills_get` với name/);
    assert.match(s, /- `doc-sut-giam` — Đọc sụt giảm doanh số\. \[sales\.summary\]/);
    assert.equal(bizcitySkillPersonaSection(items, null), "");
    assert.equal(bizcitySkillPersonaSection([], "skills_get"), "");
    const many = Array.from({ length: 30 }, (_, i) => ({ name: `skill-${i}`, description: "x".repeat(300), tools: [], scope: "site", version: 1, updated_at: "" })) as never[];
    const big = bizcitySkillPersonaSection(many, "skills_get");
    assert.ok(Buffer.byteLength(big, "utf8") <= BIZCITY_PERSONA_SKILL_BYTES + 120, "≤ 2 KB (+ dòng 'còn N')");
    assert.match(big, /Còn \d+ skill nữa/);
  });
});

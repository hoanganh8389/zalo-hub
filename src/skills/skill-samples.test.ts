/**
 * PHASE-0.117 S117-W2 — the ready-made daily-assistant skills (core/skills/samples/*.md) against the REAL cell:
 *   · every tool a sample names exists in the cell's tool catalog (a typo would silently drop the tool from the turn)
 *   · the cell's rule-based compile (no model) reads each one: triggers, no empty [placeholders], steps
 *   · the way a person really talks finds the right skill (matchSkillPlans), and does NOT pick a wrong one
 * Skipped (not failed) when the site folder is absent, e.g. the cell checked out alone.
 */
// [2026-10-17 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W2 — test.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { TOOL_KEYS } from "../agent/tools/tool-catalog.js";
import { extractSkillRules, matchSkillPlans, mergeSkillPlan, type SkillPlan } from "./skill-plan.js";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "core", "skills", "samples");
const present = existsSync(dir);

type Sample = { name: string; raw: string; desc: string; tools: string[]; plan: SkillPlan };

function load(): Sample[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => {
      const raw = readFileSync(path.join(dir, f), "utf8");
      const name = f.replace(/\.md$/, "");
      const desc = /^description:\s*"(.*)"\s*$/m.exec(raw)?.[1] ?? "";
      const tools = (/^\s+tools:\s*\[(.*)\]\s*$/m.exec(raw)?.[1] ?? "").split(",").map((t) => t.trim()).filter(Boolean);
      const plan = mergeSkillPlan({ name, version: 1, body: raw, rules: extractSkillRules(raw, desc), reply: null, catalog: TOOL_KEYS });
      return { name, raw, desc, tools, plan };
    });
}

describe("daily-assistant sample skills × the real cell", { skip: !present }, () => {
  const samples = present ? load() : [];

  it("W1 every tool a sample names is a real cell tool", () => {
    assert.ok(samples.length >= 12);
    for (const s of samples) {
      assert.ok(s.tools.length > 0, `${s.name} names no tool`);
      for (const t of s.tools) assert.ok((TOOL_KEYS as readonly string[]).includes(t), `${s.name}: "${t}" is not a cell tool`);
    }
  });

  it("W2 each sample compiles by rules alone: ≥ 1 trigger, no empty [placeholder], steps within the cap", () => {
    for (const s of samples) {
      assert.ok(s.plan.triggers.length >= 1, `${s.name} gives the cell no trigger phrase`);
      assert.deepEqual(s.plan.unresolved, [], `${s.name} has unfilled [placeholders]`);
      assert.ok(s.plan.est_steps <= 30, `${s.name} estimates ${s.plan.est_steps} steps`);
    }
  });

  it("W3 how people really talk finds the right skill", () => {
    const plans = samples.map((s) => s.plan);
    const cases: [string, string][] = [
      ["ghi sổ thu chi giúp mình", "ghi-so-thu-chi"],
      ["báo cáo thu chi", "bao-cao-thu-chi"],
      ["còn ai nợ mình", "cong-no"],
      ["ghi công nợ", "cong-no"],
      ["đặt mục tiêu thu chi tháng 11", "ke-hoach-ngan-sach"],
      ["thêm việc cần làm gọi khách thứ sáu", "viec-can-lam"],
      ["báo tiến độ dự án website", "bao-cao-tien-do"],
      ["lên kế hoạch hôm nay", "ke-hoach-ngay"],
      ["tổng kết ngày giúp mình", "tong-ket-cuoi-ngay"],
      ["ôn từ vựng", "hoc-tu-vung"],
      ["tóm tắt tài liệu vừa gửi", "tom-tat-tai-lieu"],
      ["hẹn ôn bài", "on-bai-cach-quang"],
      ["đặt mục tiêu học tập", "ke-hoach-hoc-tap"],
    ];
    for (const [say, want] of cases) assert.equal(matchSkillPlans(say, plans)?.name, want, `"${say}"`);
  });

  it("W4 chit-chat and an unrelated request match no skill", () => {
    const plans = samples.map((s) => s.plan);
    for (const say of ["chào buổi sáng", "hôm nay trời đẹp quá", "cảm ơn nhé", "giá sản phẩm A bao nhiêu"]) assert.equal(matchSkillPlans(say, plans), null, `"${say}"`);
  });

  it("W5 every skill that changes data or sets a reminder asks first (no silent write, no reminder without a yes)", () => {
    for (const s of samples) {
      if (s.tools.includes("connected_apps_draft") || s.tools.includes("schedule_task")) {
        assert.match(s.raw, /duyệt|đồng ý|hỏi|xác nhận/u, `${s.name} never asks before it writes or schedules`);
      }
    }
    const nhac = samples.filter((s) => s.tools.includes("schedule_task"));
    assert.ok(nhac.length >= 4);
    for (const s of nhac) assert.match(s.raw, /(chỉ khi|khi) (tôi )?đồng ý|hỏi tôi|hỏi xác nhận/u, `${s.name} schedules without asking`);
  });
});

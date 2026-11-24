/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-23 06:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K8 — AF-12: the pre-turn skill chooser is off by default; code alone decides.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { chooseSkill, skillChooserMode, type SkillMatch } from "./skill-turn.js";

const m = (name: string, strength: "phrase" | "words"): SkillMatch => ({ name, strength, score: strength === "phrase" ? 10 : 3, plan: { triggers: [], steps: [] } }) as unknown as SkillMatch;
const before = process.env.SKILL_CHOOSER;
afterEach(() => { if (before === undefined) delete process.env.SKILL_CHOOSER; else process.env.SKILL_CHOOSER = before; });

describe("SKILL_CHOOSER (AF-12)", () => {
  it("is off unless set to on", () => {
    delete process.env.SKILL_CHOOSER;
    assert.equal(skillChooserMode(), "off");
    process.env.SKILL_CHOOSER = " ON ";
    assert.equal(skillChooserMode(), "on");
    process.env.SKILL_CHOOSER = "auto";
    assert.equal(skillChooserMode(), "off");
  });
  it("off ⇒ no model call; an exact phrase hit is pinned, a word hit is not", async () => {
    let called = 0;
    const llm = async () => { called++; return '{"skill":"a"}'; };
    const phrase = await chooseSkill({ text: "x", candidates: [m("a", "phrase"), m("b", "words")], descriptionOf: () => "", llm, off: true });
    assert.deepEqual({ pick: phrase.pick?.name ?? null, reason: phrase.reason, by: phrase.by }, { pick: "a", reason: "chooser_off", by: "code" });
    const words = await chooseSkill({ text: "x", candidates: [m("a", "words")], descriptionOf: () => "", llm, off: true });
    assert.equal(words.pick, null);
    assert.equal(words.reason, "chooser_off");
    assert.equal(called, 0);
  });
});

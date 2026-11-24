/**
 * PHASE-0.128 S127-SK3 / SK4 / SK5 — the client's KN code travels pack → probe → Quest Map (skill-probe@1.1, quest-view@1.8); a skill whose plan is
 * being rebuilt is named instead of dropped silently; the one reply line by code ("Em làm theo skill X v3") and nothing on normal turns.
 */
// [2026-10-22 05:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S127-SK3/SK4/SK5 — test.
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { cleanPackItems, type SkillItem } from "../brain-core/packs/pack-items.js";
import { questViewProblems, questViewSchema, type QuestView } from "../jobs/quest-contracts.js";
import { extractSkillRules, mergeSkillPlan, skillBodyHash } from "./skill-plan.js";
import { skillProbeLine, skillProbeOf, skillProbeProblems, skillProbeSchema, skillReplyNote, SKILL_PROBE_CONTRACT, SKILL_PROBE_CONTRACT_V11 } from "./skill-probe.js";
import { skillForTurn } from "./skill-turn.js";

const NAME = "nghien-cuu-dinh-duong";
const BODY = "# Nghiên cứu dinh dưỡng\n\nNếu tôi nhờ tìm nghiên cứu về dinh dưỡng, thì hãy tìm ở who.int, trả lời ngắn.";
const planV = (version: number) => mergeSkillPlan({ name: NAME, version, body: BODY, rules: extractSkillRules(BODY, "Dùng khi tôi nhờ tìm nghiên cứu về dinh dưỡng."), reply: null, catalog: ["web_search"] });
const item = (o: Partial<SkillItem> = {}): SkillItem => ({ name: NAME, description: "Dùng khi tôi nhờ tìm nghiên cứu về dinh dưỡng.", tools: [], scope: "site", version: 3, updated_at: "", hash: skillBodyHash(BODY), ...o });

describe("S127-SK3 pack-items keeps the KN code", () => {
  it("KN-<id> kept; other codes / KN-0 dropped; no ref ⇒ no field", () => {
    const rows = cleanPackItems("skills", [
      { name: "a-skill", description: "x", version: 2, ref: "KN-12" },
      { name: "b-skill", description: "x", version: 2, ref: "TL-12" },
      { name: "c-skill", description: "x", version: 2, ref: "KN-0" },
      { name: "d-skill", description: "x", version: 2 },
    ]) as SkillItem[];
    assert.deepEqual(rows.map((r) => r.ref ?? null), ["KN-12", null, null, null]);
    assert.ok(!("ref" in rows[3]!));
  });
});

describe("S127-SK3/SK4 skill-probe@1.1", () => {
  const base = { packRead: true, catalog: 2, matched: { name: NAME, strength: "phrase" as const, score: 5 }, confirm: null, loaded: { name: NAME, version: 3, strength: "phrase" as const }, stale: [] as string[] };
  it("loaded + the pack's ref ⇒ 1.1.0 with loaded.ref KN-12@v3; no ref ⇒ the 1.0.0 bytes", () => {
    const p = skillProbeOf({ ...base, refs: [item({ ref: "KN-12" })] });
    assert.equal(p.contract, SKILL_PROBE_CONTRACT_V11);
    assert.equal(p.loaded?.ref, "KN-12@v3");
    assert.deepEqual(skillProbeProblems(p), []);
    assert.ok(skillProbeSchema.safeParse(p).success);
    const old = skillProbeOf(base);
    assert.equal(old.contract, SKILL_PROBE_CONTRACT);
    assert.ok(!("ref" in old.loaded!));
    assert.deepEqual(skillProbeOf({ ...base, refs: [item()] }), old, "an item without ref changes nothing");
    assert.deepEqual(skillProbeProblems({ ...p, contract: SKILL_PROBE_CONTRACT }), ["probe_contract_mismatch"]);
    assert.deepEqual(skillProbeProblems({ ...p, loaded: { ...p.loaded!, ref: "KN-12@v2" } }), ["probe_ref_version_mismatch"]);
  });
  it("a stale skill whose phrase matched ⇒ dropped {name, plan_stale} (1.1.0); a real match wins over it", () => {
    const p = skillProbeOf({ ...base, matched: null, loaded: null, stale: [NAME], staleHit: NAME });
    assert.equal(p.contract, SKILL_PROBE_CONTRACT_V11);
    assert.deepEqual(p.dropped, { name: NAME, reason: "plan_stale" });
    assert.match(skillProbeLine(p), /không nạp «nghien-cuu-dinh-duong» \(kế hoạch skill đang dựng lại\)/);
    const noHit = skillProbeOf({ ...base, matched: null, loaded: null, stale: [NAME] });
    assert.equal(noHit.contract, SKILL_PROBE_CONTRACT);
    assert.deepEqual(noHit.dropped, { name: null, reason: "plan_stale" });
    assert.equal(skillProbeOf({ ...base, stale: [NAME], staleHit: NAME }).dropped, null, "loaded ⇒ nothing dropped");
    assert.equal(skillProbeOf({ ...base, matched: null, loaded: null, stale: [NAME], staleHit: "Bad Name" }).dropped?.name, null);
  });
});

describe("S127-SK4/SK5 skillReplyNote", () => {
  it("loaded ⇒ one line with name, version and KN code; stale hit ⇒ the rebuild line; everything else ⇒ empty", () => {
    assert.equal(skillReplyNote(skillProbeOf({ packRead: true, catalog: 1, matched: { name: NAME, strength: "phrase", score: 5 }, confirm: null, loaded: { name: NAME, version: 3, strength: "phrase" }, stale: [], refs: [item({ ref: "KN-12" })] })), "— Em làm theo skill «nghien-cuu-dinh-duong» v3 (KN-12).");
    assert.equal(skillReplyNote(skillProbeOf({ packRead: true, catalog: 1, matched: { name: NAME, strength: "phrase", score: 5 }, confirm: null, loaded: { name: NAME, version: 3, strength: "phrase" }, stale: [] })), "— Em làm theo skill «nghien-cuu-dinh-duong» v3.");
    assert.match(skillReplyNote(skillProbeOf({ packRead: true, catalog: 1, matched: null, confirm: null, loaded: null, stale: [NAME], staleHit: NAME })), /^— Skill «nghien-cuu-dinh-duong» vừa được sửa, em đang cập nhật bản mới/);
    assert.equal(skillReplyNote(null), "");
    assert.equal(skillReplyNote(skillProbeOf({ packRead: true, catalog: 1, matched: null, confirm: null, loaded: null, stale: [] })), "", "no match");
    assert.equal(skillReplyNote(skillProbeOf({ packRead: true, catalog: 1, matched: { name: NAME, strength: "words", score: 2 }, confirm: "denied", loaded: null, stale: [] })), "", "the checker said no");
    assert.equal(skillReplyNote(skillProbeOf({ packRead: true, catalog: 1, matched: null, confirm: null, loaded: null, stale: [NAME] })), "", "stale but the sentence is about something else");
    assert.equal(skillReplyNote(skillProbeOf({ packRead: false, catalog: 0, matched: null, confirm: null, loaded: null, stale: [] })), "");
  });
});

describe("S127-SK4 skillForTurn staleHit", () => {
  const rowOf = (bodyHash: string) => ({ name: NAME, bodyHash, version: 2, status: "ready", plan: planV(2) }) as never;
  it("the owner just edited the skill (hash differs) and the sentence says its trigger ⇒ staleHit, nothing pinned", async () => {
    const r = await skillForTurn({ tenantId: 1, items: [item({ hash: "0000000000000000" })], text: "tìm nghiên cứu về dinh dưỡng cho người già" }, { listPlans: async () => [rowOf(skillBodyHash(BODY))] });
    assert.equal(r.match, null);
    assert.deepEqual(r.stale, [NAME]);
    assert.equal(r.staleHit, NAME);
  });
  it("fresh plan ⇒ a normal match, no staleHit; another sentence ⇒ no staleHit; no old plan at all ⇒ no staleHit", async () => {
    const fresh = await skillForTurn({ tenantId: 1, items: [item({ version: 2 })], text: "tìm nghiên cứu về dinh dưỡng cho người già" }, { listPlans: async () => [rowOf(skillBodyHash(BODY))] });
    assert.equal(fresh.match?.name, NAME);
    assert.equal(fresh.staleHit, null);
    const other = await skillForTurn({ tenantId: 1, items: [item({ hash: "0000000000000000" })], text: "hôm nay trời đẹp quá" }, { listPlans: async () => [rowOf(skillBodyHash(BODY))] });
    assert.equal(other.staleHit, null);
    const none = await skillForTurn({ tenantId: 1, items: [item({ hash: "0000000000000000" })], text: "tìm nghiên cứu về dinh dưỡng" }, { listPlans: async () => [] });
    assert.equal(none.staleHit, null);
  });
});

describe("S127-SK3 quest-view@1.8.0 skill.version_ref = KN code", () => {
  const fx = JSON.parse(fs.readFileSync("contracts/fixtures/s125/quest-view.v1.1.json", "utf8")) as { valid: QuestView[] };
  const v11 = fx.valid[0]!;
  it("KN-12@v3 + 1.8.0 ⇒ clean; same ref on 1.1.0 ⇒ contract mismatch; wrong version ⇒ ref mismatch; probe disagrees ⇒ skill_ref_not_probe", () => {
    const kn = { ...v11, contract: "quest-view@1.8.0", skill: { ...v11.skill!, version_ref: `KN-12@v${v11.skill!.version}` } } as QuestView;
    assert.ok(questViewSchema.safeParse(kn).success);
    assert.deepEqual(questViewProblems(kn), []);
    assert.ok(questViewProblems({ ...kn, contract: "quest-view@1.1.0" } as QuestView).includes("skill_ref_contract_mismatch"));
    assert.ok(questViewProblems({ ...kn, skill: { ...kn.skill!, version_ref: "KN-12@v99" } } as QuestView).includes("skill_version_ref_mismatch"));
    const probe = skillProbeOf({ packRead: true, catalog: 1, matched: { name: v11.skill!.name, strength: "phrase", score: 1 }, confirm: null, loaded: { name: v11.skill!.name, version: v11.skill!.version, strength: "phrase" }, stale: [], refs: [{ name: v11.skill!.name, ref: "KN-77" }] });
    assert.ok(questViewProblems({ ...kn, skill_probe: probe } as QuestView).includes("skill_ref_not_probe"));
    assert.deepEqual(questViewProblems(v11), [], "the 1.1.0 fixture stays valid");
  });
});

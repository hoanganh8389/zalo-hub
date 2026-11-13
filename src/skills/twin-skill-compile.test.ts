/**
 * PHASE-0.117 S117-K4 — "understand" compiler: fixed rules, prompt limited to the person's executors, merge into a checked draft.
 */
// [2026-10-17 03:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K4 — test.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { executorSchema, type Executor } from "../executors/executor-registry.js";
import type { ExecutorReadiness } from "./skill-readiness.js";
import { buildTwinSkillDraft, buildTwinSkillPrompt, parseTwinSkillReply, twinSkillHints, type TwinSkillReply } from "./twin-skill-compile.js";

const ex = (o: Partial<Executor> & Pick<Executor, "id" | "connector" | "risk" | "side_effect">): Executor =>
  executorSchema.parse({ contract: "executor-registry@1", label: o.id, confirm: o.risk === "R0" ? "never" : "always", audience: ["owner"], schedulable: false, binding: { transport: "cell" }, status: "verified", evidence: "fixture", ...o });

const REG: Executor[] = [
  ex({ id: "gmail.list", connector: "gmail", risk: "R0", side_effect: "read", label: "Đọc hộp thư" }),
  ex({ id: "order.extract", connector: "cell", risk: "R0", side_effect: "read" }),
  ex({ id: "sheets.values.append", connector: "sheets", risk: "R1", side_effect: "draft" }),
  ex({ id: "sheets.values.get", connector: "sheets", risk: "R0", side_effect: "read" }),
  ex({ id: "contact.suggest", connector: "zalo_personal", risk: "R0", side_effect: "read" }),
  ex({ id: "reply.compose", connector: "zalo_personal", risk: "R1", side_effect: "draft" }),
  ex({ id: "zalo.message.send_other", connector: "zalo_personal", risk: "R2", side_effect: "external_send" }),
  ex({ id: "fb.post.create", connector: "fb_composio", risk: "R2", side_effect: "publish" }),
];
const offer = (ids: string[]): ExecutorReadiness[] => REG.filter((e) => ids.includes(e.id)).map((e) => ({ executor: e.id, label: e.label, connector: e.connector, risk: e.risk, state: "ready", needs_approval: false, reasons: [] }));
const ALL = offer(REG.map((e) => e.id));
const REF = "a".repeat(64);
const TEXT = "Mỗi sáng đọc Gmail tìm đơn mới, ghi vào sổ thu chi trên Google Sheets rồi nhắn Zalo xác nhận cho khách.";

const reply = (steps: { id?: string; executor: string; input_from?: string; say?: string }[]): TwinSkillReply => ({ intent: ["xử lý đơn sáng nay"], steps: steps.map((s) => ({ say: "", ...s })) });

describe("twin-skill compiler (S117-K4)", () => {
  it("① fixed rules: apps ⇒ connectors, highest verb ⇒ risk", () => {
    const h = twinSkillHints(TEXT);
    assert.deepEqual(h.connectors, ["gmail", "sheets", "zalo_personal"]);
    assert.equal(h.max_risk, "R2");
    assert.deepEqual(twinSkillHints("xem báo cáo"), { connectors: [], max_risk: "R0" });
    assert.equal(twinSkillHints("đặt đơn giúp khách").max_risk, "R3");
  });

  it("② the prompt lists ONLY the person's executors, never others", () => {
    const p = buildTwinSkillPrompt({ name: "Đơn", text: TEXT, offer: offer(["gmail.list", "sheets.values.append"]), labels: new Map([["gmail.list", "Đọc hộp thư"]]), hints: twinSkillHints(TEXT) });
    assert.ok(p.includes("gmail.list (R0) — Đọc hộp thư"));
    assert.ok(!p.includes("zalo.message.send_other"));
    assert.ok(p.includes("Không bịa mã ngoài danh sách"));
  });

  it("② reply parsing: JSON inside chatter is read; broken JSON ⇒ null", () => {
    assert.equal(parseTwinSkillReply('ok {"steps":[{"executor":"gmail.list"}]} xong')?.steps[0].executor, "gmail.list");
    assert.equal(parseTwinSkillReply("không có json"), null);
    assert.equal(parseTwinSkillReply('{"steps":"x"}'), null);
  });

  it("③ the full SW-C reply becomes a draft that passes the checker", () => {
    const r = buildTwinSkillDraft({
      skill_id: "don-gmail",
      name: "Xử lý đơn",
      text: TEXT,
      owner_ref: REF,
      registry: REG,
      offer: ALL,
      reply: reply([
        { id: "read_mail", executor: "gmail.list", say: "đọc thư" },
        { id: "parse", executor: "order.extract", input_from: "read_mail", say: "tách đơn" },
        { id: "write", executor: "sheets.values.append", input_from: "parse", say: "ghi sổ" },
        { id: "who", executor: "contact.suggest", input_from: "write", say: "gợi ý khách" },
        { id: "compose", executor: "reply.compose", input_from: "write", say: "soạn tin" },
        { id: "send", executor: "zalo.message.send_other", input_from: "compose", say: "gửi" },
      ]),
    });
    assert.ok(r.draft);
    const steps = (r.draft as { steps: { id: string; executor: string; verify_of?: string; dedupe_by?: string; to?: unknown }[] }).steps;
    assert.equal(steps.find((s) => s.id === "write")?.dedupe_by, "source_ref");
    assert.ok(steps.some((s) => s.executor === "sheets.values.get" && s.verify_of === "write"), "read-back added");
    assert.deepEqual(steps.find((s) => s.id === "send")?.to, { pick_at_approval: "who" });
    // compose has no template yet ⇒ the checker refuses to save until the person picks one in the Editor
    assert.deepEqual(r.check?.errors.map((e) => e.code), ["template"]);
    assert.deepEqual(r.check?.skill?.policy.approvals, ["send"]);
  });

  it("③ an executor the person cannot use is NOT taken, it becomes unresolved", () => {
    const r = buildTwinSkillDraft({ skill_id: "viec-thu", name: "x", text: TEXT, owner_ref: REF, registry: REG, offer: offer(["gmail.list"]), reply: reply([{ executor: "gmail.list" }, { executor: "zalo.message.send_other", say: "nhắn khách" }, { executor: "gmail.purge" }]) });
    const steps = (r.draft as { steps: { executor: string }[] }).steps;
    assert.deepEqual(steps.map((s) => s.executor), ["gmail.list"]);
    assert.equal(r.unresolved.length, 2);
    assert.ok(r.unresolved[0].includes("nhắn khách"));
  });

  it("③ a send with no suggestion step and no compose step is flagged, not invented", () => {
    const r = buildTwinSkillDraft({ skill_id: "viec-thu", name: "x", text: TEXT, owner_ref: REF, registry: REG, offer: ALL, reply: reply([{ executor: "gmail.list" }, { executor: "zalo.message.send_other" }]) });
    assert.ok(r.unresolved.some((u) => u.includes("người nhận")));
    assert.ok(r.unresolved.some((u) => u.includes("reply.compose")));
    const codes = r.check?.errors.map((e) => e.code) ?? [];
    assert.ok(codes.includes("recipient") && codes.includes("send_source"));
  });

  it("③ the model's own read-back is reused, not doubled; duplicate ids are renamed", () => {
    const r = buildTwinSkillDraft({ skill_id: "viec-thu", name: "x", text: TEXT, owner_ref: REF, registry: REG, offer: ALL, reply: reply([{ id: "a", executor: "sheets.values.append" }, { id: "a", executor: "sheets.values.get" }]) });
    const steps = (r.draft as { steps: { id: string; executor: string; verify_of?: string }[] }).steps;
    assert.equal(steps.length, 2);
    assert.equal(steps[1].verify_of, steps[0].id);
    assert.notEqual(steps[0].id, steps[1].id);
    assert.deepEqual(r.check?.errors, []);
  });

  it("no reply (model down / over budget) ⇒ no draft, a plain hint, rules still returned", () => {
    const r = buildTwinSkillDraft({ skill_id: "viec-thu", name: "x", text: TEXT, owner_ref: REF, registry: REG, offer: ALL, reply: null });
    assert.equal(r.draft, null);
    assert.deepEqual(r.hints.connectors, ["gmail", "sheets", "zalo_personal"]);
    assert.equal(r.unresolved.length, 1);
  });

  it("publishing a post needs a compose step too (R-SKILL-9)", () => {
    const r = buildTwinSkillDraft({ skill_id: "viec-thu", name: "x", text: "đăng bài lên fanpage", owner_ref: REF, registry: REG, offer: ALL, reply: reply([{ executor: "fb.post.create" }]) });
    assert.ok(r.check?.errors.some((e) => e.code === "send_source"));
  });
});

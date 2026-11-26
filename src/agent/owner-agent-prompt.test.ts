// @axis twin-agent-axis@1 block owner_agent
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { fakeAgentProfile } from "../shared/fake-agent-profile.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { PromptAxis } from "./owner-agent-prompt.js";

/**
 * PHASE-0.87 BC-6 - prompt differs by ROLE only: customer = base + rule "chỉ chủ mới lưu được"; owner = + overlay,
 * + ask-first notebook rule ONLY when the notebook tool is really in the schema (mode granted), + the capture line.
 * No axis (scheduled/test turns) = unchanged prompt.
 */

let dataDir: string;
let persona: typeof import("./persona-prompt.js");
let blocks: typeof import("./owner-agent-prompt.js");

before(async () => {
  dataDir = setupTestEnv();
  persona = await import("./persona-prompt.js");
  blocks = await import("./owner-agent-prompt.js");
});

after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const agent = fakeAgentProfile({ id: "a", name: "test" });
const msg = { threadId: "t1", senderName: "Chủ", senderId: "u1", isGroup: false, text: "hi", images: [] } as never;
const acc = { disabledTools: [] };
const build = (axis?: PromptAxis) => persona.buildSystemPrompt(agent, msg, undefined, acc, false, undefined, axis);

const CUSTOMER: PromptAxis = { role: "customer", modes: [], capture: { files: false, remember: false } };
const OWNER: PromptAxis = { role: "owner", modes: ["notebook"], capture: { files: true, remember: true } };

describe("buildSystemPrompt theo vai (BC-6)", () => {
  it("khách: có luật base 'chỉ chủ tài khoản mới ... lưu vào sổ ghi chú', không lớp phủ chủ, không tool/luật của chủ", () => {
    const p = build(CUSTOMER);
    assert.ok(p.includes(blocks.BASE_NOTEBOOK_RULE));
    assert.ok(!p.includes("Khối chủ tài khoản"));
    assert.ok(!p.includes("notebook_search") && !p.includes("notebook_remember"));
    assert.ok(!p.includes("Tra sổ ghi chú của chủ"), "mục Khả năng không kể tool của chủ");
  });

  it("chủ có mode notebook: lớp phủ + luật HỎI TRƯỚC khi tra sổ + luật ghi nhớ; không có luật base", () => {
    const p = build(OWNER);
    assert.ok(p.includes("Khối chủ tài khoản"));
    assert.ok(p.includes("Bạn có muốn mình tra sổ ghi chú để tìm thêm không?"));
    assert.ok(p.includes("notebook_remember"));
    assert.ok(p.includes("đã lưu vào Kho tri thức")); // [2026-11-14 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B3 — files go Vault-first
    assert.ok(!p.includes(blocks.BASE_NOTEBOOK_RULE));
  });

  it("chủ KHÔNG có mode notebook: lớp phủ còn, nhưng không tool/luật sổ ghi chú (luật gate theo tool)", () => {
    const p = build({ ...OWNER, modes: ["astro_self"] });
    assert.ok(p.includes("Khối chủ tài khoản"));
    assert.ok(!p.includes("notebook_search"));
    assert.ok(!p.includes("Bạn có muốn mình tra sổ ghi chú"));
  });

  it("dòng capture của lượt có file được đưa vào prompt; không axis ⇒ prompt y như trước", () => {
    const note = "Hệ thống: 4 tệp chủ tài khoản vừa gửi đã được gửi đi lưu vào sổ ghi chú ngày 01/10.";
    assert.ok(build({ ...OWNER, captureNote: note }).includes(note));
    const cu = build();
    assert.ok(!cu.includes(blocks.BASE_NOTEBOOK_RULE) && !cu.includes("Khối chủ tài khoản"));
    assert.equal(cu, persona.buildSystemPrompt(agent, msg, undefined, acc, false, undefined));
  });

  it("chữ trong khối vai không nêu tên tool nào (tool có thể bị tắt/thiếu mode)", () => {
    for (const t of [blocks.BASE_NOTEBOOK_RULE, blocks.OWNER_OVERLAY, ...blocks.axisPersonaSections(OWNER)]) {
      assert.ok(!/notebook_(search|remember)|save_memory/.test(t), t.slice(0, 60));
    }
  });
});

// [2026-10-23 11:11 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — owner 23:06 group case: the owner is "customer" in a group; with the group secretary in the schema the group rule replaces
// "only the owner, privately, may ask to save" (the sentence the group got back), and the group_save rule is in the prompt.
describe("nhóm: chủ / người được giao có thư ký nhóm ⇒ luật nhóm thay luật base", () => {
  const grp = (senderId: string) => ({ threadId: "g1", senderName: "Chu", senderId, isGroup: true, text: "lưu nehs", images: [] }) as never;
  const accOwner = { disabledTools: [], ownerUserId: "u1", id: "acc1" };
  it("chủ nhắc trong nhóm: có luật nhóm + luật group_save, KHÔNG có câu 'chỉ chủ … nhắn riêng … mới yêu cầu lưu'", () => {
    const p = persona.buildSystemPrompt(agent, grp("u1"), undefined, accOwner, false, undefined, CUSTOMER);
    assert.ok(p.includes(blocks.GROUP_SECRETARY_NOTEBOOK_RULE));
    assert.ok(!p.includes(blocks.BASE_NOTEBOOK_RULE));
    assert.match(p, /gọi group_save NGAY/);
  });
  it("người lạ trong nhóm: giữ luật base, không luật nhóm", () => {
    const p = persona.buildSystemPrompt(agent, grp("x9"), undefined, accOwner, false, undefined, CUSTOMER);
    assert.ok(p.includes(blocks.BASE_NOTEBOOK_RULE));
    assert.ok(!p.includes(blocks.GROUP_SECRETARY_NOTEBOOK_RULE));
  });
  it("axisPersonaSections: cờ groupSecretary chỉ đổi luật của vai khách, chủ 1-1 không đổi", () => {
    assert.deepEqual(blocks.axisPersonaSections(CUSTOMER, { groupSecretary: true }), [blocks.GROUP_SECRETARY_NOTEBOOK_RULE]);
    assert.deepEqual(blocks.axisPersonaSections(OWNER, { groupSecretary: true }), blocks.axisPersonaSections(OWNER));
  });
});

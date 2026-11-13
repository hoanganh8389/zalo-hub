import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { fakeAgentProfile } from "../shared/fake-agent-profile.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";

// [2026-10-20 Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.5 — a step turn carries a LEAN system prompt (case 2026-10-20: 259 651 tokens for a 2-step job,
// every step turn carried the whole chat-turn system prompt). Measured here on the same agent / account: the step prompt keeps only its own tools' rules.
let prompt: typeof import("../agent/persona-prompt.js");
let database: typeof import("../conversation/database.js");
let dataDir = "";

before(async () => {
  dataDir = setupTestEnv();
  prompt = await import("../agent/persona-prompt.js");
  database = await import("../conversation/database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const PERSONA = "Bạn là Trang Hana, cố vấn dinh dưỡng IIN Hoa Kỳ. Nói ngắn gọn, ấm áp, xưng em gọi anh/chị. ".repeat(40);
const AGENT = fakeAgentProfile({ name: "Biz AI", persona: PERSONA });
const MSG = { senderName: "Chủ", senderId: "owner-1", isGroup: false, threadId: "owner-1" } as ParsedMessage;
const ACCOUNT = { id: "acc-1", disabledTools: [], ownerUserId: "owner-1" } as never;
const MEMORY = { facts: [{ id: 1, content: "Anh thích báo cáo ngắn", createdAt: "2026-10-01" }], threadSummary: "Tóm tắt dài ".repeat(200), ladder: "Thang trí nhớ ".repeat(300), guruContext: "Ngữ cảnh Guru ".repeat(300), knowledgeSection: "Tri thức ".repeat(300) } as never;
const axis = (quest?: { allow: string[] }) => ({ role: "owner", modes: [], capture: { files: false, remember: false }, surface: "zalo_personal", ...(quest ? { quest: { jobId: "job_abcdefghij12", stepId: "viet_word", allow: quest.allow } } : {}) }) as never;

describe("PHASE-0.125 Q1.5 — lean system prompt of a step turn", () => {
  it("Q1-L1 the step prompt drops persona overlay, memory, Guru, knowledge — keeps safety, date, its own tools' rules, a short shop voice", () => {
    const full = prompt.buildSystemPrompt(AGENT, MSG, MEMORY, ACCOUNT, false, undefined, axis());
    const lean = prompt.buildSystemPrompt(AGENT, MSG, MEMORY, ACCOUNT, false, undefined, axis({ allow: ["create_word_document"] }));
    assert.ok(lean.length * 4 < full.length, `lean ${lean.length} chars vs full ${full.length} chars`);
    assert.match(lean, /TRỢ LÝ CON/);
    assert.match(lean, /create_word_document/);
    for (const gone of ["Thang trí nhớ", "Ngữ cảnh Guru", "Tri thức tri", "Tóm tắt dài", "Persona riêng của bạn"]) assert.equal(lean.includes(gone), false, gone);
    assert.match(lean, /Giọng của cửa hàng/);
    assert.ok(lean.length < 6000 + prompt.QUEST_PERSONA_MAX, `lean prompt ${lean.length} chars`);
  });
  it("Q1-L2 a compose step (no tool) has no tool section at all", () => {
    const lean = prompt.buildSystemPrompt(AGENT, MSG, MEMORY, ACCOUNT, false, undefined, axis({ allow: [] }));
    assert.equal(lean.includes("create_word_document"), false);
    assert.match(lean, /TRỢ LÝ CON/);
  });
});

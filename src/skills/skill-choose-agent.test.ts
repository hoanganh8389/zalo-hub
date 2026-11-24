/**
 * PHASE-0.128 W4 S127-SK1 — through the real `runAgentTurn`: a sentence that hits TWO approved skills puts both in the turn's skill-probe@1.2.0 `candidates[]`;
 * with no router model configured (or an unreadable answer) the code fallback pins #1 (the exact-phrase hit), as before SK1.
 */
// [2026-10-22 11:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W4 S127-SK1 — test.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { API } from "zca-js";
import { MockLanguageModelV4 } from "ai/test";
import type { AccountConfig } from "../config/account-store.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import type { TurnAxis } from "../agent/turn-axis.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import { thanhKetQuaStream, type KetQuaGenerate } from "../agent/streaming-model-test-helper.js";
import { extractSkillRules, mergeSkillPlan, skillBodyHash } from "./skill-plan.js";

let dataDir: string;
let loop: typeof import("../agent/agent-loop.js");
let packs: typeof import("../brain-core/packs/store.js");
let planStore: typeof import("./skill-plan-store.js");
let database: typeof import("../conversation/database.js");

const TENANT = 502;
const ACCOUNT_ID = "acc-skill-choose";
const OWNER_HASH = "b".repeat(64);
const SKILLS = [
  { name: "bao-cao-thu-chi", body: "# Báo cáo thu chi\n\nNếu tôi nhờ báo cáo thu chi tháng, thì hãy tổng kết sổ thu chi.", description: "Dùng khi tôi nhờ tổng kết sổ thu chi theo tháng." },
  { name: "bao-cao-ban-hang", body: "# Báo cáo bán hàng\n\nNếu tôi nhờ báo cáo bán hàng tháng, thì hãy tổng hợp doanh số.", description: "Dùng khi tôi nhờ báo cáo doanh số bán hàng." },
];

before(async () => {
  process.env.SKILL_CHOOSER = "on"; // [2026-11-23 06:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K8 — this suite tests the chooser itself, now behind SKILL_CHOOSER (default off, AF-12)
  dataDir = setupTestEnv();
  loop = await import("../agent/agent-loop.js");
  packs = await import("../brain-core/packs/store.js");
  planStore = await import("./skill-plan-store.js");
  database = await import("../conversation/database.js");
});
after(async () => {
  delete process.env.SKILL_CHOOSER;
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const account = {
  id: ACCOUNT_ID, label: "Test", enabled: true, agentId: "khong-co-agent-nay", allowlist: { mode: "all", userIds: [] }, groupRequireMention: true, respondToGroups: true, groupPassiveListen: true,
  autoReactEnabled: false, autoReactIcon: "heart", typingIndicatorEnabled: false, disabledTools: [], ownerUserId: "uid-owner", autoKickFloodEnabled: false, tenantId: TENANT, mode: "auto",
  officeHours: null, pauseOnManualReply: false, aiEnabled: true, status: "connected", zaloUid: "", draining: false,
} as unknown as AccountConfig;
const axis = (): TurnAxis =>
  ({ surface: "zalo_personal", role: "owner", modes: ["notebook"], blocks: ["base", "owner_agent"], userHash: OWNER_HASH, traceId: "tr-skill-choose", tenantId: TENANT, accountId: ACCOUNT_ID, capture: { files: false, remember: false }, anchorMsgId: "m1", packsRead: [], captured: 0, rememberCalls: 0 }) as unknown as TurnAxis;
const msg = (text: string): ParsedMessage =>
  ({ accountId: ACCOUNT_ID, threadId: "thread-skill-choose", threadType: 0, isGroup: false, senderId: "uid-owner", senderName: "Chủ", text, images: [], msgId: "m1", cliMsgId: "c1", isSelf: false, mentionsMe: false, rawData: {} }) as unknown as ParsedMessage;
const USAGE = { inputTokens: { total: 50, noCache: 50, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 20, text: 20, reasoning: 0 } };
const model = () =>
  new MockLanguageModelV4({ doStream: async () => thanhKetQuaStream({ content: [{ type: "text", text: "Dạ em làm ngay." }], finishReason: "stop", usage: USAGE, warnings: [] } as unknown as KetQuaGenerate) });

async function seed() {
  for (const s of SKILLS) {
    const plan = mergeSkillPlan({ name: s.name, version: 1, body: s.body, rules: extractSkillRules(s.body, s.description), reply: null, catalog: ["web_search"] });
    await planStore.upsertSkillPlan(TENANT, { name: s.name, bodyHash: skillBodyHash(s.body), version: 1, status: "ready", plan, model: "test", compiled: true });
  }
  await packs.replacePack(TENANT, ACCOUNT_ID, {
    kind: "skills", userHash: packs.SITE_PACK_HASH, version: "v1", asOf: new Date().toISOString(),
    items: SKILLS.map((s) => ({ name: s.name, description: s.description, tools: [], scope: "site", version: 1, updated_at: new Date().toISOString(), hash: skillBodyHash(s.body) })),
  });
}

describe("S127-SK1 top-3 + chooser through the real turn", () => {
  it("two skills hit ⇒ probe 1.2.0 candidates[2]; no router model / unreadable ⇒ code fallback pins #1 (exact phrase)", async () => {
    await seed();
    const meta: import("../brain-core/trace/turn-meta.js").TurnMeta = {};
    const text = "làm báo cáo thu chi tháng này và báo cáo bán hàng tháng này";
    await loop.runAgentTurn({ port: { surface: "zalo_personal", zalo: {} as API }, account, batch: [msg(text)], trace: [], axis: axis(), meta, resolveModel: () => model() });
    const p = meta.skill_probe!;
    assert.equal(p.contract, "skill-probe@1.2.0");
    assert.deepEqual(p.candidates?.map((c) => c.name).sort(), ["bao-cao-ban-hang", "bao-cao-thu-chi"]);
    assert.ok(p.confirm === "no_router_model" || p.confirm === "unreadable", String(p.confirm));
    assert.equal(p.loaded?.name, p.candidates![0]!.name);
    assert.equal(meta.skill_pinned?.name, p.candidates![0]!.name);
  });
});

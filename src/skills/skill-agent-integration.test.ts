/**
 * PHASE-0.101 S102-B2/B3/B5 (T102-1, T102-3) — kiểm tích hợp THẬT qua `runAgentTurn` với model giả: K1 ghim skill theo câu hỏi mà
 * KHÔNG tốn bước đọc thân (`skills_get`), và K4 ép tạo file Excel khi skill đòi file mà lượt sắp hết bước vẫn đang gọi tool.
 * Trước đây chỉ có test thuần (`skill-plan.test.ts`) + test tool đơn lẻ (`skill-sources.test.ts`); đây là chỗ còn thiếu đã ghi ở
 * S102-L5 ("Bước chốt ép: kiểm bằng typecheck + test thuần, CHƯA có test tích hợp vòng agent").
 *
 * Không chạm mạng thật: model tiêm qua `resolveModel`; `create_excel_file` gửi qua `ctx.port.zalo.sendMessage` giả (ghi file tạm, không Zalo thật).
 */
// [2026-10-12 Johnny Chu - Chu Hoàng Anh] PHASE-0.101 T102-1/T102-3 — test.
import assert from "node:assert/strict";
import fs from "node:fs";
import { after, before, beforeEach, describe, it } from "node:test";
import type { API } from "zca-js";
import { MockLanguageModelV4 } from "ai/test";
import type { AccountConfig } from "../config/account-store.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import type { TurnAxis } from "../agent/turn-axis.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import { thanhKetQuaStream, type KetQuaGenerate } from "../agent/streaming-model-test-helper.js";
import { mergeSkillPlan, extractSkillRules, skillBodyHash, SKILL_STEPS_DEFAULT } from "./skill-plan.js";

let dataDir: string;
let loop: typeof import("../agent/agent-loop.js");
let packs: typeof import("../brain-core/packs/store.js");
let planStore: typeof import("./skill-plan-store.js");
let rateLimit: typeof import("../documents/document-rate-limit.js");
let database: typeof import("../conversation/database.js");

const TENANT = 501;
const ACCOUNT_ID = "acc-skill-it";
const OWNER_HASH = "a".repeat(64);
const NAME = "nghien-cuu-dinh-duong";
const BODY = `# Nghiên cứu dinh dưỡng

Nếu tôi nhờ tìm nghiên cứu về dinh dưỡng, thì hãy tìm ở who.int, trả file Excel, các cột: STT, Tiêu đề, Link.`;

before(async () => {
  // Doc 102 §10 T102-3 viết "max_steps = 4" trước khi Q102-3 (K2) chốt trần SÀN 20 bước cho lượt có skill ghim
  // (`skillStepCap`, doc 102 §6.3) — `LLM_MAX_STEPS` thấp hơn 20 bị đè lên, nên ca thật phải hết ĐỦ 20 bước mới ép file.
  dataDir = setupTestEnv();
  loop = await import("../agent/agent-loop.js");
  packs = await import("../brain-core/packs/store.js");
  planStore = await import("./skill-plan-store.js");
  rateLimit = await import("../documents/document-rate-limit.js");
  database = await import("../conversation/database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(() => {
  rateLimit.resetDocumentRateLimit();
});

const account: AccountConfig = {
  id: ACCOUNT_ID,
  label: "Test",
  enabled: true,
  agentId: "khong-co-agent-nay",
  allowlist: { mode: "all", userIds: [] },
  groupRequireMention: true,
  respondToGroups: true,
  groupPassiveListen: true,
  autoReactEnabled: false,
  autoReactIcon: "heart",
  typingIndicatorEnabled: false,
  disabledTools: [],
  ownerUserId: "uid-owner",
  autoKickFloodEnabled: false,
  tenantId: TENANT,
  mode: "auto",
  officeHours: null,
  pauseOnManualReply: false,
  aiEnabled: true,
  status: "connected",
  zaloUid: "",
  draining: false,
} as unknown as AccountConfig;

function axisFor(text: string): TurnAxis {
  return {
    surface: "zalo_personal",
    role: "owner",
    modes: ["notebook"],
    blocks: ["base", "owner_agent"],
    userHash: OWNER_HASH,
    traceId: "tr-skill-it",
    tenantId: TENANT,
    accountId: ACCOUNT_ID,
    capture: { files: false, remember: false },
    anchorMsgId: "m1",
    packsRead: [],
    captured: 0,
    rememberCalls: 0,
  } as unknown as TurnAxis;
}

const tinNhan = (text: string): ParsedMessage =>
  ({
    accountId: ACCOUNT_ID,
    threadId: "thread-skill-it",
    threadType: 0,
    isGroup: false,
    senderId: "uid-owner",
    senderName: "Chủ",
    text,
    images: [],
    msgId: "m1",
    cliMsgId: "c1",
    isSelf: false,
    mentionsMe: false,
    rawData: {},
  }) as unknown as ParsedMessage;

/** Seed gói `skills` (nhãn) + bảng `skill_plans` (kế hoạch "ready") cho MỘT skill — như sau khi đã dịch xong (D102-8). */
async function seedSkill(outputKind: "text" | "xlsx" = "text", pack: { ref?: string; hash?: string } = {}) { // [2026-10-22 05:28 PM Johnny Chu - Chu Hoàng Anh] S127-SK3/SK4: pack ref / changed hash
  const rules = extractSkillRules(BODY, "Dùng khi tôi nhờ tìm nghiên cứu về dinh dưỡng.");
  const plan = mergeSkillPlan({ name: NAME, version: 1, body: BODY, rules: { ...rules, output: { kind: outputKind, columns: outputKind === "xlsx" ? ["STT", "Tiêu đề", "Link"] : [] } }, reply: null, catalog: ["web_search", "web_fetch", "create_excel_file"] });
  const hash = skillBodyHash(BODY);
  await planStore.upsertSkillPlan(TENANT, { name: NAME, bodyHash: hash, version: 1, status: "ready", plan, model: "test", compiled: true });
  await packs.replacePack(TENANT, ACCOUNT_ID, {
    kind: "skills",
    userHash: packs.SITE_PACK_HASH,
    version: "v1",
    asOf: new Date().toISOString(),
    items: [{ name: NAME, description: "Dùng khi tôi nhờ tìm nghiên cứu về dinh dưỡng.", tools: [], scope: "site", version: 1, updated_at: new Date().toISOString(), hash: pack.hash ?? hash, ...(pack.ref ? { ref: pack.ref } : {}) }],
  });
}


/** đủ SKILL_STEPS_DEFAULT (20) bước PADDING, mỗi bước MỘT tham số khác nhau (tránh guard "tool đọc trả cùng kết quả 5 lần" của chính agent-loop — `list_threads` không cần mạng, không tạo file, chỉ đọc thread-store local) */
const paddingSteps = () => Array.from({ length: SKILL_STEPS_DEFAULT }, (_v, i) => () => goiTool("list_threads", JSON.stringify({ timKiem: "q" + i }), "p" + i));

const USAGE = { inputTokens: { total: 50, noCache: 50, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 20, text: 20, reasoning: 0 } };
const traLoi = (text: string) => ({ content: [{ type: "text" as const, text }], finishReason: "stop" as const, usage: USAGE, warnings: [] });
const goiTool = (toolName: string, input = "{}", id = "c1") => ({ content: [{ type: "tool-call" as const, toolCallId: id, toolName, input }], finishReason: "tool-calls" as const, usage: USAGE, warnings: [] });

function modelOf(ketQua: (() => unknown)[]) {
  let lan = 0;
  const calls: { toolNames: string[] }[] = [];
  const model = new MockLanguageModelV4({
    doStream: async (options) => {
      const toolNames = (options.prompt ?? []).length >= 0 && Array.isArray(options.tools) ? (options.tools as { name: string }[]).map((t) => t.name) : [];
      calls.push({ toolNames });
      const tiep = ketQua[Math.min(lan, ketQua.length - 1)]!;
      lan++;
      return thanhKetQuaStream(tiep() as unknown as KetQuaGenerate);
    },
  });
  return { model, calls, soLanGoi: () => lan };
}

describe("K1 ghim skill qua câu hỏi, không tốn bước đọc skills_get (T102-1)", () => {
  it("câu khớp câu kích hoạt ⇒ meta.skill_pinned đúng skill; model không hề thấy cần gọi skills_get vì kế hoạch đã có sẵn trong prompt", async () => {
    await seedSkill("text");
    const { model, calls } = modelOf([() => traLoi("Mình sẽ tìm theo đúng skill đã dặn.")]);
    const meta: import("../brain-core/trace/turn-meta.js").TurnMeta = {};
    const ket = await loop.runAgentTurn({
      port: { surface: "zalo_personal", zalo: {} as API },
      account,
      batch: [tinNhan("tìm nghiên cứu về dinh dưỡng cho người già")],
      trace: [],
      axis: axisFor("tìm nghiên cứu về dinh dưỡng cho người già"),
      meta,
      resolveModel: () => model,
    });
    assert.equal(ket.text, "Mình sẽ tìm theo đúng skill đã dặn.\n\n— Em làm theo skill «nghien-cuu-dinh-duong» v1."); // [2026-10-22 05:28 PM Johnny Chu - Chu Hoàng Anh] S127-SK5: the code adds the skill line
    assert.equal(meta.skill_pinned?.name, NAME, JSON.stringify(meta));
    assert.equal(meta.skill_pinned?.strength, "phrase");
    assert.ok(!calls.some((c) => c.toolNames.includes("skills_get") || c.toolNames.includes("skills.get")), "không cần đưa skills_get vào schema vì kế hoạch đã ghim sẵn trong prompt — model không có đường gọi tool đó trong lượt này");
  });

  it("câu không khớp ⇒ không ghim gì (meta.skill_pinned vắng)", async () => {
    await seedSkill("text");
    const { model } = modelOf([() => traLoi("Chào bạn.")]);
    const meta: import("../brain-core/trace/turn-meta.js").TurnMeta = {};
    await loop.runAgentTurn({
      port: { surface: "zalo_personal", zalo: {} as API },
      account,
      batch: [tinNhan("hôm nay trời đẹp quá")],
      trace: [],
      axis: axisFor("hôm nay trời đẹp quá"),
      meta,
      resolveModel: () => model,
    });
    assert.equal(meta.skill_pinned, undefined);
  });
});

describe("K4 ép tạo file khi skill đòi Excel và lượt sắp hết bước vẫn đang gọi tool (T102-3)", () => {
  function makePort() {
    const sent: { fileName: string; buffer: Buffer }[] = [];
    const api = {
      sendMessage: async (content: { msg: string; attachments: string[] }) => {
        const filePath = content.attachments[0]!;
        sent.push({ fileName: filePath.split(/[\\/]/).pop()!, buffer: fs.readFileSync(filePath) });
        return {};
      },
    } as unknown as API;
    return { port: { surface: "zalo_personal" as const, zalo: api }, sent };
  }

  it("skill ghim ⇒ trần sàn 20 bước (Q102-3); model luôn gọi tool đọc khác, không bao giờ tự gọi create_excel_file ⇒ hết đủ 20 bước, bước chốt ép đúng tool, file .xlsx vẫn được gửi", async () => {
    await seedSkill("xlsx");
    const { port, sent } = makePort();
    const { model, calls } = modelOf([
      ...paddingSteps(), // đủ SKILL_STEPS_DEFAULT (20) bước, không bước nào tự tạo file ⇒ chạm trần SÀN của skill ghim, vẫn đang gọi tool ⇒ canLuotChot
      () =>
        goiTool(
          "create_excel_file",
          JSON.stringify({ fileName: "nghien-cuu", sheets: [{ name: "Kết quả", headers: ["STT", "Tiêu đề", "Link"], rows: [[1, "Omega-3 và trí nhớ", "https://www.who.int/a"]] }] }),
          "c-xlsx",
        ), // lời gọi BƯỚC CHỐT ÉP — chỉ được chọn đúng tool này (toolChoice)
      () => traLoi("Đã gửi bạn file kết quả."), // lượt chốt văn bản cuối (không tool)
    ]);
    const meta: import("../brain-core/trace/turn-meta.js").TurnMeta = {};
    const ket = await loop.runAgentTurn({
      port,
      account,
      batch: [tinNhan("tìm nghiên cứu về dinh dưỡng cho người già")],
      trace: [],
      axis: axisFor("tìm nghiên cứu về dinh dưỡng cho người già"),
      meta,
      resolveModel: () => model,
    });
    assert.equal(sent.length, 1, "file .xlsx phải được gửi dù model chưa bao giờ TỰ gọi create_excel_file");
    assert.match(sent[0]!.fileName, /\.xlsx$/);
    assert.equal(meta.skill_pinned?.file, "forced", JSON.stringify(meta.skill_pinned));
    // bước chốt ép (lời gọi ngay sau khi hết SKILL_STEPS_DEFAULT bước) phải CHỈ có đúng một tool trong schema — toolChoice bắt buộc
    assert.deepEqual(calls[SKILL_STEPS_DEFAULT]?.toolNames, ["create_excel_file"], "bước chốt ép phải khoá đúng một tool");
    assert.ok(ket.text.length > 0);
  });

  it("skill output=text (không đòi file) ⇒ không ép gì dù cũng hết đủ 20 bước, meta.skill_pinned.file vắng nhưng meta.skill_pinned vẫn ghi (đồng bộ counters)", async () => {
    await seedSkill("text");
    const { port, sent } = makePort();
    const { model } = modelOf([...paddingSteps(), () => traLoi("Xong rồi nhé.")]);
    const meta: import("../brain-core/trace/turn-meta.js").TurnMeta = {};
    await loop.runAgentTurn({
      port,
      account,
      batch: [tinNhan("tìm nghiên cứu về dinh dưỡng cho người già")],
      trace: [],
      axis: axisFor("tìm nghiên cứu về dinh dưỡng cho người già"),
      meta,
      resolveModel: () => model,
    });
    assert.equal(sent.length, 0);
    assert.equal(meta.skill_pinned?.file, undefined);
  });
});

// [2026-10-22 05:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S127-SK3/SK4/SK5 — through runAgentTurn: the KN code reaches the probe, the reply gets one line by code
describe("S127-SK3/SK4/SK5 skill line + KN code through the real turn", () => {
  const run = async (text: string) => {
    const { model } = modelOf([() => traLoi("Dạ em làm ngay.")]);
    const meta: import("../brain-core/trace/turn-meta.js").TurnMeta = {};
    const ket = await loop.runAgentTurn({ port: { surface: "zalo_personal", zalo: {} as API }, account, batch: [tinNhan(text)], trace: [], axis: axisFor(text), meta, resolveModel: () => model });
    return { ket, meta };
  };

  it("pinned skill with a KN code ⇒ probe 1.1.0 loaded.ref KN-12@v1 + the reply ends with the skill line", async () => {
    await seedSkill("text", { ref: "KN-12" });
    const { ket, meta } = await run("tìm nghiên cứu về dinh dưỡng cho người già");
    assert.equal(meta.skill_probe?.contract, "skill-probe@1.1.0");
    assert.equal(meta.skill_probe?.loaded?.ref, "KN-12@v1");
    assert.equal(ket.text, "Dạ em làm ngay.\n\n— Em làm theo skill «nghien-cuu-dinh-duong» v1 (KN-12).");
  });

  it("the owner just edited the skill (pack hash ≠ plan) and says its trigger ⇒ nothing pinned, the reply says it is being rebuilt", async () => {
    await seedSkill("text", { hash: "0000000000000000" });
    const { ket, meta } = await run("tìm nghiên cứu về dinh dưỡng cho người già");
    assert.equal(meta.skill_pinned, undefined);
    assert.deepEqual(meta.skill_probe?.dropped, { name: NAME, reason: "plan_stale" });
    assert.match(ket.text, /^Dạ em làm ngay\.\n\n— Skill «nghien-cuu-dinh-duong» vừa được sửa, em đang cập nhật bản mới/);
  });

  it("a sentence that matches no skill ⇒ no extra line", async () => {
    await seedSkill("text", { ref: "KN-12" });
    const { ket } = await run("hôm nay trời đẹp quá");
    assert.equal(ket.text, "Dạ em làm ngay.");
  });
});

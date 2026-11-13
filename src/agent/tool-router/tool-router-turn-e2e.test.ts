// @axis twin-agent-axis@1 tool-router
// [2026-10-18 11:10 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1.2 — test, not shipped. Cả VÒNG `runAgentTurn` với model giả (bài học 18/10: "test đơn vị đạt" chưa phải "lượt thật chạy"):
// owner nhắn một việc ⇒ bộ chọn xếp ứng viên từ registry THẬT ⇒ model nhỏ chọn ⇒ cell CHẠY tool thật ⇒ khối kết quả đứng trước tin của chủ trong lượt model chính;
// câu bịa "đã lưu…" bị đính chính khi KHÔNG có tool nào chạy thật, và không bị đính chính khi cell đã chạy tool thật; TOOL_ROUTER=off ⇒ model nhỏ không bị gọi.
import assert from "node:assert/strict";
import { ThreadType, type API } from "zca-js";
import { after, before, describe, it } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { AccountConfig } from "../../config/account-store.js";
import type { ParsedMessage } from "../../zalo/zalo-message-parser.js";
import type { TurnAxis } from "../turn-axis.js";
import { thanhKetQuaStream, type KetQuaGenerate } from "../streaming-model-test-helper.js";

let dataDir = "";
let loop: typeof import("../agent-loop.js");
let before_router: string | undefined;

const OWNER = "1234567890123456789";
const USAGE = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
const account: AccountConfig = {
  id: "100001", label: "Trang Hana", enabled: true, agentId: "khong-co-agent-nay", allowlist: { mode: "all", userIds: [] },
  groupRequireMention: true, respondToGroups: true, groupPassiveListen: true, autoReactEnabled: false, autoReactIcon: "heart",
  typingIndicatorEnabled: false, disabledTools: [], ownerUserId: OWNER, autoKickFloodEnabled: false, tenantId: 0,
  mode: "auto", officeHours: null, pauseOnManualReply: false, aiEnabled: true, status: "connected", zaloUid: "", draining: false,
};
const msg = (text: string): ParsedMessage => ({
  accountId: account.id, threadId: OWNER, threadType: ThreadType.User, isGroup: false, senderId: OWNER, senderName: "Trang", text, images: [],
  msgId: "m1", cliMsgId: "c1", isSelf: false, mentionsMe: false, rawData: {},
});
const axisOf = (): TurnAxis => ({
  surface: "zalo_personal", role: "owner", modes: ["notebook"], blocks: ["base", "owner_agent"], userHash: "cc33".repeat(16), traceId: "zh-7-100001-router", tenantId: 0,
  accountId: "100001", capture: { files: false, remember: false }, anchorMsgId: "m1", packsRead: [], captured: 0, rememberCalls: 0,
}) as TurnAxis;
const say = (text: string): KetQuaGenerate => ({ content: [{ type: "text", text }], finishReason: "stop", usage: USAGE, warnings: [] }) as never;

/** model giả dùng chung cho model nhỏ của bộ chọn (không kèm tool) và model chính (có tool) */
async function turn(text: string, routerAnswer: string, mainAnswer: string) {
  const calls = { router: 0, main: 0 };
  const mainPrompts: string[] = [];
  const model = new MockLanguageModelV4({
    doStream: async (o) => {
      // lời gọi của bộ chọn KHÔNG kèm danh sách tool; lượt model chính luôn có (owner có ≥ 1 tool)
      const isRouter = (o.tools ?? []).length === 0;
      if (isRouter) {
        calls.router++;
        return thanhKetQuaStream(say(routerAnswer));
      }
      calls.main++;
      mainPrompts.push(JSON.stringify(o.prompt));
      return thanhKetQuaStream(say(mainAnswer));
    },
  });
  const ket = await loop.runAgentTurn({ port: { surface: "zalo_personal", zalo: {} as API }, account, batch: [msg(text)], trace: [], resolveModel: () => model, axis: axisOf() });
  return { text: ket.text, calls, mainPrompts };
}

before(async () => {
  dataDir = setupTestEnv();
  before_router = process.env.TOOL_ROUTER;
  process.env.TOOL_ROUTER = "on";
  loop = await import("../agent-loop.js");
});
after(async () => {
  if (before_router === undefined) delete process.env.TOOL_ROUTER;
  else process.env.TOOL_ROUTER = before_router;
  await (await import("../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("TOOL-ROUTER cả vòng lượt (owner, Zalo)", () => {
  it("E1 'mấy giờ rồi': the cell RUNS get_datetime for real and the main model sees the real result before the owner's words", async () => {
    const r = await turn("bây giờ là mấy giờ rồi em", JSON.stringify({ tool: "get_datetime", args: {}, ask: null }), "Dạ bây giờ là giờ Việt Nam ạ.");
    assert.equal(r.calls.router, 1);
    assert.equal(r.calls.main, 1);
    assert.match(r.mainPrompts[0]!, /CELL ĐÃ CHẠY CÔNG CỤ THẬT[\s\S]*get_datetime/);
    assert.match(r.mainPrompts[0]!, /Kết quả/);
    assert.equal(r.text, "Dạ bây giờ là giờ Việt Nam ạ.");
  });

  it("E2 small talk: no candidate ⇒ the small model is never called, the turn is untouched", async () => {
    const r = await turn("chào em, hôm nay em khỏe không", JSON.stringify({ tool: "get_datetime" }), "Dạ em khỏe ạ.");
    assert.equal(r.calls.router, 0);
    assert.equal(r.text, "Dạ em khỏe ạ.");
  });

  it("E3 a made-up 'đã lưu vào biên bản' with NO tool run is replaced by the correction (ca 22:53); when the cell really ran a tool this turn it is NOT replaced", async () => {
    const fake = "Dạ, em đã lưu lại ý này vào Biên bản cuộc họp 18/10.";
    const none = await turn("lưu lại ý này trong cuộc họp: chốt giá 2 triệu", JSON.stringify({ tool: "none", args: {} }), fake);
    assert.match(none.text, /em xin đính chính|CHƯA lưu/i);
    const ran = await turn("bây giờ là mấy giờ rồi em", JSON.stringify({ tool: "get_datetime", args: {} }), fake);
    assert.equal(ran.text, fake, "cell đã chạy một tool thật trong lượt ⇒ lưới chặn không đính chính nhầm");
  });

  it("E4 TOOL_ROUTER=off ⇒ the small model is not called at all (đường lùi)", async () => {
    process.env.TOOL_ROUTER = "off";
    try {
      const r = await turn("bây giờ là mấy giờ rồi em", JSON.stringify({ tool: "get_datetime", args: {} }), "Dạ.");
      assert.equal(r.calls.router, 0);
    } finally {
      process.env.TOOL_ROUTER = "on";
    }
  });
});

// [2026-10-18 11:29 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1.4 — ca thật 23:35 lượt 12811: OpenRouter → DeepInfra 400 "prompt length (136143) … max_num_tokens (32768)"
describe("TOOL-ROUTER v1.4 — lượt gọn khi provider báo tràn", () => {
  it("E5 the overflow is retried ONCE with only the tools related to the message (not the whole catalog) and the owner gets a real answer", async () => {
    const { APICallError } = await import("ai");
    const toolCounts: number[] = [];
    const model = new MockLanguageModelV4({
      doStream: async (o) => {
        const n = (o.tools ?? []).length;
        if (n === 0) return thanhKetQuaStream(say(JSON.stringify({ tool: "none", args: {} })));
        toolCounts.push(n);
        if (toolCounts.length === 1)
          throw new APICallError({
            message: "Upstream error from DeepInfra: The sum of prompt length (136143.0), query length (0) should not exceed max_num_tokens (32768)",
            url: "https://openrouter.ai/api/v1/chat/completions",
            requestBodyValues: {},
            statusCode: 400,
            isRetryable: false,
          });
        return thanhKetQuaStream(say("Dạ em ghi lại rồi ạ."));
      },
    });
    const ket = await loop.runAgentTurn({ port: { surface: "zalo_personal", zalo: {} as API }, account, batch: [msg("tạo file excel danh sách lớp học")], trace: [], resolveModel: () => model, axis: axisOf() });
    // [2026-10-24 10:32 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-18 SW-5: the message names Excel and the turn made no file ⇒ ONE more call that carries only the file tool
    assert.equal(toolCounts.length, 3, JSON.stringify(toolCounts));
    assert.ok(toolCounts[1]! <= 10 && toolCounts[1]! < toolCounts[0]!, `lượt gọn vẫn gửi ${toolCounts[1]} / ${toolCounts[0]} tool`);
    assert.equal(toolCounts[2], 1, "the SW-5 wrap-up offers exactly one tool (create_excel_file)");
    assert.equal(ket.text, "Dạ em ghi lại rồi ạ.");
  });

  // [2026-10-24 01:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-23 (owner 12:5x: "LLM trả lời nội dung khách cần trước, rồi mới gửi tài liệu artifact sau")
  it("E5b answer first on a Zalo turn: the main loop has NO file tool and writes the answer; the file is built FROM it after the answer, with only the file tool", async () => {
    const offered: string[][] = [];
    const model = new MockLanguageModelV4({
      doStream: async (o) => {
        const names = (o.tools ?? []).map((t) => (t as { name: string }).name);
        if (names.length === 0) return thanhKetQuaStream(say(JSON.stringify({ tool: "none", args: {} })));
        offered.push(names);
        return thanhKetQuaStream(say("## Danh sách lớp học\nNội dung đầy đủ ở đây.\n\nFile Excel em gửi ngay sau đây."));
      },
    });
    const axis = { ...axisOf(), deferredFiles: [] as NonNullable<TurnAxis["deferredFiles"]> };
    const ket = await loop.runAgentTurn({ port: { surface: "zalo_personal", zalo: {} as API }, account, batch: [msg("tạo file excel danh sách lớp học")], trace: [], resolveModel: () => model, axis });
    assert.ok(offered.length >= 1);
    assert.ok(!offered[0]!.includes("create_excel_file"), `main loop offered: ${offered[0]!.join(",")}`);
    assert.match(ket.text, /Nội dung đầy đủ ở đây/, "the answer is kept (no unbacked-file correction)");
    assert.equal(axis.deferredFiles.length, 1, "the file job is queued after the answer");
    const before = offered.length;
    const { flushDeferredFiles } = await import("../tools/deliver-generated-file.js");
    let tokens = 0;
    await flushDeferredFiles(axis.deferredFiles, (u) => (tokens += u.inputTokens + u.outputTokens));
    assert.deepEqual(offered.slice(before), [["create_excel_file"]], "after the answer: one call, only the file tool");
    assert.ok(tokens > 0, "its tokens are reported for the turn row");
  });
});

// [2026-10-19 03:19 PM Johnny Chu - Chu Hoàng Anh] doc 122 W2 — lớp ý định + bộ tool theo vòng, cả vòng runAgentTurn
describe("doc 122 W2 — ý định + bộ tool theo vòng", () => {
  const INTENT = (kind: string, groups: string[], confidence = 0.9): string =>
    JSON.stringify({ kind, tasks: groups.map((g) => ({ goal: g, group: g, after: null })), ambiguity: "none", confidence });
  async function turnW2(text: string, intentJson: string, opts: { main?: (n: number) => KetQuaGenerate } = {}) {
    const offered: string[][] = [];
    const calls = { intent: 0, router: 0, main: 0 };
    const model = new MockLanguageModelV4({
      doStream: async (o) => {
        const names = (o.tools ?? []).map((t) => t.name);
        if (names.length === 0) {
          if (JSON.stringify(o.prompt).includes("BỘ NHẬN Ý ĐỊNH")) {
            calls.intent++;
            return thanhKetQuaStream(say(intentJson));
          }
          calls.router++;
          return thanhKetQuaStream(say(JSON.stringify({ tool: "none", args: {} })));
        }
        offered.push(names);
        calls.main++;
        return thanhKetQuaStream(opts.main ? opts.main(calls.main) : say("Dạ em xem rồi ạ."));
      },
    });
    const ket = await loop.runAgentTurn({ port: { surface: "zalo_personal", zalo: {} as API }, account, batch: [msg(text)], trace: [], resolveModel: () => model, axis: axisOf() });
    return { text: ket.text, offered, calls };
  }
  const withToolset = async <T>(mode: "on" | "off", fn: () => Promise<T>): Promise<T> => {
    const prev = process.env.TOOLSET;
    process.env.TOOLSET = mode;
    try {
      return await fn();
    } finally {
      if (prev === undefined) delete process.env.TOOLSET;
      else process.env.TOOLSET = prev;
    }
  };

  it("E6 'tạo file excel' ⇒ the main model is offered ≤ 16 tools (excel among them, group tools NOT asked for absent) instead of the whole catalog", async () => {
    const full = await withToolset("off", () => turnW2("tạo file excel danh sách lớp học", INTENT("do", ["document"])));
    const r = await withToolset("on", () => turnW2("tạo file excel danh sách lớp học", INTENT("do", ["document"])));
    assert.equal(r.calls.intent, 1);
    assert.equal(full.calls.intent, 0, "TOOLSET=off ⇒ không có lời gọi ý định");
    const n = r.offered[0]!.length;
    assert.ok(n <= 16, `offered ${n}`);
    assert.ok(r.offered[0]!.includes("create_excel_file") && r.offered[0]!.includes("more_tools") && r.offered[0]!.includes("get_datetime"));
    assert.ok(full.offered[0]!.length > 40 && full.offered[0]!.length > 3 * n, `đầy đủ ${full.offered[0]!.length} vs gọn ${n}`);
    assert.equal(r.offered[0]!.includes("compose_contract"), false);
  });

  it("E7 `more_tools('contacts')` really widens the NEXT step: find_recipient is absent in step 1 and present in step 2", async () => {
    const r = await withToolset("on", () =>
      turnW2("tạo file danh sách lớp học" /* no format word: the SW-5 file wrap-up is tested in E5 / small-win.test.ts */, INTENT("do", ["document"]), {
        main: (n) =>
          n === 1
            ? ({ content: [{ type: "tool-call", toolCallId: "m1", toolName: "more_tools", input: JSON.stringify({ group: "contacts" }) }], finishReason: "tool-calls", usage: USAGE, warnings: [] } as never)
            : say("Dạ em đã có thêm công cụ ạ."),
      }),
    );
    assert.equal(r.calls.main, 2, JSON.stringify(r.offered.map((o) => o.length)));
    assert.equal(r.offered[0]!.includes("find_recipient"), false);
    assert.equal(r.offered[1]!.includes("find_recipient"), true);
    assert.ok(r.offered[1]!.length > r.offered[0]!.length);
  });

  it("E8 an UNCLEAR intent never narrows (full toolset as before W2); when the intent model is unusable (low confidence / garbage) a CLEAR request is still narrowed by the ranking, a VAGUE one keeps the full toolset", async () => {
    const unclear = await withToolset("on", () => turnW2("hmm cái đó thì sao nhỉ anh", INTENT("unclear", [], 0.9)));
    assert.ok(unclear.offered[0]!.length > 40, `offered ${unclear.offered[0]!.length}`);
    assert.equal(unclear.offered[0]!.includes("more_tools"), false);
    const { resetIntentBreaker } = await import("./intent.js");
    resetIntentBreaker();
    const low = await withToolset("on", () => turnW2("tạo file excel danh sách lớp học", INTENT("do", ["document"], 0.3)));
    assert.ok(low.offered[0]!.length <= 16 && low.offered[0]!.includes("create_excel_file"), "ý định yếu + xếp hạng rõ ⇒ thu hẹp bằng xếp hạng");
    const broken = await withToolset("on", () => turnW2("tạo file excel danh sách lớp học", "không phải json"));
    assert.ok(broken.offered[0]!.length <= 16 && broken.offered[0]!.includes("create_excel_file"));
    const vague = await withToolset("on", () => turnW2("hmm cái đó thì sao nhỉ anh nhỉ", "không phải json"));
    assert.ok(vague.offered[0]!.length > 40, "câu mơ hồ + ý định hỏng ⇒ bộ đầy đủ");
    resetIntentBreaker();
  });

  it("E9 a STATUS question ('đã tạo … chưa?') skips the tool router entirely: nothing is created, the model answers", async () => {
    const r = await withToolset("on", () => turnW2("em tạo file excel nghiên cứu chưa", INTENT("status", ["document"], 0.9)));
    assert.equal(r.calls.router, 0);
    assert.equal(r.text, "Dạ em xem rồi ạ.");
  });
});

// [2026-10-19 03:41 PM Johnny Chu - Chu Hoàng Anh] doc 122 W3 — thẻ làm rõ, vòng xoáy tối đa 2 vòng, cả vòng runAgentTurn
describe("doc 122 W3 — làm rõ bằng thẻ chọn", () => {
  const AMBIGUOUS = "giúp anh làm tài liệu về dinh dưỡng cho người bệnh gout";
  const INTENT_SCOPE = JSON.stringify({ kind: "do", tasks: [{ goal: "tài liệu", group: "document", after: null }, { goal: "ghi chú", group: "notebook", after: null }], ambiguity: "scope", confidence: 0.9 });
  async function turnC(text: string, opts: { intent?: string; router?: string } = {}) {
    const calls = { intent: 0, router: 0, main: 0 };
    const routerPrompts: string[] = [];
    const mainPrompts: string[] = [];
    const model = new MockLanguageModelV4({
      doStream: async (o) => {
        const names = (o.tools ?? []).map((t) => t.name);
        const p = JSON.stringify(o.prompt);
        if (names.length === 0) {
          if (p.includes("BỘ NHẬN Ý ĐỊNH")) {
            calls.intent++;
            return thanhKetQuaStream(say(opts.intent ?? INTENT_SCOPE));
          }
          calls.router++;
          routerPrompts.push(p);
          return thanhKetQuaStream(say(opts.router ?? JSON.stringify({ tool: "none", args: {} })));
        }
        calls.main++;
        mainPrompts.push(p);
        return thanhKetQuaStream(say("Dạ em xem rồi ạ."));
      },
    });
    const ket = await loop.runAgentTurn({ port: { surface: "zalo_personal", zalo: {} as API }, account, batch: [msg(text)], trace: [], resolveModel: () => model, axis: axisOf() });
    return { text: ket.text, calls, routerPrompts, mainPrompts };
  }
  const withFlags = async <T>(fn: () => Promise<T>): Promise<T> => {
    const prev = { c: process.env.CLARIFY, t: process.env.TOOLSET };
    process.env.CLARIFY = "on";
    process.env.TOOLSET = "on";
    const { clearClarify } = await import("./clarify.js");
    clearClarify();
    try {
      return await fn();
    } finally {
      clearClarify();
      for (const [k, v] of [["CLARIFY", prev.c], ["TOOLSET", prev.t]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  };

  it("E10 an ambiguous request ⇒ the cell asks ONE numbered card, no main-model call, nothing invented; then '1' continues exactly that tool", async () => {
    await withFlags(async () => {
      const ask = await turnC(AMBIGUOUS);
      assert.equal(ask.calls.main, 0, "hỏi thẻ ⇒ không gọi model chính");
      assert.match(ask.text, /em làm được theo mấy hướng/);
      const first = /\n1\. (.+)\n/.exec(ask.text);
      assert.ok(first, ask.text);
      assert.match(ask.text, /\n2\. /);
      const pick = await turnC("1");
      assert.equal(pick.calls.intent, 0, "trả lời thẻ ⇒ không gọi lớp ý định");
      assert.ok(pick.calls.router >= 1, "bộ chọn chạy (model nhỏ trả none ⇒ thử lại tập trung 1 lần theo v1.3)");
      for (const rp of pick.routerPrompts) assert.equal((rp.match(/- [a-z_]+ — /g) ?? []).length, 1, "bộ chọn chỉ thấy đúng tool vừa chọn");
      assert.match(pick.mainPrompts[0]!, /CELL ĐÃ HỎI LÀM RÕ[\s\S]*người dùng CHỌN: 1\./);
      assert.match(pick.mainPrompts[0]!, /giúp anh làm tài liệu về dinh dưỡng/);
    });
  });

  it("E11 'thôi' declines politely, no model call; a card is read once (the next '1' is just a message)", async () => {
    await withFlags(async () => {
      await turnC(AMBIGUOUS);
      const no = await turnC("thôi");
      assert.equal(no.calls.main, 0);
      assert.match(no.text, /anh cần gì thì nhắn em/);
      const later = await turnC("1");
      assert.equal(later.calls.main, 1, "thẻ đã bỏ ⇒ '1' là tin thường");
    });
  });

  it("E12 the spiral stops at 2 rounds: 2 cards, then the cell stops asking and the turn simply goes on", async () => {
    await withFlags(async () => {
      const a = await turnC(AMBIGUOUS);
      const b = await turnC(AMBIGUOUS + " nhé");
      assert.equal(a.calls.main + b.calls.main, 0);
      const c = await turnC(AMBIGUOUS + " làm đi");
      assert.equal(c.calls.main, 1, "vòng 3 không còn hỏi");
      assert.doesNotMatch(c.text, /em làm được theo mấy hướng/);
    });
  });

  it("E13 CLARIFY=off (đường lùi) ⇒ never a card, even with an ambiguous intent", async () => {
    await withFlags(async () => {
      process.env.CLARIFY = "off";
      const r = await turnC(AMBIGUOUS);
      assert.equal(r.calls.main, 1);
    });
  });
});

// [2026-10-19 04:40 PM Johnny Chu - Chu Hoàng Anh] ca thật 16:45 lượt 13004 — provider từ chối JSON schema của MỘT tool ⇒ chết cả lượt
describe("JSON schema của tool gửi provider", () => {
  const LOOK = /\(\?(?:=|!|<=|<!)/;
  async function offeredTools(text: string, throwFirst?: Error) {
    const seen: { name: string; inputSchema?: unknown }[][] = [];
    const model = new MockLanguageModelV4({
      doStream: async (o) => {
        const tools = (o.tools ?? []) as { name: string; inputSchema?: unknown }[];
        if (tools.length === 0) return thanhKetQuaStream(say(JSON.stringify({ tool: "none", args: {} })));
        seen.push(tools);
        if (throwFirst && seen.length === 1) throw throwFirst;
        return thanhKetQuaStream(say("Dạ em xem rồi ạ."));
      },
    });
    const ket = await loop.runAgentTurn({ port: { surface: "zalo_personal", zalo: {} as API }, account, batch: [msg(text)], trace: [], resolveModel: () => model, axis: axisOf() });
    return { seen, text: ket.text };
  }

  it("E14 NO tool the cell sends to the provider carries a regex lookaround (the whole catalog, not just the one that broke)", async () => {
    const r = await offeredTools("em làm được gì");
    const bad = r.seen[0]!.filter((t) => LOOK.test(JSON.stringify(t.inputSchema))).map((t) => t.name);
    assert.deepEqual(bad, []);
    assert.ok(r.seen[0]!.some((t) => t.name === "create_landing_page") || r.seen[0]!.length > 20, "bộ tool đầy đủ được gửi");
  });

  it("E15 the provider still rejects a tool schema ⇒ ONE retry in strict mode (no pattern / format at all) and the owner gets a real answer instead of 'trục trặc kỹ thuật'", async () => {
    const { APICallError } = await import("ai");
    const err = new APICallError({
      message: "Provider returned error",
      url: "https://openrouter.ai/api/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 400,
      responseBody: JSON.stringify({ error: { message: "Provider returned error", metadata: { raw: "Invalid JSON schema: regex lookaround is not supported. Found at $.properties.x.pattern." } } }),
      isRetryable: false,
    });
    const r = await offeredTools("em làm được gì", err);
    assert.equal(r.seen.length, 2, "đúng một lần thử lại");
    assert.equal(r.text, "Dạ em xem rồi ạ.");
    // từ khoá schema = khoá `pattern` / `format` mang CHUỖI, không tính một TRƯỜNG tên `format` nằm trong `properties`
    const walkKw = (n: unknown): boolean => {
      if (Array.isArray(n)) return n.some(walkKw);
      if (!n || typeof n !== "object") return false;
      return Object.entries(n as Record<string, unknown>).some(([k, v]) => {
        if ((k === "pattern" || k === "format") && typeof v === "string") return true;
        if (k === "properties" && v && typeof v === "object") return Object.values(v as Record<string, unknown>).some(walkKw);
        return walkKw(v);
      });
    };
    const hasKw = (tools: { inputSchema?: unknown }[]) => tools.some((t) => walkKw(t.inputSchema));
    assert.equal(hasKw(r.seen[1]!), false, "lần hai: schema nghiêm, không còn pattern / format");
  });
});

describe("doc 122 W2 — thu hẹp bộ tool khi model ý định không dùng được", () => {
  it("E16 ca 13012: the intent model is unusable (garbage / breaker) ⇒ the ranking still narrows the toolset: ≤ 16 tools incl. web_fetch + create_word_document, not the whole catalog", async () => {
    const { resetIntentBreaker } = await import("./intent.js");
    resetIntentBreaker();
    const prev = { c: process.env.CLARIFY, t: process.env.TOOLSET };
    process.env.TOOLSET = "on";
    process.env.CLARIFY = "off";
    try {
      const offered: string[][] = [];
      const model = new MockLanguageModelV4({
        doStream: async (o) => {
          const names = (o.tools ?? []).map((t) => t.name);
          if (names.length === 0) return thanhKetQuaStream(say(JSON.stringify({ tool: "none", args: {} })));
          offered.push(names);
          return thanhKetQuaStream(say("Dạ em xem rồi ạ."));
        },
      });
      await loop.runAgentTurn({ port: { surface: "zalo_personal", zalo: {} as API }, account, batch: [msg("research tìm kiếm rồi làm file word gửi anh nhé")], trace: [], resolveModel: () => model, axis: axisOf() });
      const n = offered[0]!;
      assert.ok(n.length <= 16, `offered ${n.length}`);
      assert.ok(n.includes("web_search") && n.includes("create_word_document") && n.includes("more_tools"), n.join(","));
    } finally {
      resetIntentBreaker();
      for (const [k, v] of [["CLARIFY", prev.c], ["TOOLSET", prev.t]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});

// [2026-10-19 07:43 PM Johnny Chu - Chu Hoàng Anh] doc 122 §15 (R-PENDING-REPLY) — thẻ làm rõ + câu trả lời TỰ NHIÊN do model `fast` đọc, cả vòng runAgentTurn
describe("doc 122 §15 — đọc câu trả lời bằng model", () => {
  const SCOPE = JSON.stringify({ kind: "do", tasks: [{ goal: "tài liệu", group: "document", after: null }, { goal: "ghi chú", group: "notebook", after: null }], ambiguity: "scope", confidence: 0.9 });
  async function turnR(text: string, reply: string, intent = SCOPE) {
    const calls = { intent: 0, reader: 0, router: 0, main: 0 };
    const routerPrompts: string[] = [];
    const mainPrompts: string[] = [];
    const model = new MockLanguageModelV4({
      doStream: async (o) => {
        const p = JSON.stringify(o.prompt);
        if ((o.tools ?? []).length === 0) {
          if (p.includes("BỘ NHẬN Ý ĐỊNH")) return (calls.intent++, thanhKetQuaStream(say(intent)));
          if (p.includes("BỘ ĐỌC CÂU TRẢ LỜI")) return (calls.reader++, thanhKetQuaStream(say(reply)));
          calls.router++;
          routerPrompts.push(p);
          return thanhKetQuaStream(say(JSON.stringify({ tool: "none", args: {} })));
        }
        calls.main++;
        mainPrompts.push(p);
        return thanhKetQuaStream(say("Dạ em làm ạ."));
      },
    });
    const ket = await loop.runAgentTurn({ port: { surface: "zalo_personal", zalo: {} as API }, account, batch: [msg(text)], trace: [], resolveModel: () => model, axis: axisOf() });
    return { text: ket.text, calls, routerPrompts, mainPrompts };
  }
  const withFlags = async <T>(fn: () => Promise<T>): Promise<T> => {
    const prev = { c: process.env.CLARIFY, t: process.env.TOOLSET };
    process.env.CLARIFY = "on";
    process.env.TOOLSET = "on";
    const { clearClarify } = await import("./clarify.js");
    const { resetIntentBreaker } = await import("./intent.js");
    const { resetPendingReplyBreaker } = await import("./pending-reply.js");
    clearClarify();
    resetIntentBreaker();
    resetPendingReplyBreaker();
    try {
      return await fn();
    } finally {
      clearClarify();
      for (const [k, v] of [["CLARIFY", prev.c], ["TOOLSET", prev.t]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  };
  const ASK = "giúp anh làm tài liệu về dinh dưỡng cho người bệnh gout";

  it("E17 'cái thứ hai đi em' (no digit-only answer) is read by the fast model as option 2 ⇒ the router only sees option 2's tool", async () => {
    await withFlags(async () => {
      const card = await turnR(ASK, "{}");
      const second = /\n2\. (.+)\n/.exec(card.text);
      assert.ok(second, card.text);
      const r = await turnR("cái thứ hai đi em", JSON.stringify({ relation: "answer", picks: [2], value: null, self_reference: false, confidence: 0.9 }));
      assert.equal(r.calls.reader, 1);
      assert.match(r.mainPrompts[0]!, /người dùng CHỌN: 2\./);
      for (const rp of r.routerPrompts) assert.equal((rp.match(/- [a-z_]+ — /g) ?? []).length, 1);
    });
  });

  it("E18 a NEW request while a card is open ('thôi bỏ đi, nhắc anh 8h mai họp') drops the card and runs as a normal turn; a digit answer never calls the reader", async () => {
    await withFlags(async () => {
      await turnR(ASK, "{}");
      const CLEAR = JSON.stringify({ kind: "do", tasks: [{ goal: "nhắc họp", group: "schedule", after: null }], ambiguity: "none", confidence: 0.9 });
      const r = await turnR("thôi bỏ đi, nhắc anh 8h sáng mai họp", JSON.stringify({ relation: "new_request", picks: [], value: null, self_reference: false, confidence: 0.9 }), CLEAR);
      assert.equal(r.calls.main, 1);
      assert.doesNotMatch(r.mainPrompts[0]!, /CELL ĐÃ HỎI LÀM RÕ/);
      await turnR(ASK, "{}");
      const d = await turnR("1", "{}");
      assert.equal(d.calls.reader, 0, "số thuần do mã đọc");
    });
  });
});

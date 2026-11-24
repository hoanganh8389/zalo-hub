import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import type { ModelMessage } from "ai";
import { tool } from "ai";
import { z } from "zod";
import { chainWindow, baseModelId, ensureModelCatalog, modelInfo, modelWindow, parseOpenRouterModels, resetModelCatalogForTest, seedModelCatalogForTest } from "./model-windows.js";
import { historyBudget, MIN_HISTORY_TOKENS, toolTokens, tokensOfChars } from "./context-budget.js";
import { catNguCanhTheoNganSach, rutGonTinDai } from "./trim-context-to-budget.js";
import { uocLuongTokenTinNhan } from "./token-estimate.js";

// [2026-10-19 03:52 PM Johnny Chu - Chu Hoàng Anh] doc 122 W6 (R-CTX-BUDGET) — cửa sổ nhỏ nhất của chuỗi model, ngân sách trừ system + tool đo thật, rút gọn câu trả lời dài cũ

const catalogJson = (n = 30) => ({
  data: [
    { id: "openai/gpt-5.6-luna-pro", context_length: 1_100_000, supported_parameters: ["tools", "temperature"] },
    { id: "deepseek/deepseek-chat", context_length: 163_840, top_provider: { context_length: 32_768 }, supported_parameters: ["temperature"] },
    { id: "bad/no-context", supported_parameters: [] },
    ...Array.from({ length: n }, (_, i) => ({ id: `fill/m${i}`, context_length: 8000 + i, supported_parameters: [] })),
  ],
});

beforeEach(() => resetModelCatalogForTest());

describe("model-windows", () => {
  it("W1 the OpenRouter catalog is parsed: the PROVIDER cap (top_provider) wins over the model's nominal window, tools support is read, junk is skipped", () => {
    const m = parseOpenRouterModels(catalogJson());
    assert.deepEqual(m.get("openai/gpt-5.6-luna-pro"), { context: 1_100_000, tools: true });
    assert.deepEqual(m.get("deepseek/deepseek-chat"), { context: 32_768, tools: false });
    assert.equal(m.has("bad/no-context"), false);
    assert.equal(parseOpenRouterModels(null).size, 0);
    assert.equal(parseOpenRouterModels({ data: "x" }).size, 0);
  });

  it("W2 routing suffixes share the base model's window (':nitro', ':floor', ':batch'); ids are case-insensitive", () => {
    assert.equal(baseModelId("OpenAI/GPT-5.6-Luna:nitro"), "openai/gpt-5.6-luna");
    seedModelCatalogForTest({ "openai/gpt-5.6-luna": { context: 400_000, tools: true } });
    assert.equal(modelWindow("openai/gpt-5.6-luna:batch"), 400_000);
    assert.equal(modelInfo("nope/none"), undefined);
  });

  it("W3 ca 12811: the chain's window is the SMALLEST known one; unknown models are listed, never guessed", () => {
    seedModelCatalogForTest({ "openai/gpt-5.6-luna-pro": { context: 1_100_000, tools: true }, "deepseek/deepseek-chat": { context: 32_768, tools: false } });
    const w = chainWindow(["openai/gpt-5.6-luna-pro", "deepseek/deepseek-chat", "x/mystery"]);
    assert.equal(w.min, 32_768);
    assert.deepEqual(w.unknown, ["x/mystery"]);
    assert.equal(chainWindow(["x/mystery"]).min, undefined);
  });

  it("W4 the first load WAITS for the network once and persists; later calls never wait and refresh in the background only after 24h; a bad / tiny answer keeps the old data", async () => {
    const store = new Map<string, string>();
    let fetches = 0;
    const fetchImpl = (async () => (fetches++, new Response(JSON.stringify(catalogJson()), { status: 200 }))) as unknown as typeof fetch;
    const deps = { fetchImpl, read: (k: string) => store.get(k), write: async (k: string, v: string) => void store.set(k, v) };
    await ensureModelCatalog({ ...deps, now: () => 1_000 });
    assert.equal(fetches, 1);
    assert.equal(modelWindow("deepseek/deepseek-chat"), 32_768);
    assert.ok(store.get("model_catalog") && store.get("model_catalog_at") === "1000");
    await ensureModelCatalog({ ...deps, now: () => 2_000 });
    assert.equal(fetches, 1, "còn mới ⇒ không gọi mạng");
    // khởi động lại: nạp bản lưu bền, không chờ mạng
    resetModelCatalogForTest();
    await ensureModelCatalog({ ...deps, now: () => 2_000 });
    assert.equal(fetches, 1);
    assert.equal(modelWindow("openai/gpt-5.6-luna-pro"), 1_100_000);
    // quá 24 giờ: làm mới ở nền, bản cũ vẫn dùng được; câu trả lời quá nhỏ bị bỏ
    const tiny = (async () => new Response(JSON.stringify(catalogJson(0)), { status: 200 })) as unknown as typeof fetch;
    await ensureModelCatalog({ ...deps, fetchImpl: tiny, now: () => 2_000 + 25 * 3600_000 });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(modelWindow("openai/gpt-5.6-luna-pro"), 1_100_000);
  });

  it("W5 network failure / disabled never throws and never invents a window", async () => {
    await ensureModelCatalog({ fetchImpl: (async () => { throw new Error("offline"); }) as unknown as typeof fetch, read: () => undefined, write: async () => {} });
    assert.equal(modelWindow("openai/gpt-5.6-luna-pro"), undefined);
    await ensureModelCatalog({ enabled: false, read: () => undefined });
    assert.equal(chainWindow(["a/b"]).min, undefined);
  });
});

describe("context-budget", () => {
  it("B1 ca 12811: a 32k fallback with the FULL toolset leaves no room for history; with ring tools (≈ 6k) the history gets real space", () => {
    const full = historyBudget({ configured: 128_000, windowMin: 32_768, systemTokens: 6000, toolTokens: 20_000, maxOutput: 16_384 });
    assert.equal(full.limitedBy, "model_window");
    assert.equal(full.cap, MIN_HISTORY_TOKENS, "sàn: luôn giữ được câu hỏi hiện tại");
    const rings = historyBudget({ configured: 128_000, windowMin: 32_768, systemTokens: 6000, toolTokens: 6000, maxOutput: 16_384 });
    assert.equal(rings.base, 32_768);
    assert.equal(rings.reserve, 8192, "chỗ trả lời ≤ 25% cửa sổ");
    assert.equal(rings.cap, 32_768 - 6000 - 6000 - 8192);
  });

  it("B2 a big window is limited only by the configured cap; an unknown window is never guessed small", () => {
    const big = historyBudget({ configured: 128_000, windowMin: 1_100_000, systemTokens: 6000, toolTokens: 6000, maxOutput: 16_384 });
    assert.equal(big.limitedBy, "configured");
    assert.equal(big.cap, 128_000 - 12_000 - 16_384);
    assert.equal(historyBudget({ configured: 128_000, windowMin: undefined, systemTokens: 0, toolTokens: 0, maxOutput: 16_384 }).limitedBy, "configured");
  });

  it("B3 the tools that WILL be sent are measured from their real JSON schema, only the active ones count", async () => {
    const mk = (d: string) => tool({ description: d, inputSchema: z.object({ q: z.string().describe("từ khoá"), n: z.number().optional() }), execute: async () => "ok" });
    const tools = { a_tool: mk("công cụ A"), b_tool: mk("công cụ B dài hơn một chút để khác độ dài"), c_tool: mk("C") } as never;
    const all = await toolTokens(tools);
    const some = await toolTokens(tools, new Set(["a_tool"]));
    assert.ok(all > some && some > 20, `${all} / ${some}`);
    assert.equal(await toolTokens(tools, new Set()), 0);
    assert.equal(tokensOfChars(250), 100);
  });
});

describe("trim — rút gọn câu trả lời dài cũ (W6)", () => {
  const long = (tag: string) => `${tag} ${"thực đơn mẫu ".repeat(300)} KẾT-${tag}`;
  const hist = (): ModelMessage[] => [
    { role: "user", content: "tạo thực đơn" },
    { role: "assistant", content: long("CŨ1") },
    { role: "user", content: "thêm món" },
    { role: "assistant", content: long("CŨ2") },
    ...Array.from({ length: 6 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `gần ${i}` }) as ModelMessage),
    { role: "user", content: "câu hiện tại" },
  ];

  it("T1 over budget: OLD long bot replies are shortened (head + tail) BEFORE any message is dropped; the last 6 and the current turn stay verbatim; user messages untouched", () => {
    const m = hist();
    const before = uocLuongTokenTinNhan(m);
    const r = catNguCanhTheoNganSach({ tinNhan: m, tranToken: before - 500, soTinBaoVeCuoi: 1 });
    assert.ok(r.daCat && (r.daCat.soTinRutGon ?? 0) >= 1, JSON.stringify(r.daCat));
    assert.equal(r.daCat!.soTinBo, 0, "chỉ rút gọn là đủ ⇒ không bỏ tin nào");
    assert.equal(r.tinNhan.length, m.length);
    const first = r.tinNhan[1]!.content as string;
    assert.ok(first.includes("đã rút gọn") && first.startsWith("CŨ1") && first.endsWith(`KẾT-CŨ1`));
    assert.equal(r.tinNhan[0]!.content, "tạo thực đơn");
    assert.deepEqual(r.tinNhan.slice(-7), m.slice(-7));
  });

  it("T2 within budget ⇒ untouched (no `daCat`); short replies and non-assistant messages are never shortened", () => {
    const m = hist();
    assert.equal(catNguCanhTheoNganSach({ tinNhan: m, tranToken: 10_000_000, soTinBaoVeCuoi: 1 }).daCat, null);
    assert.equal(rutGonTinDai({ role: "assistant", content: "ngắn" }), null);
    assert.equal(rutGonTinDai({ role: "user", content: "x".repeat(5000) }), null);
    assert.ok(rutGonTinDai({ role: "assistant", content: "x".repeat(5000) })!.content!.toString().length < 1300);
  });

  it("T3 still too big after shortening ⇒ messages are dropped as before (the shortening never blocks the old behaviour)", () => {
    const m = hist();
    const r = catNguCanhTheoNganSach({ tinNhan: m, tranToken: 60, soTinBaoVeCuoi: 1 });
    assert.ok(r.daCat!.soTinBo > 0);
    assert.equal(r.tinNhan.at(-1)!.content, "câu hiện tại");
  });
});

describe("model-windows — mạng chập", () => {
  it("W6 a failed fetch backs off for 10 minutes: later turns never wait again, then it retries", async () => {
    let fetches = 0;
    const down = (async () => (fetches++, new Response("nope", { status: 503 }))) as unknown as typeof fetch;
    const deps = { fetchImpl: down, read: () => undefined, write: async () => {} };
    await ensureModelCatalog({ ...deps, now: () => 1_000 });
    await ensureModelCatalog({ ...deps, now: () => 60_000 });
    await ensureModelCatalog({ ...deps, now: () => 5 * 60_000 });
    assert.equal(fetches, 1, "trong 10 phút không gọi lại");
    await ensureModelCatalog({ ...deps, now: () => 11 * 60_000 });
    assert.equal(fetches, 2);
  });
});

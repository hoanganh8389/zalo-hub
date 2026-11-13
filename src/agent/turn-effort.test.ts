// @axis twin-agent-axis@1 surface twinchat,gpt
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { taaDir } from "../../contracts/checksum.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * PHASE-0.87 per-turn reasoning level (fixture `taa/turn.twinchat.effort.json`): fast|balanced|high|deep map to
 * off|low|medium|high, never above the agent ceiling, off when the cached catalog says the model has no reasoning,
 * unchanged when absent; the effective level reaches final_done.
 */

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;

let dataDir: string;
let provider: typeof import("./llm-provider.js");
let catalog: typeof import("../brain-core/platform/models-catalog.js");
let web: typeof import("./web-turn.js");
const MODEL = "openai/gpt-4o-mini";

before(async () => {
  dataDir = setupTestEnv({ LLM_PROVIDER: "openai-compatible", LLM_BASE_URL: "https://openrouter.ai/api/v1", LLM_MODEL: MODEL, LLM_API_KEY: "sk-test" });
  provider = await import("./llm-provider.js");
  catalog = await import("../brain-core/platform/models-catalog.js");
  web = await import("./web-turn.js");
});

afterEach(() => catalog.resetModelsCatalog());

after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const catalogWith = (supports: boolean | null) => {
  if (supports === null) return catalog.resetModelsCatalog();
  catalog.setModelsCatalogForTest([
    { id: MODEL, name: MODEL, context_length: null, input_modalities: [], output_modalities: [], prompt_usd_per_mtok: null, completion_usd_per_mtok: null, supports_tools: true, supports_reasoning: supports },
  ]);
};

describe("mức suy nghĩ theo lượt (web)", () => {
  it("các ca của fixture: trần agent thắng, model không suy nghĩ ⇒ off, không có trong danh mục ⇒ giữ, vắng ⇒ mặc định agent", () => {
    assert.equal(provider.modelHieuLuc({}).model, MODEL, "model của cell trong test");
    const f = fx("turn.twinchat.effort");
    for (const c of f.cases as Json[]) {
      catalogWith(c.model_supports_reasoning);
      const requested = c.effort ? web.WEB_EFFORT[c.effort as keyof typeof web.WEB_EFFORT] : null;
      const d = provider.explainReasoningEffort({ reasoningEffort: c.agent_ceiling, requestedEffort: requested });
      assert.equal(d.effective, c.expect_effective, c.name);
      assert.equal(d.limit, c.expect_code, `${c.name}: mã`);
      assert.equal(provider.resolveReasoningEffort({ reasoningEffort: c.agent_ceiling, requestedEffort: requested }), c.expect_effective);
    }
    assert.deepEqual(web.WEB_EFFORT, f.mapping);
  });

  it("envelope: effort tuỳ chọn, chỉ 4 giá trị; giá trị lạ ⇒ envelope bị từ chối", () => {
    const body = fx("turn.twinchat.effort").request.body;
    assert.equal(web.webTurnEnvelopeSchema.parse(body).effort, "deep");
    const { effort: _e, ...noEffort } = body;
    assert.equal(web.webTurnEnvelopeSchema.parse(noEffort).effort, undefined);
    assert.equal(web.webTurnEnvelopeSchema.safeParse({ ...body, effort: "max" }).success, false);
  });

  it("lượt web: truyền mức đã quy đổi vào loop và trả mức thật trong final_done", async () => {
    const env = web.webTurnEnvelopeSchema.parse(fx("turn.twinchat.effort").request.body);
    let asked: unknown;
    const run = (async (p: { requestedEffort?: unknown }) => {
      asked = p.requestedEffort;
      return { text: "ok", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, steps: 1, model: MODEL }, replyKind: "agent", reasoningEffort: "medium" };
    }) as never;
    const frames: Json[] = [];
    const acc = { id: "100001", tenantId: 0, ownerAgent: null } as never;
    await web.runWebTurn(env, acc, (f) => frames.push(f), { run });
    assert.equal(asked, "high");
    assert.equal(frames.find((f) => f.type === "final_done")!.reasoning_effort, "medium");
  });
});

describe("mức bị hạ ⇒ báo rõ cho client (effort_limited)", () => {
  it("khung mẫu của fixture: model không suy nghĩ, chọn Sâu ⇒ Nhanh + mã effort_model_unsupported", () => {
    const f = fx("turn.twinchat.effort");
    const frame = web.effortLimitFrame(f.request.body.trace_id, "deep", { effective: "off", requested: "high", limit: "effort_model_unsupported" });
    assert.deepEqual(frame, f.frame_effort_limited);
    assert.equal(web.effortLimitFrame("t", "deep", { effective: "high", requested: "high", limit: null }), null, "không bị hạ ⇒ không khung");
    const capped = web.effortLimitFrame("t", "deep", { effective: "medium", requested: "high", limit: "effort_capped" })!;
    assert.equal(capped.code, "effort_capped");
    assert.equal(capped.effective, "high");
    assert.match(capped.message, /Sâu vượt mức tối đa .* mức Cao/);
  });

  it("lượt web bị hạ: effort_limited ngay sau final_started (trước token), final_done mang reasoning_limit", async () => {
    const env = web.webTurnEnvelopeSchema.parse(fx("turn.twinchat.effort").request.body);
    const run = (async (p: { onEffortResolved?: (d: unknown) => void }) => {
      p.onEffortResolved?.({ effective: "off", requested: "high", limit: "effort_model_unsupported" });
      return { text: "Gói A rẻ hơn.\n\nGói B nhiều tính năng hơn.", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, steps: 1, model: MODEL }, replyKind: "agent", reasoningEffort: "off" };
    }) as never;
    const frames: Json[] = [];
    await web.runWebTurn(env, { id: "100001", tenantId: 0, ownerAgent: null } as never, (fr) => frames.push(fr), { run });
    // twin_event frames (twin-stream@1) may sit between; the text frames keep their order: final_started, then effort_limited
    assert.deepEqual(frames.filter((x) => x.type !== "twin_event").slice(0, 2).map((x) => x.type), ["final_started", "effort_limited"]);
    const done = frames.find((x) => x.type === "final_done")!;
    assert.deepEqual(done.reasoning_limit, { code: "effort_model_unsupported", requested: "deep", effective: "fast" });
    assert.equal(done.reasoning_effort, "off");
  });

  it("không chọn mức ⇒ không có khung, không reasoning_limit", async () => {
    const { effort: _e, ...body } = fx("turn.twinchat.effort").request.body;
    const env = web.webTurnEnvelopeSchema.parse(body);
    const run = (async () => ({ text: "ok", usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, steps: 1, model: MODEL }, replyKind: "agent", reasoningEffort: "medium" })) as never;
    const frames: Json[] = [];
    await web.runWebTurn(env, { id: "100001", tenantId: 0, ownerAgent: null } as never, (fr) => frames.push(fr), { run });
    assert.ok(!frames.some((x) => x.type === "effort_limited"));
    assert.equal(frames.find((x) => x.type === "final_done")!.reasoning_limit, undefined);
  });
});

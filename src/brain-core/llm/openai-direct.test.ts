import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  chooseOpenAiDirectModel,
  isOpenAiDirect,
  openAiBodyCompat,
  openAiModelId,
  openAiPolicyForm,
  openAiReasoningEffort,
  openAiSupportsReasoning,
  withOpenAiModelFallback,
} from "./openai-direct.js";

/** [2026-11-26 Johnny Chu - Chu Hoàng Anh] Gọi OpenAI trực tiếp - phần thuần. Ca thật: gpt-5.x từ chối `max_tokens`, gpt-4.1 nhận. */
describe("openai-direct (thuần)", () => {
  it("isOpenAiDirect: chỉ api.openai.com, không nhầm OpenRouter / host lạ / chuỗi hỏng", () => {
    assert.equal(isOpenAiDirect("https://api.openai.com/v1"), true);
    assert.equal(isOpenAiDirect(" https://API.OPENAI.COM/v1/ "), true);
    assert.equal(isOpenAiDirect("https://openrouter.ai/api/v1"), false);
    assert.equal(isOpenAiDirect("https://api.openai.com.evil.example/v1"), false);
    assert.equal(isOpenAiDirect("http://127.0.0.1:20128/v1"), false);
    assert.equal(isOpenAiDirect(""), false);
    assert.equal(isOpenAiDirect(undefined), false);
    assert.equal(isOpenAiDirect("không phải url"), false);
  });

  it("openAiBodyCompat: max_tokens ⇒ max_completion_tokens; giữ nguyên phần còn lại; không đè bản đã có", () => {
    assert.deepEqual(openAiBodyCompat({ model: "m", max_tokens: 200, stream: true }), { model: "m", stream: true, max_completion_tokens: 200 });
    const same = { model: "m", messages: [] };
    assert.equal(openAiBodyCompat(same), same, "không có max_tokens ⇒ trả đúng đối tượng cũ");
    assert.deepEqual(openAiBodyCompat({ max_tokens: 5, max_completion_tokens: 9 }), { max_completion_tokens: 9 });
    assert.deepEqual(openAiBodyCompat({ model: "m", max_tokens: undefined }), { model: "m" });
  });

  it("openAiModelId: bỏ openai/ và hậu tố biến thể; id trần giữ nguyên", () => {
    assert.equal(openAiModelId("openai/gpt-4.1-mini"), "gpt-4.1-mini");
    assert.equal(openAiModelId("OpenAI/gpt-5.4-mini:batch"), "gpt-5.4-mini");
    assert.equal(openAiModelId("gpt-4o-mini"), "gpt-4o-mini");
    assert.equal(openAiModelId(" gpt-4.1-mini "), "gpt-4.1-mini");
  });

  it("openAiPolicyForm: id trần ⇒ openai/<id>; hãng khác ⇒ null", () => {
    assert.equal(openAiPolicyForm("gpt-4.1-mini"), "openai/gpt-4.1-mini");
    assert.equal(openAiPolicyForm("openai/gpt-4.1-mini"), "openai/gpt-4.1-mini");
    assert.equal(openAiPolicyForm("deepseek/deepseek-v4.1-flash"), null);
    assert.equal(openAiPolicyForm(""), null);
    assert.equal(openAiPolicyForm(undefined), null);
  });

  it("openAiSupportsReasoning: o-series, gpt-5.x, gpt-6.x có; gpt-4.x và *-chat không", () => {
    for (const m of ["gpt-5.4-mini", "gpt-5.6-luna", "openai/gpt-6-luna", "gpt-6.2-sol-pro", "o3", "o4-mini", "gpt-5"]) assert.equal(openAiSupportsReasoning(m), true, m);
    for (const m of ["gpt-4.1-mini", "gpt-4o-mini", "gpt-4o", "gpt-5-chat-latest", "chatgpt-image-latest", ""]) assert.equal(openAiSupportsReasoning(m), false, m);
  });

  it("openAiReasoningEffort: off bỏ, xhigh hạ về high", () => {
    assert.equal(openAiReasoningEffort("off"), undefined);
    assert.equal(openAiReasoningEffort("low"), "low");
    assert.equal(openAiReasoningEffort("medium"), "medium");
    assert.equal(openAiReasoningEffort("high"), "high");
    assert.equal(openAiReasoningEffort("xhigh"), "high");
  });

  it("chooseOpenAiDirectModel: theo thứ tự agent → mục đích → dự phòng → Providers, chỉ nhận id OpenAI, qua model_policy dạng OpenRouter", () => {
    const purpose = { primary: "openai/gpt-5.6-luna", fallback: ["deepseek/deepseek-v4.1-flash", "openai/gpt-4o-mini"] };
    const pick = (i: Parameters<typeof chooseOpenAiDirectModel>[0]) => {
      const r = chooseOpenAiDirectModel(i);
      return r.ok ? [r.model, r.source] : r.code;
    };
    assert.deepEqual(pick({ purpose, cellDefault: "gpt-4.1-mini" }), ["openai/gpt-5.6-luna", "purpose_primary"]);
    assert.deepEqual(pick({ agentModel: "openai/gpt-4o", purpose, cellDefault: "gpt-4.1-mini" }), ["openai/gpt-4o", "agent"]);
    assert.deepEqual(pick({ agentModel: "deepseek/deepseek-chat", purpose, cellDefault: "gpt-4.1-mini" }), ["openai/gpt-5.6-luna", "purpose_primary"], "agent hãng khác bị bỏ qua");
    assert.deepEqual(pick({ purpose: { primary: "deepseek/deepseek-v4.1-flash", fallback: ["openai/gpt-4o-mini"] }, cellDefault: "gpt-4.1-mini" }), ["openai/gpt-4o-mini", "purpose_fallback"]);
    assert.deepEqual(pick({ purpose: { primary: "google/gemini-3.5-flash-lite", fallback: ["qwen/qwen3-vl-8b-instruct"] }, cellDefault: "gpt-4.1-mini" }), ["openai/gpt-4.1-mini", "cell_default"], "mọi id mục đích là hãng khác ⇒ model của Providers");
    assert.deepEqual(pick({ purpose: { ...purpose, no_fallback: true, primary: "deepseek/x" }, cellDefault: "gpt-4.1-mini" }), ["openai/gpt-4.1-mini", "cell_default"], "no_fallback bỏ qua dự phòng");
    assert.deepEqual(pick({ purpose, policy: { mode: "deny_prefixes", prefixes: ["openai/gpt-5"] }, cellDefault: "gpt-4.1-mini" }), ["openai/gpt-4o-mini", "purpose_fallback"], "primary bị chính sách chặn ⇒ dự phòng");
    assert.equal(pick({ purpose, policy: { mode: "allow_list", models: ["deepseek/deepseek-chat"] }, cellDefault: "gpt-4.1-mini" }), "model_not_allowed");
    assert.equal(pick({}), "model_not_allowed", "không có gì để chọn");
    assert.equal(pick({ cellDefault: "OPENAI/GPT-4.1-MINI", policy: { mode: "allow_list", models: ["openai/gpt-4.1-mini"] } }) [0], "OPENAI/GPT-4.1-MINI", "so khớp chính sách không phân biệt hoa thường");
  });

  describe("withOpenAiModelFallback", () => {
    const notFound = () => Response.json({ error: { message: "The model does not exist", code: "model_not_found" } }, { status: 404 });
    const init = (o: Record<string, unknown>): RequestInit => ({ method: "POST", body: JSON.stringify(o) });
    it("404 model_not_found ⇒ gọi lại ĐÚNG yêu cầu với model của Providers; bỏ reasoning_effort khi model đó không suy nghĩ", async () => {
      const seen: Record<string, unknown>[] = [];
      const f = withOpenAiModelFallback((async (_u, i) => {
        const b = JSON.parse(String(i?.body)) as Record<string, unknown>;
        seen.push(b);
        return b.model === "gpt-6-luna-pro" ? notFound() : Response.json({ ok: true });
      }) as typeof fetch, "gpt-4.1-mini", (from, to) => seen.push({ from, to }));
      const res = await f("https://api.openai.com/v1/chat/completions", init({ model: "gpt-6-luna-pro", reasoning_effort: "high", max_completion_tokens: 50, stream: true }));
      assert.equal(res.status, 200);
      assert.deepEqual(seen[1], { from: "gpt-6-luna-pro", to: "gpt-4.1-mini" }, "báo trước khi gọi lại");
      assert.deepEqual(seen[2], { model: "gpt-4.1-mini", max_completion_tokens: 50, stream: true }, "cùng yêu cầu, đổi model, bỏ reasoning_effort");
    });
    it("giữ reasoning_effort nếu model dự phòng là model suy nghĩ", async () => {
      const seen: Record<string, unknown>[] = [];
      const f = withOpenAiModelFallback((async (_u, i) => {
        const b = JSON.parse(String(i?.body)) as Record<string, unknown>;
        seen.push(b);
        return b.model === "gpt-6-luna-pro" ? notFound() : Response.json({});
      }) as typeof fetch, "gpt-5.4-mini");
      await f("u", init({ model: "gpt-6-luna-pro", reasoning_effort: "low" }));
      assert.deepEqual(seen[1], { model: "gpt-5.4-mini", reasoning_effort: "low" });
    });
    it("400 unsupported_parameter vì reasoning_effort ⇒ gọi lại CÙNG model, bỏ reasoning_effort; lỗi tham số khác hoặc lượt không gửi nó ⇒ không gọi lại", async () => {
      const bad = (param: string, code = "unsupported_parameter") => () => Response.json({ error: { message: "x", code, param } }, { status: 400 });
      const seen: Record<string, unknown>[] = [];
      const ok = withOpenAiModelFallback((async (_u, i) => {
        const b = JSON.parse(String(i?.body)) as Record<string, unknown>;
        seen.push(b);
        return "reasoning_effort" in b ? bad("reasoning_effort")() : Response.json({ ok: true });
      }) as typeof fetch, "gpt-4.1-mini", (from, to) => seen.push({ from, to }));
      const res = await ok("u", init({ model: "gpt-5.6-luna", reasoning_effort: "low", max_completion_tokens: 20 }));
      assert.equal(res.status, 200);
      assert.deepEqual(seen[1], { from: "gpt-5.6-luna+reasoning_effort", to: "gpt-5.6-luna" });
      assert.deepEqual(seen[2], { model: "gpt-5.6-luna", max_completion_tokens: 20 }, "cùng model, chỉ bỏ reasoning_effort");
      let calls = 0;
      const mk = (res: () => Response) => withOpenAiModelFallback((async () => { calls += 1; return res(); }) as typeof fetch, "gpt-4.1-mini");
      assert.equal((await mk(bad("max_tokens"))("u", init({ model: "m", reasoning_effort: "low" }))).status, 400, "lỗi tham số khác");
      assert.equal((await mk(bad("reasoning_effort"))("u", init({ model: "m" }))).status, 400, "lượt không gửi reasoning_effort");
      assert.equal((await mk(bad("reasoning_effort", "invalid_request_error"))("u", init({ model: "m", reasoning_effort: "low" }))).status, 400, "mã lỗi khác");
      assert.equal(calls, 3, "mỗi trường hợp đúng một lần gọi");
    });
    it("không gọi lại khi: không phải model_not_found, đã là model dự phòng, không có model dự phòng, body không phải JSON", async () => {
      let calls = 0;
      const mk = (res: () => Response, fb: string) => withOpenAiModelFallback((async () => { calls += 1; return res(); }) as typeof fetch, fb);
      assert.equal((await mk(() => Response.json({ error: { code: "invalid_api_key" } }, { status: 401 }), "gpt-4.1-mini")("u", init({ model: "x" }))).status, 401);
      assert.equal((await mk(() => Response.json({ error: { code: "something_else" } }, { status: 404 }), "gpt-4.1-mini")("u", init({ model: "x" }))).status, 404);
      assert.equal((await mk(notFound, "gpt-4.1-mini")("u", init({ model: "gpt-4.1-mini" }))).status, 404);
      assert.equal((await mk(notFound, "")("u", init({ model: "x" }))).status, 404);
      assert.equal((await mk(notFound, "gpt-4.1-mini")("u", { method: "POST", body: "không phải json" })).status, 404);
      assert.equal(calls, 5, "mỗi trường hợp đúng một lần gọi, không gọi lại");
    });
  });
});

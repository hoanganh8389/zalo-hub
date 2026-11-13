import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { APICallError, asSchema, tool } from "ai";
import { z } from "zod";
import { laLoiSchemaTool } from "./provider-error-classifier.js";
import { resetSchemaSanitizeCacheForTest, sanitizeToolSchemas, stripUnsupportedKeywords } from "./schema-sanitize.js";
import { createLandingPageSchema } from "./tools/owner-tools/create-landing-page-tool.js";

// [2026-10-19 04:40 PM Johnny Chu - Chu Hoàng Anh] ca thật 16:45 lượt 13004: Azure/OpenAI 400 "regex lookaround is not supported … recipient_email.pattern" ⇒ MỌI tin của chủ "trục trặc kỹ thuật"
const LOOKAROUND = /\(\?(?:=|!|<=|<!)/;
const hasLookaround = (j: unknown): boolean => LOOKAROUND.test(JSON.stringify(j));

beforeEach(() => resetSchemaSanitizeCacheForTest());

describe("schema-sanitize", () => {
  it("S1 the real bug: zod 4 `.email()` puts a lookahead regex in the JSON schema (this is what Azure rejected)", async () => {
    const bad = z.object({ form: z.object({ recipient_email: z.string().email().optional() }) });
    const json = await asSchema(bad).jsonSchema;
    assert.equal(hasLookaround(json), true, "đây là lỗi gốc");
  });

  it("S2 `create_landing_page` no longer sends any lookaround, and still REJECTS a bad email at the cell (validation unchanged)", async () => {
    assert.equal(hasLookaround(await asSchema(createLandingPageSchema).jsonSchema), false);
    const ok = { recipient_email: "ketoan@shop.vn" };
    const form = (extra: object) => ({ enabled: true, fields: [{ label: "Họ tên", type: "text" }], ...extra });
    const base = { title: "Trang", sections: [] } as Record<string, unknown>;
    const parse = (email: string) => createLandingPageSchema.safeParse({ ...base, form: form({ recipient_email: email }) });
    // cấu trúc đầy đủ của tool có nhiều trường bắt buộc khác; chỉ so sánh KẾT QUẢ giữa email tốt và xấu khi phần còn lại như nhau
    const good = parse(ok.recipient_email);
    const bad = parse("không phải email");
    const issues = (r: ReturnType<typeof parse>) => (r.success ? [] : r.error.issues.map((i) => i.path.join(".")));
    assert.equal(issues(good).includes("form.recipient_email"), false);
    assert.equal(issues(bad).includes("form.recipient_email"), true);
  });

  it("S3 default mode drops ONLY lookaround patterns (a plain `pattern` stays); strict mode drops every pattern and format; the input is never mutated", () => {
    const j = { type: "object", properties: { a: { type: "string", pattern: "^(?!x)[a-z]+$" }, b: { type: "string", pattern: "^[0-9]{3}$", format: "email" }, c: { type: "array", items: { type: "string", pattern: "(?<=a)b" } } } };
    const copy = JSON.stringify(j);
    const soft = stripUnsupportedKeywords(j);
    assert.equal(soft.removed, 2);
    const sp = (soft.node as typeof j).properties;
    assert.equal("pattern" in sp.a, false);
    assert.equal(sp.b.pattern, "^[0-9]{3}$");
    assert.equal(sp.b.format, "email");
    assert.equal("pattern" in (sp.c.items as object), false);
    const hard = stripUnsupportedKeywords(j, true);
    assert.equal(hard.removed, 4);
    assert.equal(JSON.stringify(j), copy);
  });

  it("S4 a property that is literally NAMED `pattern` is a field, not a keyword: it is kept", () => {
    const j = { type: "object", properties: { pattern: { type: "string", description: "mẫu" } } };
    const r = stripUnsupportedKeywords(j, true);
    assert.equal(r.removed, 0);
    assert.deepEqual(r.node, j);
  });

  it("S5 sanitizeToolSchemas wraps only the tools that need it: the model gets a clean schema, the cell still validates with the ORIGINAL zod", async () => {
    const dirty = tool({ description: "d", inputSchema: z.object({ to: z.string().email() }), execute: async () => "ok" });
    const clean = tool({ description: "c", inputSchema: z.object({ q: z.string() }), execute: async () => "ok" });
    const seen: [string, number][] = [];
    const out = await sanitizeToolSchemas({ dirty, clean }, { onSanitized: (k, n) => seen.push([k, n]) });
    assert.equal(out.clean, clean, "tool sạch giữ nguyên đối tượng");
    assert.notEqual(out.dirty, dirty);
    assert.deepEqual(seen.map((s) => s[0]), ["dirty"]);
    const sent = await asSchema(out.dirty.inputSchema as never).jsonSchema;
    assert.equal(hasLookaround(sent), false);
    const v = asSchema(out.dirty.inputSchema as never).validate!;
    assert.equal((await v({ to: "a@b.vn" })).success, true);
    assert.equal((await v({ to: "khong-phai-email" })).success, false, "kiểm đầu vào gốc vẫn nguyên");
    assert.equal(out.dirty.description, "d");
    assert.equal(typeof out.dirty.execute, "function");
  });

  it("S6 the error is recognised from the REAL OpenRouter body (ca 13004) and not from unrelated 400s", () => {
    const body = JSON.stringify({ error: { message: "Provider returned error", code: 400, metadata: { raw: '{"error":{"message":"Invalid JSON schema: regex lookaround is not supported. Found at $.properties.form.properties.recipient_email.pattern.","code":"invalid_json_schema"}}' } } });
    const err = new APICallError({ message: "Provider returned error", url: "https://openrouter.ai/api/v1/chat/completions", requestBodyValues: {}, statusCode: 400, responseBody: body, isRetryable: false });
    assert.equal(laLoiSchemaTool(err), true);
    assert.equal(laLoiSchemaTool(new APICallError({ message: "bad request", url: "x", requestBodyValues: {}, statusCode: 400, responseBody: "{}", isRetryable: false })), false);
    assert.equal(laLoiSchemaTool("prompt is too long"), false);
  });
});

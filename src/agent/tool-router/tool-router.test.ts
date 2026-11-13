import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tool } from "ai";
import { z } from "zod";
import type { Executor } from "../../executors/executor-registry.js";
import { buildToolIndex } from "./tool-index.js";
import { isRequest, runToolRouter, type RunnableTool } from "./tool-router.js";
import { clearAsks } from "./pending-ask.js";
import { modelToolStats, noteModelToolCalls, resetToolCapabilityForTest, routerEnabledFor } from "./tool-capability.js";

// [2026-10-18 09:53 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1 — chính sách: R0/R1 chạy thật, R2/R3 chỉ ghi nhận, thiếu tham số ⇒ hỏi, sai schema ⇒ thử lại
const ex = (id: string, key: string, risk: Executor["risk"], keywords: string[], confirm: "never" | "always" = "never"): Executor =>
  ({ contract: "executor-registry@1", id, connector: "cell", label: id, risk, confirm, audience: ["owner"], schedulable: false, cell_tools: [key], side_effect: risk === "R0" ? "read" : risk === "R1" ? "draft" : "external_send", binding: { transport: "cell" }, status: "coded", intents: { examples: [], keywords } }) as Executor;

function setup() {
  const ran: { key: string; input: unknown }[] = [];
  const mk = (key: string, schema: z.ZodType, out: unknown = "Đã lưu (JE-31)") =>
    tool({ description: `công cụ ${key}`, inputSchema: schema, execute: async (input: unknown) => (ran.push({ key, input }), out) }) as unknown as RunnableTool;
  const tools: Record<string, RunnableTool> = {
    meeting: mk("meeting", z.object({ action: z.enum(["note", "start", "end"]), text: z.string().min(1) })),
    schedule_task: mk("schedule_task", z.object({ action: z.literal("create"), at: z.string(), text: z.string() })),
    connected_apps_draft: mk("connected_apps_draft", z.object({ kind: z.string(), input: z.record(z.string(), z.unknown()) })),
    send_sticker: mk("send_sticker", z.object({ q: z.string() })),
  };
  const index = buildToolIndex(tools, [
    ex("meeting.minutes.save", "meeting", "R1", ["cuộc họp", "biên bản"], "always"),
    ex("schedule.task", "schedule_task", "R1", ["nhắc anh", "đặt lịch"]),
    ex("fb.post.create", "connected_apps_draft", "R2", ["đăng facebook", "fanpage"], "always"),
    ex("zalo.sticker.send", "send_sticker", "R2", ["gửi sticker"]),
  ]);
  return { ran, tools, index };
}
const llmSays = (...answers: unknown[]) => {
  let i = 0;
  return async () => JSON.stringify(answers[Math.min(i++, answers.length - 1)]);
};

describe("tool-router — chính sách", () => {
  it("T1 an R1 tool is RUN for real with schema-checked args; the note carries the real result", async () => {
    const s = setup();
    const r = await runToolRouter({ text: "lưu lại ý này trong cuộc họp: chốt giá 2 triệu", tools: s.tools, index: s.index, llm: llmSays({ tool: "meeting", args: { action: "note", text: "chốt giá 2 triệu" }, ask: null }) });
    assert.equal(r.kind, "ran");
    assert.deepEqual(s.ran, [{ key: "meeting", input: { action: "note", text: "chốt giá 2 triệu" } }]);
    assert.match((r as { note: string }).note, /CELL ĐÃ CHẠY CÔNG CỤ THẬT[\s\S]*JE-31/);
  });

  it("T2 'đăng lên fanpage' ⇒ the DRAFT tool runs (only a draft, the owner approves); a tool that sends out directly (R2) is NEVER run — only noted", async () => {
    const s = setup();
    const d = await runToolRouter({ text: "chút nữa đăng lên fanpage nhé", tools: s.tools, index: s.index, llm: llmSays({ tool: "connected_apps_draft", args: { kind: "facebook.create_post", input: { message: "x" } }, ask: null }) });
    assert.equal(d.kind, "ran");
    assert.equal(s.ran[0]!.key, "connected_apps_draft");
    const s2 = setup();
    const h = await runToolRouter({ text: "gửi sticker chúc mừng", tools: s2.tools, index: s2.index, llm: llmSays({ tool: "send_sticker", args: { q: "chúc mừng" }, ask: null }) });
    assert.equal(h.kind, "hint");
    assert.equal(s2.ran.length, 0);
    assert.match((h as { note: string }).note, /CẦN CHỦ DUYỆT, cell CHƯA làm/);
  });

  it("T3 a missing required value ⇒ ONE question, nothing run", async () => {
    const s = setup();
    const r = await runToolRouter({ text: "nhắc anh gọi khách", tools: s.tools, index: s.index, llm: llmSays({ tool: "schedule_task", args: { action: "create", text: "gọi khách" }, ask: "Anh muốn em nhắc lúc mấy giờ ạ?" }) });
    assert.deepEqual([r.kind, (r as { question?: string }).question], ["ask", "Anh muốn em nhắc lúc mấy giờ ạ?"]);
    assert.equal(s.ran.length, 0);
  });

  it("T4 wrong args are retried once with the schema error; still wrong ⇒ none (the turn runs as before)", async () => {
    const s = setup();
    const ok = await runToolRouter({ text: "lưu vào biên bản cuộc họp: mua thêm 2 máy", tools: s.tools, index: s.index, llm: llmSays({ tool: "meeting", args: { action: "ghi" } }, { tool: "meeting", args: { action: "note", text: "mua thêm 2 máy" } }) });
    assert.equal(ok.kind, "ran");
    const s2 = setup();
    const bad = await runToolRouter({ text: "lưu vào biên bản cuộc họp", tools: s2.tools, index: s2.index, llm: llmSays({ tool: "meeting", args: {} }) });
    assert.deepEqual([bad.kind, (bad as { reason?: string }).reason], ["none", "invalid_args_twice"]);
    assert.equal(s2.ran.length, 0);
  });

  it("T5 small talk has no candidate; the model may also say none; a tool outside the candidates is refused; excluded tools are never routed", async () => {
    const s = setup();
    assert.equal((await runToolRouter({ text: "chào em, hôm nay thế nào", tools: s.tools, index: s.index, llm: llmSays({ tool: "meeting" }) })).kind, "none");
    assert.equal(((await runToolRouter({ text: "cuộc họp hôm qua vui ghê", tools: s.tools, index: s.index, llm: llmSays({ tool: "none" }) })) as { reason: string }).reason, "model_none");
    assert.match(((await runToolRouter({ text: "cuộc họp: chốt giá", tools: s.tools, index: s.index, llm: llmSays({ tool: "send_sticker", args: { q: "x" } }) })) as { reason: string }).reason, /^not_a_candidate/);
    assert.equal(((await runToolRouter({ text: "cuộc họp: chốt giá", tools: s.tools, index: s.index, exclude: new Set(["meeting"]), llm: llmSays({ tool: "meeting" }) })) as { reason: string }).reason, "no_candidate");
    assert.equal(s.ran.length, 0);
  });

  it("T6 a tool error is reported as failed (the model must say it truthfully)", async () => {
    const s = setup();
    s.tools.meeting = tool({ description: "m", inputSchema: z.object({ action: z.string(), text: z.string() }), execute: async () => ({ ok: false, loi: "Chưa có cuộc họp nào đang mở" }) }) as unknown as RunnableTool;
    const r = await runToolRouter({ text: "ghi vào biên bản cuộc họp: x", tools: s.tools, index: s.index, llm: llmSays({ tool: "meeting", args: { action: "note", text: "x" } }) });
    assert.equal((r as { failed: boolean }).failed, true);
    assert.match((r as { note: string }).note, /Chưa có cuộc họp[\s\S]*BÁO LỖI/);
  });
});

describe("tool-capability", () => {
  it("C1 ca thật 22:56: seeing a model call a tool ONCE (any account) must NOT switch the router off; only TOOL_ROUTER=off does", () => {
    const before = process.env.TOOL_ROUTER;
    delete process.env.TOOL_ROUTER;
    resetToolCapabilityForTest();
    assert.equal(routerEnabledFor("openai/gpt-5.6-luna"), true);
    noteModelToolCalls("openai/gpt-5.6-luna", 2);
    assert.equal(routerEnabledFor("openai/gpt-5.6-luna"), true);
    assert.deepEqual(modelToolStats("openai/gpt-5.6-luna"), { turns: 1, calls: 2 });
    process.env.TOOL_ROUTER = "off";
    assert.equal(routerEnabledFor("openai/gpt-5.6-luna"), false);
    process.env.TOOL_ROUTER = "auto";
    assert.equal(routerEnabledFor("openai/gpt-5.6-luna"), true);
    if (before === undefined) delete process.env.TOOL_ROUTER;
    else process.env.TOOL_ROUTER = before;
  });
});

// [2026-10-18 11:00 PM Johnny Chu - Chu Hoàng Anh] ca thật 22:58 — "tạo đi" sau cuộc bàn về file excel
describe("tool-router — câu ngắn làm tiếp", () => {
  function setupExcel() {
    const ran: unknown[] = [];
    const tools = { create_excel_file: tool({ description: "tạo file excel", inputSchema: z.object({ fileName: z.string() }), execute: async (i: unknown) => (ran.push(i), "Đã tạo và GỬI file") }) as unknown as RunnableTool };
    const index = buildToolIndex(tools, [{ ...ex("document.sheet.create", "create_excel_file", "R1", ["file excel", "excel"]) }]);
    return { ran, tools, index };
  }
  it("F1 'tạo đi' alone has no candidate, but right after an excel request it does and runs it", async () => {
    const s = setupExcel();
    const alone = await runToolRouter({ text: "tạo đi", tools: s.tools, index: s.index, llm: llmSays({ tool: "create_excel_file", args: { fileName: "ds" } }) });
    assert.equal(alone.kind, "none");
    const after = await runToolRouter({ text: "tạo đi", recent: ["tạo file excel danh sách lớp học gồm tên và số điện thoại", "ok"], tools: s.tools, index: s.index, llm: llmSays({ tool: "create_excel_file", args: { fileName: "ds-lop-hoc" } }) });
    assert.equal(after.kind, "ran");
    assert.equal(s.ran.length, 1);
  });
  it("F2 'ok' / 'cảm ơn em' never pull the previous request back", async () => {
    const s = setupExcel();
    for (const t of ["ok", "dạ", "cảm ơn em nhé"]) {
      const r = await runToolRouter({ text: t, recent: ["tạo file excel danh sách lớp học"], tools: s.tools, index: s.index, llm: llmSays({ tool: "create_excel_file", args: { fileName: "x" } }) });
      assert.equal(r.kind, "none", t);
    }
    assert.equal(s.ran.length, 0);
  });
  it("F3 the model's raw answer is logged (diagnose 'none' from the log, no guessing)", async () => {
    const s = setupExcel();
    const logs: string[] = [];
    await runToolRouter({ text: "tạo file excel danh sách khách", tools: s.tools, index: s.index, llm: llmSays({ tool: "none" }), log: (m, d) => logs.push(`${m} ${JSON.stringify(d)}`) });
    assert.ok(logs.some((l) => l.startsWith("tool_router.raw") && l.includes("none")), logs.join("|"));
  });
});

// [2026-10-18 10:36 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1.1 — lượt KHÁCH (R-EXEC-10)
describe("tool-router — lượt khách", () => {
  const cust = (id: string, key: string, risk: Executor["risk"], keywords: string[], extra: Partial<Executor> = {}): Executor =>
    ({ ...ex(id, key, risk, keywords), audience: ["owner", "staff", "customer"], ...extra }) as Executor;
  function setupCustomer() {
    const ran: string[] = [];
    const mk = (key: string) => tool({ description: key, inputSchema: z.object({ q: z.string() }), execute: async () => (ran.push(key), "ok") }) as unknown as RunnableTool;
    const tools = { product_lookup: mk("product_lookup"), send_product_card: mk("send_product_card"), place_order: mk("place_order"), book_record: mk("book_record") };
    const index = buildToolIndex(tools, [
      cust("commerce.search_products", "product_lookup", "R0", ["giá bao nhiêu"], { scope: "site" }),
      cust("commerce.product_card.send", "send_product_card", "R2", ["xem sản phẩm"], { scope: "thread", standing: "in_thread_reply" }),
      cust("order.place", "place_order", "R3", ["chốt đơn"], { confirm: "always", two_step: true, scope: "site" }),
      ex("journal.entry.record", "book_record", "R1", ["ghi sổ", "chốt đơn"]),
    ]);
    return { ran, tools, index };
  }
  it("K1 a customer reads (R0) and gets an in-thread reply (R2 in_thread_reply) for real", async () => {
    const s = setupCustomer();
    assert.equal((await runToolRouter({ role: "customer", text: "gói này giá bao nhiêu", tools: s.tools, index: s.index, llm: llmSays({ tool: "product_lookup", args: { q: "gói" } }) })).kind, "ran");
    assert.equal((await runToolRouter({ role: "customer", text: "cho em xem sản phẩm đó", tools: s.tools, index: s.index, llm: llmSays({ tool: "send_product_card", args: { q: "x" } }) })).kind, "ran");
    assert.deepEqual(s.ran, ["product_lookup", "send_product_card"]);
  });
  it("K2 an owner-only tool never becomes a customer candidate; placing an order (R3) is never run by the router", async () => {
    const s = setupCustomer();
    const r = await runToolRouter({ role: "customer", text: "chốt đơn cho em, ghi sổ luôn", tools: s.tools, index: s.index, llm: llmSays({ tool: "book_record", args: { q: "x" } }) });
    assert.equal(r.candidates.includes("book_record"), false);
    assert.equal(r.candidates.includes("place_order"), false, "place_order nằm trong NEVER_ROUTE");
    assert.equal(s.ran.length, 0);
  });
});

// [2026-10-18 11:29 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1.3 — các câu hỏng trong log thật 23:05–23:20
describe("tool-router v1.3 — ca thật 23:xx", () => {
  function setupV() {
    clearAsks();
    const ran: unknown[] = [];
    const sheet = z.object({ fileName: z.string().min(1), sheets: z.array(z.object({ name: z.string(), headers: z.array(z.string()), rows: z.array(z.array(z.string())) })).min(1) });
    const tools = {
      create_excel_file: tool({ description: "tạo file excel", inputSchema: sheet, execute: async (i: unknown) => (ran.push(i), "Đã tạo file ds.xlsx") }) as unknown as RunnableTool,
      journal_note: tool({ description: "ghi một ý vào sổ", inputSchema: z.object({ text: z.string().min(1) }), execute: async (i: unknown) => (ran.push(i), "Đã ghi (JN-7)") }) as unknown as RunnableTool,
    };
    const index = buildToolIndex(tools, [ex("document.sheet.create", "create_excel_file", "R1", ["file excel", "excel"]), ex("journal.note", "journal_note", "R1", ["lưu lại ý", "ghi chú"])]);
    return { ran, tools, index };
  }
  const excelArgs = { fileName: "danh-sach-lop-hoc.xlsx", sheets: [{ name: "DS", headers: ["Họ và tên", "Số điện thoại"], rows: [] }] };

  it("V1 ca 12795: args are VALID but the model adds an optional question ⇒ RUN, the question is dropped", async () => {
    const s = setupV();
    const r = await runToolRouter({ text: "tạo file excel danh sách lớp học gồm họ tên và số điện thoại", tools: s.tools, index: s.index, pendingKey: "a:t", llm: llmSays({ tool: "create_excel_file", args: excelArgs, ask: "Bạn có muốn gửi danh sách để mình điền sẵn không?" }) });
    assert.equal(r.kind, "ran");
    assert.equal(s.ran.length, 1);
  });

  it("V2 ca 12796: after a REAL question (args missing), 'có' / 'ok tạo đi' continues THAT tool; 'thôi' drops it", async () => {
    const s = setupV();
    const q = await runToolRouter({ text: "tạo file excel danh sách lớp", tools: s.tools, index: s.index, pendingKey: "a:t", llm: llmSays({ tool: "create_excel_file", args: { fileName: "ds.xlsx" }, ask: "Anh muốn những cột nào ạ?" }) });
    assert.equal(q.kind, "ask");
    // chủ trả lời bằng dữ liệu ⇒ tool đó đứng đầu ứng viên (không cần từ khoá), model nhỏ thấy câu đã hỏi
    let prompt = "";
    const r = await runToolRouter({ text: "họ tên với số điện thoại", tools: s.tools, index: s.index, pendingKey: "a:t", llm: async (_s, u) => ((prompt = u), JSON.stringify({ tool: "create_excel_file", args: excelArgs })) });
    assert.equal(r.kind, "ran");
    assert.match(prompt, /CELL ĐÃ HỎI LẠI[\s\S]*Anh muốn những cột nào/);
    // "có" với tham số đã đủ ⇒ chạy luôn, KHÔNG gọi model
    await runToolRouter({ text: "tạo file excel danh sách lớp", tools: s.tools, index: s.index, pendingKey: "a:t", llm: llmSays({ tool: "create_excel_file", args: { ...excelArgs, sheets: [] }, ask: "Tên sheet là gì ạ?" }) });
    let called = 0;
    const yes = await runToolRouter({ text: "có", tools: s.tools, index: s.index, pendingKey: "a:t", llm: async () => (called++, JSON.stringify({ tool: "none" })) });
    assert.equal(yes.kind, "none", "tham số lưu lại chưa hợp lệ (sheets rỗng) ⇒ không tự chạy; 'có' không có ứng viên khác");
    assert.equal(called, 1);
    await runToolRouter({ text: "tạo file excel danh sách lớp", tools: s.tools, index: s.index, pendingKey: "a:t", llm: llmSays({ tool: "create_excel_file", args: { fileName: "" }, ask: "Đặt tên file là gì ạ?" }) });
    const no = await runToolRouter({ text: "thôi", tools: s.tools, index: s.index, pendingKey: "a:t", llm: llmSays({ tool: "create_excel_file", args: excelArgs }) });
    assert.deepEqual([no.kind, (no as { reason?: string }).reason], ["none", "pending_declined"]);
  });

  it("V3 'có' runs the remembered tool directly when its stored args are already valid", async () => {
    const s = setupV();
    const { rememberAsk } = await import("./pending-ask.js");
    rememberAsk("a:t", { tool: "journal_note", args: { text: "chốt giá 2 triệu" }, question: "Em ghi vào sổ nhé?" });
    let called = 0;
    const r = await runToolRouter({ text: "ok em", tools: s.tools, index: s.index, pendingKey: "a:t", llm: async () => (called++, "{}") });
    assert.equal(r.kind, "ran");
    assert.equal(called, 0);
  });

  it("V4 ca 12792/12794: the small model says 'none' to a clear REQUEST with one dominant tool ⇒ asked again with only that tool, and it runs", async () => {
    const s = setupV();
    const r = await runToolRouter({ text: "lưu lại ý này trong cuộc họp: chốt giá gói coach 2 triệu", tools: s.tools, index: s.index, llm: llmSays({ tool: "none" }, { tool: "journal_note", args: { text: "chốt giá gói coach 2 triệu" } }) });
    assert.equal(r.kind, "ran");
    assert.deepEqual(s.ran, [{ text: "chốt giá gói coach 2 triệu" }]);
  });

  it("V5 a STATUS question ('đã tạo … chưa?') is not a request: 'none' stays none, nothing runs", async () => {
    const s = setupV();
    let called = 0;
    const r = await runToolRouter({ text: "tạo file excel nghiên cứu chưa", tools: s.tools, index: s.index, llm: async () => (called++, JSON.stringify({ tool: "none" })) });
    assert.deepEqual([r.kind, called, s.ran.length], ["none", 1, 0]);
    assert.equal(isRequest("tạo file excel nghiên cứu chưa, tìm tổng hợp nghiên cứu chưa?"), false);
    assert.equal(isRequest("ok, tạo file excel nhé"), true);
  });
});

// [2026-10-19 03:06 PM Johnny Chu - Chu Hoàng Anh] doc 122 R-REGISTRY-V2 + mục đích "router"
describe("tool-router — registry v2 + model của bộ chọn", () => {
  it("G1 a tool whose executor `requires` a file in the turn is NOT a candidate without one (ca 12810), and is with one", async () => {
    const ran: string[] = [];
    const mk = (key: string) => tool({ description: key, inputSchema: z.object({ text: z.string() }), execute: async () => (ran.push(key), "ok") }) as unknown as RunnableTool;
    const tools = { journal_note: mk("journal_note"), notebook_remember: mk("notebook_remember") };
    const index = buildToolIndex(tools, [
      { ...ex("journal.note", "journal_note", "R1", ["ghi chú"]), requires: ["file_in_turn"] } as Executor,
      ex("notebook.remember", "notebook_remember", "R1", ["ghi chú"]),
    ]);
    const no = await runToolRouter({ text: "lưu vào ghi chú cho anh nhé", tools, index, llm: llmSays({ tool: "notebook_remember", args: { text: "x" } }) });
    assert.deepEqual(no.candidates, ["notebook_remember"]);
    const yes = await runToolRouter({ text: "lưu vào ghi chú cho anh nhé", tools, index, satisfied: new Set(["file_in_turn"]), llm: llmSays({ tool: "none" }) });
    assert.ok(yes.candidates.includes("journal_note"));
  });

  it("G2 the router's model follows purpose 'router' when it is set (drops the agent's own model, which would otherwise win); empty ⇒ unchanged", async () => {
    const { routerModelOverride } = await import("./router-model.js");
    const turn = { tenantId: 4464, modelName: "openai/gpt-5.6-luna", purpose: "bot_zalo" };
    assert.deepEqual(routerModelOverride(turn, () => ({ primary: "google/gemini-3.8-flash" })), { tenantId: 4464, modelName: null, purpose: "router" });
    assert.equal(routerModelOverride(turn, () => ({ primary: "" })), turn);
    assert.equal(routerModelOverride(turn, () => null), turn);
    assert.equal(routerModelOverride({ ...turn, tenantId: 0 }, () => ({ primary: "x" })).purpose, "bot_zalo", "lượt không tenant không đọc mục đích");
  });
});

// [2026-10-19 04:08 PM Johnny Chu - Chu Hoàng Anh] doc 122 — lớp ý định chỉ chạy khi mục đích "router" có model riêng
describe("router-model — sẵn sàng", () => {
  it("G3 tenant turn needs an own model on purpose 'router' (empty = luna-pro, too slow / costly for a per-turn call); a non-tenant turn is always ready", async () => {
    const { routerModelReady } = await import("./router-model.js");
    const turn = { tenantId: 4464 };
    assert.equal(routerModelReady(turn, () => ({ primary: "google/gemini-3.8-flash" })), true);
    assert.equal(routerModelReady(turn, () => ({ primary: "" })), false);
    assert.equal(routerModelReady(turn, () => null), false);
    assert.equal(routerModelReady({ tenantId: 0 }, () => null), true);
  });
});

// [2026-10-19 07:43 PM Johnny Chu - Chu Hoàng Anh] doc 122 §15 — câu trả lời cho câu bộ chọn vừa hỏi do model `fast` đọc (regex YES_GO / NO_GO là đường lùi)
describe("tool-router — đọc câu trả lời bằng model", () => {
  const mkReader = (relation: "answer" | "cancel" | "new_request", value: string | null = null) => async () => ({ relation, picks: [], value, selfReference: false, confidence: 0.9, source: "model" as const });
  it("P5 'ok làm luôn đi em' read as ANSWER runs the remembered tool directly; read as CANCEL declines; read as NEW REQUEST drops the old question (no stale tool forced)", async () => {
    const { rememberAsk } = await import("./pending-ask.js");
    const sheet = z.object({ text: z.string().min(1) });
    const make = () => {
      const ran: string[] = [];
      const tools = { journal_note: tool({ description: "ghi chú", inputSchema: sheet, execute: async () => (ran.push("journal_note"), "Đã ghi") }) as unknown as RunnableTool };
      const index = buildToolIndex(tools, [ex("notebook.remember", "journal_note", "R1", ["ghi chú"])]);
      rememberAsk("k:t", { tool: "journal_note", args: { text: "chốt giá 2 triệu" }, question: "Em ghi vào sổ nhé?" });
      return { ran, tools, index };
    };
    let called = 0;
    const a = make();
    const ok = await runToolRouter({ text: "ok làm luôn đi em, ghi lại cho anh cái đó", tools: a.tools, index: a.index, pendingKey: "k:t", classifyReply: mkReader("answer"), llm: async () => (called++, "{}") });
    assert.deepEqual([ok.kind, a.ran.length, called], ["ran", 1, 0]);
    const b = make();
    const no = await runToolRouter({ text: "khỏi đi em", tools: b.tools, index: b.index, pendingKey: "k:t", classifyReply: mkReader("cancel"), llm: async () => "{}" });
    assert.deepEqual([no.kind, (no as { reason?: string }).reason], ["none", "pending_declined"]);
    const c = make();
    let prompt = "";
    await runToolRouter({ text: "tạo giúp anh lịch nhắc 8h sáng mai", tools: c.tools, index: c.index, pendingKey: "k:t", classifyReply: mkReader("new_request"), llm: async (_s, u) => ((prompt = u), JSON.stringify({ tool: "none" })) });
    assert.doesNotMatch(prompt, /CELL ĐÃ HỎI LẠI/, "việc mới ⇒ không kéo câu hỏi cũ");
    assert.equal(c.ran.length, 0);
  });
});

// [2026-10-19 09:30 PM Johnny Chu - Chu Hoàng Anh] ca 21:19 — bộ chọn thấy cả câu trợ lý vừa trả lời; câu ngắn "làm đi" vẫn xếp hạng theo câu NGƯỜI DÙNG
describe("tool-router — ngữ cảnh hai phía", () => {
  it("R-ctx the small model sees the assistant's last answer (so 'làm lại file word' knows the topic); the follow-up ranking ignores assistant lines", async () => {
    let user = "";
    const tools = { create_word_document: tool({ description: "tạo file word", inputSchema: z.object({ fileName: z.string() }), execute: async () => "ok" }) as unknown as RunnableTool };
    const index = buildToolIndex(tools, [ex("document.write.create", "create_word_document", "R1", ["file word"])]);
    await runToolRouter({
      text: "làm lại file word gửi anh nhé",
      recent: ["anh cần em nghiên cứu dinh dưỡng cho bệnh nhân gout", "(trợ lý vừa trả lời) Dạ em gửi anh file Word research về dinh dưỡng cho người bệnh gout"],
      tools,
      index,
      llm: async (_s, u) => ((user = u), JSON.stringify({ tool: "none" })),
    });
    assert.match(user, /\(trợ lý vừa trả lời\) Dạ em gửi anh file Word research về dinh dưỡng cho người bệnh gout/);
    const ranked = await runToolRouter({ text: "tạo đi", recent: ["tạo file word về gout cho anh", "(trợ lý vừa trả lời) Anh muốn bản ngắn gọn hay chi tiết ạ?"], tools, index, llm: async () => JSON.stringify({ tool: "none" }) });
    assert.ok(ranked.candidates.includes("create_word_document"), "câu ngắn xếp theo câu người dùng, không theo câu trợ lý");
  });
});

// [2026-10-24 02:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B10 — ca Zalo 02:07: "tóm tắt cho anh" sau khi gửi file ⇒ đọc TL-7215, KHÔNG hỏi "Anh gửi mã tài liệu…"
import { withFocusDocCode } from "./tool-router.js";
describe("tool-router — tài liệu vừa gửi (S131-B10)", () => {
  function docSetup() {
    const ran: { key: string; input: unknown }[] = [];
    const read = tool({ description: "đọc tài liệu", inputSchema: z.object({ doc_code: z.string().min(2) }), execute: async (input: unknown) => (ran.push({ key: "read_document", input }), "Trang 1/1: …") }) as unknown as RunnableTool;
    const tools: Record<string, RunnableTool> = { read_document: read };
    const index = buildToolIndex(tools, [ex("document.text.read", "read_document", "R0", ["tóm tắt", "đọc tài liệu"])]);
    return { ran, tools, index };
  }
  it("F1 the model leaves doc_code empty and wants to ask ⇒ the focus code is filled and the tool runs", async () => {
    clearAsks();
    const s = docSetup();
    const r = await runToolRouter({ text: "tóm tắt cho anh", tools: s.tools, index: s.index, focusDoc: { code: "TL-7215", title: "Rieng-tu-hop-dong.docx" }, llm: llmSays({ tool: "read_document", args: {}, ask: "Anh gửi mã tài liệu trong sổ (dạng TL-123 hoặc JE-45) để em đọc và tóm tắt nhé?" }) });
    assert.equal(r.kind, "ran");
    assert.deepEqual(s.ran, [{ key: "read_document", input: { doc_code: "TL-7215" } }]);
  });
  it("F2 no focus document ⇒ the old question stays", async () => {
    clearAsks();
    const s = docSetup();
    const r = await runToolRouter({ text: "tóm tắt cho anh", tools: s.tools, index: s.index, llm: llmSays({ tool: "read_document", args: {}, ask: "Anh gửi mã tài liệu nhé?" }) });
    assert.equal(r.kind, "ask");
    assert.equal(s.ran.length, 0);
  });
  it("F3 pure: only a schema with doc_code, only when empty", () => {
    const json = { properties: { doc_code: { type: "string" } } };
    assert.deepEqual(withFocusDocCode(json, {}, { code: "TL-1" }), { doc_code: "TL-1" });
    assert.equal(withFocusDocCode(json, { doc_code: "TL-9" }, { code: "TL-1" }), null);
    assert.equal(withFocusDocCode({ properties: { q: {} } }, {}, { code: "TL-1" }), null);
    assert.equal(withFocusDocCode(json, {}, undefined), null);
  });
});

// [2026-10-27 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B2 — "gửi tất cả ảnh có cây" ⇒ the focus code is NOT filled (the model lists with journal_find, then asks once)
describe("tool-router — nhiều tệp không điền một mã (S145-B2)", () => {
  it("F4 several files asked ⇒ no focus doc_code fill, the model's question stays", async () => {
    clearAsks();
    const ran: unknown[] = [];
    const send = tool({ description: "gửi lại tài liệu", inputSchema: z.object({ doc_code: z.string().min(2) }), execute: async (input: unknown) => (ran.push(input), "ok") }) as unknown as RunnableTool;
    const tools: Record<string, RunnableTool> = { send_document: send };
    const index = buildToolIndex(tools, [ex("document.file.send", "send_document", "R1", ["gửi ảnh", "ảnh có", "gửi tất cả"])]);
    const r = await runToolRouter({ text: "gửi tất cả ảnh có cái cây cho anh", tools, index, focusDoc: { code: "TL-7215", title: "IMG_1.jpg" }, llm: llmSays({ tool: "send_document", args: {}, ask: "Anh muốn gửi những ảnh nào?" }) });
    assert.equal(r.kind, "ask");
    assert.equal(ran.length, 0);
  });
});

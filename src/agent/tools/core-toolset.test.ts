// [2026-11-13 12:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (D001-3) — CORE_TOOLSET: 6 tool search_* rời schema, web_search(source) làm thay; tắt cờ ⇒ như cũ
import assert from "node:assert/strict";
import { after, afterEach, before, describe, it } from "node:test";
import type { API } from "zca-js";
import { fakeAgentProfile } from "../../shared/fake-agent-profile.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir: string;
let registry: typeof import("./tool-registry.js");
let webSearch: typeof import("./web-search-tool.js");
const fetchThat = globalThis.fetch;
const SEARCH = ["search_arxiv", "search_scholar", "search_github", "search_stackexchange", "search_hackernews", "search_wikipedia"];

before(async () => {
  dataDir = setupTestEnv();
  registry = await import("./tool-registry.js");
  webSearch = await import("./web-search-tool.js");
});
afterEach(() => {
  delete process.env.CORE_TOOLSET;
  globalThis.fetch = fetchThat;
});
after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

function ctx() {
  return {
    port: { surface: "zalo_personal" as const, zalo: {} as API },
    account: {
      id: "acc-core", label: "Test", enabled: true, agentId: "agent-test",
      allowlist: { mode: "all" as const, userIds: [] }, groupRequireMention: true, respondToGroups: true, groupPassiveListen: true,
      autoReactEnabled: true, autoReactIcon: "heart", typingIndicatorEnabled: true, disabledTools: [], ownerUserId: "owner-1",
      autoKickFloodEnabled: false, tenantId: 0, mode: "auto" as const, officeHours: null, pauseOnManualReply: false,
      aiEnabled: true, status: "connected" as const, zaloUid: "", draining: false,
    },
    agent: fakeAgentProfile({}),
    message: { threadId: "t-1", threadType: 0, senderId: "owner-1", isGroup: false } as never,
    batch: [],
  } as never;
}

describe("CORE_TOOLSET — gộp search_* vào web_search(source)", () => {
  it("tắt (mặc định): 6 tool search_* còn nguyên, web_search không có `source`", () => {
    const tools = registry.buildAgentTools(ctx());
    for (const k of SEARCH) assert.ok(k in tools, k);
    const shape = (tools.web_search as unknown as { inputSchema: { shape?: Record<string, unknown> } }).inputSchema.shape ?? {};
    assert.equal("source" in shape, false);
  });

  it("bật: 6 tool search_* vắng khỏi schema, ghi lý do cổng `core`; web_search có `source`", () => {
    process.env.CORE_TOOLSET = "on";
    const drops: { key: string; gate: string }[] = [];
    const c = ctx() as { toolDrops?: unknown };
    c.toolDrops = drops;
    const tools = registry.buildAgentTools(c as never);
    for (const k of SEARCH) assert.equal(k in tools, false, k);
    assert.deepEqual(drops.filter((d) => d.gate === "core" && SEARCH.includes(d.key)).map((d) => d.key).sort(), [...SEARCH].sort());
    const shape = (tools.web_search as unknown as { inputSchema: { shape: Record<string, unknown> } }).inputSchema.shape;
    assert.ok("source" in shape);
  });

  it("bật: source=wikipedia chạy đúng nguồn Wikipedia (không đi chuỗi tìm web)", async () => {
    process.env.CORE_TOOLSET = "on";
    const urls: string[] = [];
    globalThis.fetch = (async (u: string | URL) => {
      urls.push(String(u));
      return new Response(JSON.stringify({ query: { search: [] }, pages: [] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const t = webSearch.createWebSearchTool({ account: { id: "acc-core", tenantId: 0, disabledTools: [] }, message: { threadId: "t-1" } } as never);
    await (t.execute as (i: unknown, o: unknown) => Promise<unknown>)({ query: "Hồ Gươm", source: "wikipedia" }, { toolCallId: "c1", messages: [] });
    assert.ok(urls.length > 0 && urls.every((u) => u.includes("wikipedia.org")), urls.join(" | "));
  });

  it("bật: nguồn bị tắt ở agent (disabledTools có search_github) ⇒ web_search(source=github) từ chối, không gọi mạng", async () => {
    process.env.CORE_TOOLSET = "on";
    let goi = 0;
    globalThis.fetch = (async () => {
      goi += 1;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const t = webSearch.createWebSearchTool({ account: { id: "acc-core", tenantId: 0, disabledTools: [] }, agent: fakeAgentProfile({ disabledTools: ["search_github"] }), message: { threadId: "t-1" } } as never);
    const out = await (t.execute as (i: unknown, o: unknown) => Promise<unknown>)({ query: "x", source: "github" }, { toolCallId: "c3", messages: [] });
    assert.equal((out as { ok?: boolean }).ok, false);
    assert.equal(goi, 0);
  });

  it("bật: tenant chưa có quyền nguồn đó (snapshot Hub chưa có) ⇒ từ chối bằng ketQuaLoi, không gọi mạng", async () => {
    process.env.CORE_TOOLSET = "on";
    let goi = 0;
    globalThis.fetch = (async () => {
      goi += 1;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const t = webSearch.createWebSearchTool({ account: { id: "acc-core", tenantId: 77, disabledTools: [] }, agent: fakeAgentProfile({}), message: { threadId: "t-1" } } as never);
    const out = await (t.execute as (i: unknown, o: unknown) => Promise<unknown>)({ query: "x", source: "github" }, { toolCallId: "c2", messages: [] });
    assert.equal((out as { ok?: boolean }).ok, false);
    assert.equal(goi, 0);
  });
});

// [2026-11-13 06:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 2 — create_text_file(format) thay .md / .html / .csv
describe("CORE_TOOLSET — gộp .md / .html / .csv vào create_text_file(format)", () => {
  const FILE = ["create_markdown_file", "create_html_file", "create_csv_file"];
  const chay = async (c: unknown, input: unknown) => {
    const { createPlainTextFileTool } = await import("./create-text-file-tools.js");
    const t = createPlainTextFileTool(c as never) as unknown as { execute: (i: unknown, o: unknown) => Promise<unknown> };
    return t.execute(input, { toolCallId: "f1", messages: [] });
  };
  const fileCtx = (disabledTools: string[] = []) => ({ account: { id: "acc-core", tenantId: 0, disabledTools: [] }, agent: fakeAgentProfile({ disabledTools }), message: { threadId: "t-1" } });

  it("tắt: ba tool cũ còn nguyên, create_text_file không có `format`", () => {
    const tools = registry.buildAgentTools(ctx());
    for (const k of FILE) assert.ok(k in tools, k);
    const shape = (tools.create_text_file as unknown as { inputSchema: { shape: Record<string, unknown> } }).inputSchema.shape;
    assert.equal("format" in shape, false);
  });

  it("bật: ba tool cũ vắng (cổng core), create_text_file có `format`", () => {
    process.env.CORE_TOOLSET = "on";
    const drops: { key: string; gate: string }[] = [];
    const c = ctx() as { toolDrops?: unknown };
    c.toolDrops = drops;
    const tools = registry.buildAgentTools(c as never);
    for (const k of FILE) assert.equal(k in tools, false, k);
    for (const k of FILE) assert.ok(drops.some((d) => d.key === k && d.gate === "core"), k);
    const shape = (tools.create_text_file as unknown as { inputSchema: { shape: Record<string, unknown> } }).inputSchema.shape;
    assert.ok("format" in shape);
  });

  it("bật: csv thiếu headers/rows, md thiếu noiDung ⇒ ketQuaLoi", async () => {
    process.env.CORE_TOOLSET = "on";
    assert.equal(((await chay(fileCtx(), { format: "csv", fileName: "a.csv" })) as { ok?: boolean }).ok, false);
    assert.equal(((await chay(fileCtx(), { format: "md", fileName: "a.md" })) as { ok?: boolean }).ok, false);
  });

  it("bật: create_html_file bị tắt ở agent ⇒ format html bị từ chối (gộp không mở lại thứ đã tắt)", async () => {
    process.env.CORE_TOOLSET = "on";
    const out = (await chay(fileCtx(["create_html_file"]), { format: "html", fileName: "a.html", noiDung: "<p>x</p>" })) as { ok?: boolean; loi?: string };
    assert.equal(out.ok, false);
    assert.match(String(out.loi), /HTML/);
  });
});

// [2026-11-13 07:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 3 — create_poll(action) thay lock_poll
describe("CORE_TOOLSET — create_poll(action) thay lock_poll", () => {
  const calls: string[] = [];
  const api = {
    createPoll: async () => { calls.push("createPoll"); return { poll_id: 42 }; },
    lockPoll: async (id: number) => { calls.push(`lockPoll:${id}`); return ""; },
  } as unknown as API;
  const pollCtx = (disabledTools: string[] = []) =>
    ({ port: { surface: "zalo_personal", zalo: api }, account: { id: "acc-core", tenantId: 0, disabledTools: [] }, agent: fakeAgentProfile({ disabledTools }), message: { threadId: "g1", isGroup: true } }) as never;
  const chay = async (c: never, input: unknown) => {
    const { createCreatePollTool } = await import("./poll-tools.js");
    return (createCreatePollTool(c) as unknown as { execute: (i: unknown, o: unknown) => Promise<unknown> }).execute(input, { toolCallId: "p1", messages: [] });
  };

  it("bật: lock_poll vắng (cổng core), create_poll có `action`", () => {
    process.env.CORE_TOOLSET = "on";
    const tools = registry.buildAgentTools(ctx());
    assert.equal("lock_poll" in tools, false);
    assert.ok("action" in (tools.create_poll as unknown as { inputSchema: { shape: Record<string, unknown> } }).inputSchema.shape);
  });

  it("bật: action lock gọi lockPoll đúng id; create (mặc định) gọi createPoll", async () => {
    process.env.CORE_TOOLSET = "on";
    calls.length = 0;
    await chay(pollCtx(), { action: "lock", pollId: 42 });
    await chay(pollCtx(), { question: "Ăn gì?", options: ["Cơm", "Phở"] });
    assert.deepEqual(calls, ["lockPoll:42", "createPoll"]);
  });

  it("bật: lock thiếu pollId, create thiếu phương án, lock_poll bị tắt ⇒ ketQuaLoi, không gọi Zalo", async () => {
    process.env.CORE_TOOLSET = "on";
    calls.length = 0;
    for (const [c, i] of [[pollCtx(), { action: "lock" }], [pollCtx(), { question: "Ăn gì?", options: ["Cơm"] }], [pollCtx(["lock_poll"]), { action: "lock", pollId: 1 }]] as const) {
      assert.equal(((await chay(c as never, i)) as { ok?: boolean }).ok, false);
    }
    assert.deepEqual(calls, []);
  });
});

// [2026-11-13 07:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 4 — send_document(doc_code | doc_codes) thay send_documents
describe("CORE_TOOLSET — send_document nhận nhiều mã, send_documents rời schema", () => {
  it("thẻ hỏi + luật persona nêu ĐÚNG tên tool đang có (tắt: send_documents · bật: send_document)", async () => {
    const { sendDocumentsCard } = await import("./owner-tools/send-documents-tool.js");
    const { toolPersonaSections } = await import("../persona-tool-rules.js");
    const luat = () => toolPersonaSections(["send_document", "journal_find"]).join("\n");
    assert.match(sendDocumentsCard(["TL-1", "TL-2"], "abc"), /gọi lại send_documents /);
    assert.match(luat(), /gọi send_documents \{doc_codes/);
    process.env.CORE_TOOLSET = "on";
    assert.match(sendDocumentsCard(["TL-1", "TL-2"], "abc"), /gọi lại send_document với doc_codes/);
    assert.doesNotMatch(luat(), /send_documents/);
    assert.match(luat(), /gọi send_document \{doc_codes/);
  });

  it("bật: thiếu cả doc_code lẫn doc_codes ⇒ ketQuaLoi; send_documents bị tắt ⇒ nhiều mã bị từ chối", async () => {
    process.env.CORE_TOOLSET = "on";
    const { createSendDocumentMergedTool } = await import("./owner-tools/send-document-merged.js");
    const chay = (disabledTools: string[], input: unknown) =>
      (createSendDocumentMergedTool({ account: { id: "acc-core", tenantId: 0, disabledTools: [] }, agent: fakeAgentProfile({ disabledTools }), message: { threadId: "t-1" } } as never) as unknown as { execute: (i: unknown, o: unknown) => Promise<unknown> }).execute(input, { toolCallId: "d1", messages: [] });
    const thieu = (await chay([], {})) as { ok?: boolean; loi?: string };
    assert.equal(thieu.ok, false);
    assert.match(String(thieu.loi), /doc_code/);
    const tat = (await chay(["send_documents"], { doc_codes: ["TL-1", "TL-2"] })) as { ok?: boolean; loi?: string };
    assert.equal(tat.ok, false);
    assert.match(String(tat.loi), /đang tắt/);
  });
});

// [2026-11-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 5 + 6 — group_save(action) · read_document(source)
describe("CORE_TOOLSET — group_save(action save|compile|track)", () => {
  const chay = async (disabledTools: string[], input: unknown) => {
    const { createGroupSaveTool } = await import("./group-secretary-tool.js");
    const c = { account: { id: "acc-core", tenantId: 0, disabledTools: [], ownerUserId: "owner-1" }, agent: fakeAgentProfile({ disabledTools }), message: { threadId: "t-1", senderId: "owner-1", isGroup: false } };
    return (createGroupSaveTool(c as never) as unknown as { execute: (i: unknown, o: unknown) => Promise<unknown> }).execute(input, { toolCallId: "g1", messages: [] });
  };

  it("bật: thiếu task / msg_ref ⇒ ketQuaLoi nêu đúng trường; tool cũ bị tắt ⇒ từ chối", async () => {
    process.env.CORE_TOOLSET = "on";
    const a = (await chay([], { action: "compile" })) as { ok?: boolean; loi?: string };
    assert.match(String(a.loi), /task/);
    const b = (await chay([], { action: "track", what: "gọi khách" })) as { ok?: boolean; loi?: string };
    assert.match(String(b.loi), /msg_ref/);
    const c = (await chay(["group_compile"], { action: "compile", task: "bảng công nợ tuần" })) as { ok?: boolean; loi?: string };
    assert.match(String(c.loi), /đang tắt/);
  });

  it("bật: compile đủ trường ⇒ đi vào thư ký nhóm (nhắn riêng không nói nhóm nào ⇒ hỏi tên nhóm), không dừng ở kiểm trường", async () => {
    process.env.CORE_TOOLSET = "on";
    const r = (await chay([], { action: "compile", task: "bảng công nợ tuần" })) as { ok?: boolean; loi?: string };
    assert.equal(r.ok, false);
    assert.doesNotMatch(String(r.loi), /action compile cần|đang tắt/);
  });
});

describe("CORE_TOOLSET — read_document(source document|image|notebooks); read_file giữ riêng", () => {
  const chay = async (disabledTools: string[], input: unknown) => {
    const { createReadDocumentMergedTool } = await import("./owner-tools/read-document-merged.js");
    const c = { account: { id: "acc-core", tenantId: 0, disabledTools: [] }, agent: fakeAgentProfile({ disabledTools }), message: { threadId: "t-1" }, batch: [] };
    return (createReadDocumentMergedTool(c as never) as unknown as { execute: (i: unknown, o: unknown) => Promise<unknown> }).execute(input, { toolCallId: "r1", messages: [] });
  };

  it("bật: document thiếu mã ⇒ ketQuaLoi; image / notebooks bị tắt ⇒ từ chối", async () => {
    process.env.CORE_TOOLSET = "on";
    assert.match(String(((await chay([], {})) as { loi?: string }).loi), /doc_code/);
    assert.match(String(((await chay(["document_ocr"], { source: "image" })) as { loi?: string }).loi), /đang tắt/);
    assert.match(String(((await chay(["notebook_digest"], { source: "notebooks" })) as { loi?: string }).loi), /đang tắt/);
  });

  it("bật: image không có axis chủ / nhân sự ⇒ đi vào tool đọc ảnh và bị nó từ chối (quyền giữ nguyên)", async () => {
    process.env.CORE_TOOLSET = "on";
    assert.match(String(((await chay([], { source: "image" })) as { loi?: string }).loi), /Chỉ chủ tài khoản hoặc nhân sự/);
  });

  it("bật: read_file VẪN có trong schema (mở cho cả khách), luật persona nêu read_document source notebooks", async () => {
    process.env.CORE_TOOLSET = "on";
    const tools = registry.buildAgentTools(ctx());
    assert.ok("read_file" in tools);
    const { toolPersonaSections } = await import("../persona-tool-rules.js");
    const luat = toolPersonaSections(["read_document"]).join("\n");
    assert.doesNotMatch(luat, /notebook_digest/);
    assert.match(luat, /read_document \(source "notebooks"\)/);
  });
});

// [2026-11-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7 — biz_query(kind): mỗi kind theo đúng mode site cấp (quyền chỉ bớt)
describe("CORE_TOOLSET — biz_query(kind) thay biz_sales · biz_orders · biz_customer_find · biz_stock", () => {
  const BIZ = ["biz_sales", "biz_orders", "biz_customer_find", "biz_stock"];
  const scope = (disabledTools: string[] = []) => ({ agent: { disabledTools } as never, account: { disabledTools: [] } });
  const owner = (modes: string[]) => ({ role: "owner" as const, modes: modes as never, capture: { files: true, remember: true } });
  const keys = (modes: string[], disabledTools: string[] = []) => {
    const mergedOk = new Set<string>();
    const k = registry.listAvailableTools(scope(disabledTools), { axis: owner(modes), mergedOk }).map((t) => t.key);
    return { k, mergedOk };
  };

  it("tắt: 4 tool cũ như trước, không có biz_query", () => {
    const { k } = keys(["sales", "orders", "customers", "stock"]);
    for (const b of BIZ) assert.ok(k.includes(b), b);
    assert.ok(!k.includes("biz_query"));
  });

  it("bật: 4 tool cũ rời schema, biz_query vào; không mode nào ⇒ không có biz_query", () => {
    process.env.CORE_TOOLSET = "on";
    const { k, mergedOk } = keys(["sales", "orders", "customers", "stock"]);
    for (const b of BIZ) assert.ok(!k.includes(b), b);
    assert.ok(k.includes("biz_query"));
    assert.deepEqual([...mergedOk].filter((x) => BIZ.includes(x)).sort(), [...BIZ].sort());
    assert.ok(!keys([]).k.includes("biz_query"));
  });

  it("bật: chỉ mode orders ⇒ kind chỉ có orders; biz_orders bị tắt ở số ⇒ không còn biz_query", async () => {
    process.env.CORE_TOOLSET = "on";
    const { bizQueryKinds } = await import("./owner-tools/biz-query-tool.js");
    assert.deepEqual(bizQueryKinds(keys(["orders"]).mergedOk), ["orders"]);
    assert.ok(!keys(["orders"], ["biz_orders"]).k.includes("biz_query"));
  });

  it("bật: gọi kind ngoài quyền ⇒ từ chối; sales thiếu range ⇒ ketQuaLoi", async () => {
    process.env.CORE_TOOLSET = "on";
    const { createBizQueryTool } = await import("./owner-tools/biz-query-tool.js");
    const t = createBizQueryTool({ coreMergedOk: new Set(["biz_sales"]), axis: owner(["sales"]) } as never) as unknown as { execute: (i: unknown, o: unknown) => Promise<unknown> };
    const o = { toolCallId: "b1", messages: [] };
    assert.match(String(((await t.execute({ kind: "stock" }, o)) as { loi?: string }).loi), /không có quyền/);
    assert.match(String(((await t.execute({ kind: "sales" }, o)) as { loi?: string }).loi), /range/);
  });

  it("bật: câu ranh giới số liệu kinh doanh nêu biz_query, không nêu tên cũ", async () => {
    process.env.CORE_TOOLSET = "on";
    const { businessNumbersHint } = await import("./owner-tools/request-deep-analysis-tool.js");
    assert.match(businessNumbersHint(false), /biz_query/);
    assert.doesNotMatch(businessNumbersHint(false), /biz_sales/);
  });
});

// [2026-11-13 08:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 8 — book_record(action record|void|export) thay book_void + book_export, giữ tên book_record
describe("CORE_TOOLSET — book_record(action) thay book_void · book_export", () => {
  const owner = { role: "owner" as const, modes: ["notebook"] as never, capture: { files: true, remember: true } };
  const keys = () => registry.listAvailableTools({ agent: { disabledTools: [] } as never, account: { disabledTools: [] } }, { axis: owner }).map((t) => t.key);
  const chay = async (disabledTools: string[], input: unknown) => {
    const { createBookRecordMergedTool } = await import("./owner-tools/book-record-merged.js");
    const c = { agent: fakeAgentProfile({ disabledTools }), account: { disabledTools: [] }, axis: undefined };
    return (createBookRecordMergedTool(c as never) as unknown as { execute: (i: unknown, o: unknown) => Promise<unknown> }).execute(input, { toolCallId: "k1", messages: [] });
  };
  const loi = (x: unknown) => String((x as { loi?: string }).loi);

  it("tắt: ba tool như cũ; bật: book_void + book_export rời schema, book_record ở lại", () => {
    let k = keys();
    for (const b of ["book_record", "book_void", "book_export"]) assert.ok(k.includes(b), b);
    process.env.CORE_TOOLSET = "on";
    k = keys();
    assert.ok(k.includes("book_record") && !k.includes("book_void") && !k.includes("book_export"));
  });

  it("bật: thiếu tham số theo action ⇒ ketQuaLoi; nhánh bị tắt ⇒ từ chối", async () => {
    process.env.CORE_TOOLSET = "on";
    assert.match(loi(await chay([], {})), /book/);
    assert.match(loi(await chay([], { book: "cashbook" })), /entries/);
    assert.match(loi(await chay([], { action: "void" })), /code/);
    assert.match(loi(await chay([], { action: "export" })), /format/);
    assert.match(loi(await chay([], { action: "export", format: "excel", sheet: "../x" })), /twinsheet_list/);
    assert.match(loi(await chay(["book_void"], { action: "void", code: "TC-1" })), /đang tắt/);
    assert.match(loi(await chay(["book_export"], { action: "export", format: "excel", book: "cashbook" })), /đang tắt/);
  });

  it("bật: void / export đi tới tool cũ (không có axis chủ ⇒ chính tool cũ từ chối, quyền giữ nguyên)", async () => {
    process.env.CORE_TOOLSET = "on";
    assert.match(loi(await chay([], { action: "export", format: "excel", book: "cashbook" })), /Chỉ chủ tài khoản hoặc nhân sự/);
  });

  it("bật: luật persona ghi sổ nêu book_record action void / export, không nêu tên cũ", async () => {
    process.env.CORE_TOOLSET = "on";
    const { toolPersonaSections } = await import("../persona-tool-rules.js");
    const luat = toolPersonaSections(["book_record"]).join("\n");
    assert.doesNotMatch(luat, /book_void|book_export/);
    assert.match(luat, /book_record \(action "void"\)/);
  });
});

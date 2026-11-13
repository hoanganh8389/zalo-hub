/**
 * PHASE-0.101 S102-B4/B5 — K3 khoá nguồn ở TOOL (web_search/web_fetch) + K4 kiểm link từng dòng Excel (Q102-5 C), thi hành bằng `axis.skillPinned`.
 * Không chạm mạng thật: web_search thay `globalThis.fetch`; web_fetch chỉ đi nhánh bị chặn hoặc URL loopback (guard SSRF chặn trước).
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B4/B5 — test.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import { loiCuaTool } from "../agent/tools/tool-failure-result-test-helper.js";
import {
  extractSkillRules,
  filterRowsBySources,
  skillFileAction,
  mergeSkillPlan,
  skillFileWrapUpPrompt,
  skillPinnedSection,
  skillPlanSummaryVi,
  skillTimeRange,
  skillUrlAllowed,
  skillUrlSource,
  sourcesModeOf,
  urlsInText,
  type SkillSourceGuard,
} from "./skill-plan.js";

let dataDir: string;
let database: typeof import("../conversation/database.js");
let webSearch: typeof import("../agent/tools/web-search-tool.js");
let webFetch: typeof import("../agent/tools/web-fetch-tool.js");
let docs: typeof import("../agent/tools/create-document-tools.js");
let rateLimit: typeof import("../documents/document-rate-limit.js");
const fetchThat = globalThis.fetch;
let sent: { fileName: string; caption: string }[] = [];

before(async () => {
  dataDir = setupTestEnv({ WEB_FETCH_FALLBACK_ENABLED: "false" });
  database = await import("../conversation/database.js");
  webSearch = await import("../agent/tools/web-search-tool.js");
  webFetch = await import("../agent/tools/web-fetch-tool.js");
  docs = await import("../agent/tools/create-document-tools.js");
  rateLimit = await import("../documents/document-rate-limit.js");
});
after(async () => {
  globalThis.fetch = fetchThat;
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(() => {
  sent = [];
  rateLimit.resetDocumentRateLimit();
});

/* eslint-disable @typescript-eslint/no-explicit-any */
const run = (t: unknown, input: unknown): Promise<any> => (t as any).execute(input, {});
const guard = (over: Partial<SkillSourceGuard> = {}): SkillSourceGuard => ({ name: "nghien-cuu-dinh-duong", sources: ["who.int", "viendinhduong.vn"], mode: "strict", window: "6 tháng", userUrls: [], blockedFetch: 0, droppedRows: 0, userSourceUsed: 0, ...over });

describe("helper thuần", () => {
  it("urlsInText bỏ dấu câu cuối; skillUrlAllowed: tên miền con được, ngoài danh sách không, link người dùng gửi thì được", () => {
    assert.deepEqual(urlsInText("xem https://a.vn/x, và http://b.com/y."), ["https://a.vn/x", "http://b.com/y"]);
    const g = guard({ userUrls: ["https://blog.example.com/bai-1"] });
    assert.equal(skillUrlAllowed("https://www.who.int/news/item/1", g), true);
    assert.equal(skillUrlAllowed("https://apps.who.int/x", g), true);
    assert.equal(skillUrlAllowed("https://notwho.int/x", g), false, "không khớp nửa tên miền");
    assert.equal(skillUrlAllowed("https://ban-hang.vn/omega", g), false);
    assert.equal(skillUrlAllowed("https://blog.example.com/bai-2", g), true, "cùng tên miền với link người dùng gửi");
    assert.equal(skillUrlAllowed("không-phải-url", g), false);
    assert.equal(skillUrlAllowed("https://ai.vn", guard({ sources: [] })), true, "không có nguồn ⇒ không chặn");
  });

  // [2026-10-12 Johnny Chu - Chu Hoàng Anh] PHASE-0.101 T102-2 — phân biệt "khớp sources" / "người dùng tự gửi" / "chặn"
  it("skillUrlSource: sources khi khớp danh sách hoặc skill không giới hạn, user khi chỉ khớp link người dùng gửi, blocked khi không khớp gì", () => {
    const g = guard({ userUrls: ["https://blog.example.com/bai-1"] });
    assert.equal(skillUrlSource("https://www.who.int/x", g), "sources");
    assert.equal(skillUrlSource("https://blog.example.com/bai-2", g), "user");
    assert.equal(skillUrlSource("https://ban-hang.vn/omega", g), "blocked");
    assert.equal(skillUrlSource("không-phải-url", g), "blocked");
    assert.equal(skillUrlSource("https://ai.vn", guard({ sources: [] })), "sources");
  });

  it("skillTimeRange phủ thời hạn bằng khoảng nhỏ nhất; > 1 năm ⇒ không lọc", () => {
    assert.equal(skillTimeRange("1 ngày"), "day");
    assert.equal(skillTimeRange("2 tuần"), "month");
    assert.equal(skillTimeRange("6 tháng"), "year");
    assert.equal(skillTimeRange("1 năm"), "year");
    assert.equal(skillTimeRange("5 năm"), undefined);
    assert.equal(skillTimeRange(""), undefined);
  });

  it("sourcesModeOf: mặc định chặn cứng; 'ưu tiên các trang' hoặc sources_mode: prefer ⇒ mềm; kế hoạch + lời thường + khối ghim theo đó", () => {
    assert.equal(sourcesModeOf("Tìm ở who.int"), "strict");
    assert.equal(sourcesModeOf("Ưu tiên các trang who.int, thiếu thì tìm thêm"), "prefer");
    assert.equal(sourcesModeOf("---\nsources_mode: prefer\n---"), "prefer");
    const body = "Nếu tôi nhờ tìm nghiên cứu dinh dưỡng, thì hãy ưu tiên các trang who.int.";
    const p = mergeSkillPlan({ name: "a-b", version: 1, body, rules: extractSkillRules(body), reply: null, catalog: [] });
    assert.equal(p.sources_mode, "prefer");
    assert.ok(skillPlanSummaryVi(p).some((l) => l.startsWith("Ưu tiên tìm ở: who.int")));
    assert.match(skillPinnedSection(p, null), /Ưu tiên các nguồn: who\.int/);
  });

  it("filterRowsBySources: bỏ dòng mà mọi link đều ngoài nguồn; giữ dòng không link; đọc cả ô dạng object", () => {
    const sheets = [{ name: "Kết quả", rows: [
      [{ kind: "text", value: "Omega-3 và trí nhớ" }, { kind: "text", value: "https://www.who.int/a" }],
      [{ kind: "text", value: "Bài quảng cáo" }, { kind: "text", value: "https://ban-hang.vn/b" }],
      [{ kind: "text", value: "Ghi chú không link" }, { kind: "number", value: 1 }],
      ["chuỗi thường", "https://viendinhduong.vn/c và https://x.com/d"],
    ] }];
    const r = filterRowsBySources(sheets, guard());
    assert.equal(r.dropped, 1);
    assert.equal(r.sheets[0]!.rows.length, 3);
    assert.equal(filterRowsBySources(sheets, guard({ sources: [] })).dropped, 0);
  });

  it("skillFileAction: không đòi file ⇒ none; đã gọi ⇒ made; chưa gọi + có tool ⇒ force; tool vắng ⇒ unavailable; csv ⇒ create_csv_file", () => {
    const xlsx = { output: { kind: "xlsx" as const, columns: [] } };
    const has = () => true;
    assert.deepEqual(skillFileAction(null, [], has), { action: "none", toolKey: null });
    assert.deepEqual(skillFileAction({ output: { kind: "text", columns: [] } }, [], has), { action: "none", toolKey: null });
    assert.equal(skillFileAction(xlsx, [{ toolCalls: [{ toolName: "web_search" }] }, { toolCalls: [{ toolName: "create_excel_file" }] }], has).action, "made");
    assert.deepEqual(skillFileAction(xlsx, [{ toolCalls: [{ toolName: "web_search" }] }], has), { action: "force", toolKey: "create_excel_file" });
    assert.equal(skillFileAction(xlsx, [], () => false).action, "unavailable");
    assert.equal(skillFileAction({ output: { kind: "csv", columns: [] } }, [], has).toolKey, "create_csv_file");
  });

  it("câu nhắc ép tạo file nêu tool, cột và cấm bịa", () => {
    const body = "Nếu tôi nhờ tìm nghiên cứu, thì trả file Excel, các cột: STT, Tiêu đề, Link.";
    const p = mergeSkillPlan({ name: "a-c", version: 1, body, rules: extractSkillRules(body), reply: null, catalog: [] });
    const s = skillFileWrapUpPrompt(p, "create_excel_file");
    assert.match(s, /Gọi `create_excel_file` NGAY/);
    assert.match(s, /STT · Tiêu đề · Link/);
    assert.match(s, /không bịa link/);
  });
});

describe("K3 web_search / web_fetch theo skill ghim", () => {
  const ctx = (g: SkillSourceGuard | null) => ({ account: { id: "acc-sk", tenantId: 0, disabledTools: [] }, message: { threadId: "t-sk" }, axis: g ? { skillPinned: g } : undefined }) as never;

  it("web_search: nguồn của skill ĐÈ vào truy vấn (site:) và trống ⇒ báo theo skill", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (u: string | URL) => {
      urls.push(String(u));
      return new Response("<html><body>không có</body></html>", { status: 200 });
    }) as unknown as typeof fetch;
    const ra = await run(webSearch.createWebSearchTool(ctx(guard())), { query: "omega 3 trí nhớ" });
    assert.match(loiCuaTool(ra), /trong các nguồn của skill \(who\.int, viendinhduong\.vn\)/);
    assert.ok(urls.some((u) => decodeURIComponent(u).includes("site:who.int")), urls.join("\n"));
  });

  it("web_search: kết quả từ trang ngoài nguồn bị lọc bỏ ở lớp provider", async () => {
    globalThis.fetch = (async () =>
      new Response(
        `<a class="result__a" href="https://www.who.int/a">WHO omega</a><a class="result__snippet">ok</a>` +
          `<a class="result__a" href="https://ban-hang.vn/b">Bán omega</a><a class="result__snippet">quảng cáo</a>`,
        { status: 200 },
      )) as unknown as typeof fetch;
    const ra = await run(webSearch.createWebSearchTool(ctx(guard())), { query: "omega" });
    assert.equal(typeof ra, "string");
    assert.match(ra, /who\.int\/a/);
    assert.doesNotMatch(ra, /ban-hang\.vn/);
  });

  it("web_fetch: link ngoài nguồn ⇒ chặn (không mở kết nối), đếm blockedFetch; link người dùng gửi ⇒ không bị chặn bởi skill, đếm userSourceUsed (T102-2)", async () => {
    const g = guard({ userUrls: ["http://127.0.0.1:9/bai"] });
    const blocked = await run(webFetch.createWebFetchTool(ctx(g) as never), { url: "https://ban-hang.vn/omega" });
    assert.match(loiCuaTool(blocked), /chỉ cho đọc các trang: who\.int, viendinhduong\.vn/);
    assert.equal(g.blockedFetch, 1);
    assert.equal(g.userSourceUsed, 0, "URL ngoài danh sách và KHÔNG phải link người dùng gửi ⇒ không đếm user_supplied_source");
    const own = await run(webFetch.createWebFetchTool(ctx(g) as never), { url: "http://127.0.0.1:9/bai" });
    assert.doesNotMatch(JSON.stringify(own), /chỉ cho đọc các trang/, "SSRF guard có thể chặn, nhưng KHÔNG phải cổng skill");
    assert.equal(g.blockedFetch, 1);
    assert.equal(g.userSourceUsed, 1, "link người dùng tự gửi, ngoài sources ⇒ đọc được + đếm T102-2");
    const inSources = await run(webFetch.createWebFetchTool(ctx(g) as never), { url: "https://www.who.int/a" });
    assert.doesNotMatch(JSON.stringify(inSources), /chỉ cho đọc các trang/);
    assert.equal(g.userSourceUsed, 1, "URL khớp sources của skill ⇒ không đếm là user_supplied_source");
    const prefer = guard({ mode: "prefer" });
    const free = await run(webFetch.createWebFetchTool(ctx(prefer) as never), { url: "http://127.0.0.1:9/x" });
    assert.doesNotMatch(JSON.stringify(free), /chỉ cho đọc các trang/, "prefer ⇒ không chặn");
    assert.equal(prefer.userSourceUsed, 0, "prefer ⇒ không đếm (chỉ strict mới phân biệt nguồn)");
  });
});

describe("K4 create_excel_file kiểm link từng dòng", () => {
  const makeCtx = (g: SkillSourceGuard | null) =>
    ({
      port: { surface: "zalo_personal", zalo: { sendMessage: async (content: { msg: string; attachments: string[] }) => {
        sent.push({ fileName: path.basename(content.attachments[0]!), caption: content.msg });
        if (fs.existsSync(content.attachments[0]!)) fs.readFileSync(content.attachments[0]!);
        return {};
      } } },
      account: { id: "acc-xl", disabledTools: [] },
      message: { threadId: "t-xl", threadType: 0 },
      ...(g ? { axis: { skillPinned: g } } : {}),
    }) as never;
  const sheet = (rows: unknown[][]) => ({ fileName: "nghien-cuu", sheets: [{ name: "Kết quả", headers: ["Tiêu đề", "Link"], rows }] });

  it("dòng có link ngoài nguồn bị bỏ, file vẫn gửi, câu trả về báo đã lọc, đếm droppedRows", async () => {
    const g = guard();
    const ra = await run(docs.createExcelFileTool(makeCtx(g)), sheet([
      [{ kind: "text", value: "WHO" }, { kind: "text", value: "https://www.who.int/a" }],
      [{ kind: "text", value: "Quảng cáo" }, { kind: "text", value: "https://ban-hang.vn/b" }],
    ]));
    assert.equal(typeof ra, "string", JSON.stringify(ra));
    assert.match(ra, /Đã bỏ 1 dòng có link ngoài nguồn/);
    assert.equal(g.droppedRows, 1);
    assert.equal(sent.length, 1);
  });

  it("mọi dòng đều ngoài nguồn ⇒ không gửi file, báo lỗi để model làm lại; không skill ghim ⇒ không lọc", async () => {
    const ra = await run(docs.createExcelFileTool(makeCtx(guard())), sheet([[{ kind: "text", value: "x" }, { kind: "text", value: "https://ban-hang.vn/b" }]]));
    assert.match(loiCuaTool(ra), /Mọi dòng đều có link ngoài nguồn/);
    assert.equal(sent.length, 0);
    const free = await run(docs.createExcelFileTool(makeCtx(null)), sheet([[{ kind: "text", value: "x" }, { kind: "text", value: "https://ban-hang.vn/b" }]]));
    assert.equal(typeof free, "string");
    assert.doesNotMatch(free, /Đã bỏ/);
    assert.equal(sent.length, 1);
  });
});

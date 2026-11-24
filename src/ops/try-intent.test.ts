import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadExecutorRegistry } from "../executors/executor-registry.js";
import { executorState } from "./registry-state.js";
import { tryIntent } from "./try-intent.js";

// [2026-10-24 12:19 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W3-2 — "Thử ý định": the same ranking as the chat turn, the road, the state, the close call.

const EX = loadExecutorRegistry().executors;

describe("PHASE-0.130 W3-2 — try intent", () => {
  it("a money sentence is a ledger entry and ranks book_record first as a ⚡ direct call", () => {
    const r = tryIntent("ghi khoản thu 2 triệu tiền hàng của chị Lan", EX);
    assert.equal(r.contract, "try-intent@1.2.0");
    assert.equal(r.ledger_entry, true);
    assert.equal(r.hits[0]?.tool, "book_record");
    assert.equal(r.hits[0]?.road, "direct");
  });

  it("an Excel request ranks the Excel tool; the research request matches the market-research recipe", () => {
    assert.equal(tryIntent("tạo file excel danh sách 3 khách hàng", EX).hits[0]?.tool, "create_excel_file");
    const r = tryIntent("nghiên cứu thị trường sữa và làm báo cáo word", EX);
    assert.ok(r.skills.some((s) => s.name === "market.research_report"), JSON.stringify(r.skills));
    assert.equal(r.ledger_entry, false);
  });

  it("states come from the stateOf function: a Gmail send on a number without Gmail is not_connected, road = approval", () => {
    const src = { disabled: new Set<string>(), connected: new Set<string>(), composioOn: true, modes: null };
    const r = tryIntent("gửi email cho anh Nam báo giá", EX, (id) => { const e = EX.find((x) => x.id === id); return e ? executorState(e, src) : undefined; });
    const mail = r.hits[0];
    assert.equal(mail?.executor, "gmail.send", JSON.stringify(r.hits));
    assert.deepEqual([mail!.state, mail!.road, mail!.fix], ["not_connected", "approval", "panel:connect"]);
  });

  it("a tool shared by many executors gets the executor the sentence talks about (Fanpage comments, not a calendar event)", () => {
    assert.equal(tryIntent("xem bình luận fanpage hôm nay", EX).hits[0]?.executor, "fb.comment.list");
    assert.equal(tryIntent("đọc thư gmail mới nhất", EX).hits[0]?.executor, "gmail.list");
  });

  // [2026-10-24 01:44 AM Johnny Chu - Chu Hoàng Anh] owner screenshots 01:3x — the three fixes of try-intent@1.1.0
  it("1.1: a single ledger row gets NO recipe (the folded 'chị' = 'chi' word match is gone); recipes need the exact trigger phrase", () => {
    const r = tryIntent("ghi khoản thu 2 triệu của chị Lan", EX);
    assert.equal(r.contract, "try-intent@1.2.0");
    assert.deepEqual([r.ledger_entry, r.skills], [true, []]);
    assert.ok(tryIntent("nghiên cứu thị trường sữa và làm báo cáo word", EX).skills.some((s) => s.name === "market.research_report"));
  });

  it("1.1: two jobs in one sentence ⇒ steps in the order they are said (research, then the Word file); Word/Markdown/text/HTML collapse into one row", () => {
    const r = tryIntent("tìm kiếm chủ đề dinh dưỡng cho người bệnh gan, tiểu đường rồi tạo file word", EX);
    assert.equal(r.kind, "multi");
    assert.deepEqual(r.steps.map((s) => s.group), ["research", "document"]);
    const word = r.hits.find((h) => h.tool === "create_word_document")!;
    assert.ok(word.siblings.includes("create_markdown_file") && word.siblings.includes("create_html_file"), JSON.stringify(word));
    assert.equal(r.hits.filter((h) => h.executor === "document.write.create").length, 1);
    assert.ok(r.hits.some((h) => h.tool === "web_search"));
  });

  // [2026-10-24 01:53 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W5 — owner 01:4x: recipes by structure, the number's own skills, dry-run DAG + score
  it("1.2: the owner's sentence finds a research → Word recipe; reminders at many times, a post with a picture, a trend watch find theirs", () => {
    const r = tryIntent("tìm kiếm chủ đề dinh dưỡng cho người bệnh gan, tiểu đường rồi tạo file word", EX);
    assert.equal(r.contract, "try-intent@1.2.0");
    assert.equal(r.recipes[0]?.name, "research.topic_report");
    assert.ok(r.recipes.some((x) => x.name === "market.research_report"));
    assert.equal(tryIntent("nhắc anh họp với khách 3 giờ chiều mai, nhắc trước 1 ngày và trước 15 phút", EX).recipes[0]?.name, "schedule.multi_reminder");
    assert.equal(tryIntent("viết bài giới thiệu cà phê mới, vẽ ảnh rồi đăng lên fanpage", EX).recipes[0]?.name, "publish.post_full");
    assert.ok(tryIntent("theo dõi xu hướng trà sữa trên tiktok", EX).recipes.some((x) => x.source === "builtin" && x.scenario === "trend"));
  });

  it("1.2: dry run — reminders are ⚡ tool calls (1 model call vs 13 when every step went to a worker); the post recipe = compose → publisher → owner approval", () => {
    const rem = tryIntent("nhắc anh họp với khách 3 giờ chiều mai, nhắc trước 1 ngày và trước 15 phút", EX).sim!;
    assert.deepEqual(rem.steps.map((s) => s.road), ["direct", "direct", "direct"]);
    assert.deepEqual([rem.score.model_calls, rem.score.model_calls_all_agent, rem.score.verdict], [1, 13, "ok"]);
    const post = tryIntent("viết bài giới thiệu cà phê mới, vẽ ảnh rồi đăng lên fanpage", EX).sim!;
    assert.deepEqual(post.steps.map((s) => s.road), ["compose", "agent", "approval"]);
    assert.ok(post.steps[2]!.gates.includes("G5"), "a post waits for the owner");
    assert.ok(post.steps.every((s) => s.trace.length >= 3));
  });

  it("1.2: a step this number cannot run is flagged in the dry run (Fanpage not connected ⇒ needs_connect)", () => {
    const src = { disabled: new Set<string>(), connected: new Set<string>(), composioOn: true, modes: null };
    const sim = tryIntent("viết bài giới thiệu cà phê mới, vẽ ảnh rồi đăng lên fanpage", EX, (id) => { const e = EX.find((x) => x.id === id); return e ? executorState(e, src) : undefined; }).sim!;
    assert.equal(sim.score.verdict, "needs_connect");
    assert.equal(sim.steps[2]!.state, "not_connected");
    assert.ok(sim.score.notes.some((n) => /bước 3/.test(n)));
  });

  it("1.2: the number's own skill ranks with the built-ins and wins a tie", () => {
    const own = [{ name: "bao-cao-dinh-duong", triggers: ["tìm kiếm chủ đề dinh dưỡng"], steps: [{ say: "Tìm web", tool: "web_search" }, { say: "Đọc trang", tool: "web_fetch" }, { say: "Viết Word", tool: "create_word_document" }] }];
    const r = tryIntent("tìm kiếm chủ đề dinh dưỡng cho người bệnh gan rồi tạo file word", EX, undefined, own);
    const t = r.recipes.find((x) => x.source === "tenant");
    assert.ok(t && t.match >= 90, JSON.stringify(r.recipes));
    assert.equal(r.recipes[0]?.source, "tenant");
    assert.equal(r.sim?.source, "tenant:bao-cao-dinh-duong");
  });

  it("1.2: the two jobs of one sentence are steps, never a close call to ask about (owner screenshot 02:0x)", () => {
    const r = tryIntent("Nghiên cứu thị trường và tạo báo cáo Word có nguồn", EX);
    assert.equal(r.kind, "multi");
    assert.equal(r.ambiguous, false);
  });

  it("empty text ⇒ nothing; no hit ⇒ not ambiguous", () => {
    const r = tryIntent("   ", EX);
    assert.deepEqual([r.hits.length, r.skills.length, r.ambiguous], [0, 0, false]);
  });
});

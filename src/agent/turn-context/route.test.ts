/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:14 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B9 — the routing ladder TC-10 (D132-6) as a pure decision: the 02:04 case (multi document + schedule with a
// document ref ⇒ direct, no planner), "tóm tắt" ⇒ read_document, "nhắc hạn" ⇒ schedule_task, "bản đó đâu" ⇒ send_document, status + jobs ⇒ the Job Ledger, real multi work ⇒ planner.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { intentFromTurnContext, statusNoteOf, turnRoute, type RouteContext } from "./route.js";
import type { TcAttachment, TcJob, TcReference } from "./types.js";

const att = (over: Partial<TcAttachment> = {}): TcAttachment => ({ journal_ref: "TL-7215", version_ref: "TL-7215@v2", root_ref: "TL-7215", mime: "application/pdf", filename: "hop-dong.pdf", source_message_ref: "msg_100", lookup_hint: "journal_get(ref=TL-7215)", ...over });
const ref = (over: Partial<TcReference> = {}): TcReference => ({ kind: "document", journal_ref: "TL-7215", version_ref: "TL-7215@v2", source_message_ref: "msg_100", retrieval: "journal_get then read_document", ...over });
const job = (over: Partial<TcJob> = {}): TcJob => ({ id: "job_1", journal_ref: "JB-31", status: "running", updated_at: "2026-10-23T01:00:00.000Z", title: "Theo dõi hạn", next_action: "s2:running", ...over });
const ctx = (over: Partial<RouteContext> = {}): RouteContext => ({ attachments: [att()], references: [ref()], jobs: [], jobsComplete: true, ...over });
const intent = (kind: string, groups: string[] = [], goals: string[] = []) => ({ kind, tasks: groups.map((g, i) => ({ goal: goals[i] ?? `việc ${i}`, group: g })), confidence: 0.8 });

describe("turnRoute (TC-10, S132-B6)", () => {
  // [2026-10-24 03:28 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B6 review — no time given ⇒ read the deadline first (schedule_task would make the router ASK for a time: the 01:57 case)
  it("02:04 case: multi = read the contract + schedule the reminder, with a document ref ⇒ direct, never the planner; no time given ⇒ read_document first", () => {
    const d = turnRoute(ctx(), intent("multi", ["document", "schedule"], ["đọc hợp đồng", "nhắc hạn thanh toán"]), "gửi hợp đồng, lưu lịch nhắc hạn thanh toán cho anh");
    assert.deepEqual([d.route, d.direct, d.prefer, d.docCode, d.why], ["direct:read_document", true, "read_document", "TL-7215", "multi_remind_reads_deadline_first"]);
    const gold = turnRoute(ctx(), intent("multi", ["document", "schedule"], ["lưu hợp đồng", "nhắc khi đến hạn"]), "Em lưu hợp đồng này, theo dõi hạn thanh toán, đến hạn nhắc anh. Sau này cần thì tìm lại đúng bản nhé");
    assert.deepEqual([gold.route, gold.direct, gold.prefer], ["direct:read_document", true, "read_document"]);
    const timed = turnRoute(ctx(), intent("multi", ["document", "schedule"], ["đọc hợp đồng", "nhắc"]), "đọc hợp đồng rồi 8h sáng 15/11 nhắc anh");
    assert.deepEqual([timed.route, timed.prefer], ["direct:schedule_task", "schedule_task"]);
  });

  it("single + document ⇒ read_document; reminder ⇒ schedule_task; 'bản đó đâu' ⇒ send_document", () => {
    assert.equal(turnRoute(ctx(), intent("do", ["document"]), "tóm tắt cho anh").route, "direct:read_document");
    assert.equal(turnRoute(ctx(), intent("do", ["schedule"]), "nhắc anh trước hạn thanh toán").route, "direct:read_document", "no time ⇒ read the deadline first");
    assert.equal(turnRoute(ctx(), intent("do", ["schedule"]), "30 phút nữa nhắc anh xem hợp đồng").route, "direct:schedule_task");
    assert.equal(turnRoute(ctx(), intent("do", ["schedule"]), "mai nhắc anh hạn thanh toán").route, "direct:schedule_task");
    assert.equal(turnRoute(ctx(), intent("do", ["document"]), "bản đó đâu em").route, "direct:send_document");
  });

  it("status + open jobs ⇒ the Job Ledger; status with an unreadable ledger ⇒ still the ledger route (it says 'chưa kiểm được')", () => {
    const d = turnRoute(ctx({ jobs: [job()] }), intent("status"), "việc hôm trước đến đâu rồi?");
    assert.deepEqual([d.route, d.direct, d.jobRefs], ["status:journal_get", true, ["JB-31"]]);
    assert.equal(turnRoute(ctx({ jobs: [], jobsComplete: false }), null, "việc hôm trước đến đâu rồi?").why, "status_ledger_unavailable");
    assert.equal(turnRoute(ctx({ jobs: [] }), intent("status"), "xong chưa").route, "default", "no open job and a complete ledger ⇒ the usual road");
  });

  it("real multi-step work stays with the planner; making a document is never 'direct'", () => {
    assert.equal(turnRoute(ctx(), intent("multi", ["research", "document"]), "nghiên cứu 5 nguồn rồi viết báo cáo").route, "planner");
    assert.equal(turnRoute(ctx(), intent("multi", ["document", "schedule"], ["soạn báo cáo", "nhắc"]), "soạn báo cáo từ hợp đồng rồi nhắc anh").route, "planner");
    assert.equal(turnRoute(ctx({ attachments: [], references: [] }), intent("multi", ["document", "schedule"]), "đọc hợp đồng và nhắc hạn").route, "planner", "no document ref ⇒ not enough to go direct");
  });

  it("no intent layer: the obvious document sentence still goes direct; chat stays chat; an ambiguous attachment is not used", () => {
    assert.equal(turnRoute(ctx(), null, "hợp đồng này nói gì").route, "direct:read_document");
    assert.equal(turnRoute(ctx(), intent("chat"), "cảm ơn em").route, "chat");
    assert.equal(turnRoute(ctx({ attachments: [att({ ambiguous: true })], references: [] }), null, "tóm tắt cho anh").route, "default");
  });
});

describe("intentFromTurnContext (S132-B5 a)", () => {
  it("'làm tiếp' / 'việc hôm trước' with open jobs ⇒ status by code; without jobs ⇒ null (the intent layer runs)", () => {
    assert.equal(intentFromTurnContext("làm tiếp đi em", ctx({ jobs: [job()] }))?.kind, "status");
    assert.equal(intentFromTurnContext("làm tiếp đi em", ctx({ jobs: [] })), null);
  });
  it("'bản mới nhất' / 'gửi lại bản' with a document ⇒ one document task; + reminder ⇒ multi document → schedule", () => {
    const a = intentFromTurnContext("gửi anh bản mới nhất", ctx());
    assert.deepEqual([a?.kind, a?.tasks.map((t) => t.group)], ["do", ["document"]]);
    const b = intentFromTurnContext("tóm tắt hợp đồng này rồi nhắc anh hạn thanh toán", ctx());
    assert.deepEqual([b?.kind, b?.tasks.map((t) => t.group), b?.tasks[1]?.after], ["multi", ["document", "schedule"], 0]);
    assert.equal(intentFromTurnContext("tạo bản mới cho anh", ctx()), null, "making a document is not a lookup");
  });
});

describe("statusNoteOf", () => {
  it("names codes + states, never guesses; an unreadable ledger says so", () => {
    assert.match(statusNoteOf(ctx({ jobs: [job()] })), /JB-31 — running \(s2:running\)/);
    assert.match(statusNoteOf(ctx({ jobsComplete: false })), /CHƯA KIỂM ĐƯỢC/);
    assert.match(statusNoteOf(ctx({ jobs: [] })), /không có việc nào đang mở/);
  });
});

// [2026-10-27 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B2 — several files asked ⇒ no single doc code, no direct send/read; one file keeps the old road
import { asksManyDocs } from "./route.js";
describe("S145-B2 many files ⇒ no focus doc code", () => {
  it("plural / tất cả / các / những / cả N / hết ⇒ many; one file / 'hết hạn' ⇒ not many", () => {
    for (const t of ["tìm cho anh tất cả ảnh có cái cây", "gửi các file hợp đồng tháng 8", "gửi cả 7 ảnh", "những tệp hôm qua đâu em", "gửi hết ảnh có cây", "gửi 3 file báo giá", "gửi file báo giá hết cho anh", "toàn bộ tài liệu dự án"]) assert.equal(asksManyDocs(t), true, t);
    for (const t of ["gửi lại hợp đồng thuê nhà", "bản đó đâu em", "gửi 1 file excel", "file này hết hạn chưa", "tóm tắt cho anh", "cảm ơn các bạn"]) assert.equal(asksManyDocs(t), false, t);
  });
  it("turnRoute / intentFromTurnContext leave the choice to the model when several files are asked", () => {
    const d = turnRoute(ctx(), intent("do", ["document"]), "gửi lại tất cả file hợp đồng cho anh");
    assert.deepEqual([d.route, d.direct, d.prefer, d.docCode], ["default", false, null, null]);
    assert.equal(turnRoute(ctx(), null, "gửi lại các bản đó").route, "default");
    assert.equal(intentFromTurnContext("gửi lại các file đó", ctx()), null);
    assert.equal(turnRoute(ctx(), intent("do", ["document"]), "bản đó đâu em").route, "direct:send_document", "one file keeps the direct road");
  });
});

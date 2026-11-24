import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { earlyDraftMessage, fileMadeIn, requestedFileAction, requestedFilePrompt, smallWinOf, smallWinOn, smallWinRule, stripFileDenial } from "./small-win.js";

// [2026-10-24 09:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-7 — R-SMALL-WIN-FIRST SW-1…SW-4 (pure).

const research = { id: "tim", n: 1 };
const draft = { id: "nhap", n: 2, product: { kind: "text" as const, versioned: false } };
const file = { id: "excel", n: 3, product: { kind: "file" as const, versioned: true } };
const SUMMARY = "Khung kế hoạch: 1. Đối tượng học sinh cấp 3; 2. Kênh Zoom + TikTok; 3. Giá 599k/10 buổi, giáo viên 60k/h; giả định: 20 đối thủ trên Facebook.";

describe("PHASE-0.130 W6-7 — R-SMALL-WIN-FIRST", () => {
  afterEach(() => {
    delete process.env.SMALL_WIN;
  });

  it("SW-1 smallWinOf: a file job of ≥ 2 steps needs a writing step before the file step (v1.1, owner 10:1x)", () => {
    assert.deepEqual(smallWinOf([research, draft, file]), { verdict: "ok", draft: "nhap" });
    assert.deepEqual(smallWinOf([research, { id: "x", n: 2 }, file]), { verdict: "missing", draft: null });
    assert.deepEqual(smallWinOf([research, { ...file, n: 2 }, { ...draft, n: 3 }]), { verdict: "missing", draft: null }, "a draft AFTER the file is no small win");
    assert.deepEqual(smallWinOf([research, { ...file, n: 2 }]), { verdict: "missing", draft: null }, "research ⇒ Excel (the Bosch job) now needs the answer first");
    assert.deepEqual(smallWinOf([{ ...file, n: 1 }]), { verdict: "n/a", draft: null }, "one step");
    assert.deepEqual(smallWinOf([research, draft, { id: "post", n: 3 }]), { verdict: "n/a", draft: null }, "no file");
  });

  it("SW-2 earlyDraftMessage: only the draft step, with enough text; SMALL_WIN=off ⇒ nothing", () => {
    const m = earlyDraftMessage([research, draft, file], "nhap", SUMMARY);
    assert.match(m ?? "", /^📝 Bản nháp để Boss xem trước/);
    assert.match(m ?? "", /Boss không cần trả lời/); // D128-16: information, never a mid-run question
    assert.ok(m?.includes("599k/10 buổi"));
    assert.equal(earlyDraftMessage([research, draft, file], "tim", SUMMARY), null);
    assert.equal(earlyDraftMessage([research, draft, file], "nhap", "ngắn"), null);
    process.env.SMALL_WIN = "off";
    assert.equal(smallWinOn(), false);
    assert.equal(earlyDraftMessage([research, draft, file], "nhap", SUMMARY), null);
  });

  it("SW-5 requestedFileAction: the chat turn named Excel and made no file ⇒ force create_excel_file; any file made / tool missing / no format ⇒ no force", () => {
    const none: { toolCalls: { toolName: string }[] }[] = [{ toolCalls: [{ toolName: "web_search" }] }, { toolCalls: [{ toolName: "web_search" }] }];
    const all = () => true;
    assert.deepEqual(requestedFileAction("Excel", none, all), { action: "force", toolKey: "create_excel_file" }, "case 10:11: every step went to web_search");
    assert.deepEqual(requestedFileAction("Word", none, all), { action: "force", toolKey: "create_word_document" });
    assert.deepEqual(requestedFileAction("Excel", [...none, { toolCalls: [{ toolName: "create_csv_file" }] }], all).action, "made");
    assert.deepEqual(requestedFileAction("Excel", none, () => false).action, "unavailable");
    assert.deepEqual(requestedFileAction(null, none, all).action, "none");
    assert.deepEqual(requestedFileAction("PDF", none, all).action, "none", "no PDF tool");
    assert.match(requestedFilePrompt("Excel", "create_excel_file"), /^Boss đã yêu cầu kết quả là một file Excel/);
    process.env.SMALL_WIN = "off";
    assert.equal(requestedFileAction("Excel", none, all).action, "none");
  });

  it("the planner rule line is there when on, empty when off (the way back to the q46 prompt)", () => {
    assert.match(smallWinRule(), /^SMALL WIN: /);
    process.env.SMALL_WIN = "off";
    assert.equal(smallWinRule(), "");
  });
});

// [2026-10-24 09:31 PM Johnny Chu - Chu Hoàng Anh] W6-23 inverse guard (case 14114/14115, group "ZEUS TEAM")
describe("W6-23 — a turn whose file is sent never denies the file", () => {
  it("removes the denying sentences, keeps the answer, says where the file is", () => {
    const raw = "## Kế hoạch thử nghiệm\n- Tuần 1: chạy 3 mẫu quảng cáo.\nTrong nhóm này em không có công cụ tạo và gửi file Excel, anh copy giúp em. Ngân sách **5 triệu**.\nĐây chưa phải file Excel.";
    const r = stripFileDenial(raw, true, "xlsx");
    assert.equal(r.removed, 2);
    assert.match(r.text, /Tuần 1: chạy 3 mẫu/);
    assert.match(r.text, /Ngân sách \*\*5 triệu\*\*/);
    assert.doesNotMatch(r.text, /không có công cụ|chưa phải file/);
    assert.match(r.text, /📎 File XLSX em gửi ngay sau tin này\.$/);
  });
  it("other wordings: hết lượt gọi công cụ … file, chưa gửi được file", () => {
    assert.equal(stripFileDenial("Em chưa thể gửi file Excel trong lượt này vì đã hết lượt gọi công cụ trước khi tạo tệp. Nội dung đây.", true).removed, 1);
    assert.equal(stripFileDenial("Xin lỗi, em chưa gửi được file. Nội dung đây.", true).removed, 1);
  });
  it("no file coming / no denial ⇒ untouched; a closing line that already says it is not added twice", () => {
    const deny = "Đây chưa phải file Excel.";
    assert.deepEqual(stripFileDenial(deny, false), { text: deny, removed: 0 });
    assert.deepEqual(stripFileDenial("Kế hoạch đây ạ.", true), { text: "Kế hoạch đây ạ.", removed: 0 });
    const r = stripFileDenial("Nội dung.\nĐây chưa phải file Excel.\nFile em gửi ngay sau tin này.", true, "xlsx");
    assert.equal((r.text.match(/gửi ngay sau tin này/g) ?? []).length, 1);
  });
  it("fileMadeIn: a refused file call is not a file", () => {
    assert.equal(fileMadeIn([{ toolCalls: [{ toolName: "create_excel_file" }], toolResults: [{ toolName: "create_excel_file", output: "Đã tạo file" }] }]), true);
    assert.equal(fileMadeIn([{ toolCalls: [{ toolName: "create_excel_file" }], toolResults: [{ toolName: "create_excel_file", output: { ok: false, loi: "quá dài" } }] }]), false);
    assert.equal(fileMadeIn([{ toolCalls: [{ toolName: "web_search" }], toolResults: [{ toolName: "web_search", output: "x" }] }]), false);
  });
});


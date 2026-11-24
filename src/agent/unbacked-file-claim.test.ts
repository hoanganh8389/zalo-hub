import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DELIVERED_NOTE } from "./tools/deliver-generated-file.js";
import { claimsFile, guardUnbackedFileClaim, UNBACKED_FILE_NOTICE } from "./unbacked-file-claim.js";

// [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §12 D — câu thật tranghana.vn 18/10 16:02–16:05
describe("guardUnbackedFileClaim", () => {
  it("F1 the real fabricated lines are claims (markdown stripped)", () => {
    for (const t of [
      "[Em đã gọi công cụ chỉnh sửa file — chờ kết quả trong giây lát...]",
      "🔹 **File đã gửi**: [hop-dong-thanh-toan-tour-phuong-nam_30percent.docx]",
      "Dạ vâng, em đã soạn xong bản chỉnh sửa hợp đồng theo yêu cầu",
      "- Đang soạn lại file, sẽ gửi anh **bản nháp trước** trong 5 phút.",
      "Em đã tạo file Word cho anh rồi ạ",
      // ca 16:24
      "Dạ, em đã sửa lại hợp đồng theo yêu cầu của anh. Phiên bản mới như sau:",
      "[Em đang chuẩn bị file Word - trong lúc chờ hệ thống xử lý, anh có thể copy nội dung trên để dùng tạm] 🚀",
    ]) assert.equal(claimsFile(t), true, t);
  });
  it("F2 honest or unrelated sentences are not claims", () => {
    for (const t of ["Anh muốn em soạn lại điều khoản nào ạ?", "Em đã lưu vào sổ Ghi chú ngày 18/10/2026", "File này là hợp đồng dịch vụ du lịch", "Em sẽ soạn khi anh gửi mẫu"]) {
      assert.equal(claimsFile(t), false, t);
    }
  });
  it("F3 a claim with no file delivered in the turn is replaced; with a real delivery it is kept", () => {
    const claim = "Em đã soạn xong bản hợp đồng và gửi file ở trên ạ.";
    assert.deepEqual(guardUnbackedFileClaim(claim, []), { text: UNBACKED_FILE_NOTICE, replaced: true, claim });
    const steps = [{ toolResults: [{ toolName: "create_document", output: `${DELIVERED_NOTE} (tên file: a.docx, 12 KB)` }] }];
    assert.deepEqual(guardUnbackedFileClaim(claim, steps), { text: claim, replaced: false });
    const sent = [{ toolResults: [{ toolName: "send_document", output: { type: "text", value: "Đã gửi file TL-12" } }] }];
    assert.equal(guardUnbackedFileClaim(claim, sent).replaced, false);
    const failed = [{ toolResults: [{ toolName: "send_document", output: { ok: false, loi: "không thấy" } }] }];
    assert.equal(guardUnbackedFileClaim(claim, failed).replaced, true);
  });
});

// [2026-10-18 07:20 PM Johnny Chu - Chu Hoàng Anh] ca thật 19:08 — mã sổ bịa "DG-1026"
describe("stripFakeLedgerCodes", () => {
  it("F4 a made-up ledger code line is removed; a real TL- code and the rest of the reply stay", async () => {
    const { stripFakeLedgerCodes } = await import("./unbacked-file-claim.js");
    const r = stripFakeLedgerCodes("Dạ, em hiểu là logo Zalo Brain.\n\n[Em đã lưu đặc tả thiết kế vào sổ \"Mẫu đồ hoạ\" - mã DG-1026]");
    assert.equal(r.removed, 1);
    assert.equal(r.text, "Dạ, em hiểu là logo Zalo Brain.");
    assert.equal(stripFakeLedgerCodes("Em đã lưu vào sổ Ghi chú ngày 18/10 - mã TL-7213").removed, 0);
    // [2026-10-20 11:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 — the ref codes of journal-kinds@1.3 are real (a cash row, a job header, a skill row)
    for (const code of ["TC-12", "CN-3", "JB-31", "KN-9", "NB-4", "SO-2", "EV-5"]) assert.equal(stripFakeLedgerCodes(`Em đã ghi vào sổ thu chi - mã ${code}`).removed, 0, code);
    assert.equal(stripFakeLedgerCodes("Em đã ghi vào sổ thu chi - mã XQ-12").removed, 1, "an invented prefix is still dropped");
  });
});

describe("ca 19:47 — đang tạo ảnh", () => {
  it("F5 'đang tạo ảnh tờ rơi' / 'Đang render ảnh' with no image delivered is a claim", async () => {
    const { claimsFile } = await import("./unbacked-file-claim.js");
    assert.equal(claimsFile("Dạ, em đang tạo ảnh tờ rơi theo yêu cầu của anh"), true);
    assert.equal(claimsFile("🎨 Đang render ảnh chất lượng cao (3 phút)..."), true);
    assert.equal(claimsFile("Anh muốn em vẽ ảnh gì ạ?"), false);
  });
});

// [2026-11-14 09:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2 — ca thật 21:43 "hôm nay anh lưu gì": a listing that REPORTS ledger rows the turn's tool returned is not a claim
describe("guardUnbackedFileClaim — reporting the ledger is not a claim (S149-B2)", () => {
  const found = [{ toolResults: [{ toolName: "journal_find", output: "Kết quả (nguồn: website):\n- TL-7303 · du-thao-hop-dong.docx · 2026-11-14\n- TL-7302 · I095-565-16698-02-114.pdf" }] }];
  it("a listing whose past-tense lines name codes the turn returned ⇒ kept", () => {
    const t = "Hôm nay (14/11) anh có 2 tài liệu:\nTL-7303 · bản dự thảo hợp đồng em đã soạn lúc 19:59\nTL-7302 · bản vẽ Vogt, file đã gửi lại cho anh lúc 19:06";
    const r = guardUnbackedFileClaim(t, found);
    assert.equal(r.replaced, false);
    assert.equal(r.text, t);
  });
  it("a bare claim (no code, or a code the turn did NOT return) ⇒ still replaced", () => {
    assert.equal(guardUnbackedFileClaim("Em đã gửi file hợp đồng cho anh rồi ạ.", found).replaced, true);
    assert.equal(guardUnbackedFileClaim("Em đã soạn xong bản hợp đồng TL-9999 cho anh.", found).replaced, true);
    assert.equal(guardUnbackedFileClaim("TL-7303 · em đã soạn xong bản dự thảo", undefined).replaced, true, "no tool ran ⇒ nothing backs it");
  });
});

// [2026-11-17 11:02 AM Johnny Chu - Chu Hoàng Anh] ca thật nhóm ZEUS 16/11 23:53 / 23:55 — "liệt kê / giới thiệu các tính năng" bị thay bằng lời đính chính
describe("guardUnbackedFileClaim — a feature listing is not a claim", () => {
  it("F-CAP1 the listing reply passes through untouched", () => {
    const reply = [
      "Dạ, em là Biz AI — trợ lý của Boss. Các tính năng em có thể làm:",
      "1. Soạn hợp đồng, báo giá → em sẽ tạo file Word và gửi ngay trong chat",
      "2. Thiết kế: Boss gửi ý tưởng, em sẽ tạo ảnh tờ rơi, poster, banner",
      "3. Đang theo dõi nhóm: em đang soạn biên bản mỗi ngày",
      "4. Lưu tài liệu nhóm vào Kho tri thức, tra lại khi cần",
      "Boss cần gì cứ tag em nhé!",
    ].join("\n");
    const r = guardUnbackedFileClaim(reply, []);
    assert.equal(r.replaced, false);
    assert.equal(r.text, reply);
  });

  it("F-CAP2 conditional / example sentences are capability, not claims", () => {
    for (const t of [
      "Nếu Boss cần, em sẽ tạo ảnh banner theo mẫu.",
      "Ví dụ: em sẽ xuất file ảnh PNG cho Boss.",
      "Khi anh gửi nội dung, em sẽ tạo ảnh minh hoạ.",
      "Em có thể đang tạo file hoặc gửi bản nháp tuỳ yêu cầu.",
    ]) assert.equal(guardUnbackedFileClaim(t, []).replaced, false, t);
  });

  it("F-CAP3 real fabrications still trip: past tense, or a plain promise with no condition", () => {
    for (const t of [
      "Dạ em đang tạo ảnh tờ rơi, Boss chờ em chút nhé.",
      "Em đã gửi file hợp đồng cho anh rồi ạ.",
      "Nếu anh cần thêm, em đã gửi file Word ở trên rồi ạ.",
      "Tính năng của em:\n- tạo file\n- gửi file\n- em đã tạo xong file báo giá cho Boss",
    ]) assert.equal(guardUnbackedFileClaim(t, []).replaced, true, t);
  });
});

describe("guardUnbackedFileClaim — the log names the sentence", () => {
  it("returns the claim sentence that tripped it", () => {
    const r = guardUnbackedFileClaim("Dạ anh. Em đã gửi file hợp đồng cho anh rồi ạ.", []);
    assert.equal(r.replaced, true);
    assert.equal((r as { claim?: string }).claim, "Em đã gửi file hợp đồng cho anh rồi ạ.");
  });
});

describe("guardUnbackedFileClaim — asked about features (ca ZEUS 11:20)", () => {
  it("a features question lets present / future sentences through, past-tense claims still trip", async () => {
    const { asksCapabilities } = await import("./unbacked-file-claim.js");
    for (const q of ["@Biz AI giới thiệu các tính năng của em", "không cần đính chính, em có tính năng gì thì kể ra thôi", "em làm được gì", "giới thiệu lại các tính năng của em xem"]) assert.equal(asksCapabilities(q), true, q);
    assert.equal(asksCapabilities("gửi file hợp đồng cho anh"), false);
    const reply = "Dạ em đang tạo file Word, PDF và vẽ ảnh banner cho Boss mỗi ngày. Em sẽ tạo ảnh tờ rơi theo mẫu.";
    assert.equal(guardUnbackedFileClaim(reply, [], { userText: "kể tính năng của em" }).replaced, false);
    assert.equal(guardUnbackedFileClaim(reply, []).replaced, true, "same words without the question still trip");
    assert.equal(guardUnbackedFileClaim("Tính năng: soạn hợp đồng. Em đã gửi file hợp đồng cho anh rồi.", [], { userText: "tính năng" }).replaced, true);
  });
});

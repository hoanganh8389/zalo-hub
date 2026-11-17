import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { editImageText, isCreateImageRequest, runImageFlow, type ImageFlowDeps } from "./image-flow.js";

// [2026-10-18 07:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — ca thật 18/10 19:34 (thiệp 20/10 từ ảnh) và 19:38 (tờ rơi với logo zalo brain)
const DELIVERED = "Đã tạo và GỬI file cho người dùng rồi. KHÔNG gọi send_file để gửi lại file này. (220 KB)";

function setup(o: { batchHasImage?: boolean; recent?: boolean; llm?: ImageFlowDeps["llm"]; out?: unknown } = {}) {
  const calls: { mode: string; prompt: string }[] = [];
  const deps: ImageFlowDeps = {
    draw: async (input) => (calls.push(input), o.out ?? DELIVERED),
    ...(o.llm ? { llm: o.llm } : {}),
    batchHasImage: !!o.batchHasImage,
    hasRecentImage: async () => !!o.recent,
    refDescription: async () => "Logo Zalo Brain: bộ não xanh tím trong bong bóng chat, chữ zalo brain",
  };
  return { deps, calls };
}

describe("image-flow", () => {
  it("I1 the real requests are image requests; contracts / landing pages / plain questions are not", () => {
    for (const t of ["TẠO ẢNH BỨC ẢNH CHÚC 20/10 CHO CÔ KIM THUỶ MASTER AI", "tạo tờ rơi giới thiệu với logo zalo brain, nội dung: …", "vẽ giúp em một poster khai trương", "thiết kế banner sale 11/11"]) assert.equal(isCreateImageRequest(t), true, t);
    for (const t of ["soạn hợp đồng cho công ty ABC", "tạo landing page bán hàng", "ảnh này đẹp không", "tạo file word báo giá"]) assert.equal(isCreateImageRequest(t), false, t);
    assert.equal(editImageText("sửa ảnh: đổi nền sang màu trắng"), "đổi nền sang màu trắng");
  });

  it("I2 photo in the message ⇒ draws FROM it (sua_anh_da_gui) with an LLM-written prompt that keeps the Vietnamese text; delivered ⇒ short honest reply", async () => {
    let user = "";
    const s = setup({ batchHasImage: true, llm: async (_sys, u) => ((user = u), 'Elegant 20/10 greeting card, keep the woman from the reference photo, gold and white theme, text "Chúc mừng 20/10 cô Kim Thuỷ"') });
    const r = await runImageFlow("TẠO ẢNH BỨC ẢNH CHÚC 20/10 CHO CÔ KIM THUỶ MASTER AI", s.deps);
    assert.equal(s.calls[0]!.mode, "sua_anh_da_gui");
    assert.match(s.calls[0]!.prompt, /Chúc mừng 20\/10/);
    assert.match(user, /ẢNH THAM CHIẾU/);
    assert.match(r!.reply, /Em gửi ảnh ở trên/);
  });

  it("I3 'với logo …' and a logo sent earlier ⇒ draws from the latest image; no image in the chat ⇒ draws new; no LLM ⇒ the owner's words are the prompt", async () => {
    const a = setup({ recent: true });
    await runImageFlow("tạo tờ rơi giới thiệu với logo zalo brain, nội dung: Agent làm quản gia", a.deps);
    assert.equal(a.calls[0]!.mode, "sua_anh_da_gui");
    assert.match(a.calls[0]!.prompt, /Agent làm quản gia/);
    const b = setup({ recent: false });
    await runImageFlow("vẽ giúp em một poster khai trương quán cà phê", b.deps);
    assert.equal(b.calls[0]!.mode, "ve_moi");
  });

  it("I4 the tool refuses (not configured / rate limit) ⇒ said plainly, never 'đã tạo'; not an image request ⇒ untouched", async () => {
    const s = setup({ out: { ok: false, loi: "Tool vẽ ảnh chưa cấu hình (thiếu base URL, model hoặc API key)." } });
    const r = await runImageFlow("vẽ poster sale", s.deps);
    assert.match(r!.reply, /^Em chưa vẽ được ảnh ạ: Tool vẽ ảnh chưa cấu hình/);
    assert.equal(await runImageFlow("hôm nay trời đẹp", s.deps), undefined);
  });
});

// [2026-10-18 07:48 PM Johnny Chu - Chu Hoàng Anh] ca thật 19:47: "tạo ảnh đi" sau một tin dặn tờ rơi với logo
describe("image-flow — câu ngắn", () => {
  it("I5 'tạo ảnh đi' takes the brief from the last detailed ask and draws FROM the logo it mentions", async () => {
    const s = setup({ recent: true });
    s.deps.recentAsks = async () => ["tạo tờ rơi giới thiệu với logo zalo brain, nội dung: Agent làm quản gia người thực việc thực cho mình."];
    const r = await runImageFlow("tạo ảnh đi", s.deps);
    assert.match(r!.reply, /Em gửi ảnh ở trên/);
    assert.equal(s.calls[0]!.mode, "sua_anh_da_gui");
    assert.match(s.calls[0]!.prompt, /quản gia người thực việc thực/);
  });
});

// [2026-10-18 07:59 PM Johnny Chu - Chu Hoàng Anh] ca thật 19:58 — câu thành công thật của create_image
describe("image-flow — câu thành công của tool vẽ", () => {
  it("I6 'Đã vẽ và GỬI ảnh …' is success, not an error", async () => {
    const s = setup({ out: "Đã vẽ và GỬI ảnh cho người dùng rồi. KHÔNG gọi send_file để gửi lại ảnh này. (1815 KB) Link ảnh công khai: https://x.test/go" });
    const r = await runImageFlow("tạo tờ rơi giới thiệu Zalo Brain", s.deps);
    assert.match(r!.reply, /^Em gửi ảnh ở trên/);
    assert.doesNotMatch(r!.reply, /chưa vẽ được/);
  });
});

// [2026-11-17 08:53 PM Johnny Chu - Chu Hoàng Anh] ca nhóm ZEUS 20:51 — "tạo ảnh tóm tắt các tính năng e có nhé" drew 9 empty cards: the prompt writer never saw the features
describe("image flow — a summary picture draws the chat's content", () => {
  const features = "@Chu Em có thể hỗ trợ:\n\n• Tra cứu thông tin mới trên web.\n• Tóm tắt nội dung nhóm.\n• Soạn và gửi file Word, Excel.\n• Đặt lịch nhắc.";
  it("picks the newest list answer, skipping the cell's fixed lines", async () => {
    const { contentToDraw } = await import("./image-flow.js");
    const got = contentToDraw([features, "@Chu Em xin đính chính: ở lượt này em CHƯA tạo…", "@Lê Đình Truyền Em chưa vẽ ảnh được ở số này ạ: công cụ vẽ ảnh chưa được bật", "Đang vẽ ảnh, đợi 1-3 phút nhé…"]);
    assert.ok(got.startsWith("Em có thể hỗ trợ:"), "mention dropped, content kept");
    assert.ok(got.includes("Đặt lịch nhắc"));
    assert.equal(contentToDraw(["ok", "Dạ"]), "");
  });
  it("hands that content to the prompt writer only when the request names it", async () => {
    const { runImageFlow } = await import("./image-flow.js");
    const seen: string[] = [];
    const deps = {
      draw: async () => "Đã vẽ và GỬI ảnh",
      llm: (async (_s: string, user: string) => { seen.push(user); return "A clean infographic poster listing four features in Vietnamese cards"; }) as never,
      batchHasImage: false,
      hasRecentImage: async () => false,
      refDescription: async () => "",
      recentAnswers: async () => [features],
    };
    await runImageFlow("@Biz AI tạo ảnh tóm tắt các tính năng e có nhé", deps);
    assert.ok(seen[0]!.includes("NỘI DUNG CẦN THỂ HIỆN") && seen[0]!.includes("Đặt lịch nhắc"));
    await runImageFlow("tạo ảnh chúc mừng 20/11 cho cô giáo, nền hoa", deps);
    assert.ok(!seen[1]!.includes("NỘI DUNG CẦN THỂ HIỆN"), "a request about something else gets no chat content");
  });
});

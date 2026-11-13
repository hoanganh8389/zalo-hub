// [2026-10-14 11:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B9/B4 — create_photo_video dùng chung capability create_video của gói (gói thử đóng, snapshot 1.0 đóng) + lời nói thật của việc
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decideCapability, TENANT_UNAVAILABLE_TOOLS } from "../brain-core/entitlement/capability.js";
import { capabilityOfTool } from "../brain-core/providers/capability-keys.js";
import type { TenantSnapshot } from "../brain-core/entitlement/schema.js";
import { acceptedText, failureKindOf, failureText, fileCaption, linkText, sizeLabel, tooBigNoLinkText } from "./photo-video-text.js";

const NOW = new Date("2026-10-14T12:00:00.000Z");
const snap = (caps: Record<string, unknown> | undefined): TenantSnapshot =>
  ({ expires_at: "2026-10-15T00:00:00.000Z", updated_at: "2026-10-14T00:00:00.000Z", budget: { state: "ok", remaining_usd: 10 }, ...(caps ? { capabilities: caps } : {}) }) as unknown as TenantSnapshot;

describe("capability của create_photo_video (S110-B9)", () => {
  it("map về capability create_video (không thêm khoá mới ⇒ snapshot không đổi)", () => {
    assert.equal(capabilityOfTool("create_photo_video"), "create_video");
    assert.equal(capabilityOfTool("create_video"), "create_video");
  });

  it("gói không có create_video (free/pro) ⇒ bị từ chối; gói cho phép ⇒ qua và mang hạn mức", () => {
    const denied = decideCapability(snap({ create_video: { allowed: false, reason: "plan_excludes_tool" } }), "create_photo_video", NOW);
    assert.equal(denied.ok, false);
    const ok = decideCapability(snap({ create_video: { allowed: true, per_day: 5, unit: "video" } }), "create_photo_video", NOW);
    assert.equal(ok.ok, true);
    assert.equal((ok as { cap: { per_day?: number } | null }).cap?.per_day, 5);
  });

  it("snapshot 1.0 (chưa có capabilities) ⇒ vẫn đóng như create_video (cell không tự nới quyền cho Hub cũ); thiếu snapshot ⇒ đóng", () => {
    assert.ok(TENANT_UNAVAILABLE_TOOLS.includes("create_photo_video"));
    assert.equal(decideCapability(snap(undefined), "create_photo_video", NOW).ok, false);
    assert.equal(decideCapability(null, "create_photo_video", NOW).ok, false);
  });
});

describe("lời nói của việc video từ ảnh (S110-B4/B7)", () => {
  it("acceptedText: đã nhận gì, ba bước, lưu ý ảnh bị bỏ, rút gọn, hàng chờ", () => {
    const t = acceptedText({ imageCount: 5, scriptCount: 5, note: "4/5 ảnh được dùng — 1 ảnh quá nhỏ", truncated: true, queuedAhead: 1 });
    assert.match(t, /Em nhận 5 ảnh rồi ạ/);
    assert.match(t, /14–20 phút/); // 5 ảnh × 2,7–4 phút (đo 2026-10-14: 3 ảnh 1920x2560 ≈ 8–12 phút, không phải 2–4)
    assert.match(t, /mỗi ảnh một lời thoại riêng/);
    assert.match(t, /① gom 5 ảnh ✓ ② kịch bản 5 câu ✓ ③ dựng video/);
    assert.match(t, /Lưu ý: 4\/5 ảnh được dùng/);
    assert.match(t, /rút gọn phần cuối/);
    assert.match(t, /Đang có 1 video dựng trước/);
    const plain = acceptedText({ imageCount: 3, scriptCount: 3, note: "", truncated: false, queuedAhead: 0 });
    assert.doesNotMatch(plain, /Lưu ý|rút gọn|dựng trước/);
  });

  it("fileCaption/linkText/tooBigNoLinkText: nói thật cỡ + số cảnh, không hứa khi không có link", () => {
    const job = { subject: "Bộ áo dài", mpFiles: ["a", "b", "c"], outputBytes: 5_300_000, params: { skippedNote: "2/3 ảnh được dùng — 1 ảnh quá nhỏ" } } as never;
    assert.equal(sizeLabel(5_300_000), "5 MB");
    assert.match(fileCaption(job, true), /«Bộ áo dài» — 3 cảnh, 5 MB\..*2\/3 ảnh được dùng.*Đã lưu vào thư viện trên web/);
    assert.doesNotMatch(fileCaption(job, false), /thư viện trên web/);
    assert.match(linkText(job, "https://s.vn/x/go"), /hơi lớn để gửi thẳng qua Zalo[\s\S]*Xem\/tải tại: https:\/\/s\.vn\/x\/go[\s\S]*đang lưu/);
    assert.match(tooBigNoLinkText(job), /quá lớn để gửi qua Zalo và em chưa có chỗ lưu/);
    assert.doesNotMatch(tooBigNoLinkText(job), /https?:\/\//);
  });

  it("failureKindOf phân loại, failureText luôn nói chưa trừ lượt và không lộ mã kỹ thuật", () => {
    assert.equal(failureKindOf("upload", "not_enough_images"), "no_images");
    assert.equal(failureKindOf("materials", "render_failed"), "materials");
    assert.equal(failureKindOf("render", "materials"), "materials");
    assert.equal(failureKindOf("upload", "unauthorized"), "config");
    assert.equal(failureKindOf("x", "config"), "config");
    assert.equal(failureKindOf("timeout", "timeout"), "timeout");
    assert.equal(failureKindOf("render", "task_lost"), "lost");
    assert.equal(failureKindOf("render", "too_large"), "too_large");
    for (const c of ["unreachable", "queue_full", "server"]) assert.equal(failureKindOf("x", c), "busy");
    assert.equal(failureKindOf("x", "gì-đó"), "unknown");
    for (const k of ["no_images", "materials", "busy", "timeout", "lost", "too_large", "config", "unknown"] as const) {
      assert.match(failureText(k), /chưa trừ lượt/, k);
      assert.doesNotMatch(failureText(k), /HTTP|ECONN|stack|moneyprinter|127\.0\.0\.1|api[_-]?key/i, k);
    }
  });
});

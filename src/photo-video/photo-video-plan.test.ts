import assert from "node:assert/strict";
import { test } from "node:test";
import {
  GATHER_WINDOW_MS,
  MAX_IMAGES,
  aspectOf,
  buildMoneyPrinterBody,
  clipDurationFor,
  estimateReadSeconds,
  lineDurationS,
  lineReadSeconds,
  planLines,
  withTail,
  maxScriptChars,
  normalizeScript,
  selectPhotos,
  skippedSummary,
  subjectOf,
  type PhotoCandidate,
} from "./photo-video-plan.js";

const NOW = 1_800_000_000_000;
const img = (name: string, agoMs: number, w: number | null = 1000, h: number | null = 1500): PhotoCandidate => ({ relPath: `media/a/t/${name}`, mtimeMs: NOW - agoMs, width: w, height: h });

test("selectPhotos giữ đúng thứ tự gửi (mtime tăng dần), tên file phá hoà", () => {
  const r = selectPhotos([img("3-0.jpg", 1000), img("1-0.jpg", 5000), img("2-0.jpg", 3000), img("2b-0.jpg", 3000)], { now: NOW });
  assert.deepEqual(r.used.map((u) => u.relPath.split("/").pop()), ["1-0.jpg", "2-0.jpg", "2b-0.jpg", "3-0.jpg"]);
  assert.equal(r.skipped.length, 0);
  assert.equal(r.overflow, 0);
});

test("selectPhotos bỏ ảnh ngoài cửa sổ 15 phút và ảnh của việc trước (sinceMs)", () => {
  const old = img("old.jpg", GATHER_WINDOW_MS + 60_000);
  const beforeLastJob = img("before.jpg", 4 * 60_000);
  const after = img("after.jpg", 60_000);
  const r = selectPhotos([old, beforeLastJob, after], { now: NOW, sinceMs: NOW - 2 * 60_000 });
  assert.deepEqual(r.used.map((u) => u.relPath.split("/").pop()), ["after.jpg"]);
});

test("selectPhotos loại webp/gif, ảnh bé (<100px cạnh ngắn) và ảnh không đọc được — và nói lý do", () => {
  const r = selectPhotos([img("a.webp", 9000), img("b.gif", 8000), img("c.jpg", 7000, 90, 900), img("d.png", 6000, null, null), img("e.jpg", 5000, 100, 800)], { now: NOW });
  assert.deepEqual(r.used.map((u) => u.relPath.split("/").pop()), ["e.jpg"]);
  assert.deepEqual(r.skipped.map((s) => s.reason).sort(), ["format", "format", "too_small", "unreadable"]);
});

test("selectPhotos vượt MAX_IMAGES: giữ ảnh MỚI nhất, đếm phần dư", () => {
  const many = Array.from({ length: MAX_IMAGES + 3 }, (_, i) => img(`${100 + i}-0.jpg`, (MAX_IMAGES + 3 - i) * 1000));
  const r = selectPhotos(many, { now: NOW });
  assert.equal(r.used.length, MAX_IMAGES);
  assert.equal(r.overflow, 3);
  assert.equal(r.used.at(-1)!.relPath.split("/").pop(), `${100 + MAX_IMAGES + 2}-0.jpg`);
});

test("selectPhotos: 'dùng N ảnh cuối' lấy N ảnh mới nhất", () => {
  const r = selectPhotos([img("1.jpg", 5000), img("2.jpg", 4000), img("3.jpg", 3000), img("4.jpg", 2000)], { now: NOW, wanted: 2 });
  assert.deepEqual(r.used.map((u) => u.relPath.split("/").pop()), ["3.jpg", "4.jpg"]);
});

test("clipDurationFor: ≈ giây đọc ÷ số ảnh, làm tròn lên, kẹp 3..15", () => {
  const s145 = "a".repeat(145); // 145 ký tự / 14,5 = 10 giây
  assert.equal(estimateReadSeconds(s145), 10);
  assert.equal(clipDurationFor(s145, 5), 3, "10s / 5 = 2 ⇒ kẹp 3");
  assert.equal(clipDurationFor("a".repeat(435), 5), 6, "30s / 5 = 6");
  assert.equal(clipDurationFor("a".repeat(440), 5), 7, "30,3s / 5 làm tròn lên 7");
  assert.equal(clipDurationFor("a".repeat(3000), 2), 15, "kẹp trần 15");
  assert.equal(clipDurationFor("", 4), 3, "kịch bản rỗng ⇒ tối thiểu");
});

test("normalizeScript: bỏ ký tự điều khiển, gộp khoảng trắng, giữ dòng, không cắt khi còn trong trần", () => {
  const r = normalizeScript("  Câu một.\u0000   \r\n\r\n  Câu   hai.\t ", 5);
  assert.equal(r.script, "Câu một.\nCâu hai.");
  assert.equal(r.truncated, false);
});

test("normalizeScript: quá trần ⇒ cắt ở ranh giới câu, báo truncated", () => {
  const sentence = "Đây là một câu khá dài để thử cắt. ";
  const raw = sentence.repeat(60);
  const r = normalizeScript(raw, 2);
  assert.equal(r.truncated, true);
  assert.ok(r.script.length <= maxScriptChars(2));
  assert.ok(r.script.endsWith("."), `phải kết thúc ở dấu câu: ${r.script.slice(-20)}`);
});

test("[2026-10-15 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.110: normalizeScript gỡ nhãn đầu dòng ('Ảnh 1:', 'Cảnh 2 -', '3)', '- ') — kịch bản thật từ log 2026-10-14 không còn bị đọc 'Ảnh một'", () => {
  const real = [
    "Ảnh 1: Xin chào mọi người, mình là Peppa! Hôm nay mình cùng các bạn tạo dáng thật vui và đáng yêu nhé.",
    "Ảnh 2: Với chiếc áo vàng hoa cúc xinh xắn, Peppa đã sẵn sàng cho một ngày thật năng động và nhiều niềm vui.",
    "Ảnh 3: Cảm ơn mọi người đã xem video của Peppa. Nhớ yêu thích, đăng ký kênh và hẹn gặp lại trong những video tiếp theo nhé!",
  ].join("\n");
  const r = normalizeScript(real, 3);
  assert.deepEqual(r.script.split("\n").map((l) => l.slice(0, 12)), ["Xin chào mọi", "Với chiếc áo", "Cảm ơn mọi n"]);
  assert.doesNotMatch(r.script, /Ảnh\s*\d/i);
  const variants = normalizeScript(["Cảnh 2 - Mẫu hai", "slide 3) Mẫu ba", "1. Mẫu bốn", "- Mẫu năm", "Ảnh số 7: Mẫu bảy", "• Mẫu tám", "Hình 4. Mẫu chín"].join("\n"), 8).script.split("\n");
  assert.deepEqual(variants, ["Mẫu hai", "Mẫu ba", "Mẫu bốn", "Mẫu năm", "Mẫu bảy", "Mẫu tám", "Mẫu chín"]);
  // KHÔNG gỡ chữ thường gặp ở đầu câu: số có nghĩa, "Ảnh" không kèm số, năm
  const keep = normalizeScript(["10 năm kinh nghiệm may đo.", "Ảnh này chụp ở Đà Lạt.", "2026 là năm thu đẹp.", "Cảnh đẹp mê hồn."].join("\n"), 4).script.split("\n");
  assert.deepEqual(keep, ["10 năm kinh nghiệm may đo.", "Ảnh này chụp ở Đà Lạt.", "2026 là năm thu đẹp.", "Cảnh đẹp mê hồn."]);
});

test("[2026-10-15 11:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B1/B2: lineDurationS — thời lượng RIÊNG theo độ dài dòng (≈ 14,5 ký tự/giây + 0,3 s nghỉ), kẹp 2..15", () => {
  assert.equal(lineDurationS("a".repeat(72)), 5, "72 ký tự ≈ 4,97 s + 0,3 ⇒ 5");
  assert.equal(lineDurationS("a".repeat(145)), 10);
  assert.equal(lineDurationS("Dạ."), 2, "dòng rất ngắn vẫn ≥ 2 s");
  assert.equal(lineDurationS("a".repeat(900)), 15, "kẹp trần 15");
  assert.ok(lineDurationS("a".repeat(100)) < lineDurationS("a".repeat(160)), "dòng dài ⇒ ảnh hiện lâu hơn");
  // mẫu THẬT từ log 2026-10-14: ba dòng (đã gỡ nhãn) tổng 23,05 s trên file phụ đề; ước lượng phải sát (±2 s)
  const real = [
    "Xin chào mọi người, mình là Peppa! Hôm nay mình cùng các bạn tạo dáng thật vui và đáng yêu nhé.",
    "Với chiếc áo vàng hoa cúc xinh xắn, Peppa đã sẵn sàng cho một ngày thật năng động và nhiều niềm vui.",
    "Cảm ơn mọi người đã xem video của Peppa. Nhớ yêu thích, đăng ký kênh và hẹn gặp lại trong những video tiếp theo nhé!",
  ];
  const est = real.reduce((a, l) => a + lineReadSeconds(l), 0);
  assert.ok(Math.abs(est - 23.05) < 2.5, `ước lượng ${est.toFixed(2)}s lệch quá 2,5 s so với 23,05 s đo thật`);
});

test("[2026-10-15 11:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B1/B2: planLines — mỗi ảnh một dòng, gỡ nhãn, thêm dấu câu cuối, số dòng PHẢI = số ảnh", () => {
  const ok = planLines(["Ảnh 1: Xin chào mọi người", "  2) Áo dài đẹp   lắm! ", "", "Cảm ơn đã xem"], 3);
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  assert.deepEqual(ok.lines, ["Xin chào mọi người.", "Áo dài đẹp lắm!", "Cảm ơn đã xem."]);
  assert.equal(ok.script, "Xin chào mọi người.\nÁo dài đẹp lắm!\nCảm ơn đã xem.");
  assert.equal(ok.durations.length, 3);
  assert.ok(ok.durations.every((d) => d >= 2 && d <= 15));
  const mismatch = planLines(["Một dòng.", "Hai dòng."], 3);
  assert.deepEqual(mismatch, { ok: false, reason: "count_mismatch", expected: 3, got: 2 });
  assert.deepEqual(planLines(["", "   "], 2), { ok: false, reason: "no_text" });
  assert.equal(planLines(["a", "b"], 2).ok, true);
});

test("[2026-10-15 11:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B1/B2: planLines cắt dòng quá dài ở dấu câu, báo truncated; clipMax = thời lượng lớn nhất sau khi cộng đuôi", () => {
  const long = "Câu đầu khá dài để thử cắt. ".repeat(20); // ≈ 560 ký tự > 15 s × 14,5
  const r = planLines([long, "Dòng ngắn."], 2);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.truncated, true);
  assert.ok(r.lines[0]!.length <= Math.floor(15 * 14.5));
  assert.match(r.lines[0]!, /[.!?]$/);
  assert.ok(r.durations[0]! >= 13 && r.durations[0]! <= 15, `dòng bị cắt vẫn ≈ trần 15 s (được ${r.durations[0]})`);
  assert.equal(r.clipMax, Math.max(...withTail(r.durations)), "trần mỗi cảnh = duration lớn nhất SAU khi cộng đuôi ảnh cuối");
});

test("[2026-10-15 11:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B1/B2: withTail cộng phần dư cho ảnh CUỐI, kẹp 15, không đổi đầu vào", () => {
  const d = [5, 6, 10];
  assert.deepEqual(withTail(d), [5, 6, 13]);
  assert.deepEqual(d, [5, 6, 10], "không đổi mảng gốc");
  assert.deepEqual(withTail([5, 14]), [5, 15], "kẹp 15");
  assert.deepEqual(withTail([]), []);
});

test("[2026-10-15 11:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B1/B2: buildMoneyPrinterBody gắn duration riêng từng ảnh khi có durations; vắng ⇒ như cũ (không có trường duration)", () => {
  const b = buildMoneyPrinterBody({ subject: "S", script: "K", files: ["a.jpg", "b.jpg", "c.jpg"], clipDuration: 8, durations: [5, 8, 6] });
  assert.deepEqual(b.video_materials, [
    { provider: "local", url: "a.jpg", duration: 5 },
    { provider: "local", url: "b.jpg", duration: 8 },
    { provider: "local", url: "c.jpg", duration: 6 },
  ]);
  assert.equal(b.video_clip_duration, 8);
  const old = buildMoneyPrinterBody({ subject: "S", script: "K", files: ["a.jpg"], clipDuration: 5 });
  assert.deepEqual(old.video_materials, [{ provider: "local", url: "a.jpg" }]);
});

test("subjectOf và aspectOf", () => {
  assert.equal(subjectOf("Bộ áo dài thu\nchi tiết", "x"), "Bộ áo dài thu");
  assert.equal(subjectOf("", "Dòng đầu\nDòng hai"), "Dòng đầu");
  assert.equal(subjectOf("", ""), "Video từ ảnh");
  assert.equal(subjectOf("x".repeat(200), "").length, 80);
  assert.equal(aspectOf("16:9"), "16:9");
  assert.equal(aspectOf("1:1"), "1:1");
  assert.equal(aspectOf("4:3"), "9:16");
  assert.equal(aspectOf(undefined), "9:16");
});

test("buildMoneyPrinterBody đúng khuôn doc 20 §5 (local, sequential, có kịch bản, font Việt)", () => {
  const b = buildMoneyPrinterBody({ subject: "S", script: "K", files: ["a.jpg", "b.png"], clipDuration: 6 });
  assert.equal(b.video_source, "local");
  assert.equal(b.video_concat_mode, "sequential");
  assert.equal(b.video_script, "K");
  assert.deepEqual(b.video_materials, [{ provider: "local", url: "a.jpg" }, { provider: "local", url: "b.png" }]);
  assert.equal(b.video_aspect, "9:16");
  assert.equal(b.voice_name, "vi-VN-HoaiMyNeural-Female");
  assert.equal(b.font_name, "BeVietnamPro-Bold.ttf");
  assert.equal(b.video_clip_duration, 6);
  assert.equal(b.video_count, 1);
  assert.equal(buildMoneyPrinterBody({ subject: "S", script: "K", files: ["a.jpg"], clipDuration: 99, voice: "male" }).video_clip_duration, 15);
  assert.equal(buildMoneyPrinterBody({ subject: "S", script: "K", files: ["a.jpg"], clipDuration: 5, voice: "male" }).voice_name, "vi-VN-NamMinhNeural-Male");
});

test("skippedSummary nói thật số ảnh được dùng", () => {
  assert.equal(skippedSummary(5, []), "");
  assert.equal(skippedSummary(4, [{ relPath: "x", reason: "too_small" }]), "4/5 ảnh được dùng — 1 ảnh quá nhỏ (cần cạnh ngắn ≥ 100px)");
  assert.match(skippedSummary(3, [{ relPath: "a", reason: "format" }, { relPath: "b", reason: "unreadable" }], 2), /3\/7 ảnh được dùng — 1 ảnh sai định dạng.*1 ảnh không đọc được.*2 ảnh cũ hơn/);
});

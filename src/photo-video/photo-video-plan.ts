/**
 * Bizcity Central Brain - kế hoạch "video từ ảnh Zalo": chọn ảnh, chuẩn hoá kịch bản, ước lượng thời lượng, dựng thân request MoneyPrinter (THUẦN).
 * PHASE-0.110 S110-B4/B5 (doc 20 §4-§5). Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md; LICENSE.
 *
 * Mọi hằng số "ước lượng" ở đây CHƯA đo (S110-T3 tốc độ đọc, S110-T2 cỡ ảnh Zalo) — đổi ở một chỗ khi có số đo.
 * Không I/O, không env: test thuần.
 */
// [2026-10-14 09:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B4 — new file.

/**
 * Tốc độ đọc tiếng Việt (ký tự/giây, kể cả dấu cách). [2026-10-15 10:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B1: **một mẫu thật** — task 2026-10-14 (giọng vi-VN-HoaiMy, 3 dòng ≈ 340 ký tự ⇒ file phụ đề 23,05 s) ⇒ ≈ 14,8;
 * đặt 14,5 (hơi chậm để ảnh không đổi trước lời). Một mẫu chưa đủ: đo thêm ở S111-T3, cell nên cho cấu hình (R-LEAN: auto, có lối chỉnh).
 */
export const READ_CHARS_PER_SECOND = 14.5;
/** Mỗi ảnh tối thiểu (giây) khi gán thời lượng THEO DÒNG (PHASE-0.111): dòng rất ngắn vẫn cần thời gian nhìn ảnh */
export const LINE_MIN_S = 2;
/** Dư thêm cho ẢNH CUỐI (giây): video bị cắt đúng độ dài giọng đọc nên dư không hại, còn thiếu thì MoneyPrinter LẶP ảnh đầu ở đuôi video */
export const LAST_IMAGE_TAIL_S = 3;
/** MoneyPrinter cho `video_clip_duration` 1–15 giây (`schema.py:261`); dưới 3 giây ảnh lướt qua quá nhanh */
export const CLIP_MIN_S = 3;
export const CLIP_MAX_S = 15;
/**
 * Cạnh ngắn tối thiểu. [2026-10-15 12:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 Q110-3: chủ chốt "ảnh nào cũng ok" (không cần ảnh hd) ⇒ hạ từ 470 xuống 100 px, chỉ còn loại ảnh bé như biểu tượng.
 * MoneyPrinter gốc bỏ IM LẶNG ảnh dưới 470 px (`video.py:83-88`: `_MIN_MATERIAL_DIMENSION=480` trừ dung sai 10) nên `mp-deploy.sh` vá hằng số đó thành 110
 * (⇒ nhận từ 100 px). Hai nơi PHẢI cùng ngưỡng: cell cao hơn ⇒ loại thừa; cell thấp hơn ⇒ MoneyPrinter vẫn bỏ im lặng.
 */
export const MIN_SHORT_SIDE = 100;
export const MIN_IMAGES = 2;
export const MAX_IMAGES = 10;
/** Cửa sổ nhìn lại để gom ảnh của thread (D110-2) */
export const GATHER_WINDOW_MS = 15 * 60 * 1000;

/** MoneyPrinter chỉ nhận jpg/jpeg/png/bmp (`const.py:35`); Zalo trả webp/gif thì loại và nói rõ */
const OK_EXT = new Set(["jpg", "jpeg", "png", "bmp"]);

export type PhotoCandidate = {
  /** đường dẫn tương đối trong DATA_DIR (`media/<account>/<thread>/<msgId>-<i>.<ext>`) */
  relPath: string;
  mtimeMs: number;
  width: number | null;
  height: number | null;
};

export type SkippedPhoto = { relPath: string; reason: "format" | "too_small" | "unreadable" };

export type PhotoSelection = {
  used: PhotoCandidate[];
  skipped: SkippedPhoto[];
  /** số ảnh bị bỏ vì vượt MAX_IMAGES (ảnh CŨ nhất bị bỏ, giữ ảnh mới nhất) */
  overflow: number;
};

function extOf(relPath: string): string {
  const i = relPath.lastIndexOf(".");
  return i < 0 ? "" : relPath.slice(i + 1).toLowerCase();
}

/**
 * Chọn ảnh cho một việc: chỉ ảnh MỚI hơn `max(now - GATHER_WINDOW, sinceMs)` (sinceMs = mốc việc trước của thread ⇒ không dùng lại ảnh đã dựng),
 * đúng định dạng, đủ lớn; xếp theo thời gian nhận (đúng thứ tự người dùng gửi), tên file phá hoà; vượt MAX_IMAGES thì giữ ảnh mới nhất.
 */
export function selectPhotos(candidates: readonly PhotoCandidate[], opts: { now: number; sinceMs?: number; windowMs?: number; max?: number; wanted?: number }): PhotoSelection {
  const max = opts.max ?? MAX_IMAGES;
  const floor = Math.max(opts.now - (opts.windowMs ?? GATHER_WINDOW_MS), opts.sinceMs ?? 0);
  const skipped: SkippedPhoto[] = [];
  const fresh = candidates.filter((c) => c.mtimeMs > floor).slice().sort((a, b) => a.mtimeMs - b.mtimeMs || (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  const good: PhotoCandidate[] = [];
  for (const c of fresh) {
    if (!OK_EXT.has(extOf(c.relPath))) {
      skipped.push({ relPath: c.relPath, reason: "format" });
      continue;
    }
    if (c.width == null || c.height == null) {
      skipped.push({ relPath: c.relPath, reason: "unreadable" });
      continue;
    }
    if (Math.min(c.width, c.height) < MIN_SHORT_SIDE) {
      skipped.push({ relPath: c.relPath, reason: "too_small" });
      continue;
    }
    good.push(c);
  }
  // "dùng N ảnh cuối": người dùng nói rõ số ảnh ⇒ lấy N ảnh mới nhất trong số hợp lệ
  const cap = opts.wanted && opts.wanted > 0 ? Math.min(opts.wanted, max) : max;
  const overflow = Math.max(0, good.length - cap);
  return { used: good.slice(good.length - Math.min(good.length, cap)), skipped, overflow };
}

/** Giây đọc ước lượng của kịch bản (thuần) */
export function estimateReadSeconds(script: string): number {
  const chars = script.replace(/\s+/g, " ").trim().length;
  return chars / READ_CHARS_PER_SECOND;
}

/** `video_clip_duration` cho N ảnh: ≈ giây đọc ÷ N, kẹp CLIP_MIN..CLIP_MAX. Hết ảnh trước hết lời ⇒ MoneyPrinter lặp ảnh, nên làm tròn LÊN. */
export function clipDurationFor(script: string, imageCount: number): number {
  const n = Math.max(1, Math.trunc(imageCount));
  const per = Math.ceil(estimateReadSeconds(script) / n);
  return Math.min(CLIP_MAX_S, Math.max(CLIP_MIN_S, per));
}

/** Kịch bản dài tối đa bằng lời đọc của N ảnh × CLIP_MAX giây — quá thì cắt ở ranh giới câu gần nhất */
export function maxScriptChars(imageCount: number): number {
  return Math.floor(Math.max(1, imageCount) * CLIP_MAX_S * READ_CHARS_PER_SECOND);
}

export type NormalizedScript = { script: string; truncated: boolean };

/** Số giây đọc ước lượng của MỘT dòng (thuần, số thực) */
export function lineReadSeconds(line: string): number {
  return line.replace(/\s+/g, " ").trim().length / READ_CHARS_PER_SECOND;
}

/** Thời lượng (số nguyên giây, MoneyPrinter `MaterialInfo.duration` là int) của ảnh ứng với một dòng: làm tròn gần nhất + 0,3 s nghỉ giữa câu, kẹp LINE_MIN_S..CLIP_MAX_S */
export function lineDurationS(line: string): number {
  return Math.min(CLIP_MAX_S, Math.max(LINE_MIN_S, Math.round(lineReadSeconds(line) + 0.3)));
}

/** [2026-10-15 10:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B1: các nhãn đầu dòng + dấu câu cuối: giọng đọc ngắt nghỉ theo dấu câu; dòng không có thì thêm "." */
function cleanLine(raw: string): string {
  const line = String(raw ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(LABEL_RE, "")
    .trim();
  if (!line) return "";
  return /[.!?…。]$/u.test(line) ? line : `${line}.`;
}

export type LinePlan =
  | { ok: true; lines: string[]; durations: number[]; clipMax: number; script: string; truncated: boolean }
  | { ok: false; reason: "count_mismatch"; expected: number; got: number }
  | { ok: false; reason: "no_text" };

/**
 * [2026-10-15 10:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B1 (D111-1, D111-2): MỖI ẢNH MỘT DÒNG lời thoại, đúng thứ tự ảnh. Số dòng (sau khi bỏ dòng rỗng) PHẢI bằng số ảnh — lệch ⇒ trả lỗi kèm số cần có
 * để model viết lại (không đoán gộp/chia, vì gộp làm sai lời của ảnh khác). Thời lượng từng ảnh theo độ dài dòng của nó; ảnh cuối + LAST_IMAGE_TAIL_S.
 * `clipMax` = thời lượng lớn nhất ⇒ `video_clip_duration` của MoneyPrinter (trần mỗi cảnh) để không cắt cảnh nào. Dòng quá dài bị cắt ở dấu câu (`truncated`).
 */
export function planLines(rawLines: readonly string[], imageCount: number): LinePlan {
  const lines = rawLines.map(cleanLine).filter((l) => l.length > 0);
  if (lines.length === 0) return { ok: false, reason: "no_text" };
  if (lines.length !== imageCount) return { ok: false, reason: "count_mismatch", expected: imageCount, got: lines.length };
  let truncated = false;
  const maxChars = Math.floor(CLIP_MAX_S * READ_CHARS_PER_SECOND);
  const fitted = lines.map((l) => {
    if (l.length <= maxChars) return l;
    truncated = true;
    const head = l.slice(0, maxChars);
    const cut = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "), head.lastIndexOf(", "));
    return (cut > maxChars * 0.4 ? head.slice(0, cut + 1) : head.slice(0, head.lastIndexOf(" ") > 0 ? head.lastIndexOf(" ") : maxChars)).trim().replace(/[,;:]$/, ".");
  });
  const durations = fitted.map(lineDurationS);
  return { ok: true, lines: fitted, durations, clipMax: Math.max(...withTail(durations)), script: fitted.join("\n"), truncated };
}

/**
 * Cộng LAST_IMAGE_TAIL_S vào ảnh CUỐI của danh sách (ảnh cuối CÒN LẠI sau khi bỏ ảnh hỏng — vì vậy làm lúc dựng thân request, không lưu sẵn). Thuần, không đổi đầu vào.
 */
export function withTail(durations: readonly number[]): number[] {
  const out = [...durations];
  if (out.length > 0) out[out.length - 1] = Math.min(CLIP_MAX_S, out[out.length - 1]! + LAST_IMAGE_TAIL_S);
  return out;
}

/**
 * [2026-10-15 12:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 — nhãn đầu dòng mà model hay gắn khi viết kịch bản theo ảnh ("Ảnh 1:", "Cảnh 2 -", "Slide 3)", "1. ", "- ").
 * Quan sát thật (task đầu tiên 2026-10-14): kịch bản có "Ảnh 1: Xin chào…" ⇒ giọng đọc đọc to "Ảnh một:" và phụ đề hiện nhãn. Nhãn chỉ để người viết đánh số — gỡ ở đây.
 */
const LABEL_RE = /^\s*(?:(?:ảnh|anh|cảnh|canh|hình|hinh|đoạn|doan|scene|slide|photo|image)\s*(?:số\s*)?\d{1,2}\s*[:.\-–—)\]]\s*|\d{1,2}\s*[.)]\s+|[-•*]\s+)/iu;

/**
 * Chuẩn hoá kịch bản người dùng: bỏ ký tự điều khiển, gộp khoảng trắng, giữ xuống dòng giữa các đoạn, gỡ nhãn đầu dòng ("Ảnh 1:"…),
 * cắt theo `maxScriptChars` ở dấu câu cuối cùng còn trong trần (không cắt giữa chữ). Rỗng ⇒ script ''.
 */
export function normalizeScript(raw: string, imageCount: number): NormalizedScript {
  const cleaned = String(raw ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim().replace(LABEL_RE, "").trim())
    .filter((l) => l.length > 0)
    .join("\n");
  const limit = maxScriptChars(imageCount);
  if (cleaned.length <= limit) return { script: cleaned, truncated: false };
  const head = cleaned.slice(0, limit);
  const cut = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "), head.lastIndexOf("\n"), head.lastIndexOf("."));
  const script = (cut > limit * 0.5 ? head.slice(0, cut + 1) : head.slice(0, head.lastIndexOf(" ") > 0 ? head.lastIndexOf(" ") : limit)).trim();
  return { script, truncated: true };
}

/** `video_subject` (bắt buộc ở MoneyPrinter): dòng đầu của ý tưởng/kịch bản, ≤ 80 ký tự */
export function subjectOf(idea: string, script: string): string {
  const first = (idea || script).split("\n")[0]!.trim();
  return (first || "Video từ ảnh").slice(0, 80);
}

export type VoicePref = "female" | "male";
export const VOICE_BY_PREF: Record<VoicePref, string> = { female: "vi-VN-HoaiMyNeural-Female", male: "vi-VN-NamMinhNeural-Male" };

export type Aspect = "9:16" | "16:9" | "1:1";
export function aspectOf(raw: string | undefined): Aspect {
  return raw === "16:9" || raw === "1:1" ? raw : "9:16";
}

export type MoneyPrinterBodyInput = {
  subject: string;
  script: string;
  files: readonly string[];
  clipDuration: number;
  /** [2026-10-15 10:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B1: thời lượng RIÊNG từng ảnh (giây nguyên, cùng thứ tự `files`); vắng ⇒ mọi ảnh dùng `clipDuration` chung. Cần bản vá MoneyPrinter MP-1 (`mp-deploy.sh`) — bản gốc bỏ qua trường này. */
  durations?: readonly number[];
  voice?: VoicePref;
  aspect?: Aspect;
};

/**
 * Thân `POST /api/v1/videos` (doc 20 §5). `video_source:"local"` + `sequential` = đúng ảnh người dùng, đúng thứ tự gửi;
 * có `video_script` ⇒ MoneyPrinter KHÔNG gọi LLM (`task.py:354-364`). Font BeVietnamPro cho dấu tiếng Việt.
 */
export function buildMoneyPrinterBody(i: MoneyPrinterBodyInput): Record<string, unknown> {
  return {
    video_subject: i.subject,
    video_script: i.script,
    video_source: "local",
    video_materials: i.files.map((f, idx) => {
      const d = i.durations?.[idx];
      return d && d > 0 ? { provider: "local", url: f, duration: Math.min(CLIP_MAX_S, Math.max(1, Math.trunc(d))) } : { provider: "local", url: f };
    }),
    video_concat_mode: "sequential",
    video_transition_mode: "FadeIn",
    video_aspect: i.aspect ?? "9:16",
    video_fit_mode: "cover",
    video_clip_duration: Math.min(CLIP_MAX_S, Math.max(1, Math.trunc(i.clipDuration))),
    video_count: 1,
    voice_name: VOICE_BY_PREF[i.voice ?? "female"],
    voice_rate: 1.0,
    font_name: "BeVietnamPro-Bold.ttf",
    subtitle_enabled: true,
    bgm_type: "random",
    bgm_volume: 0.2,
  };
}

/** Câu nói thật về ảnh bị bỏ, cho tin kết quả (thuần, tiếng Việt): "4/5 ảnh được dùng — 1 ảnh quá nhỏ, 1 ảnh sai định dạng" */
export function skippedSummary(usedCount: number, skipped: readonly SkippedPhoto[], overflow = 0): string {
  const total = usedCount + skipped.length + overflow;
  if (skipped.length === 0 && overflow === 0) return "";
  const parts: string[] = [];
  const n = (r: SkippedPhoto["reason"]) => skipped.filter((s) => s.reason === r).length;
  if (n("too_small")) parts.push(`${n("too_small")} ảnh quá nhỏ (cần cạnh ngắn ≥ ${MIN_SHORT_SIDE}px)`);
  if (n("format")) parts.push(`${n("format")} ảnh sai định dạng (chỉ nhận jpg/png)`);
  if (n("unreadable")) parts.push(`${n("unreadable")} ảnh không đọc được`);
  if (overflow) parts.push(`${overflow} ảnh cũ hơn vượt mức ${MAX_IMAGES} ảnh/video`);
  return `${usedCount}/${total} ảnh được dùng — ${parts.join(", ")}`;
}

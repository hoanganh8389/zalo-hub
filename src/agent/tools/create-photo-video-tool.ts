import { tool } from "ai";
import { z } from "zod";
import { createLogger } from "../../shared/logger.js";
import { listThreadPhotos } from "../../photo-video/photo-video-images.js";
import {
  MAX_IMAGES,
  MIN_IMAGES,
  MIN_SHORT_SIDE,
  aspectOf,
  planLines,
  selectPhotos,
  skippedSummary,
  subjectOf,
  type PhotoCandidate,
  type PhotoSelection,
} from "../../photo-video/photo-video-plan.js";
import { activePhotoVideoJobOf, countActiveBefore, createPhotoVideoJob, lastPhotoVideoJobMs, type PhotoVideoJob } from "../../photo-video/photo-video-store.js";
import { acceptedText } from "../../photo-video/photo-video-text.js";
import { MOTION_MAX_SEGMENTS, MOTION_MODEL, motionSegments, newMotionState } from "../../photo-video/photo-video-motion.js";
import { piapiReady } from "../../llm-gateway/ops/piapi-client.js";
import { photoVideoEnabled } from "../../video/moneyprinter-client.js";
import { isOwnerSender } from "../owner-sender.js";
import type { ToolContext } from "./index.js";
import { ketQuaLoi } from "./tool-failure-result.js";

const log = createLogger("create-photo-video");

/**
 * [2026-10-14 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B4/B11 (D110-1, D110-10) — tool "video từ ảnh người dùng vừa gửi".
 *
 * KHÁC `create_video` (AI sinh cảnh từ chữ): ảnh LÀ cảnh — MoneyPrinter ghép đúng các ảnh chủ vừa gửi, theo thứ tự gửi, kèm giọng đọc + phụ đề tiếng Việt.
 * Tool KHÔNG nhận đường dẫn ảnh (model chỉ điền chữ): tự gom ảnh của thread từ đĩa cell (cửa sổ 15 phút, sau việc trước, ≤ 10 ảnh, tải về lúc nhận tin).
 * KHÔNG thăm dò trong lượt (khác `create_video` giữ khoá thread nhiều phút): ghi MỘT dòng việc rồi trả lời ngay; bộ chạy nền
 * (`photo-video-runner`) dựng và gửi kết quả bằng tin chủ động. Chỉ CHỦ SỐ nhắn riêng (ownerGate owner_dm ở danh bạ + kiểm lại ở đây).
 */

const DESCRIPTION =
  "Dựng một video dọc (có giọng đọc tiếng Việt + phụ đề) từ CHÍNH các ảnh người dùng VỪA gửi trong cuộc trò chuyện này, theo đúng thứ tự họ gửi. " +
  "Dùng khi chủ nhắn 'làm video từ mấy ảnh này', 'ghép ảnh thành video', 'dựng clip từ ảnh vừa gửi' (thường kèm 2–10 ảnh và một kịch bản/ý tưởng). " +
  "KHÔNG dùng để tạo cảnh mới bằng AI từ chữ (đó là create_video). Việc này chạy nền vài phút (nhiều ảnh thì lâu hơn): tool trả lời ngay là đã nhận, video được gửi vào đây khi xong. " +
  "Bạn PHẢI tự viết 'lines': MỖI ẢNH MỘT DÒNG lời thoại tiếng Việt, đúng thứ tự ảnh, SỐ DÒNG BẰNG SỐ ẢNH. Nếu người dùng đã đưa kịch bản thì tách theo ảnh và dùng nguyên văn (chỉnh chính tả); nếu họ chỉ nêu ý tưởng thì NHÌN các ảnh vừa gửi rồi viết một câu (khoảng 40–110 ký tự) cho mỗi ảnh. Độ dài dòng quyết định ảnh hiện bao lâu.";

export function photoVideoAvailable(): boolean {
  return photoVideoEnabled();
}

export type PhotoVideoToolDeps = {
  now: () => number;
  listPhotos: (accountId: string, threadId: string) => PhotoCandidate[];
  lastJobMs: (tenantId: number, accountId: string) => Promise<number>;
  active: (tenantId: number, accountId: string) => Promise<PhotoVideoJob | null>;
  create: typeof createPhotoVideoJob;
  queuedAhead: (createdAt: string) => Promise<number>;
  /** PiAPI đã có khoá (chế độ chuyển động AI dùng được); vắng ⇒ coi như chưa */
  motionReady?: () => boolean;
};

const realDeps: PhotoVideoToolDeps = {
  now: () => Date.now(),
  listPhotos: (a, t) => listThreadPhotos(a, t),
  lastJobMs: lastPhotoVideoJobMs,
  active: activePhotoVideoJobOf,
  create: createPhotoVideoJob,
  queuedAhead: countActiveBefore,
  motionReady: piapiReady,
};

const inputSchema = z.object({
  lines: z
    .array(z.string().min(2).max(400))
    .min(MIN_IMAGES)
    .max(MAX_IMAGES)
    .describe("Lời thoại để ĐỌC thành giọng: MỖI PHẦN TỬ LÀ LỜI CỦA MỘT ẢNH, theo đúng thứ tự ảnh, số phần tử = số ảnh. CHỈ lời đọc: KHÔNG ghi nhãn 'Ảnh 1:', 'Cảnh 2:', số thứ tự hay gạch đầu dòng (giọng đọc sẽ đọc to nhãn). Mỗi dòng khoảng 40–110 ký tự (≈ 3–8 giây đọc). Bắt buộc."),
  idea: z.string().max(300).optional().describe("Ý chính/tiêu đề của video (một dòng, tuỳ chọn) — dùng làm tên video"),
  imageCount: z.number().int().min(MIN_IMAGES).max(MAX_IMAGES).optional().describe("Chỉ dùng N ảnh MỚI NHẤT (bỏ trống = tất cả ảnh vừa gửi). Chỉ đặt khi người dùng nói rõ số ảnh."),
  aspect: z.enum(["9:16", "16:9", "1:1"]).optional().describe("Khung hình: 9:16 video dọc (mặc định), 16:9 ngang, 1:1 vuông"),
  motion: z
    .boolean()
    .optional()
    .describe("true = chuyển động AI: mỗi ảnh thành một đoạn video 5–10 giây có chuyển động thật (TỐN thêm tiền/hạn mức, lâu hơn). Chỉ đặt khi người dùng nói rõ muốn ảnh \"chuyển động\"/\"như phim\"/\"AI động\". Mặc định: slide ảnh có zoom nhẹ."),
  confirmed: z.boolean().optional().describe("Chỉ với motion=true: true SAU KHI người dùng đã đồng ý bằng lời với số đoạn/chi phí bạn nêu. Lần gọi đầu để trống."),
  voice: z.enum(["female", "male"]).optional().describe("Giọng đọc: female (nữ, mặc định) hoặc male (nam)"),
});

type Input = z.infer<typeof inputSchema>;

/** Phần lõi (thuần theo deps) — tách khỏi `tool()` để test không cần AI SDK */
export async function planAndQueuePhotoVideo(ctx: Pick<ToolContext, "account" | "message" | "axis">, input: Input, deps: PhotoVideoToolDeps = realDeps): Promise<{ ok: true; text: string; jobId: string } | { ok: false; text: string }> {
  // chốt chặn thứ hai (danh bạ đã lọc theo ownerGate): chủ nhắn RIÊNG, và số có chủ
  if (!isOwnerSender(ctx.account.ownerUserId, ctx.message.senderId) || ctx.message.threadId !== ctx.account.ownerUserId) {
    return { ok: false, text: "Tính năng này chỉ dành cho chủ tài khoản nhắn riêng. Nói thật với người dùng là em không thực hiện được ở đây." };
  }
  const tenantId = ctx.account.tenantId ?? 0;
  const running = await deps.active(tenantId, ctx.account.id);
  if (running) {
    return { ok: false, text: "Đang có một video được dựng cho tài khoản này. Nói với người dùng chờ video đó xong (em sẽ gửi ngay vào đây) rồi mới nhờ video tiếp theo." };
  }

  const now = deps.now();
  const since = await deps.lastJobMs(tenantId, ctx.account.id);
  const sel: PhotoSelection = selectPhotos(deps.listPhotos(ctx.account.id, ctx.message.threadId), { now, sinceMs: since, wanted: input.imageCount });
  if (sel.used.length < MIN_IMAGES) {
    const why = skippedSummary(sel.used.length, sel.skipped, sel.overflow);
    return {
      ok: false,
      text: `Chưa đủ ảnh để dựng video: cần ít nhất ${MIN_IMAGES} ảnh đủ lớn (cạnh ngắn từ ${MIN_SHORT_SIDE}px, jpg/png) vừa gửi trong 15 phút gần đây${why ? ` — ${why}` : ""}. Bảo người dùng gửi (lại) ảnh gốc rồi nhắn "làm video", đừng hứa dựng khi chưa có ảnh.`,
    };
  }

  // [2026-10-15 11:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B3 (D111-1): MỖI ẢNH MỘT DÒNG, số dòng = số ảnh THỰC DÙNG (sau khi bỏ ảnh quá bé/sai định dạng) — lệch thì bảo model viết lại, không đoán gộp/chia
  const plan = planLines(input.lines, sel.used.length);
  if (!plan.ok) {
    return {
      ok: false,
      text:
        plan.reason === "count_mismatch"
          ? `Số dòng lời thoại (${plan.got}) không khớp số ảnh (${plan.expected}). Hiện có ĐÚNG ${plan.expected} ảnh dùng được: viết lại 'lines' thành đúng ${plan.expected} dòng, mỗi dòng là lời của MỘT ảnh theo thứ tự, rồi gọi lại. Đừng hỏi lại người dùng.`
          : "Lời thoại không có chữ để đọc. Viết 'lines': mỗi ảnh một dòng tiếng Việt (40–110 ký tự) rồi gọi lại.",
    };
  }
  // dòng phải có CHỮ (toàn dấu câu thì giọng đọc im lặng)
  if (plan.lines.some((l) => !/\p{L}{2,}/u.test(l))) return { ok: false, text: "Có dòng lời thoại không có chữ để đọc. Viết lại 'lines' (mỗi ảnh một dòng tiếng Việt) rồi gọi lại." };
  const note = skippedSummary(sel.used.length, sel.skipped, sel.overflow);

  // [2026-10-15 02:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-B6 (Q111-6): chế độ chuyển động AI tốn tiền ⇒ phải có khoá PiAPI, và người dùng đồng ý bằng lời một lần trước khi tạo việc
  let motion: ReturnType<typeof newMotionState> | undefined;
  if (input.motion) {
    if (!(deps.motionReady ? deps.motionReady() : false)) {
      return { ok: false, text: "Chế độ chuyển động AI chưa bật trên hệ thống (thiếu khoá nhà cung cấp). Nói thật với người dùng, và đề nghị dựng bản slide ảnh thường (gọi lại KHÔNG đặt motion)." };
    }
    motion = newMotionState(plan.durations, MOTION_MODEL);
    const segs = motionSegments(motion);
    if (segs > MOTION_MAX_SEGMENTS) return { ok: false, text: "Chuyển động AI cho từng này ảnh vượt mức cho phép một lần. Đề nghị người dùng giảm số ảnh hoặc dựng bản slide thường." };
    if (!input.confirmed) {
      return {
        ok: false,
        text: `CHƯA TẠO việc. Chuyển động AI sẽ tạo ${motion.clips.length} đoạn video (${segs} đơn vị 5 giây, mỗi đoạn tính phí riêng và mất thêm khoảng ${Math.max(5, motion.clips.length * 3)} phút). Hỏi người dùng một câu xác nhận ngắn (nêu số đoạn). Nếu họ đồng ý, gọi lại ĐÚNG như vậy nhưng thêm confirmed=true; nếu họ từ chối hoặc không muốn tốn thêm, gọi lại KHÔNG đặt motion.`,
      };
    }
  }

  const job = await deps.create({
    tenantId,
    accountId: ctx.account.id,
    userHash: ctx.axis?.userHash ?? "",
    traceId: ctx.axis?.traceId ?? "",
    images: sel.used.map((u) => ({ relPath: u.relPath, width: u.width as number, height: u.height as number })),
    script: plan.script,
    subject: subjectOf(input.idea ?? "", plan.lines[0]!),
    params: { clipDuration: plan.clipMax, voice: input.voice ?? "female", aspect: aspectOf(input.aspect), skippedNote: note, lines: plan.lines, durations: plan.durations, ...(motion ? { motion } : {}) },
  });
  const ahead = await deps.queuedAhead(job.createdAt);
  const text = acceptedText({ imageCount: sel.used.length, scriptCount: plan.lines.length, note, truncated: plan.truncated, queuedAhead: ahead, motion: !!motion });
  log.info({ jobId: job.jobId, tenantId, images: sel.used.length, clip: plan.clipMax, totalS: plan.durations.reduce((a, b) => a + b, 0) }, "đã nhận việc video từ ảnh");
  return { ok: true, text, jobId: job.jobId };
}

export function createPhotoVideoTool(ctx: ToolContext, deps: PhotoVideoToolDeps = realDeps) {
  return tool({
    description: DESCRIPTION,
    inputSchema,
    execute: async (input) => {
      if (!photoVideoEnabled()) return ketQuaLoi("Tính năng video từ ảnh chưa được bật trên hệ thống. Nói thật với người dùng.");
      try {
        const r = await planAndQueuePhotoVideo(ctx, input, deps);
        if (!r.ok) return ketQuaLoi(r.text);
        return `Đã nhận việc dựng video (mã nội bộ ${r.jobId.slice(-6)}). Trả lời người dùng bằng ĐÚNG nội dung sau, không thêm lời hứa nào khác (video sẽ tự được gửi vào đây khi xong):\n\n${r.text}`;
      } catch (err) {
        log.warn({ err: String((err as Error)?.message ?? err).slice(0, 120) }, "nhận việc video từ ảnh lỗi");
        return ketQuaLoi("Em chưa nhận được việc dựng video lúc này (lỗi hệ thống). Nói thật với người dùng, đừng hứa gửi video sau.");
      }
    },
  });
}
